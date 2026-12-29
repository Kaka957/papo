// Moderação de contas: suspensão (banimento), hierarquia de administradores, histórico administrativo e sinais
// contra contorno de banimento. Tudo é decidido aqui, no servidor; o aplicativo só mostra.
//
// Suspensão: users.banned_until (0 = livre; PERMANENT = sem fim) é conferido em CADA pedido (auth.js/loadSession)
// e no login. Ao suspender: sessões apagadas, conexões em tempo real fechadas (com o motivo, para a tela de suspensão),
// saída da chamada de voz. Suspensões temporárias expiram sozinhas (a comparação com "agora" basta).
//
// Contorno de banimento (proporcional, sem identificar ninguém):
//  - aparelho: cookie HttpOnly aleatório, guardado só como HMAC. Um aparelho usado por uma conta SUSPENSA não cria
//    contas novas enquanto a suspensão durar (pode ser um computador compartilhado: login em contas existentes continua);
//  - IP: só um SINAL (HMAC). Nunca bloqueia ninguém sozinho: gera um alerta para um administrador revisar;
//  - limite de contas novas por aparelho (além do limite por IP que já existia);
//  - eventos de segurança registrados para revisão no painel (sem IP e sem identificador do aparelho em claro).
import crypto from 'node:crypto';
import { config } from './config.js';
import { get, all, run, tx } from './db.js';
import { fail, RateLimiter, parseCookies } from './http.js';
import { isAdmin, isOwner, PERMANENT, DAY } from './plus.js';

// ------------------------------------------------------------------ chave dos sinais (HMAC)
let secretP = null;
/** Chave secreta do servidor para os HMAC dos sinais: SIGNAL_SECRET ou gerada uma vez e guardada no banco. */
function signalSecret() {
  secretP ||= (async () => {
    if (process.env.SIGNAL_SECRET && process.env.SIGNAL_SECRET.length >= 16) return process.env.SIGNAL_SECRET;
    const row = await get("SELECT value FROM app_meta WHERE key = 'signal_secret'");
    if (row) return row.value;
    const fresh = crypto.randomBytes(32).toString('base64url');
    await run("INSERT INTO app_meta (key, value) VALUES ('signal_secret', ?) ON CONFLICT (key) DO NOTHING", fresh);
    return (await get("SELECT value FROM app_meta WHERE key = 'signal_secret'")).value;
  })();
  return secretP;
}
async function hmac(kind, value) {
  return crypto.createHmac('sha256', await signalSecret()).update(kind + ':' + value).digest('base64url');
}

// ------------------------------------------------------------------ aparelho (cookie HttpOnly)
export const DEVICE_COOKIE = config.secureCookies ? '__Host-papo_aparelho' : 'papo_aparelho';
const DEVICE_RE = /^[A-Za-z0-9_-]{43}$/;

/** Acrescenta um Set-Cookie sem apagar os que já foram definidos na resposta (ex.: o da sessão). */
function appendCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, cookie) : cookie);
}

/** Identificador deste aparelho (cria o cookie se não houver). Devolve o HMAC, nunca o valor em claro. */
export async function deviceHash(req, res) {
  let v = parseCookies(req.headers.cookie)[DEVICE_COOKIE];
  if (!v || !DEVICE_RE.test(v)) {
    v = crypto.randomBytes(32).toString('base64url');
    const parts = [`${DEVICE_COOKIE}=${v}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${2 * 365 * 86400}`];
    if (config.secureCookies) parts.push('Secure');
    if (res) appendCookie(res, parts.join('; '));
  }
  return hmac('aparelho', v);
}

/** Liga a conta a este aparelho e a este IP (só HMAC), para comparar em cadastros futuros. */
export async function recordSignals(userId, req, res, ip) {
  const t = Date.now();
  const dev = await deviceHash(req, res);
  const iph = await hmac('ip', ip);
  await run(`INSERT INTO device_links (device_hash, user_id, first_seen, last_seen) VALUES (?,?,?,?)
             ON CONFLICT (device_hash, user_id) DO UPDATE SET last_seen = excluded.last_seen`, dev, userId, t, t);
  await run(`INSERT INTO ip_signals (ip_hash, user_id, last_seen) VALUES (?,?,?)
             ON CONFLICT (ip_hash, user_id) DO UPDATE SET last_seen = excluded.last_seen`, iph, userId, t);
  return { dev, iph };
}

// Contas novas por aparelho: só cadastros que deram certo contam (nome já em uso etc. não gastam a cota).
const perDevice = new RateLimiter(Math.max(1, config.registerPerDevice), 24 * 3600_000);
const deviceFull = (dev) => (perDevice.hits.get(dev) || []).filter((x) => x > Date.now() - perDevice.windowMs).length >= perDevice.limit;
export const countRegistration = (dev) => perDevice.check(dev);
export const resetDeviceLimit = () => perDevice.hits.clear();

