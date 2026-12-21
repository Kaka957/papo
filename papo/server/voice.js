// Salas de voz (em memória). O servidor só faz a SINALIZAÇÃO do WebRTC:
// áudio e vídeo vão direto entre os navegadores (ou pelo servidor TURN, se configurado).
import crypto from 'node:crypto';
import { config } from './config.js';
import { emitToUsers, emitToConn, onConnClose } from './realtime.js';
import { channelAudience } from './model.js';

const rooms = new Map();    // channelId -> { channel, users: Map(userId -> state) }
const userRoom = new Map(); // userId -> channelId

function publicState(s) {
  return {
    userId: s.userId, channelId: s.channelId, muted: s.muted, deafened: s.deafened,
    video: s.video, screen: s.screen, camStream: s.camStream, screenStream: s.screenStream, joinedAt: s.joinedAt,
  };
}

// A lista de quem recebe vem do banco (assíncrona). Uma fila por canal mantém a ORDEM dos avisos
// (entrou → mutou → saiu) mesmo que as consultas terminem fora de ordem.
const chains = new Map();
function broadcast(room, userId, state) {
  const ch = room.channel;
  const payload = { channelId: ch.id, serverId: ch.server_id || null, userId, state: state ? publicState(state) : null };
  const prev = chains.get(ch.id) || Promise.resolve();
  const next = prev
    .then(async () => emitToUsers(await channelAudience(ch), 'voice_state', payload))
    .catch((e) => console.error('[voz]', e.message));
  chains.set(ch.id, next);
  next.then(() => { if (chains.get(ch.id) === next) chains.delete(ch.id); });
}

export function roomOf(userId) { return userRoom.get(userId) ?? null; }
export function stateOf(userId) {
  const cid = userRoom.get(userId);
  return cid ? rooms.get(cid)?.users.get(userId) || null : null;
}
export function roomUsers(channelId) {
  const r = rooms.get(channelId);
  return r ? [...r.users.values()].map(publicState) : [];
}
export function roomSize(channelId) { return rooms.get(channelId)?.users.size || 0; }

/** Estados de voz de vários canais (para o carregamento inicial). */
export function statesForChannels(channelIds) {
  const out = {};
  for (const id of channelIds) {
    const r = rooms.get(id);
    if (r && r.users.size) out[id] = [...r.users.values()].map(publicState);
  }
  return out;
}

export function join(channel, userId, connId, opts = {}) {
  const prev = userRoom.get(userId);
  const rtcSession = typeof opts.rtcSession === 'string' && /^[\w-]{8,64}$/.test(opts.rtcSession) ? opts.rtcSession : null;
  if (prev === channel.id) {
    const room = rooms.get(prev);
    const s = room.users.get(userId);
    const oldConn = s.connId;
    s.connId = connId; // reconectou (nova conexão de tempo real)
    // Mesma página (só o tempo real caiu): as conexões WebRTC continuam vivas e nada muda para os outros.
    // Página NOVA (recarregou, outro aparelho): as conexões antigas morreram com ela. Os outros precisam fechá-las,
    // senão tentariam renegociar a conexão velha com a página nova (certificado DTLS diferente) e a chamada travava.
    if (rtcSession && s.rtcSession && rtcSession !== s.rtcSession) {
      // A página/aparelho anterior, se ainda estiver aberta, deixa a chamada (só um lugar por vez).
      if (oldConn !== connId) emitToConn(oldConn, 'voice_kicked', { channelId: prev, reason: 'elsewhere' });
      for (const o of room.users.values()) if (o.userId !== userId) emitToConn(o.connId, 'rtc_leave', { userId, channelId: prev, reset: true });
      s.muted = !!opts.muted;
      s.deafened = !!opts.deafened;
      s.video = false; s.screen = false; s.camStream = null; s.screenStream = null;
      broadcast(room, userId, s);
    }
    if (rtcSession) s.rtcSession = rtcSession;
    return { rejoined: true, participants: roomUsers(channel.id), state: publicState(s) };
  }
  let room = rooms.get(channel.id);
  const limitN = channel.type === 'dm' ? 2 : (channel.user_limit > 0 ? channel.user_limit : config.maxVoicePerRoom);
  if (room && room.users.size >= limitN && !opts.bypassLimit) return { full: true };
  if (prev != null) {
    // Estava em outra sala por OUTRA conexão (outra aba/aparelho): ela é avisada para encerrar a chamada lá.
    const old = rooms.get(prev)?.users.get(userId);
    if (old && old.connId !== connId) emitToConn(old.connId, 'voice_kicked', { channelId: prev, reason: 'elsewhere' });
    leave(userId);
  }
  if (!room) {
    room = { channel: { id: channel.id, type: channel.type, server_id: channel.server_id, user_limit: channel.user_limit || 0, screen_user_limit: channel.screen_user_limit || 2 }, users: new Map() };
    rooms.set(channel.id, room);
  }
  const state = {
    userId, channelId: channel.id, connId, rtcSession,
    muted: !!opts.muted, deafened: !!opts.deafened, video: false, screen: false,
    camStream: null, screenStream: null, joinedAt: Date.now(),
  };
  room.users.set(userId, state);
  userRoom.set(userId, channel.id);
  broadcast(room, userId, state);
  return { participants: roomUsers(channel.id), state: publicState(state) };
}

