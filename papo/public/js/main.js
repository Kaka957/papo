// Início do aplicativo: verifica a sessão, carrega o estado e liga as telas.
import './images.js'; // refaz o carregamento de fotos que falham (precisa ser o primeiro)
import * as appearance from './appearance.js'; // tema/escala já na abertura (antes do login), sem "piscar"
import { h, clear } from './dom.js';
import { S, on, putUser } from './state.js';
import { GET, setCsrf, setUnauthorizedHandler } from './api.js';
import { renderAuth, renderSuspended, takeSuspension, logo } from './auth.js';
import { buildLayout, renderAll, renderRail, renderSidebar, renderHeader, renderMembers, renderUserPanel, updateTitle, R } from './layout.js';
import { go, routeFromUrl } from './nav.js';
import * as chat from './chat.js';
import { openChat, rerenderVisible } from './chat.js';
import { openInviteLanding, parseInviteCode } from './serverSettings.js';
import * as realtime from './realtime.js';
import * as voice from './voice.js';
import { toast } from './ui.js';
import { loadFriends } from './friends.js';
import * as notif from './notifications.js';
import { initShell, closeDrawers, setSideOpen } from './shell.js';
import { bindSwitcherShortcut } from './switcher.js';
import { initActivity } from './activity.js';

const root = document.getElementById('app');
let started = false;

// Sessão perdida: espera um instante antes de ir para o login, porque o aviso do servidor ("conta suspensa",
// com os dados da tela de suspensão) pode estar chegando pela conexão em tempo real ao mesmo tempo.
setUnauthorizedHandler(() => { if (S.me) setTimeout(() => { location.href = '/entrar'; }, 800); });

function loading(text = 'Carregando…') {
  clear(root);
  root.append(h('div', { class: 'boot' }, logo(64), h('p', { class: 'muted', text })));
}

async function boot() {
  // Recuperação de senha e confirmação de e-mail funcionam com ou sem sessão ativa.
  if (/^\/(esqueci-senha|redefinir-senha|verificar-email)$/.test(location.pathname)) {
    renderAuth(root, () => { location.href = '/app'; });
    return;
  }
  loading();
  const inviteMatch = /^\/convite\/([A-Za-z0-9]{4,32})$/.exec(location.pathname);
  if (inviteMatch) sessionStorage.setItem('papo.invite', inviteMatch[1]);
  let me;
  try {
    me = await GET('/api/me');
  } catch (e) {
    if (e.status === 401) return showAuth();
    clear(root);
    root.append(h('div', { class: 'boot' }, logo(64), h('p', { text: 'Não foi possível conectar ao servidor.' }),
      h('button', { class: 'btn primary', type: 'button', text: 'Tentar de novo', on: { click: boot } })));
    return;
  }
  setCsrf(me.csrf);
  await startApp();
}

function showAuth() {
  if (!/^\/(entrar|cadastro)$/.test(location.pathname)) history.replaceState(null, '', '/entrar' + location.search);
  const ban = takeSuspension(); // a conta acabou de ser suspensa enquanto o app estava aberto
  if (ban) { renderSuspended(root, ban, () => renderAuth(root, () => { location.href = '/app'; }, 'login')); return; }
  if (new URLSearchParams(location.search).get('conta') === 'excluida') setTimeout(() => toast('Sua conta foi excluída.'), 100);
  renderAuth(root, () => { location.href = '/app'; });
}

function loadState(data) {
  S.me = data.user;
  putUser(S.me);
  appearance.apply(); // preferências da conta (ou deste aparelho)
  S.limits = data.limits;
  loadFriends().catch(() => {}); // amigos e bloqueios (a tela inicial e os cartões de perfil usam)
  S.plusEmojis = data.plusEmojis;
  S.iceServers = data.iceServers;
  setCsrf(data.csrf);
  S.servers = new Map(data.servers.map((s) => [s.id, s]));
  S.dms = new Map(data.dms.map((d) => [d.id, d]));
  for (const d of data.dms) if (d.recipient) putUser(d.recipient);
  S.lastMessageIds = new Map(Object.entries(data.lastMessageIds).map(([k, v]) => [Number(k), v]));
  S.readStates = new Map(Object.entries(data.readStates).map(([k, v]) => [Number(k), v]));
  const myRoom = voice.currentRoom();
  S.voice = new Map(Object.entries(data.voiceStates).map(([cid, list]) => [Number(cid), new Map(list.map((st) => [st.userId, st]))]));
  if (myRoom && !S.voice.has(myRoom)) S.voice.set(myRoom, new Map());
}

