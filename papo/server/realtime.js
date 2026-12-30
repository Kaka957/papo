// Tempo real com Server-Sent Events (SSE): o navegador abre /api/events e recebe eventos JSON.
import crypto from 'node:crypto';

const byUser = new Map(); // userId -> Map(connId -> conn)
const byId = new Map();   // connId -> conn
const MAX_CONNS_PER_USER = 12;
const hooks = { open: [], close: [] };

export const onConnOpen = (fn) => hooks.open.push(fn);
export const onConnClose = (fn) => hooks.close.push(fn);

export function isOnline(userId) {
  const m = byUser.get(userId);
  return !!m && m.size > 0;
}
export const getConn = (connId) => byId.get(connId) || null;
export const onlineUserIds = () => [...byUser.keys()];
export const connCount = () => byId.size;

/** sessionHash: a sessão que abriu o fluxo (para encerrar só as conexões de uma sessão revogada). */
export function openStream(req, res, userId, sessionHash = null) {
  const conns = byUser.get(userId);
  if (conns && conns.size >= MAX_CONNS_PER_USER) {
    // Fecha a conexão mais antiga para não acumular abas esquecidas.
    const oldest = conns.values().next().value;
    oldest.res.end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  req.socket.setKeepAlive(true);
  req.socket.setNoDelay(true);
  const conn = { id: crypto.randomBytes(12).toString('base64url'), userId, sessionHash, res, openedAt: Date.now() };
  if (!byUser.has(userId)) byUser.set(userId, new Map());
  const wasOnline = byUser.get(userId).size > 0;
  byUser.get(userId).set(conn.id, conn);
  byId.set(conn.id, conn);
  res.write('retry: 3000\n\n');
  write(conn, 'hello', { connId: conn.id });
  for (const fn of hooks.open) fn(conn, wasOnline);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    byId.delete(conn.id);
    const m = byUser.get(userId);
    if (m) {
      m.delete(conn.id);
      if (!m.size) byUser.delete(userId);
    }
    for (const fn of hooks.close) fn(conn);
  };
  req.on('close', close);
  res.on('close', close);
  res.on('error', close);
  return conn;
}

function write(conn, t, d) {
  try {
    conn.res.write(`data: ${JSON.stringify({ t, d })}\n\n`);
  } catch { /* conexão caindo */ }
}

export function emitToUsers(userIds, t, d, exceptConnId = null) {
  const payload = `data: ${JSON.stringify({ t, d })}\n\n`;
  for (const uid of new Set(userIds)) {
    const m = byUser.get(uid);
    if (!m) continue;
    for (const conn of m.values()) {
      if (conn.id === exceptConnId) continue;
      try { conn.res.write(payload); } catch { /* ignora */ }
    }
  }
}

export function emitToConn(connId, t, d) {
  const conn = byId.get(connId);
  if (conn) write(conn, t, d);
  return !!conn;
}

/** Encerra todas as conexões de um usuário (ex.: conta excluída, logout geral). */
/** Fecha todas as conexões da pessoa. data.reason: 'suspended' (com data.ban), 'deleted' ou nada (saiu de tudo). */
export function closeUser(userId, data = {}) {
  const m = byUser.get(userId);
  if (!m) return;
  for (const conn of [...m.values()]) {
    write(conn, 'session_end', data);
    conn.res.end();
  }
}

/**
 * Fecha só as conexões abertas por certas sessões da pessoa (sessão encerrada em "Dispositivos e sessões" ou
 * senha alterada). `which(hash, conn)` diz se a conexão daquela sessão deve fechar. Retorna quantas fecharam.
 */
export function closeSessions(userId, which, data = { reason: 'revoked' }) {
  const m = byUser.get(userId);
  if (!m) return 0;
  let n = 0;
  for (const conn of [...m.values()]) {
    if (!which(conn.sessionHash, conn)) continue;
    write(conn, 'session_end', data);
    conn.res.end();
    n++;
  }
  return n;
}

// Comentário a cada 25 s mantém a conexão viva através de proxies.
setInterval(() => {
  for (const conn of byId.values()) {
    try { conn.res.write(': ping\n\n'); } catch { /* ignora */ }
  }
}, 25_000).unref();
