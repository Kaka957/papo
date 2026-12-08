// Estrutura da tela: barra de servidores, barra lateral, cabeçalho, membros e painel do usuário.
import { h, icon, iconBtn, clear, initials } from './dom.js';
import {
  S, P, can, nameOf, userColor, isUnread, mentionCount, ROLE_NAMES, PRESENCE_LABEL, saveCollapsed, emit, myVoiceChannel,
} from './state.js';
import { PUT, POST, fileUrl } from './api.js';
import { avatarEl, contextMenu, popout, toastError, plusBadge, toast } from './ui.js';
import { go } from './nav.js';
import { logo } from './auth.js';
import * as voice from './voice.js';
import { openProfileCard, openUserSettings, openPresenceMenu } from './profile.js';
import {
  openServerMenu, openAddServer, openCreateChannel, openEditChannel, openNewDm, openInvite, openServerSettings,
  openCreateCategory, openEditCategory, memberContextItems,
} from './serverSettings.js';
import { openSearch, openPins, openMentions } from './panels.js';

export const R = {};

export function buildLayout(root) {
  clear(root);
  R.rail = h('nav', { class: 'rail', attrs: { 'aria-label': 'Servidores' } });
  R.sbHeader = h('header', { class: 'sb-header' });
  R.sbScroll = h('div', { class: 'sb-scroll' });
  R.voicePanel = h('div', { class: 'voice-panel-slot' });
  R.userPanel = h('div', { class: 'user-panel' });
  R.sidebar = h('aside', { class: 'sidebar' }, R.sbHeader, R.sbScroll, R.voicePanel, R.userPanel);
  R.header = h('header', { class: 'chat-header' });
  R.callStage = h('section', { class: 'call-stage hidden', attrs: { 'aria-label': 'Chamada' } });
  R.chat = h('section', { class: 'chat' });
  R.side = h('aside', { class: 'side-panel hidden' });
  R.members = h('aside', { class: 'members', attrs: { 'aria-label': 'Membros' } });
  R.body = h('div', { class: 'main-body' }, R.chat, R.side, R.members);
  R.main = h('main', { class: 'main' }, R.header, R.callStage, R.body);
  root.append(h('div', { class: 'layout' }, R.rail, R.sidebar, R.main));
}

export function renderAll() {
  renderRail();
  renderSidebar();
  renderHeader();
  renderMembers();
  renderUserPanel();
  voice.renderVoicePanel(R.voicePanel);
  updateTitle();
}

export function updateTitle() {
  let n = 0;
  for (const rs of S.readStates.values()) n += rs.mentions || 0;
  document.title = (n ? `(${n}) ` : '') + 'Papo';
}

// ===================================================================== barra de servidores
function railItem({ active, unread, mentions, tip, onClick, content, cls, onContext, testid }) {
  const btn = h('button', { class: 'rail-btn', type: 'button', attrs: { 'data-tip': tip, 'aria-label': tip, 'data-testid': testid }, on: { click: onClick } }, content);
  if (onContext) btn.addEventListener('contextmenu', (e) => { e.preventDefault(); onContext(e); });
  return h('div', { class: ['rail-item', cls, active && 'active', unread && 'unread'] },
    h('span', { class: 'pill' }), btn, mentions ? h('span', { class: 'badge' }, mentions > 99 ? '99+' : String(mentions)) : null);
}

export function serverIcon(s, size = 48) {
  return s.icon
    ? h('img', { class: 'server-icon-img', src: fileUrl(s.icon), alt: '', draggable: false, style: { width: size + 'px', height: size + 'px' } })
    : h('span', { class: 'server-initials', text: initials(s.name) });
}

