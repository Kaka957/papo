// Recebe os eventos em tempo real (SSE) e atualiza o estado/telas.
import { S, emit, putUser, findChannel, nameOf } from './state.js';
import { setConnId } from './api.js';
import { toast } from './ui.js';
import { rememberSuspension } from './auth.js';
import { sounds } from './sounds.js';
import { plainText } from './markdown.js';
import * as chat from './chat.js';
import * as voice from './voice.js';
import * as friends from './friends.js';
import * as notif from './notifications.js';
import * as activity from './activity.js';
import * as appearance from './appearance.js';

let es = null;
let ready = false;
let first = true;
const buffer = [];
let onReconnect = () => {};
let offlineTimer = null;

export function connect({ reconnect }) {
  onReconnect = reconnect;
  es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.t === 'hello') return hello(msg.d);
    if (msg.t === 'session_end') return endSession(msg.d || {}); // vale mesmo antes de o app terminar de carregar
    if (!ready) buffer.push(msg); else dispatch(msg);
  };
  es.onopen = () => { clearTimeout(offlineTimer); document.body.classList.remove('offline'); };
  es.onerror = () => {
    clearTimeout(offlineTimer);
    offlineTimer = setTimeout(() => document.body.classList.add('offline'), 2500);
    if (es.readyState === EventSource.CLOSED) {
      // O servidor recusou (ex.: sessão expirada). Confere e tenta de novo.
      fetch('/api/me', { credentials: 'same-origin' }).then((r) => {
        if (r.status === 401) location.href = '/entrar';
        else setTimeout(() => connect({ reconnect: onReconnect }), 3000);
      }).catch(() => setTimeout(() => connect({ reconnect: onReconnect }), 3000));
    }
  };
}

/**
 * O servidor encerrou a sessão: saiu em outro lugar, conta suspensa ou conta excluída.
 * Suspensa: a tela "Sua conta foi suspensa" aparece logo em seguida, com os dados enviados pelo servidor.
 */
function endSession(d) {
  try { es?.close(); } catch { /* já fechada */ }
  if (d.reason === 'suspended' && d.ban) rememberSuspension(d.ban);
  location.href = d.reason === 'deleted' ? '/entrar?conta=excluida' : '/entrar';
}

export function markReady() {
  ready = true;
  for (const m of buffer.splice(0)) dispatch(m);
}

async function hello({ connId }) {
  setConnId(connId);
  if (first) { first = false; emit('rt-connected'); return; }
  // Reconectou: recarrega o estado para não perder nada que aconteceu offline.
  ready = false;
  try { await onReconnect(); } finally { markReady(); }
  voice.rejoinAfterReconnect();
  emit('rt-connected'); // conexão nova: a atividade (Rich Presence) deste aparelho é enviada de novo
}

function isDm(channelId) { return S.dms.has(channelId); }

function notify(m) {
  if (!m.author || m.author.id === S.me.id || m.type !== 0) return;
  if (S.me.presenceSetting === 'dnd') return;
  const mode = notif.getMode();
  if (mode === 'off') return;
  const dm = isDm(m.channelId);
  const mentioned = m.mentions?.includes(S.me.id);
  if (mode === 'mentions' && !dm && !mentioned) return;
  const away = document.hidden || !document.hasFocus(); // só avisa pelo sistema quando você não está com o Papo na frente
  if (localStorage.getItem('papo.sounds') !== '0' && (dm || mentioned || away)) sounds.mention();
  // Se este aparelho recebe push do servidor, o aviso do sistema já vem de lá (evita aviso repetido).
  if (!away || notif.hasPush()) return;
  const f = findChannel(m.channelId);
  const title = dm ? m.author.displayName : `${nameOf(m.author.id, f?.server?.id)} (#${f?.channel.name} · ${f?.server?.name})`;
  const body = plainText(m.content, f?.server?.id).slice(0, 180) || (m.attachments?.length ? 'Enviou um anexo' : 'Nova mensagem');
  notif.show(title, { body, tag: 'msg-' + m.channelId, data: { channelId: m.channelId, messageId: m.id, url: dm ? `/app/@me/${m.channelId}` : `/app/${f?.server?.id}/${m.channelId}` } },
    () => chat.jumpTo(m.channelId, m.id));
}

