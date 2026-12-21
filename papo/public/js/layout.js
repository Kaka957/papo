// Estrutura da tela: barra de servidores, barra lateral, cabeçalho, membros e painel do usuário.
import { h, icon, iconBtn, clear, initials } from './dom.js';
import {
  S, P, can, nameOf, userColor, isUnread, mentionCount, ROLE_NAMES, PRESENCE_LABEL, saveCollapsed, emit, myVoiceChannel,
} from './state.js';
import { PUT, POST, fileUrl } from './api.js';
import { avatarEl, contextMenu, popout, toastError, plusBadge, toast, skeletonMembers, promptDialog } from './ui.js';
import { go } from './nav.js';
import { logo } from './auth.js';
import * as voice from './voice.js';
import { openProfileCard, openUserSettings } from './profile.js';
import {
  openServerMenu, openAddServer, openCreateChannel, openEditChannel, openNewDm, openInvite, openServerSettings,
  openCreateCategory, openEditCategory, memberContextItems,
} from './serverSettings.js';
import { openSearch, openPins, openMentions } from './panels.js';
import { F } from './friends.js';
import { openSwitcher } from './switcher.js';
import { activityLine } from './activity.js';
import { isCompact, toggleNav, closeNavIfPhone, membersOpen, setMembersOpen } from './shell.js';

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
  // Camada que cobre a conversa quando o painel de navegação está aberto no celular (tocar nela fecha).
  R.mainScrim = h('div', { class: 'main-scrim', attrs: { 'aria-hidden': 'true' } });
  // Camada escura atrás das gavetas de membros e de busca (tablet e celular). Fica dentro de <main>,
  // no mesmo contexto de empilhamento das gavetas (senão, no celular, ela cobriria a própria gaveta).
  R.drawerScrim = h('div', { class: 'drawer-scrim', attrs: { 'aria-hidden': 'true' } });
  R.main = h('main', { class: 'main' }, R.header, R.callStage, R.body, R.mainScrim, R.drawerScrim);
  R.layout = h('div', { class: 'layout' }, R.rail, R.sidebar, R.main);
  root.append(R.layout);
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
function railItem({ active, unread, mentions, tip, onClick, content, cls, onContext, testid, extra }) {
  const btn = h('button', {
    class: 'rail-btn', type: 'button',
    attrs: { 'data-tip': tip, 'aria-label': tip + (mentions ? `, ${mentions} menção(ões)` : unread ? ', não lido' : ''), 'data-testid': testid, 'aria-current': active ? 'page' : null },
    on: { click: onClick },
  }, content);
  if (onContext) btn.addEventListener('contextmenu', (e) => { e.preventDefault(); onContext(e); });
  return h('div', { class: ['rail-item', cls, active && 'active', unread && 'unread'] },
    h('span', { class: 'pill' }), btn, extra || null, mentions ? h('span', { class: 'badge' }, mentions > 99 ? '99+' : String(mentions)) : null);
}

export function serverIcon(s, size = 48) {
  return s.icon
    ? h('img', { class: 'server-icon-img', src: fileUrl(s.icon), alt: '', draggable: false, dataset: { name: s.name }, style: { width: size + 'px', height: size + 'px' } })
    : h('span', { class: 'server-initials', text: initials(s.name) });
}