export function renderRail() {
  if (!R.rail) return;
  clear(R.rail);
  let dmMentions = 0;
  for (const d of S.dms.values()) dmMentions += mentionCount(d.id);
  R.rail.append(railItem({
    active: S.current.serverId == null, tip: 'Mensagens diretas', mentions: dmMentions, cls: 'home', testid: 'home',
    onClick: () => go(null, S.current.serverId == null ? S.current.channelId : null), content: logo(30),
  }));
  R.rail.append(h('div', { class: 'rail-sep' }));
  const list = h('div', { class: 'rail-servers' });
  for (const s of S.servers.values()) {
    let mentions = 0;
    let unread = false;
    for (const c of s.channels) {
      if (c.type !== 'text') continue;
      mentions += mentionCount(c.id);
      if (isUnread(c.id)) unread = true;
    }
    const inVoice = [...S.voice.entries()].some(([cid, m]) => m.has(S.me.id) && s.channels.some((c) => c.id === cid));
    list.append(railItem({
      active: S.current.serverId === s.id, unread, mentions, tip: s.name, cls: [s.icon ? 'has-icon' : '', inVoice ? 'in-voice' : ''].join(' '),
      onClick: () => go(s.id, null), content: serverIcon(s), testid: 'server-' + s.id,
      onContext: (e) => contextMenu(e.clientX, e.clientY, [
        { label: 'Marcar como lido', onClick: () => markServerRead(s) },
        can(s.id, P.CREATE_INVITE) && { label: 'Convidar pessoas', onClick: () => openInvite(s) },
        (can(s.id, P.MANAGE_SERVER) || s.myRole === 'owner') && { label: 'Configurações do servidor', onClick: () => openServerSettings(s) },
        'sep',
        { label: 'Copiar ID do servidor', onClick: () => navigator.clipboard?.writeText(String(s.id)) },
      ]),
    }));
  }
  R.rail.append(list);
  R.rail.append(railItem({ tip: 'Adicionar um servidor', cls: 'add', onClick: () => openAddServer(), content: icon('plus', 24), testid: 'add-server' }));
}

function markServerRead(s) {
  for (const c of s.channels) {
    if (c.type !== 'text') continue;
    const last = S.lastMessageIds.get(c.id);
    if (last && isUnread(c.id)) {
      S.readStates.set(c.id, { lastReadId: last, mentions: 0 });
      POST(`/api/channels/${c.id}/ack`, { messageId: last }).catch(() => {});
    }
  }
  emit('unread');
}

// ===================================================================== barra lateral
export function renderSidebar() {
  if (!R.sidebar) return;
  if (S.current.serverId != null) renderServerSidebar(S.servers.get(S.current.serverId));
  else renderHomeSidebar();
}

function renderHomeSidebar() {
  clear(R.sbHeader);
  R.sbHeader.className = 'sb-header home';
  R.sbHeader.append(h('button', { class: 'find-btn', type: 'button', text: 'Encontrar ou começar uma conversa', on: { click: () => openNewDm() } }));
  clear(R.sbScroll);
  R.sbScroll.append(h('div', { class: 'sb-section-title' },
    h('span', { text: 'Mensagens diretas' }),
    iconBtn('plus', 'Nova mensagem direta', () => openNewDm(), { size: 16, cls: 'tiny' })));
  if (!S.dms.size) R.sbScroll.append(h('p', { class: 'muted pad small', text: 'Nenhuma conversa ainda. Adicione amigos na tela Início ou clique no nome de alguém em um servidor e escolha "Enviar mensagem".' }));
  const dms = [...S.dms.values()].sort((a, b) => (b.lastMessageId || 0) - (a.lastMessageId || 0) || b.id - a.id);
  for (const d of dms) {
    const u = d.recipient ? S.users.get(d.recipient.id) || d.recipient : null;
    const unread = isUnread(d.id);
    const n = mentionCount(d.id);
    const inCall = (S.voice.get(d.id)?.size || 0) > 0;
    R.sbScroll.append(h('button', {
      class: ['dm-item', S.current.channelId === d.id && 'active', unread && 'unread'],
      type: 'button', attrs: { 'data-testid': 'dm-' + d.id },
      on: { click: () => go(null, d.id) },
    },
    avatarEl(u, 32, { presence: !!u }),
    h('div', { class: 'dm-text' },
      h('span', { class: 'dm-name', text: u ? u.displayName : 'Conta excluída' }),
      u?.customStatus ? h('span', { class: 'dm-status', text: u.customStatus }) : null),
    inCall ? h('span', { class: 'dm-call', attrs: { 'data-tip': 'Chamada em andamento' } }, icon('phone', 14)) : null,
    n ? h('span', { class: 'badge inline' }, String(n)) : null));
  }
}

let drag = null;

