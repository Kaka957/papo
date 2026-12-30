// Funções para avisar, em tempo real, as pessoas certas sobre cada mudança.
import { get, all, dbKind } from './db.js';
import { emitToUsers, onConnOpen, onConnClose, isOnline, onlineUserIds } from './realtime.js';
import { serverMemberIds, relatedUserIds, publicUser, selfUser, presenceFor, activityFor, loadServerParts, serializeServerWith } from './model.js';
import { clearActivity } from './activity.js';

export async function emitServer(serverId, t, d) {
  emitToUsers(await serverMemberIds(serverId), t, d);
}

/**
 * Estrutura do servidor mudou: cada membro recebe a SUA visão (só os canais que pode ver, com as configurações
 * completas de cada canal e as próprias permissões). Antes todos recebiam a mesma lista — canais privados
 * apareciam para quem não devia e os canais perdiam limite de pessoas, qualidade de áudio/tela e sobrescritas.
 */
export async function broadcastServerUpdate(serverId) {
  const s = await get('SELECT * FROM servers WHERE id = ?', serverId);
  if (!s) return;
  const parts = await loadServerParts(serverId);
  for (const m of await all('SELECT * FROM members WHERE server_id = ?', serverId)) {
    emitToUsers([m.user_id], 'server_update', serializeServerWith(s, m, parts));
  }
}

/** Manda a uma pessoa a visão atual do servidor (ex.: o cargo dela mudou e, com ele, os canais que ela vê). */
export async function sendServerView(serverId, userId) {
  const s = await get('SELECT * FROM servers WHERE id = ?', serverId);
  const m = s && await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
  if (!m) return;
  emitToUsers([userId], 'server_update', serializeServerWith(s, m, await loadServerParts(serverId)));
}

export async function broadcastUser(userId) {
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  if (!u) return;
  const others = (await relatedUserIds(userId)).filter((id) => id !== userId);
  emitToUsers(others, 'user_update', publicUser(u, 0));
  emitToUsers([userId], 'me_update', selfUser(u));
}

export async function broadcastPresence(userId) {
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  if (!u) return;
  const others = (await relatedUserIds(userId)).filter((id) => id !== userId);
  // A atividade vai junto: ao ficar invisível/offline ela some para os outros; ao voltar, reaparece.
  emitToUsers(others, 'presence', { userId, presence: presenceFor(u, 0), activity: activityFor(u, 0) });
  emitToUsers([userId], 'presence', { userId, presence: presenceFor(u, userId), activity: activityFor(u, userId) });
}

/** A atividade (Rich Presence) mudou: avisa quem pode vê-la (mesmo público da presença) e a própria pessoa. */
export async function broadcastActivity(userId) {
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  if (!u) return;
  const others = (await relatedUserIds(userId)).filter((id) => id !== userId);
  emitToUsers(others, 'activity', { userId, activity: activityFor(u, 0) });
  emitToUsers([userId], 'activity', { userId, activity: activityFor(u, userId) });
}

// Papo Plus concedido/revogado pelo script de administração, ou expirado: avisa quem está online.
const lastPlus = new Map();
setInterval(async () => {
  try {
    const t = Date.now();
    const ids = onlineUserIds();
    if (!ids.length) return;
    for (const row of await all(`SELECT id, plus_until FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)) {
      const plus = row.plus_until > t;
      if (lastPlus.has(row.id) && lastPlus.get(row.id) !== plus) await broadcastUser(row.id);
      lastPlus.set(row.id, plus);
    }
    for (const id of lastPlus.keys()) if (!ids.includes(id)) lastPlus.delete(id);
  } catch (e) { console.error('[plus]', e.message); }
}, 15_000).unref();

// Online quando abre a primeira conexão; offline alguns segundos após fechar a última.
onConnOpen((conn, wasOnline) => {
  if (!wasOnline) broadcastPresence(conn.userId).catch((e) => console.error('[presença]', e.message));
});
onConnClose((conn) => {
  // A atividade pertence à conexão que a definiu: fechou o app/aba, ela some na hora.
  if (clearActivity(conn.userId, conn.id) && dbKind !== 'none') {
    broadcastActivity(conn.userId).catch((e) => { if (dbKind !== 'none') console.error('[atividade]', e.message); });
  }
  setTimeout(() => {
    // Se o servidor já está desligando (banco fechado), não há mais ninguém para avisar.
    if (dbKind === 'none') return;
    if (!isOnline(conn.userId)) broadcastPresence(conn.userId).catch((e) => { if (dbKind !== 'none') console.error('[presença]', e.message); });
  }, 3000).unref();
});