export function leave(userId) {
  const cid = userRoom.get(userId);
  if (cid == null) return null;
  userRoom.delete(userId);
  const room = rooms.get(cid);
  if (!room) return null;
  room.users.delete(userId);
  // Avisa os outros da sala para fecharem a conexão com quem saiu.
  for (const s of room.users.values()) emitToConn(s.connId, 'rtc_leave', { userId, channelId: cid });
  broadcast(room, userId, null);
  if (!room.users.size) rooms.delete(cid);
  return { channelId: cid, channel: room.channel, remaining: room.users.size };
}

export function update(userId, patch) {
  const s = stateOf(userId);
  if (!s) return null;
  const streamId = (v) => (typeof v === 'string' && /^[\w{}-]{1,64}$/.test(v) ? v : null);
  if ('muted' in patch) s.muted = !!patch.muted;
  if ('deafened' in patch) s.deafened = !!patch.deafened;
  if ('video' in patch) s.video = !!patch.video;
  if ('screen' in patch) s.screen = !!patch.screen;
  if ('camStream' in patch) s.camStream = streamId(patch.camStream);
  if ('screenStream' in patch) s.screenStream = streamId(patch.screenStream);
  broadcast(rooms.get(s.channelId), userId, s);
  return publicState(s);
}

/** Repassa uma mensagem de sinalização (oferta/resposta/ICE) para outro participante da MESMA sala. */
export function relaySignal(fromUserId, toUserId, data) {
  const cid = userRoom.get(fromUserId);
  if (cid == null || userRoom.get(toUserId) !== cid) return false;
  const target = rooms.get(cid).users.get(toUserId);
  return emitToConn(target.connId, 'rtc_signal', { from: fromUserId, channelId: cid, data });
}

/** Tira da voz todos de um canal (canal apagado) ou um usuário de um servidor (expulso/banido). */
export function kickFromChannel(channelId) {
  const r = rooms.get(channelId);
  if (!r) return;
  for (const uid of [...r.users.keys()]) {
    const s = r.users.get(uid);
    emitToConn(s.connId, 'voice_kicked', { channelId });
    leave(uid);
  }
}
export function kickUserFromServer(userId, serverId) {
  const cid = userRoom.get(userId);
  if (cid == null) return;
  const r = rooms.get(cid);
  if (r && r.channel.server_id === serverId) {
    emitToConn(r.users.get(userId).connId, 'voice_kicked', { channelId: cid });
    leave(userId);
  }
}

// Fechou a aba/conexão que estava na voz → sai da sala.
onConnClose((conn) => {
  const s = stateOf(conn.userId);
  if (s && s.connId === conn.id) {
    // Pequena tolerância para recarregar a página sem "piscar" na lista.
    setTimeout(() => {
      const again = stateOf(conn.userId);
      if (again && again.connId === conn.id) leave(conn.userId);
    }, 4000).unref();
  }
});

/** Servidores ICE para o WebRTC. Com TURN_SECRET usa credenciais temporárias (padrão do coturn). */
export function iceServers(userId) {
  const list = [];
  if (config.stunUrls.length) list.push({ urls: config.stunUrls });
  if (config.turnUrls.length && config.turnSecret) {
    const username = `${Math.floor(Date.now() / 1000) + config.turnTtl}:${userId}`;
    const credential = crypto.createHmac('sha1', config.turnSecret).update(username).digest('base64');
    list.push({ urls: config.turnUrls, username, credential });
  } else if (config.turnUrls.length && config.turnUsername && config.turnPassword) {
    list.push({ urls: config.turnUrls, username: config.turnUsername, credential: config.turnPassword });
  }
  return list;
}