function renderServerSidebar(s) {
  if (!s) return;
  clear(R.sbHeader);
  R.sbHeader.className = 'sb-header server' + (s.banner ? ' with-banner' : '');
  if (s.banner) R.sbHeader.append(h('div', { class: 'sb-banner' }, h('img', { src: fileUrl(s.banner), alt: '' })));
  R.sbHeader.append(h('button', {
    class: 'server-name-btn', type: 'button', attrs: { 'data-testid': 'server-menu', 'aria-haspopup': 'menu' },
    on: { click: (e) => openServerMenu(s, e.currentTarget) },
  }, h('span', { class: 'ellipsis', text: s.name }), icon('chevronDown', 18)));

  clear(R.sbScroll);
  const manage = can(s.id, P.MANAGE_CHANNELS);
  const cats = [...s.categories].sort((a, b) => a.position - b.position || a.id - b.id);
  const chans = [...s.channels].sort((a, b) => a.position - b.position || a.id - b.id);
  const groups = [{ cat: null, list: chans.filter((c) => c.categoryId == null) }, ...cats.map((c) => ({ cat: c, list: chans.filter((x) => x.categoryId === c.id) }))];

  for (const g of groups) {
    const collapsed = g.cat && S.collapsed.has('cat:' + g.cat.id);
    if (g.cat) {
      const head = h('div', { class: ['cat-head', collapsed && 'collapsed'], dataset: { cat: g.cat.id } },
        h('button', {
          class: 'cat-toggle', type: 'button', attrs: { 'aria-expanded': String(!collapsed) },
          on: { click: () => { const k = 'cat:' + g.cat.id; if (S.collapsed.has(k)) S.collapsed.delete(k); else S.collapsed.add(k); saveCollapsed(); renderSidebar(); } },
        }, icon('chevronDown', 12, 'chev'), h('span', { text: g.cat.name })),
        manage ? iconBtn('plus', 'Criar canal', () => openCreateChannel(s, g.cat.id), { size: 16, cls: 'tiny' }) : null);
      if (manage) {
        head.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          contextMenu(e.clientX, e.clientY, [
            { label: 'Editar categoria', onClick: () => openEditCategory(s, g.cat) },
            { label: 'Criar canal', onClick: () => openCreateChannel(s, g.cat.id) },
            'sep',
            { label: 'Mover para cima', onClick: () => moveCategory(s, g.cat.id, -1) },
            { label: 'Mover para baixo', onClick: () => moveCategory(s, g.cat.id, 1) },
          ]);
        });
        makeDraggable(head, s, 'category', g.cat.id);
      }
      R.sbScroll.append(head);
    }
    for (const c of g.list) {
      const inVoice = c.type === 'voice' ? [...(S.voice.get(c.id)?.values() || [])] : [];
      if (collapsed && S.current.channelId !== c.id && !inVoice.length) continue;
      R.sbScroll.append(channelRow(s, c, manage));
      if (c.type === 'voice' && inVoice.length) {
        const list = h('div', { class: 'voice-users' });
        for (const st of inVoice.sort((a, b) => a.joinedAt - b.joinedAt)) list.append(voiceUserRow(s, st));
        R.sbScroll.append(list);
      }
    }
  }
  if (!s.channels.length) R.sbScroll.append(h('p', { class: 'muted pad small', text: 'Nenhum canal ainda.' }));
}

