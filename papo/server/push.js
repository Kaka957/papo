// Notificações push (Web Push, RFC 8030/8291/8292): avisam celulares, Mac e navegadores mesmo com o Papo fechado.
// Funciona em Chrome/Edge/Firefox (Windows, Android, macOS, Linux) e no Safari (macOS 13+, iPhone/iPad 16.4+ com o
// Papo "Adicionado à Tela de Início"). Exige HTTPS (ou localhost).
// As chaves VAPID identificam este servidor perante os serviços de push. Ficam em VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY
// ou, se não definidas, são geradas uma vez e guardadas em DATA_DIR/vapid.json.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { all, run } from './db.js';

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
      `SELECT s.*, u.presence FROM push_subscriptions s JOIN users u ON u.id = s.user_id
       WHERE s.user_id IN (${marks}) AND u.presence <> 'dnd'
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = s.user_id AND b.blocked_id = ?)`,
      ...ids, author.id,
    );
    if (!subs.length) return;
    const isDm = channel.type === 'dm';
    const mentioned = new Set(msg.mentions || []);
    const body = clean(msg.content).slice(0, 140) || (msg.attachments?.length ? 'Enviou um anexo' : 'Nova mensagem');
    const title = isDm ? author.displayName : `${author.displayName} (#${channel.name} · ${serverName})`;
    const url = isDm ? `/app/@me/${channel.id}` : `/app/${channel.server_id}/${channel.id}`;
    const payload = JSON.stringify({ title, body, tag: 'msg-' + channel.id, url, channelId: channel.id, messageId: msg.id });
    await Promise.all(subs.map(async (s) => {
      if (s.mode === 'mentions' && !isDm && !mentioned.has(s.user_id)) return;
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
    try { await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60, urgency: 'high' }); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await run('DELETE FROM push_subscriptions WHERE id = ?', s.id).catch(() => {}); }
  }
  return sent;
}