const loadingMembers = new Set();
async function loadMembers(serverId) {
  if (loadingMembers.has(serverId) || !S.servers.has(serverId)) return;
  loadingMembers.add(serverId);
  try {
    const { members } = await GET(`/api/servers/${serverId}/members`);
    const map = new Map();
    for (const m of members) { putUser(m.user); map.set(m.userId, m); }
    S.members.set(serverId, map);
    renderMembers();
    renderSidebar();
    rerenderVisible();
  } catch { /* tenta de novo na próxima navegação */ } finally {
    loadingMembers.delete(serverId);
  }
}

async function resync() {
  const data = await GET('/api/bootstrap');
  loadState(data);
  for (const st of S.messages.values()) st.loaded = false;
  S.members.clear();
  renderAll();
  if (S.current.serverId != null) loadMembers(S.current.serverId);
  await openChat(S.current.channelId);
}

async function startApp() {
  if (started) return;
  started = true;
  realtime.connect({ reconnect: resync });
  const data = await GET('/api/bootstrap');
  loadState(data);
  buildLayout(root);
  voice.setStage(R.callStage);
  initShell(R, { onCloseSide: () => { chat.closeSide(); renderMembers(); } });
  bindSwitcherShortcut();
  // Ctrl+/ (ou Cmd+/): lista de atalhos de teclado.
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); chat.openShortcuts(); }
  });

  on('navigate', ({ messageId }) => {
    voice.onNavigate(); // foi para uma conversa: a chamada grande vira acoplada (continua acima da conversa)
    if (S.current.serverId == null) closeDrawers();
    renderAll();
    if (S.current.serverId != null && !S.members.has(S.current.serverId)) loadMembers(S.current.serverId);
    openChat(S.current.channelId, { messageId });
  });
  on('need-members', (sid) => loadMembers(sid));
  on('unread', () => { renderRail(); renderSidebar(); updateTitle(); });
  on('servers', () => { renderRail(); renderSidebar(); renderHeader(); renderMembers(); });
  on('server-structure', (sid) => { if (S.current.serverId === sid) renderHeader(); });
  on('people', () => { renderMembers(); renderSidebar(); renderHeader(); });
  on('me', () => { renderUserPanel(); renderMembers(); renderRail(); });
  on('voice', () => { renderSidebar(); renderRail(); renderUserPanel(); });
  on('friends', () => { if (S.current.serverId == null) renderSidebar(); }); // contador de pedidos em "Amigos"
  on('layout', () => { renderHeader(); renderMembers(); });
  on('appearance', ({ timeChanged } = {}) => { if (timeChanged) chat.rerenderVisible(); });
  on('side-closed', () => setSideOpen(false));
  on('side-opened', () => { setSideOpen(true); closeDrawers(); });

  realtime.markReady();
  initActivity(); // atividade atual (Rich Presence): manual e, no app do Windows, detecção automática se ligada
  const invite = sessionStorage.getItem('papo.invite');
  sessionStorage.removeItem('papo.invite');
  const r = routeFromUrl();
  go(r.serverId, r.channelId, { replace: true });
  if (invite) openInviteLanding(parseInviteCode(invite));

  // Notificações do sistema (Windows, Mac, celular): pede permissão e liga o push.
  notif.init({ openChannel: (cid, mid) => chat.jumpTo(cid, mid) }).catch(() => {});

  // Ausente automático após 10 minutos sem atividade (só se estiver "online").
  let idleTimer = null;
  let autoIdle = false;
  const activity = () => {
    clearTimeout(idleTimer);
    if (autoIdle && S.me.presenceSetting === 'idle') {
      autoIdle = false;
      import('./api.js').then(({ PATCH }) => PATCH('/api/me', { presence: 'online' }).then(({ user }) => { S.me = { ...S.me, ...user }; renderUserPanel(); }).catch(() => {}));
    }
    idleTimer = setTimeout(() => {
      if (S.me.presenceSetting === 'online') {
        autoIdle = true;
        import('./api.js').then(({ PATCH }) => PATCH('/api/me', { presence: 'idle' }).then(({ user }) => { S.me = { ...S.me, ...user }; renderUserPanel(); }).catch(() => {}));
      }
    }, 10 * 60_000);
  };
  for (const ev of ['mousemove', 'keydown', 'mousedown', 'touchstart']) window.addEventListener(ev, activity, { passive: true });
  activity();

  // Expõe informações de voz para diagnóstico (usado nos testes automáticos de WebRTC).
  window.__papo = { S, voice: { info: voice.debugInfo, stats: voice.debugStats } };
}

boot();