function channelRow(s, c, manage) {
  const isText = c.type === 'text';
  const active = isText && S.current.channelId === c.id;
  const unread = isText && isUnread(c.id);
  const n = isText ? mentionCount(c.id) : 0;
  const vcount = c.type === 'voice' ? S.voice.get(c.id)?.size || 0 : 0;
  const connected = c.type === 'voice' && myVoiceChannel() === c.id;
  const row = h('div', {
    class: ['channel', c.type, active && 'active', unread && 'unread', connected && 'connected'],
    dataset: { channel: c.id },
  },
  h('button', {
    class: 'channel-btn', type: 'button', attrs: { 'data-testid': 'channel-' + c.id, 'aria-label': (isText ? 'canal de texto ' : 'canal de voz ') + c.name },
    on: { click: () => (isText ? go(s.id, c.id) : voice.joinChannel(c.id)) },
  }, icon(isText ? 'hash' : 'speaker', 18, 'ch-icon'), h('span', { class: 'ch-name', text: c.name })),
  c.type === 'voice' && vcount ? h('span', { class: 'ch-count', text: `${vcount}/${S.limits?.maxVoicePerRoom || 6}` }) : null,
  n ? h('span', { class: 'badge inline' }, String(n)) : null,
  manage ? iconBtn('gear', 'Editar canal', () => openEditChannel(s, c), { size: 14, cls: 'tiny ch-gear' }) : null);
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, [
      isText && { label: 'Marcar como lido', onClick: () => { const last = S.lastMessageIds.get(c.id); if (last) { S.readStates.set(c.id, { lastReadId: last, mentions: 0 }); POST(`/api/channels/${c.id}/ack`, { messageId: last }).catch(() => {}); emit('unread'); } } },
      !isText && !connected && { label: 'Entrar no canal de voz', onClick: () => voice.joinChannel(c.id) },
      !isText && connected && { label: 'Desconectar', danger: true, onClick: () => voice.leave() },
      manage && 'sep',
      manage && { label: 'Editar canal', onClick: () => openEditChannel(s, c) },
      manage && { label: 'Mover para cima', onClick: () => moveChannel(s, c.id, -1) },
      manage && { label: 'Mover para baixo', onClick: () => moveChannel(s, c.id, 1) },
      'sep',
      { label: 'Copiar ID do canal', onClick: () => navigator.clipboard?.writeText(String(c.id)) },
    ]);
  });
  if (manage) makeDraggable(row, s, 'channel', c.id);
  return row;
}

function voiceUserRow(s, st) {
  const u = S.users.get(st.userId);
  const row = h('button', {
    class: 'voice-user', type: 'button', dataset: { voiceUid: st.userId },
    on: { click: (e) => openProfileCard(st.userId, e.currentTarget, s.id) },
  },
  avatarEl(u, 22, { cls: 'speak-ring' }),
  h('span', { class: 'vu-name', text: nameOf(st.userId, s.id), style: { color: userColor(st.userId) } }),
  h('span', { class: 'vu-icons' },
    st.screen ? h('span', { class: 'live-badge', text: 'AO VIVO' }) : null,
    st.video ? icon('video', 14) : null,
    st.deafened ? icon('headphonesOff', 14, 'red') : st.muted ? icon('micOff', 14, 'red') : null));
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    contextMenu(e.clientX, e.clientY, memberContextItems(s, st.userId));
  });
  return row;
}

// ---------------------------------------------------------------- reordenar canais/categorias
function currentLayout(s) {
  const cats = [...s.categories].sort((a, b) => a.position - b.position || a.id - b.id).map((c) => c.id);
  const lists = new Map([[null, []], ...cats.map((id) => [id, []])]);
  for (const c of [...s.channels].sort((a, b) => a.position - b.position || a.id - b.id)) lists.get(c.categoryId ?? null)?.push(c.id);
  return { cats, lists };
}

async function saveLayout(s, cats, lists) {
  const channels = [];
  for (const key of [null, ...cats]) for (const id of lists.get(key) || []) channels.push({ id, categoryId: key });
  // aplica localmente para a interface responder na hora
  cats.forEach((id, i) => { const c = s.categories.find((x) => x.id === id); if (c) c.position = i; });
  channels.forEach((x, i) => { const c = s.channels.find((y) => y.id === x.id); if (c) { c.position = i; c.categoryId = x.categoryId; } });
  renderSidebar();
  try { await PUT(`/api/servers/${s.id}/layout`, { categories: cats, channels }); } catch (e) { toastError(e); }
}

export function moveChannel(s, channelId, dir) {
  const { cats, lists } = currentLayout(s);
  for (const [, list] of lists) {
    const i = list.indexOf(channelId);
    if (i < 0) continue;
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    return saveLayout(s, cats, lists);
  }
}

export function moveCategory(s, catId, dir) {
  const { cats, lists } = currentLayout(s);
  const i = cats.indexOf(catId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= cats.length) return;
  [cats[i], cats[j]] = [cats[j], cats[i]];
  return saveLayout(s, cats, lists);
}

