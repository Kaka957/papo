// Estado central do aplicativo + um "barramento" simples de eventos.
import { reportError } from './errors.js';

export const P = { MANAGE_SERVER: 1, MANAGE_CHANNELS: 2, MANAGE_MESSAGES: 4, KICK: 8, BAN: 16, CREATE_INVITE: 32 };
export const ALL_PERMS = 63;
export const PERM_LABELS = [
  [P.MANAGE_SERVER, 'Gerenciar servidor', 'Editar nome, ícone, banner e descrição; ver e revogar convites.'],
  [P.MANAGE_CHANNELS, 'Gerenciar canais', 'Criar, renomear, apagar e reordenar canais e categorias.'],
  [P.MANAGE_MESSAGES, 'Gerenciar mensagens', 'Apagar mensagens de outras pessoas e fixar mensagens.'],
  [P.KICK, 'Expulsar membros', 'Remover membros com cargo inferior.'],
  [P.BAN, 'Banir membros', 'Banir e desbanir membros com cargo inferior.'],
  [P.CREATE_INVITE, 'Criar convites', 'Gerar links de convite para o servidor.'],
];
// Permissões de cada canal (mesmos bits do servidor). O servidor calcula as efetivas de cada pessoa (channel.myPerms).
export const CHANNEL_PERM = {
  VIEW_CHANNEL: 1, SEND_MESSAGES: 2, CONNECT: 4, SPEAK: 8, VIDEO: 16, STREAM: 32, MANAGE_CHANNEL: 64, BYPASS_USER_LIMIT: 128,
};
/** A pessoa tem esta permissão neste canal de servidor? (conversas diretas não têm regras por canal) */
export const canInChannel = (channel, bit) => channel?.myPerms == null || (channel.myPerms & bit) === bit;
/** Pode abrir "Editar canal": gerencia os canais do servidor ou só este canal (regra do canal). */
export const canManageChannel = (serverId, channel) => can(serverId, P.MANAGE_CHANNELS) || ((channel?.myPerms ?? 0) & CHANNEL_PERM.MANAGE_CHANNEL) !== 0;
/** Máximo de pessoas numa chamada (limite técnico das chamadas em malha, informado pelo servidor). */
export const voiceCap = () => S.limits?.maxVoicePerRoom || 6;
export const ROLE_NAMES = { owner: 'Dono', mod: 'Moderador', member: 'Membro' };
export const ROLE_RANK = { owner: 3, mod: 2, member: 1 };
export const PRESENCE_LABEL = { online: 'Online', idle: 'Ausente', dnd: 'Não perturbe', invisible: 'Invisível', offline: 'Offline' };

export const S = {
  me: null,
  limits: null,
  billing: { available: false }, // assinatura do Papo Plus pelo app: o servidor diz se existe (nunca o navegador)
  modPending: 0, // denúncias esperando análise (só chega para a equipe do Papo: administradores e moderadores)
  plusEmojis: [],
  iceServers: [],
  servers: new Map(),
  dms: new Map(),
  users: new Map(),
  members: new Map(),       // serverId -> Map(userId -> member)
  messages: new Map(),      // channelId -> { list, hasMore, loaded, history }
  readStates: new Map(),    // channelId -> { lastReadId, mentions }
  notifyPrefs: new Map(),   // serverId -> 'all' | 'mentions' | 'none' (notificações por servidor)
  lastMessageIds: new Map(),
  voice: new Map(),         // channelId -> Map(userId -> state)
  typing: new Map(),        // channelId -> Map(userId -> expira)
  current: { serverId: null, channelId: null },
  showMembers: localStorage.getItem('papo.members') !== '0',
  collapsed: new Set(JSON.parse(localStorage.getItem('papo.collapsed') || '[]')),
};

const listeners = new Map();
export function on(ev, fn) {
  if (!listeners.has(ev)) listeners.set(ev, new Set());
  listeners.get(ev).add(fn);
  return () => listeners.get(ev).delete(fn);
}
export function emit(ev, data) {
  for (const fn of listeners.get(ev) || []) {
    // Uma parte da tela que falha ao se atualizar não impede as outras — mas não passa mais em silêncio.
    try { fn(data); } catch (e) { reportError(e, { kind: 'listener' }); }
  }
}

export function putUser(u) {
  if (!u) return u;
  const prev = S.users.get(u.id);
  const merged = prev ? Object.assign(prev, u) : { ...u };
  S.users.set(u.id, merged);
  return merged;
}

export function findChannel(channelId) {
  for (const s of S.servers.values()) {
    const c = s.channels.find((x) => x.id === channelId);
    if (c) return { channel: c, server: s };
  }
  const dm = S.dms.get(channelId);
  if (dm) return { channel: { id: dm.id, type: 'dm', name: dm.recipient?.displayName || 'Conta excluída' }, server: null, dm };
  return null;
}

export function permsIn(serverId) {
  const s = S.servers.get(serverId);
  if (!s) return 0;
  if (s.myRole === 'owner' || s.ownerId === S.me.id) return ALL_PERMS;
  return s.myRole === 'mod' ? s.permsConfig.mod : s.permsConfig.member;
}
export const can = (serverId, perm) => (permsIn(serverId) & perm) === perm;

export function memberOf(serverId, userId) {
  return S.members.get(serverId)?.get(userId) || null;
}

/** Nome mostrado: apelido no servidor > nome de exibição > usuário. */
export function nameOf(userId, serverId = S.current.serverId) {
  const m = serverId ? memberOf(serverId, userId) : null;
  if (m?.nickname) return m.nickname;
  const u = S.users.get(userId);
  return u?.displayName || u?.username || 'Usuário';
}

export function userColor(userId) {
  const u = S.users.get(userId);
  return u?.plus && u.nameColor ? u.nameColor : null;
}

export function myVoiceChannel() {
  for (const [cid, m] of S.voice) if (m.has(S.me?.id)) return cid;
  return null;
}

export function isUnread(channelId) {
  const last = S.lastMessageIds.get(channelId) || 0;
  const rs = S.readStates.get(channelId);
  return last > (rs?.lastReadId || 0);
}
export function mentionCount(channelId) { return S.readStates.get(channelId)?.mentions || 0; }

export function saveCollapsed() { localStorage.setItem('papo.collapsed', JSON.stringify([...S.collapsed])); }

export function avatarUrl(user) {
  if (user?.avatar) return `/files/${user.avatar}`;
  return `/img/avatar-${(user?.id || 0) % 5}.svg`;
}