/**
 * Antes de criar uma conta: confere os sinais deste aparelho/IP.
 * Bloqueia SÓ se este aparelho foi usado por uma conta com suspensão ativa (ou passou do limite de contas novas).
 * Devolve { dev, iph, ipMatch } — ipMatch (conta suspensa no mesmo IP) vira um alerta depois do cadastro.
 */
export async function checkRegistration(req, res, ip) {
  const t = Date.now();
  const dev = await deviceHash(req, res);
  const iph = await hmac('ip', ip);
  const bannedHere = await get(
    'SELECT u.id FROM device_links d JOIN users u ON u.id = d.user_id WHERE d.device_hash = ? AND u.banned_until > ? LIMIT 1', dev, t);
  if (bannedHere) {
    await securityEvent('cadastro_bloqueado', { relatedUserId: bannedHere.id, detail: 'Tentativa de criar conta num aparelho usado por uma conta suspensa.' });
    fail(403, 'Não é possível criar uma conta neste aparelho no momento. Se você acha que isso é um engano, fale com o suporte do Papo.');
  }
  if (deviceFull(dev)) {
    await securityEvent('cadastros_em_excesso', { detail: `Mais de ${config.registerPerDevice} contas novas no mesmo aparelho em 24 horas.` });
    fail(429, 'Muitas contas criadas neste aparelho. Tente de novo amanhã.');
  }
  const ipMatch = await get(
    'SELECT u.id FROM ip_signals s JOIN users u ON u.id = s.user_id WHERE s.ip_hash = ? AND u.banned_until > ? AND s.last_seen > ? LIMIT 1',
    iph, t, t - 30 * DAY);
  return { dev, iph, ipMatch: ipMatch?.id || null };
}

// ------------------------------------------------------------------ eventos de segurança
const recent = new Map(); // evita repetir o mesmo alerta em sequência (ex.: várias tentativas de login)
export async function securityEvent(kind, { userId = null, relatedUserId = null, detail = '' } = {}) {
  const key = `${kind}|${userId}|${relatedUserId}`;
  const t = Date.now();
  if (t - (recent.get(key) || 0) < 3600_000) return;
  recent.set(key, t);
  if (recent.size > 5000) recent.clear();
  await run('INSERT INTO security_events (kind, user_id, related_user_id, detail, created_at) VALUES (?,?,?,?,?)',
    kind, userId, relatedUserId, String(detail).slice(0, 300), t);
}
export const clearSecurityDedupe = () => recent.clear();