function makeDraggable(node, s, type, id) {
  node.draggable = true;
  node.addEventListener('dragstart', (e) => {
    drag = { type, id, serverId: s.id };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(id));
    node.classList.add('dragging');
  });
  node.addEventListener('dragend', () => { drag = null; node.classList.remove('dragging'); document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'drop-into')); });
  node.addEventListener('dragover', (e) => {
    if (!drag || drag.serverId !== s.id || (drag.type === 'category' && type !== 'category')) return;
    e.preventDefault();
    const r = node.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    node.classList.remove('drop-before', 'drop-after', 'drop-into');
    if (drag.type === 'channel' && type === 'category') node.classList.add('drop-into');
    else node.classList.add(after ? 'drop-after' : 'drop-before');
  });
  node.addEventListener('dragleave', () => node.classList.remove('drop-before', 'drop-after', 'drop-into'));
  node.addEventListener('drop', (e) => {
    if (!drag || drag.serverId !== s.id) return;
    e.preventDefault();
    const r = node.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    const { cats, lists } = currentLayout(s);
    if (drag.type === 'category' && type === 'category') {
      if (drag.id === id) return;
      cats.splice(cats.indexOf(drag.id), 1);
      cats.splice(cats.indexOf(id) + (after ? 1 : 0), 0, drag.id);
    } else if (drag.type === 'channel') {
      if (drag.id === id && type === 'channel') return;
      for (const list of lists.values()) { const i = list.indexOf(drag.id); if (i >= 0) list.splice(i, 1); }
      if (type === 'category') lists.get(id).unshift(drag.id);
      else {
        for (const list of lists.values()) {
          const i = list.indexOf(id);
          if (i >= 0) { list.splice(i + (after ? 1 : 0), 0, drag.id); break; }
        }
      }
    } else return;
    drag = null;
    saveLayout(s, cats, lists);
  });
}

// ===================================================================== cabeçalho do chat
export function renderHeader() {
  if (!R.header) return;
  clear(R.header);
  const { serverId, channelId } = S.current;
  const right = h('div', { class: 'header-tools' });
  const searchInput = h('input', {
    class: 'header-search', type: 'search', placeholder: 'Buscar', attrs: { 'aria-label': 'Buscar mensagens', 'data-testid': 'search-input' },
  });
  searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && searchInput.value.trim()) openSearch(searchInput.value.trim()); });

  if (serverId != null) {
    const s = S.servers.get(serverId);
    const c = s?.channels.find((x) => x.id === channelId);
    if (c) {
      R.header.append(icon('hash', 22, 'header-icon'), h('h1', { class: 'header-title', text: c.name }));
      if (c.topic) {
        R.header.append(h('span', { class: 'header-divider' }), h('button', {
          class: 'header-topic', type: 'button', text: c.topic, attrs: { 'data-tip': 'Ver tópico completo' },
          on: { click: () => import('./ui.js').then((ui) => ui.modal({ title: '#' + c.name, body: h('p', { class: 'topic-full', text: c.topic }), actions: [{ label: 'Fechar', kind: 'primary' }] })) },
        }));
      }
      right.append(
        iconBtn('pin', 'Mensagens fixadas', (e) => openPins(c.id, e.currentTarget)),
        iconBtn('users', S.showMembers ? 'Ocultar lista de membros' : 'Mostrar lista de membros', () => {
          S.showMembers = !S.showMembers;
          localStorage.setItem('papo.members', S.showMembers ? '1' : '0');
          renderHeader(); renderMembers();
        }, { active: S.showMembers }),
      );
    } else {
      R.header.append(h('h1', { class: 'header-title', text: s ? s.name : '' }));
    }
  } else if (channelId != null) {
    const d = S.dms.get(channelId);
    const u = d?.recipient ? S.users.get(d.recipient.id) || d.recipient : null;
    R.header.append(
      h('span', { class: 'header-at' }, icon('at', 20)),
      h('h1', { class: 'header-title clickable', text: u ? u.displayName : 'Conta excluída', on: { click: (e) => u && openProfileCard(u.id, e.currentTarget, null) } }),
      u ? h('span', { class: ['presence-dot', u.presence || 'offline'], attrs: { 'data-tip': PRESENCE_LABEL[u.presence || 'offline'] } }) : null,
    );
    if (u) {
      right.append(
        iconBtn('phone', 'Iniciar chamada de voz', () => voice.joinChannel(channelId)),
        iconBtn('video', 'Iniciar chamada de vídeo', () => voice.joinChannel(channelId, { video: true })),
      );
    }
    right.append(iconBtn('pin', 'Mensagens fixadas', (e) => openPins(channelId, e.currentTarget)));
  } else {
    R.header.append(icon('message', 20, 'header-icon'), h('h1', { class: 'header-title', text: 'Início' }));
  }
  if (channelId != null) right.append(searchInput);
  right.append(iconBtn('inbox', 'Menções recentes', (e) => openMentions(e.currentTarget)));
  R.header.append(right);
}

