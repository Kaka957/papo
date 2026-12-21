// Servidor HTTP do Papo: API, tempo real, arquivos enviados e páginas estáticas.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config, uploadsDir } from './config.js';
import { get, all, run } from './db.js';
import {
  Router, HttpError, sendJson, securityHeaders, clientIp, checkSameOrigin, limit, limiters, readJson,
} from './http.js';
import { loadSession, csrfOk, logAccess } from './auth.js';
import { canSeeUser } from './model.js';
import { isAdmin } from './plus.js';
import { serveFile, removeFile } from './uploads.js';
import { storage } from './storage.js';
import registerSocial from './routes/social.js';
import registerAuth from './routes/auth.js';
import registerServers from './routes/servers.js';
import registerMessages from './routes/messages.js';
import registerVoice from './routes/voice.js';
import registerPush from './routes/push.js';
import registerActivity from './routes/activity.js';
import registerAdmin from './routes/admin.js';

const router = new Router();
// Verificação de saúde (balanceador, monitoramento, Docker). Não exige login e não revela dados.
router.get('/api/health', async () => {
  await get('SELECT 1 AS ok');
  return { ok: true, service: 'papo', uptime: Math.round(process.uptime()), storage: storage().kind };
}, { auth: false });
registerAuth(router);
registerServers(router);
registerMessages(router);
registerVoice(router);
registerPush(router);
registerSocial(router);
registerActivity(router);
registerAdmin(router);

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};
const SPA = /^\/(|entrar|cadastro|esqueci-senha|redefinir-senha|verificar-email|app(\/.*)?|convite\/[A-Za-z0-9]{4,32})$/;
const PAGES = { '/termos': 'legal/termos.html', '/privacidade': 'legal/privacidade.html' };