export function renderRail() {
  if (!R.rail) return;
  clear(R.rail);
  let dmMentions = 0;
  for (const d of S.dms.values()) dmMentions += mentionCount(d.id);
  R.rail.append(railItem({
    active: S.current.serverId == null, tip: 'Mensagens diretas', mentions: dmMentions, cls: 'home', testid: 'home',
    onClick: () => go(null, S.current.serverId == null ? S.current.channelId : null), content: logo(30, '/img/logo-white.svg'),
  }));
  // Conversas diretas com mensagens não lidas aparecem logo abaixo do Início (atalho de um clique).
  const dmsBox = h('div', { class: 'rail-dms' });
  const unreadDms = [...S.dms.values()]
    .filter((d) => d.recipient && isUnread(d.id) && !(S.current.serverId == null && S.current.channelId === d.id))
    .sort((a, b) => (b.lastMessageId || 0) - (a.lastMessageId || 0))
    .slice(0, 6);
  for (const d of unreadDms) {
    const u = S.users.get(d.recipient.id) || d.recipient;
    dmsBox.append(railItem({
      cls: 'dm-rail', unread: true, mentions: mentionCount(d.id), tip: u.displayName, testid: 'rail-dm-' + d.id,
      onClick: () => { go(null, d.id); closeNavIfPhone(); }, content: avatarEl(u, 48),
    }));
  }
  R.rail.append(dmsBox);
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
      extra: inVoice ? h('span', { class: 'rail-voice', attrs: { 'aria-hidden': 'true' } }, icon('speaker', 12)) : null,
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

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function renderHomeSidebar() {
  clear(R.sbHeader);
  R.sbHeader.className = 'sb-header home';
  R.sbHeader.append(h('button', {
    class: 'find-btn', type: 'button', attrs: { 'data-testid': 'open-switcher', 'aria-keyshortcuts': 'Control+K' }, on: { click: () => openSwitcher() },
  }, icon('search', 14), h('span', { text: 'Buscar conversas' }), h('span', { class: 'kbd', text: isMac ? '⌘K' : 'Ctrl K' })));
  clear(R.sbScroll);
  const pending = F.incoming.size;
  R.sbScroll.append(h('button', {
    class: ['sb-nav-item', S.current.channelId == null && 'active'], type: 'button', attrs: { 'data-testid': 'nav-friends', 'aria-current': S.current.channelId == null ? 'page' : null },
    on: { click: () => { go(null, null); closeNavIfPhone(); } },
  }, icon('users', 20), h('span', { text: 'Amigos' }), pending ? h('span', { class: 'badge inline', text: String(pending), attrs: { 'aria-label': `${pending} pedido(s) de amizade` } }) : null));
  R.sbScroll.append(h('div', { class: 'sb-section-title' },
    h('span', { text: 'Mensagens diretas' }),
    iconBtn('plus', 'Nova mensagem direta', () => openNewDm(), { size: 16, cls: 'tiny' })));
  if (!S.dms.size) R.sbScroll.append(h('p', { class: 'muted pad small', text: 'Nenhuma conversa ainda. Adicione amigos em "Amigos" ou clique no nome de alguém em um servidor e escolha "Enviar mensagem".' }));
  const dms = [...S.dms.values()].sort((a, b) => (b.lastMessageId || 0) - (a.lastMessageId || 0) || b.id - a.id);
  for (const d of dms) {
    const u = d.recipient ? S.users.get(d.recipient.id) || d.recipient : null;
    const unread = isUnread(d.id);
    const n = mentionCount(d.id);
    const inCall = (S.voice.get(d.id)?.size || 0) > 0;
    R.sbScroll.append(h('button', {
      class: ['dm-item', S.current.channelId === d.id && 'active', unread && 'unread'],
      type: 'button', attrs: { 'data-testid': 'dm-' + d.id, 'aria-current': S.current.channelId === d.id ? 'page' : null },
      on: { click: () => { go(null, d.id); closeNavIfPhone(); } },
    },
    avatarEl(u, 32, { presence: !!u }),
    h('div', { class: 'dm-text' },
      h('span', { class: 'dm-name', text: u ? u.displayName : 'Conta excluída' }),
      u?.activity ? activityLine(u.activity, 'dm-status') : u?.customStatus ? h('span', { class: 'dm-status', text: u.customStatus }) : null),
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
    class: 'channel-btn', type: 'button',
    attrs: { 'data-testid': 'channel-' + c.id, 'aria-label': (isText ? 'canal de texto ' : 'canal de voz ') + c.name + (n ? `, ${n} menção(ões)` : unread ? ', não lido' : ''), 'aria-current': active ? 'page' : null },
    on: { click: () => { if (isText) go(s.id, c.id); else voice.joinChannel(c.id); closeNavIfPhone(); } },
  }, icon(isText ? 'hash' : 'speaker', 18, 'ch-icon'), h('span', { class: 'ch-name', text: c.name })),
  c.type === 'voice' && vcount ? h('span', { class: 'ch-count', text: `${vcount}/${Math.min(c.userLimit > 0 ? c.userLimit : Infinity, S.limits?.maxVoicePerRoom || 6)}` }) : null,
  n ? h('span', { class: 'badge inline' }, String(n)) : null,
  (manage || can(s.id, P.CREATE_INVITE)) ? h('span', { class: 'ch-tools' },
    can(s.id, P.CREATE_INVITE) ? iconBtn('userPlus', 'Criar convite', () => openInvite(s), { size: 14, cls: 'tiny' }) : null,
    manage ? iconBtn('gear', 'Editar canal', () => openEditChannel(s, c), { size: 14, cls: 'tiny ch-gear' }) : null) : null);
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
    voice.userMutedLocally(st.userId) && st.userId !== S.me.id ? h('span', { attrs: { 'data-tip': 'Silenciado só para você' } }, icon('eyeOff', 14)) : null,
    st.deafened ? icon('headphonesOff', 14, 'red') : st.muted ? icon('micOff', 14, 'red') : null));
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // Na mesma chamada: volume e "silenciar para mim" (só neste aparelho) vêm primeiro.
    const sameCall = st.userId !== S.me.id && voice.currentRoom() != null && S.voice.get(voice.currentRoom())?.has(st.userId);
    contextMenu(e.clientX, e.clientY, [
      sameCall && { label: 'Volume…', icon: 'headphones', onClick: () => voice.openVolumeMenu(st.userId, { x: e.clientX, y: e.clientY }) },
      sameCall && { label: 'Silenciar para mim', checked: voice.userMutedLocally(st.userId), onClick: () => voice.setUserMutedLocally(st.userId, !voice.userMutedLocally(st.userId)) },
      sameCall && 'sep',
      ...memberContextItems(s, st.userId),
    ]);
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
  // No celular o campo de busca não cabe no cabeçalho: um botão abre a busca numa janela.
  const searchBtn = iconBtn('search', 'Buscar mensagens', async () => {
    const q = await promptDialog({ title: 'Buscar mensagens', label: 'O que você procura?', confirmLabel: 'Buscar', maxLength: 200, help: 'Dica: de:usuario, tem:imagem, tem:arquivo, tem:link' + (serverId != null ? ', em:canal' : '') + '.' });
    if (q?.trim()) openSearch(q.trim());
  }, { cls: 'header-search-btn' });

  R.header.append(iconBtn('menu', 'Abrir navegação', () => toggleNav(), { cls: 'mobile-nav-btn' }));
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
      // Computador: liga/desliga a coluna de membros (e lembra a escolha). Tablet/celular: abre a gaveta.
      const shown = isCompact() ? membersOpen() : S.showMembers;
      right.append(
        iconBtn('pin', 'Mensagens fixadas', (e) => openPins(c.id, e.currentTarget)),
        iconBtn('users', shown ? 'Ocultar lista de membros' : 'Mostrar lista de membros', () => {
          if (isCompact()) { setMembersOpen(!membersOpen()); return; }
          S.showMembers = !S.showMembers;
          localStorage.setItem('papo.members', S.showMembers ? '1' : '0');
          renderHeader(); renderMembers();
        }, { active: shown }),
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
    R.header.append(icon('users', 20, 'header-icon'), h('h1', { class: 'header-title', text: 'Amigos' }));
  }
  if (channelId != null) right.append(searchInput, searchBtn);
  right.append(iconBtn('inbox', 'Menções recentes', (e) => openMentions(e.currentTarget)));
  R.header.append(right);
}