// ===================================================================== lista de membros
export function renderMembers() {
  if (!R.members) return;
  clear(R.members);
  const { serverId, channelId } = S.current;
  const show = serverId != null && channelId != null && S.showMembers && R.side.classList.contains('hidden');
  R.members.classList.toggle('hidden', !show);
  if (!show) return;
  const map = S.members.get(serverId);
  if (!map) { R.members.append(h('p', { class: 'muted pad small', text: 'Carregando membros…' })); emit('need-members', serverId); return; }
  const s = S.servers.get(serverId);
  const all = [...map.values()].map((m) => ({ m, u: S.users.get(m.userId) || m.user }));
  const sortName = (a, b) => nameOf(a.u.id, serverId).localeCompare(nameOf(b.u.id, serverId), 'pt-BR');
  const online = (x) => (x.u.id === S.me.id ? S.me.presenceSetting !== 'invisible' : x.u.presence && x.u.presence !== 'offline');
  const groups = [
    ['Dono', all.filter((x) => online(x) && x.m.role === 'owner')],
    ['Moderadores', all.filter((x) => online(x) && x.m.role === 'mod')],
    ['Online', all.filter((x) => online(x) && x.m.role === 'member')],
    ['Offline', all.filter((x) => !online(x))],
  ];
  for (const [title, list] of groups) {
    if (!list.length) continue;
    R.members.append(h('h3', { class: 'members-title', text: `${title} — ${list.length}` }));
    for (const x of list.sort(sortName)) {
      const off = title === 'Offline';
      const row = h('button', {
        class: ['member', off && 'offline'], type: 'button', attrs: { 'data-testid': 'member-' + x.u.id },
        on: { click: (e) => openProfileCard(x.u.id, e.currentTarget, serverId, 'left') },
      },
      avatarEl(x.u, 32, { presence: !off }),
      h('div', { class: 'member-text' },
        h('span', { class: 'member-name' },
          h('span', { class: ['ellipsis', 'role-' + x.m.role], text: nameOf(x.u.id, serverId), style: { color: userColor(x.u.id) } }),
          x.m.role === 'owner' ? h('span', { class: 'crown', attrs: { 'data-tip': 'Dono do servidor' } }, icon('crown', 14)) : null,
          x.m.role === 'mod' ? h('span', { class: 'mod-icon', attrs: { 'data-tip': 'Moderador' } }, icon('shield', 14)) : null,
          x.u.plus ? plusBadge(true) : null),
        x.u.customStatus && !off ? h('span', { class: 'member-status', text: x.u.customStatus }) : null));
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, memberContextItems(s, x.u.id)); });
      R.members.append(row);
    }
  }
}

// ===================================================================== painel do usuário
export function renderUserPanel() {
  if (!R.userPanel) return;
  clear(R.userPanel);
  const me = S.me;
  const prefs = voice.prefs;
  R.userPanel.append(
    h('button', {
      class: 'me-btn', type: 'button', attrs: { 'aria-label': 'Definir status', 'data-testid': 'me-button' },
      on: { click: (e) => openPresenceMenu(e.currentTarget) },
    },
    avatarEl(me, 32, { presence: true }),
    h('div', { class: 'me-text' },
      h('span', { class: 'me-name' }, h('span', { class: 'ellipsis', text: me.displayName }), me.plus ? plusBadge(true) : null),
      h('span', { class: 'me-sub', text: me.customStatus || '@' + me.username }))),
    h('div', { class: 'me-tools' },
      iconBtn(prefs.muted ? 'micOff' : 'mic', prefs.muted ? 'Ativar microfone' : 'Silenciar microfone', () => voice.toggleMute(), { cls: prefs.muted ? 'red' : '' }),
      iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio' : 'Ensurdecer', () => voice.toggleDeafen(), { cls: prefs.deafened ? 'red' : '' }),
      iconBtn('gear', 'Configurações do usuário', () => openUserSettings())),
  );
}

export { toast };