// ---- Instaladores do app desktop (pasta DOWNLOADS_DIR; veja scripts/publicar-instalador.js)
const DOWNLOAD_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.(exe|zip|blockmap|yml|json)$/;
async function serveDownload(req, res, name) {
  const notFound = () => sendJson(res, 404, { error: 'Arquivo não encontrado.' });
  if (!DOWNLOAD_RE.test(name) || name.includes('..')) return notFound();
  const full = path.resolve(config.downloadsDir, name);
  if (!full.startsWith(config.downloadsDir + path.sep)) return notFound();
  let stat;
  try { stat = await fsp.stat(full); } catch { return notFound(); }
  if (!stat.isFile()) return notFound();
  const text = name.endsWith('.json') || name.endsWith('.yml');
  res.writeHead(200, {
    'Content-Type': name.endsWith('.json') ? 'application/json; charset=utf-8' : name.endsWith('.yml') ? 'text/yaml; charset=utf-8' : 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': text ? 'inline' : `attachment; filename="${name.replace(/"/g, '')}"`,
    'Cache-Control': text ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
}

async function serveStatic(req, res, pathname) {
  let rel;
  if (SPA.test(pathname)) rel = 'index.html';
  else if (PAGES[pathname]) rel = PAGES[pathname];
  else {
    try { rel = decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { rel = null; }
  }
  const ext = rel ? path.extname(rel).toLowerCase() : '';
  const full = rel ? path.resolve(config.publicDir, rel) : '';
  // Impede "../" para sair da pasta pública.
  if (!rel || !STATIC_TYPES[ext] || !full.startsWith(config.publicDir + path.sep)) {
    return sendJson(res, 404, { error: 'Página não encontrada.' });
  }
  let stat;
  try { stat = await fsp.stat(full); } catch { return sendJson(res, 404, { error: 'Página não encontrada.' }); }
  if (!stat.isFile()) return sendJson(res, 404, { error: 'Página não encontrada.' });
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { 'Content-Type': STATIC_TYPES[ext], ETag: etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
}

/** /files/<id>: só para quem está logado e tem acesso ao conteúdo. */
async function handleFile(req, res, id, query) {
  const auth = await loadSession(req, res);
  if (!auth) throw new HttpError(401, 'Faça login para ver este arquivo.');
  const row = await get('SELECT * FROM uploads WHERE id = ?', id);
  if (!row) throw new HttpError(404, 'Arquivo não encontrado.');
  const uid = auth.user.id;
  let allowed = false;
  if (row.message_id) {
    const msg = await get('SELECT channel_id FROM messages WHERE id = ?', row.message_id);
    if (msg) {
      const ch = await get('SELECT * FROM channels WHERE id = ?', msg.channel_id);
      allowed = ch && (ch.type === 'dm'
        ? !!(await get('SELECT 1 FROM dm_members WHERE channel_id = ? AND user_id = ?', ch.id, uid))
        : !!(await get('SELECT 1 FROM members WHERE server_id = ? AND user_id = ?', ch.server_id, uid)));
    }
  } else if (await get('SELECT 1 FROM servers WHERE icon = ? OR banner = ?', id, id)) {
    allowed = true; // ícones aparecem também em prévias de convite
  } else {
    const owner = await get('SELECT id FROM users WHERE avatar = ? OR banner = ?', id, id);
    // Administradores veem a foto e o banner de qualquer conta (para avaliar o perfil no painel); anexos de mensagens não.
    if (owner) allowed = isAdmin(auth.user) || await canSeeUser(uid, owner.id);
    else allowed = row.owner_id === uid; // ainda não usado: só quem enviou vê a prévia
  }
  if (!allowed) throw new HttpError(404, 'Arquivo não encontrado.');
  await serveFile(req, res, row, query.get('download') === '1');
}

async function handleApi(req, res, url) {
  const m = router.match(req.method, url.pathname);
  if (!m) throw new HttpError(404, 'Rota não encontrada.');
  if (m === 'method') throw new HttpError(405, 'Método não permitido.');
  const { route, params } = m;
  const ip = clientIp(req);
  limit(limiters.api, 'ip:' + ip, 'Muitas requisições. Aguarde um pouco.');
  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  if (mutating) {
    checkSameOrigin(req);
    // Cabeçalho próprio: um formulário de outro site não consegue enviá-lo.
    if (req.headers['x-papo'] !== '1') throw new HttpError(403, 'Requisição inválida.');
  }
  let auth = null;
  if (route.opts.auth !== false) {
    auth = await loadSession(req, res);
    if (!auth) throw new HttpError(401, 'Faça login para continuar.');
    if (mutating && !csrfOk(auth.session, req.headers['x-csrf-token'])) {
      throw new HttpError(403, 'Sessão inválida (CSRF). Recarregue a página.');
    }
    await logAccess(auth.user, ip, 'uso');
  }
  const ctx = {
    req, res, params, ip,
    query: url.searchParams,
    user: auth?.user || null,
    session: auth?.session || null,
    connId: typeof req.headers['x-papo-conn'] === 'string' ? req.headers['x-papo-conn'] : null,
    body: (lim) => readJson(req, lim),
  };
  const result = await route.handler(ctx);
  if (!res.headersSent && !res.writableEnded) sendJson(res, 200, result ?? { ok: true });
}

async function handler(req, res) {
  securityHeaders(res);
  let url;
  try {
    url = new URL(req.url, 'http://papo.local');
  } catch {
    return sendJson(res, 400, { error: 'Endereço inválido.' });
  }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    const dm = /^\/downloads\/([^/]+)$/.exec(url.pathname);
    if (dm) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método não permitido.');
      let name;
      try { name = decodeURIComponent(dm[1]); } catch { throw new HttpError(404, 'Arquivo não encontrado.'); }
      return await serveDownload(req, res, name);
    }
    const fm = /^\/files\/([a-f0-9]{32})$/.exec(url.pathname);
    if (fm) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método não permitido.');
      return await handleFile(req, res, fm[1], url.searchParams);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método não permitido.');
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof HttpError) {
      const headers = e.extra?.retryAfter ? { 'Retry-After': String(e.extra.retryAfter) } : {};
      return sendJson(res, e.status, { ...(e.extra?.data || {}), error: e.message }, headers);
    }
    console.error('[erro]', req.method, url.pathname, e);
    return sendJson(res, 500, { error: 'Erro interno. Tente novamente.' });
  }
}

// ------------------------------------------------------------- Limpezas periódicas
/** Apaga arquivos enviados que não são usados por nada (avatar, banner, ícone, anexo). */
export async function sweepUploads(maxAgeMs = 3600_000) {
  const cutoff = Date.now() - maxAgeMs;
  const orphans = await all(`
    SELECT u.id FROM uploads u
    WHERE u.created_at < ?
      AND NOT (u.message_id IS NOT NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.id = u.message_id))
      AND NOT EXISTS (SELECT 1 FROM users WHERE avatar = u.id OR banner = u.id)
      AND NOT EXISTS (SELECT 1 FROM servers WHERE icon = u.id OR banner = u.id)
  `, cutoff);
  for (const { id } of orphans) {
    await run('DELETE FROM uploads WHERE id = ?', id);
    await removeFile(id);
  }
  // Objetos no armazenamento sem registro no banco (ex.: envios interrompidos).
  const known = new Set((await all('SELECT id FROM uploads')).map((r) => r.id));
  for (const { id, mtimeMs } of await storage().list()) {
    if (!known.has(id) && mtimeMs < cutoff) await storage().remove(id).catch(() => {});
  }
  // Temporários de recebimento esquecidos (processo morto no meio de um envio).
  const tmp = path.join(config.dataDir, 'tmp');
  try {
    for (const name of await fsp.readdir(tmp)) {
      const p = path.join(tmp, name);
      const st = await fsp.stat(p).catch(() => null);
      if (st?.isFile() && st.mtimeMs < Date.now() - 3600_000) await fsp.rm(p, { force: true });
    }
  } catch { /* pasta ainda não existe */ }
  return orphans.length;
}

/**
 * Avatar, banner ou ícone que aponta para um arquivo que não existe mais no armazenamento (ex.: a pasta local de uma
 * hospedagem com disco temporário foi apagada) volta ao padrão. Sem isto a imagem ficava quebrada para sempre e a
 * pessoa não sabia que precisava enviar de novo. Só roda onde a consulta é barata e confiável (banco ou disco local).
 */
export async function repairMissingImages() {
  const kind = storage().kind;
  if (kind !== 'db' && kind !== 'local') return 0;
  const REFS = `
    SELECT avatar AS id FROM users WHERE avatar IS NOT NULL UNION SELECT banner FROM users WHERE banner IS NOT NULL
    UNION SELECT icon FROM servers WHERE icon IS NOT NULL UNION SELECT banner FROM servers WHERE banner IS NOT NULL`;
  let missing;
  if (kind === 'db') {
    // Uma consulta só (roda a cada 15 minutos; com muitas contas, uma consulta por imagem pesaria no banco).
    missing = (await all(`SELECT r.id FROM (${REFS}) r WHERE NOT EXISTS (SELECT 1 FROM file_objects f WHERE f.id = r.id)`)).map((r) => r.id);
  } else {
    const refs = (await all(REFS)).map((r) => r.id);
    missing = [];
    for (const id of refs) if (!(await storage().stat(id))) missing.push(id);
    // Disco local: se NENHUMA imagem foi encontrada, o mais provável é a pasta errada (DATA_DIR trocado, volume não
    // montado), não a perda de tudo. Zerar as referências aí seria irreversível; só avisa.
    if (missing.length && missing.length === refs.length && refs.length >= 3) {
      console.error(`[arquivos] Nenhuma das ${refs.length} imagens de perfil/servidor foi encontrada em ${uploadsDir}. Confira DATA_DIR e o disco montado. Nada foi alterado.`);
      return 0;
    }
  }
  if (!missing.length) return 0;
  const m = missing.map(() => '?').join(',');
  const users = (await all(`SELECT id FROM users WHERE avatar IN (${m}) OR banner IN (${m})`, ...missing, ...missing)).map((r) => r.id);
  const servers = (await all(`SELECT id FROM servers WHERE icon IN (${m}) OR banner IN (${m})`, ...missing, ...missing)).map((r) => r.id);
  await run(`UPDATE users SET avatar = NULL, avatar_animated = 0 WHERE avatar IN (${m})`, ...missing);
  await run(`UPDATE users SET banner = NULL, banner_animated = 0 WHERE banner IN (${m})`, ...missing);
  await run(`UPDATE servers SET icon = NULL WHERE icon IN (${m})`, ...missing);
  await run(`UPDATE servers SET banner = NULL WHERE banner IN (${m})`, ...missing);
  await run(`DELETE FROM uploads WHERE id IN (${m}) AND message_id IS NULL`, ...missing);
  console.log(`[arquivos] ${missing.length} imagem(ns) de perfil/servidor não existiam mais no armazenamento e voltaram ao padrão.`);
  const { broadcastUser, broadcastServerUpdate } = await import('./events.js');
  for (const uid of users) await broadcastUser(uid).catch(() => {});
  for (const sid of servers) await broadcastServerUpdate(sid).catch(() => {});
  return missing.length;
}

// Plus que venceu sozinho (sem ninguém mexer no painel): avisa quem vê a pessoa, para a moldura exclusiva, a cor do
// nome e o selo sumirem na hora para todos (o servidor já não os devolve; isto só atualiza as telas abertas).
let plusSweepAt = Date.now() - 20 * 60_000;
export async function announcePlusExpirations(now = Date.now()) {
  const rows = await all('SELECT id FROM users WHERE plus_until > ? AND plus_until <= ?', plusSweepAt, now);
  plusSweepAt = now;
  if (!rows.length) return [];
  const { broadcastUser } = await import('./events.js');
  for (const r of rows) await broadcastUser(r.id).catch(() => {});
  return rows.map((r) => r.id);
}

async function housekeeping() {
  const t = Date.now();
  await run('DELETE FROM sessions WHERE expires_at < ?', t);
  await run('DELETE FROM access_logs WHERE created_at < ?', t - config.accessLogDays * 86400_000);
  await run('DELETE FROM email_tokens WHERE expires_at < ?', t - 86400_000);
  // Sinais contra contorno de banimento: só pelo tempo necessário (IP 90 dias, aparelho 1 ano, alertas revisados 180 dias).
  await run('DELETE FROM ip_signals WHERE last_seen < ?', t - 90 * 86400_000);
  await run('DELETE FROM device_links WHERE last_seen < ?', t - 365 * 86400_000);
  await run('DELETE FROM security_events WHERE created_at < ? AND (reviewed_at IS NOT NULL OR created_at < ?)', t - 180 * 86400_000, t - 365 * 86400_000);
  await sweepUploads();
  await repairMissingImages();
}

export function createServer() {
  const server = http.createServer({ requestTimeout: 10 * 60_000, headersTimeout: 30_000 }, handler);
  server.keepAliveTimeout = 65_000;
  const tick = () => housekeeping().catch((e) => console.error('[limpeza]', e));
  tick();
  const timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  const plusTimer = setInterval(() => announcePlusExpirations().catch((e) => console.error('[plus]', e)), 60_000);
  plusTimer.unref();
  server.on('close', () => { clearInterval(timer); clearInterval(plusTimer); });
  return server;
}