function dispatch({ t, d }) {
  switch (t) {
    case 'message_create': {
      chat.stopTyping(d.channelId, d.author?.id);
      const dm = S.dms.get(d.channelId);
      if (dm) dm.lastMessageId = Math.max(dm.lastMessageId || 0, d.id);
      const visible = chat.receiveMessage(d) && !document.hidden && document.hasFocus();
      S.lastMessageIds.set(d.channelId, Math.max(S.lastMessageIds.get(d.channelId) || 0, d.id));
      if (d.author?.id === S.me.id) {
        S.readStates.set(d.channelId, { lastReadId: d.id, mentions: 0 });
      } else if (!visible) {
        const rs = S.readStates.get(d.channelId) || { lastReadId: 0, mentions: 0 };
        if (d.type === 0 && (isDm(d.channelId) || d.mentions?.includes(S.me.id))) rs.mentions = (rs.mentions || 0) + 1;
        S.readStates.set(d.channelId, rs);
        notify(d);
      }
      emit('unread');
      break;
    }
    case 'message_update': chat.updateMessage(d); break;
    case 'message_delete': chat.removeMessage(d); break;
    case 'reaction_add': chat.reactionEvent(d, true); break;
    case 'reaction_remove': chat.reactionEvent(d, false); break;
    case 'typing': if (d.userId !== S.me.id) chat.typingEvent(d); break;
    case 'read_state': {
      const rs = S.readStates.get(d.channelId) || {};
      S.readStates.set(d.channelId, { lastReadId: Math.max(rs.lastReadId || 0, d.lastReadId), mentions: 0 });
      emit('unread');
      break;
    }
    case 'presence': {
      // A atividade vem junto: some quando a pessoa fica invisível/offline e volta quando ela reaparece.
      if (d.userId === S.me.id) {
        S.me.presence = d.presence;
        if ('activity' in d) S.me.activity = d.activity;
        emit('me');
        break;
      }
      const u = S.users.get(d.userId);
      if (u) { u.presence = d.presence; if ('activity' in d) u.activity = d.activity; }
      emit('people');
      break;
    }
    case 'activity': activity.onActivityEvent(d); break;
    case 'friend_update': friends.onFriendUpdate(d); break;
    case 'block_update': friends.onBlockUpdate(d); break;
    case 'user_update': {
      const prev = S.users.get(d.id);
      const presence = prev?.presence;
      putUser(d);
      if (presence && d.presence === 'offline' && prev) prev.presence = presence === 'offline' ? 'offline' : d.presence;
      for (const dm of S.dms.values()) if (dm.recipient?.id === d.id) dm.recipient = S.users.get(d.id);
      emit('people');
      chat.rerenderVisible();
      break;
    }
    case 'me_update': {
      const plusChanged = d.plus !== S.me.plus;
      S.me = { ...S.me, ...d };
      putUser(S.me);
      appearance.onAccountSettings(); // tema, escala… mudados em outro aparelho
      activity.onAccountSettings();
      if (plusChanged) {
        // Limites (mensagem, upload, qualidade de tela) mudam com o Papo Plus.
        import('./api.js').then(({ GET }) => GET('/api/me')).then((r) => { S.limits = r.limits; emit('me'); }).catch(() => {});
        toast(d.plus ? 'Seu Papo Plus foi ativado!' : 'Seu Papo Plus terminou.');
      }
      emit('me');
      chat.rerenderVisible();
      break;
    }
    case 'user_delete': {
      for (const dm of S.dms.values()) if (dm.recipient?.id === d.userId) dm.recipient = null;
      for (const m of S.members.values()) m.delete(d.userId);
      emit('people');
      break;
    }
    case 'server_create': {
      if (!S.servers.has(d.id)) { S.servers.set(d.id, d); emit('servers'); }
      break;
    }
    case 'server_update': {
      const s = S.servers.get(d.id);
      if (!s) break;
      Object.assign(s, d);
      const cur = S.current;
      if (cur.serverId === s.id && cur.channelId && !s.channels.some((c) => c.id === cur.channelId)) {
        import('./nav.js').then(({ go }) => go(s.id, null, { replace: true }));
      }
      emit('servers');
      emit('server-structure', s.id);
      break;
    }
    case 'server_delete': {
      const s = S.servers.get(d.serverId);
      if (!s) break;
      S.servers.delete(d.serverId);
      S.members.delete(d.serverId);
      for (const c of s.channels) { S.messages.delete(c.id); S.readStates.delete(c.id); }
      const msg = { kick: `Você foi expulso de ${s.name}.`, ban: `Você foi banido de ${s.name}.`, deleted: `O servidor ${s.name} foi excluído.`, left: `Você saiu de ${s.name}.` }[d.reason];
      if (msg) toast(msg, d.reason === 'left' ? 'info' : 'error');
      if (voice.currentRoom() && s.channels.some((c) => c.id === voice.currentRoom())) voice.leave(true);
      if (S.current.serverId === d.serverId) import('./nav.js').then(({ go }) => go(null, null, { replace: true }));
      emit('servers');
      break;
    }
    case 'member_add':
    case 'member_update': {
      putUser(d.user);
      const map = S.members.get(d.serverId);
      if (map) map.set(d.userId, { userId: d.userId, role: d.role, nickname: d.nickname, joinedAt: d.joinedAt, user: d.user });
      if (d.userId === S.me.id) {
        const s = S.servers.get(d.serverId);
        if (s) { s.myRole = d.role; s.myNickname = d.nickname; }
        emit('servers');
      }
      emit('people');
      if (t === 'member_update') chat.rerenderVisible();
      break;
    }
    case 'member_remove': {
      S.members.get(d.serverId)?.delete(d.userId);
      const s = S.servers.get(d.serverId);
      if (s) s.memberCount = Math.max(0, (s.memberCount || 1) - 1);
      emit('people');
      break;
    }
    case 'dm_create': {
      if (d.recipient) putUser(d.recipient);
      if (!S.dms.has(d.id)) S.dms.set(d.id, d);
      emit('unread');
      break;
    }
    case 'voice_state': voice.onVoiceState(d); emit('voice'); break;
    case 'rtc_signal': voice.onSignal(d); break;
    case 'rtc_leave': voice.onPeerLeft(d); break;
    case 'voice_kicked': voice.onVoiceKicked(d); break;
    case 'call_ring': if (d.from) putUser(d.from); voice.onCallRing(d); break;
    case 'call_cancel': voice.onCallCancel(d); break;
    case 'call_declined': voice.onCallDeclined(d); break;
    default: break;
  }
}
