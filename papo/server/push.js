// Notificações push (Web Push, RFC 8030/8291/8292): avisam celulares, Mac e navegadores mesmo com o Papo fechado.
// Funciona em Chrome/Edge/Firefox (Windows, Android, macOS, Linux) e no Safari (macOS 13+, iPhone/iPad 16.4+ com o
// Papo "Adicionado à Tela de Início"). Exige HTTPS (ou localhost).
// As chaves VAPID identificam este servidor perante os serviços de push. Ficam em VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY
// ou, se não definidas, são geradas uma vez e guardadas em DATA_DIR/vapid.json.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { all, run } from './db.js';
import { notifyOf } from './settings.js';

let wp = null;      // módulo web-push
let ready = false;
let publicKey = '';

async function init() {
  if (ready) return ready;
  try {
    wp = (await import('web-push')).default;
    let keys = config.vapid.publicKey && config.vapid.privateKey ? { publicKey: config.vapid.publicKey, privateKey: config.vapid.privateKey } : null;
    if (!keys) {
      const f = path.join(config.dataDir, 'vapid.json');
      try { keys = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { keys = null; }
      if (!keys?.publicKey) {
        keys = wp.generateVAPIDKeys();
        fs.mkdirSync(config.dataDir, { recursive: true });
        fs.writeFileSync(f, JSON.stringify(keys), { mode: 0o600 });
        if (config.production) console.warn('[push] Chaves VAPID geradas em ' + f + '. Guarde-as em VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY para não perder as inscrições se o volume for recriado.');
      }
    }
    publicKey = keys.publicKey;
    const subject = config.vapid.subject || (config.publicUrl.startsWith('https://') ? config.publicUrl : '') || 'mailto:admin@papo.invalid';
    wp.setVapidDetails(subject, keys.publicKey, keys.privateKey);
    ready = true;
  } catch (e) {
    console.warn('[push] Notificações push desligadas:', e.message);
    ready = false;
  }
  return ready;
}

export async function pushPublicKey() { return (await init()) ? publicKey : ''; }

/**
 * Serviços de push dos navegadores: Google (Chrome, Opera, Samsung e outros Chromium), Mozilla (Firefox), Microsoft
 * (Edge no Windows) e Apple (Safari). Começando com ".": qualquer subdomínio.
 */
export const DEFAULT_PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com', 'web.push.apple.com', '.push.apple.com'];

/**
 * O endereço de uma inscrição só é aceito se for de um serviço de push conhecido (HTTPS, porta padrão, sem usuário e
 * senha na URL). Sem isto, qualquer conta podia cadastrar um endereço qualquer (ex.: um serviço interno da
 * hospedagem) e o servidor do Papo passava a enviar pedidos para lá a cada mensagem (SSRF).
 * `hosts` vazio = DEFAULT_PUSH_HOSTS; com PUSH_ALLOWED_HOSTS (testes, serviço próprio) a porta pode ser outra.
 */
export function pushEndpointAllowed(endpoint, hosts = config.pushHosts) {
  let u;
  try { u = new URL(String(endpoint)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const custom = hosts.length > 0;
  if (!custom && u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  return (custom ? hosts : DEFAULT_PUSH_HOSTS).some((h) => (h.startsWith('.') ? host.endsWith(h) && host.length > h.length : host === h));
}

const clean = (s) => String(s || '')
  .replace(/<@\d+>/g, '@alguém')
  .replace(/```[\s\S]*?```/g, '[código]')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Avisa por push as pessoas que receberam uma mensagem (menos quem enviou, quem bloqueou o autor ou está em "Não perturbe").
 * Nunca lança erro: falha de push não pode atrapalhar o envio da mensagem.
 */
export async function pushMessage({ channel, serverName, author, msg, audienceIds }) {
  try {
    if (!(await init())) return;
    const ids = audienceIds.filter((id) => id !== author.id);
    if (!ids.length) return;
    const marks = ids.map(() => '?').join(',');
    const subs = await all(
      `SELECT s.*, u.presence, u.settings FROM push_subscriptions s JOIN users u ON u.id = s.user_id
       WHERE s.user_id IN (${marks}) AND u.presence <> 'dnd'
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = s.user_id AND b.blocked_id = ?)`,
      ...ids, author.id,
    );
    if (!subs.length) return;
    const isDm = channel.type === 'dm';
    // Inscrições gravadas antes da checagem de endereço: as que não são de um serviço de push não recebem nada.
    for (let i = subs.length - 1; i >= 0; i--) if (!pushEndpointAllowed(subs[i].endpoint)) subs.splice(i, 1);
    const mentioned = new Set(msg.mentions || []);
    // Notificações por servidor (Configurações > Notificações): sobrepõem o modo do aparelho, menos o "Nenhuma".
    const levels = new Map(isDm ? [] : (await all(
      `SELECT user_id, level FROM notify_prefs WHERE server_id = ? AND user_id IN (${marks})`, channel.server_id, ...ids,
    )).map((r) => [Number(r.user_id), r.level]));
    const body = clean(msg.content).slice(0, 140) || (msg.attachments?.length ? 'Enviou um anexo' : 'Nova mensagem');
    const title = isDm ? author.displayName : `${author.displayName} (#${channel.name} · ${serverName})`;
    const url = isDm ? `/app/@me/${channel.id}` : `/app/${channel.server_id}/${channel.id}`;
    const payload = JSON.stringify({ title, body, tag: 'msg-' + channel.id, url, channelId: channel.id, messageId: msg.id });
    await Promise.all(subs.map(async (s) => {
      if (isDm) {
        if (!notifyOf(s.settings).dms) return; // mensagens diretas desligadas na conta
      } else {
        const level = levels.get(Number(s.user_id)) || (s.mode === 'mentions' ? 'mentions' : 'all');
        if (level === 'none' || (level === 'mentions' && !mentioned.has(s.user_id))) return;
      }
      try {
        await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high' });
      } catch (e) {
        // 404/410: o aparelho cancelou a inscrição. Removemos para não tentar de novo.
        if (e.statusCode === 404 || e.statusCode === 410) await run('DELETE FROM push_subscriptions WHERE id = ?', s.id).catch(() => {});
        else console.warn('[push] falha ao enviar:', e.statusCode || e.message);
      }
    }));
  } catch (e) { console.warn('[push]', e.message); }
}

export async function pushTest(userId) {
  if (!(await init())) return 0;
  const subs = await all('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
  let sent = 0;
  const payload = JSON.stringify({ title: 'Papo', body: 'Está funcionando! As notificações chegam neste aparelho.', tag: 'teste', url: '/app' });
  for (const s of subs) {
    if (!pushEndpointAllowed(s.endpoint)) continue;
    try { await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60, urgency: 'high' }); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await run('DELETE FROM push_subscriptions WHERE id = ?', s.id).catch(() => {}); }
  }
  return sent;
}
