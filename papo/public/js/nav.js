// Navegação entre servidores/canais/DMs (atualiza a URL e avisa as telas).
import { S, emit, findChannel } from './state.js';

const LAST_KEY = 'papo.lastChannel';
function lastChannels() { try { return JSON.parse(localStorage.getItem(LAST_KEY) || '{}'); } catch { return {}; } }

export function firstTextChannel(server) {
  if (!server) return null;
  const last = lastChannels()[server.id];
  if (last && server.channels.some((c) => c.id === last && c.type === 'text')) return last;
  const cats = [...server.categories].sort((a, b) => a.position - b.position);
  const order = [null, ...cats.map((c) => c.id)];
  for (const cat of order) {
    const ch = server.channels.filter((c) => c.type === 'text' && (c.categoryId ?? null) === cat).sort((a, b) => a.position - b.position)[0];
    if (ch) return ch.id;
  }
  return null;
}

export function go(serverId, channelId, { replace = false, messageId = null } = {}) {
  if (serverId != null && !S.servers.has(serverId)) { serverId = null; channelId = null; }
  if (serverId != null && channelId == null) channelId = firstTextChannel(S.servers.get(serverId));
  if (channelId != null) {
    const f = findChannel(channelId);
    if (!f || f.channel.type === 'voice' || (f.server?.id ?? null) !== (serverId ?? null)) channelId = serverId != null ? firstTextChannel(S.servers.get(serverId)) : null;
  }
  S.current = { serverId: serverId ?? null, channelId: channelId ?? null };
  if (serverId != null && channelId != null) {
    const l = lastChannels();
    l[serverId] = channelId;
    localStorage.setItem(LAST_KEY, JSON.stringify(l));
  }
  const url = serverId != null ? `/app/${serverId}${channelId ? '/' + channelId : ''}` : `/app/@me${channelId ? '/' + channelId : ''}`;
  if (location.pathname !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
  emit('navigate', { messageId });
}

export function routeFromUrl() {
  const m = /^\/app\/(@me|\d+)(?:\/(\d+))?/.exec(location.pathname);
  if (!m) return { serverId: null, channelId: null };
  return { serverId: m[1] === '@me' ? null : Number(m[1]), channelId: m[2] ? Number(m[2]) : null };
}

window.addEventListener('popstate', () => {
  if (!S.me) return;
  const r = routeFromUrl();
  go(r.serverId, r.channelId, { replace: true });
});