// ------------------------------------------------------------------ histórico administrativo
const label = (u) => (u ? `@${u.username}` : '—');
export async function adminLog(actor, action, target, { reason = null, detail = '', result = 'ok', caseId = null } = {}) {
  await run(
    `INSERT INTO admin_actions (admin_id, admin_label, action, target_id, target_label, reason, detail, result, case_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    actor?.id ?? null, actor ? label(actor) : 'sistema', action, target?.id ?? null, target ? label(target) : null,
    reason ? String(reason).slice(0, 500) : null, typeof detail === 'string' ? detail : JSON.stringify(detail), result, caseId, Date.now(),
  );
}

// ------------------------------------------------------------------ hierarquia
/**
 * Confere se `actor` pode fazer `action` em `target`. Registra a tentativa negada e responde 403.
 *  - a conta do proprietário só pode ser alterada por ele mesmo;
 *  - suspender/excluir/mudar o cargo de outro administrador: só o proprietário;
 *  - ninguém se suspende ou se exclui pelo painel.
 */
export async function assertCanModerate(actor, target, action) {
  let why = null;
  const self = actor.id === target.id;
  if (isOwner(target) && !self) why = 'A conta do proprietário é protegida: outros administradores não podem alterá-la.';
  else if (self && ['ban', 'delete', 'admin'].includes(action)) why = 'Você não pode fazer isso com a sua própria conta pelo painel.';
  else if (isAdmin(target) && !isOwner(actor) && ['ban', 'delete', 'admin'].includes(action)) why = 'Só o proprietário pode suspender, excluir ou mudar o cargo de outro administrador.';
  else if (action === 'admin' && !isOwner(actor)) why = 'Só o proprietário pode nomear ou remover administradores.';
  if (why) {
    await adminLog(actor, action, target, { result: 'negado', detail: why });
    fail(403, why);
  }
}

// ------------------------------------------------------------------ suspensão
export const isBanned = (u, now = Date.now()) => Number(u?.banned_until) > now;

/** O que a tela de suspensão mostra (motivo, quando, até quando). null se a conta não está suspensa. */
export async function banInfo(user, now = Date.now()) {
  if (!isBanned(user, now)) return null;
  const b = await get('SELECT * FROM account_bans WHERE user_id = ? AND lifted_at IS NULL ORDER BY id DESC LIMIT 1', user.id);
  const until = Number(user.banned_until);
  const permanent = until >= PERMANENT;
  return {
    reason: b?.reason || 'Violação das regras do Papo.',
    createdAt: b ? Number(b.created_at) : null,
    days: b?.days ?? null,
    permanent,
    until: permanent ? null : until,
  };
}

/** Valida a duração: { days: 1..36500 } ou { permanent: true }. */
export function banDuration(b) {
  if (b?.permanent === true) return { days: null, permanent: true };
  const d = b?.days;
  if (!Number.isInteger(d) || d < 1 || d > 36500) fail(400, 'Escolha a duração: 1, 7 ou 30 dias, um número de dias (1 a 36500) ou permanente.');
  return { days: d, permanent: false };
}
/** Motivo obrigatório (banimento, exclusão): 3 a 500 caracteres, sem caracteres de controle. */
export function requiredReason(r, what = 'do banimento') {
  const s = typeof r === 'string' ? r.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  if (s.length < 3) fail(400, `Informe o motivo ${what} (obrigatório, pelo menos 3 letras).`);
  if (s.length > 500) fail(400, 'Motivo longo demais (máximo de 500 caracteres).');
  return s;
}
export const banReason = (r) => requiredReason(r, 'do banimento');

/** Aplica (ou substitui) a suspensão. Devolve a linha nova de account_bans. */
export async function applyBan({ target, actor, days, permanent, reason }) {
  const t = Date.now();
  const until = permanent ? PERMANENT : t + days * DAY;
  return tx(async () => {
    // Uma suspensão nova substitui a anterior ainda ativa (fica registrado como retirada por ela).
    await run('UPDATE account_bans SET lifted_at = ?, lifted_by = ?, lift_reason = ? WHERE user_id = ? AND lifted_at IS NULL AND until > ?',
      t, actor?.id ?? null, 'Substituída por uma nova suspensão.', target.id, t);
    const row = await get(
      'INSERT INTO account_bans (user_id, reason, days, created_at, until, banned_by) VALUES (?,?,?,?,?,?) RETURNING *',
      target.id, reason, permanent ? null : days, t, until, actor?.id ?? null);
    await run('UPDATE users SET banned_until = ? WHERE id = ?', until, target.id);
    await run('DELETE FROM sessions WHERE user_id = ?', target.id); // revoga todas as sessões (cookies deixam de valer)
    await run('DELETE FROM email_tokens WHERE user_id = ?', target.id); // links de recuperação/confirmação pendentes
    await run('DELETE FROM push_subscriptions WHERE user_id = ?', target.id); // sem notificações (e prévias de mensagens) enquanto banida
    return row;
  });
}

/** Retira a suspensão ativa (se houver). Devolve true se havia algo para retirar. */
export async function liftBan({ target, actor, reason = null }) {
  const t = Date.now();
  return tx(async () => {
    const u = await get('SELECT banned_until FROM users WHERE id = ? FOR UPDATE', target.id);
    if (!u || Number(u.banned_until) <= t) return false;
    await run('UPDATE account_bans SET lifted_at = ?, lifted_by = ?, lift_reason = ? WHERE user_id = ? AND lifted_at IS NULL',
      t, actor?.id ?? null, reason ? String(reason).slice(0, 500) : null, target.id);
    await run('UPDATE users SET banned_until = 0 WHERE id = ?', target.id);
    return true;
  });
}

/** Histórico de suspensões de uma conta (para o painel). */
export async function banHistory(userId, now = Date.now()) {
  const rows = await all(
    `SELECT b.*, a.username AS by_username, l.username AS lifted_by_username FROM account_bans b
     LEFT JOIN users a ON a.id = b.banned_by LEFT JOIN users l ON l.id = b.lifted_by WHERE b.user_id = ? ORDER BY b.id DESC LIMIT 50`, userId);
  return rows.map((b) => ({
    id: b.id, reason: b.reason, days: b.days, permanent: b.days == null, createdAt: Number(b.created_at),
    until: Number(b.until) >= PERMANENT ? null : Number(b.until), by: b.by_username || null,
    liftedAt: b.lifted_at ? Number(b.lifted_at) : null, liftedBy: b.lifted_by_username || null, liftReason: b.lift_reason || null,
    status: b.lifted_at ? 'retirada' : Number(b.until) > now ? 'ativa' : 'expirada',
  }));
}