// ===================================================================== lista de membros
export function renderMembers() {
  if (!R.members) return;
  clear(R.members);
  const { serverId, channelId } = S.current;
  // No tablet/celular a lista fica pronta fora da tela (gaveta); aparece com o botão ou deslizando.
  const compact = isCompact();
  const show = serverId != null && channelId != null && (compact || (S.showMembers && R.side.classList.contains('hidden')));
  R.members.classList.toggle('hidden', !show);
  if (!show) { if (membersOpen()) setMembersOpen(false); return; }
  const map = S.members.get(serverId);
  if (!map) { R.members.append(skeletonMembers()); emit('need-members', serverId); return; }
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
        off ? null : x.u.activity ? activityLine(x.u.activity, 'member-status') : x.u.customStatus ? h('span', { class: 'member-status', text: x.u.customStatus }) : null));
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
      class: 'me-btn', type: 'button', attrs: { 'aria-label': 'Abrir o seu perfil (status, áudio e configurações)', 'aria-haspopup': 'dialog', 'data-testid': 'me-button' },
      on: {
        click: (e) => {
          // currentTarget só vale durante o clique: pega a âncora antes do import assíncrono.
          const anchor = e.currentTarget.closest('.user-panel') || e.currentTarget;
          import('./userPanel.js').then((m) => m.openUserPanel(anchor)).catch(toastError);
        },
      },
    },
    avatarEl(me, 32, { presence: true }),
    h('div', { class: 'me-text' },
      h('span', { class: 'me-name' }, h('span', { class: 'ellipsis', text: me.displayName }), me.plus ? plusBadge(true) : null),
      me.activity ? activityLine(me.activity, 'me-sub') : h('span', { class: 'me-sub', text: me.customStatus || '@' + me.username }))),
    h('div', { class: 'me-tools' },
      withAudioMenu(iconBtn(prefs.muted ? 'micOff' : 'mic', prefs.muted ? 'Ativar microfone (clique direito: opções de áudio)' : 'Silenciar microfone (clique direito: opções de áudio)', () => voice.toggleMute(), { cls: prefs.muted ? 'red' : '' })),
      withAudioMenu(iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio (clique direito: opções de áudio)' : 'Ensurdecer (clique direito: opções de áudio)', () => voice.toggleDeafen(), { cls: prefs.deafened ? 'red' : '' })),
      iconBtn('gear', 'Configurações do usuário', () => openUserSettings())),
  );
}

/** Clique com o botão direito no microfone/fone: escolher entrada, saída e supressão de ruído. */
function withAudioMenu(btn) {
  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const r = btn.getBoundingClientRect();
    voice.openAudioMenu(r.left, r.top).catch((err) => toastError(err));
  });
  return btn;
}

export { toast };
