// Estrutura da tela: doca (servidores + você), barra lateral, cabeçalho, membros e palco.
// A doca (Etapa 12) é um cartão vertical recuado: a lista de servidores rola em cima e, no pé, ficam os
// controles de áudio e o seu avatar (abre o painel com status, perfil e configurações).
import { h, icon, iconBtn, clear, initials } from './dom.js';
import {
  S, P, can, nameOf, userColor, isUnread, mentionCount, ROLE_NAMES, PRESENCE_LABEL, saveCollapsed, emit, on, myVoiceChannel,
  canManageChannel, voiceCap,
} from './state.js';
import { PUT, POST, DELETE, fileUrl } from './api.js';
import { avatarEl, contextMenu, popout, toastError, plusBadge, toast, skeletonMembers, promptDialog, confirmDialog, modal } from './ui.js';
import { go } from './nav.js';
import { logo } from './auth.js';
import * as voice from './voice.js';
import * as outbox from './outbox.js';
import { openProfileCard, openUserSettings } from './profile.js';
import {
  openServerMenu, openAddServer, openCreateChannel, openEditChannel, openNewDm, openInvite, openServerSettings,
  openCreateCategory, openEditCategory, memberContextItems,
} from './serverSettings.js';
import { openSearch, openPins, openMentions } from './panels.js';
import { F, friendsTabs, openFriendsTab } from './friends.js';
import { openSwitcher } from './switcher.js';
import { activityLine } from './activity.js';
import { isCompact, toggleNav, closeNavIfPhone, membersOpen, setMembersOpen } from './shell.js';

export const R = {};

export function buildLayout(root) {
  clear(root);
  R.railScroll = h('nav', { class: 'rail-scroll', attrs: { 'aria-label': 'Servidores' } });
  R.userPanel = h('div', { class: 'user-panel', attrs: { role: 'group', 'aria-label': 'Você' } });
  R.rail = h('div', { class: 'rail' }, h('div', { class: 'rail-dock' }, R.railScroll, R.userPanel));
  R.sbHeader = h('header', { class: 'sb-header' });
  R.sbScroll = h('div', { class: 'sb-scroll' });
  R.voicePanel = h('div', { class: 'voice-panel-slot' });
  R.sidebar = h('aside', { class: 'sidebar' }, R.sbHeader, R.sbScroll, R.voicePanel);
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
  if (!R.railScroll) return;
  clear(R.railScroll);
  let dmMentions = 0;
  for (const d of S.dms.values()) dmMentions += mentionCount(d.id);
  R.railScroll.append(railItem({
    active: S.current.serverId == null, tip: 'Início: amigos e mensagens diretas', mentions: dmMentions, cls: 'home', testid: 'home',
    onClick: () => go(null, S.current.serverId == null ? S.current.channelId : null), content: logo(28),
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
  R.railScroll.append(dmsBox);
  R.railScroll.append(h('div', { class: 'rail-sep' }));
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
  R.railScroll.append(list);
  R.railScroll.append(railItem({ tip: 'Adicionar um servidor', cls: 'add', onClick: () => openAddServer(), content: icon('plus', 22), testid: 'add-server' }));
}

function markServerRead(s) { markRead(s.channels); }

/** Marca como lidos os canais de texto da lista (servidor inteiro, uma categoria ou um canal). */
function markRead(channels) {
  for (const c of channels) {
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
    const flag = outboxFlag(d.id, S.current.channelId === d.id);
    R.sbScroll.append(h('button', {
      class: ['dm-item', S.current.channelId === d.id && 'active', unread && 'unread'],
      type: 'button', attrs: { 'data-testid': 'dm-' + d.id, 'aria-current': S.current.channelId === d.id ? 'page' : null, 'aria-label': flag ? `${u ? u.displayName : 'Conta excluída'}${flag.say}` : null },
      on: { click: () => { go(null, d.id); closeNavIfPhone(); } },
    },
    avatarEl(u, 32, { presence: !!u }),
    h('div', { class: 'dm-text' },
      h('span', { class: 'dm-name', text: u ? u.displayName : 'Conta excluída' }),
      u?.activity ? activityLine(u.activity, 'dm-status') : u?.customStatus ? h('span', { class: 'dm-status', text: u.customStatus }) : null),
    inCall ? h('span', { class: 'dm-call', attrs: { 'data-tip': 'Chamada em andamento' } }, icon('phone', 14)) : null,
    flag?.el || null,
    n ? h('span', { class: 'badge inline' }, String(n)) : null));
  }
}

/**
 * Indicador da fila de envio deste aparelho (outbox.js): alerta se a conversa tem mensagem não enviada; lápis se tem
 * rascunho (menos na conversa aberta, onde o texto já está no campo). say: o mesmo, para leitores de tela.
 */
function outboxFlag(channelId, active) {
  const unsent = outbox.unsentCount(channelId);
  if (unsent) {
    const tip = unsent === 1 ? 'Mensagem não enviada' : `${unsent} mensagens não enviadas`;
    return { say: ', ' + tip.toLowerCase(), el: h('span', { class: 'ob-flag unsent', attrs: { 'data-tip': tip, 'data-testid': 'unsent-' + channelId } }, icon('alert', 14)) };
  }
  if (!active && outbox.hasDraft(channelId)) {
    return { say: ', com rascunho', el: h('span', { class: 'ob-flag draft', attrs: { 'data-tip': 'Rascunho', 'data-testid': 'draft-' + channelId } }, icon('edit', 12)) };
  }
  return null;
}

let drag = null;

function renderServerSidebar(s) {
  if (!s) return;
  clear(R.sbHeader);
  R.sbHeader.className = 'sb-header server' + (s.banner ? ' with-banner' : '');
  if (s.banner) R.sbHeader.append(h('div', { class: 'sb-banner' }, h('img', { src: fileUrl(s.banner), alt: '' })));
  R.sbHeader.append(h('button', {
    class: 'server-name-btn', type: 'button', attrs: { 'data-testid': 'server-menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    on: { click: (e) => openServerMenu(s, e.currentTarget) },
  }, s.banner ? null : h('span', { class: ['sb-server-icon', s.icon && 'has-icon'], attrs: { 'aria-hidden': 'true' } }, serverIcon(s, 24)),
  h('span', { class: 'ellipsis', text: s.name }), icon('chevronDown', 18)));

  clear(R.sbScroll);
  const manage = can(s.id, P.MANAGE_CHANNELS);
  const cats = [...s.categories].sort((a, b) => a.position - b.position || a.id - b.id);
  const chans = [...s.channels].sort((a, b) => a.position - b.position || a.id - b.id);
  const groups = [{ cat: null, list: chans.filter((c) => c.categoryId == null) }, ...cats.map((c) => ({ cat: c, list: chans.filter((x) => x.categoryId === c.id) }))];

  groups.forEach((g, gi) => {
    const collapsed = g.cat && S.collapsed.has('cat:' + g.cat.id);
    if (g.cat) {
      const toggle = () => { const k = 'cat:' + g.cat.id; if (S.collapsed.has(k)) S.collapsed.delete(k); else S.collapsed.add(k); saveCollapsed(); renderSidebar(); };
      // Categoria recolhida não esconde novidade: ponto de "não lido" e o total de menções dos canais dela.
      const texts = g.list.filter((c) => c.type === 'text');
      const unread = collapsed && texts.some((c) => isUnread(c.id));
      const mentions = collapsed ? texts.reduce((n, c) => n + mentionCount(c.id), 0) : 0;
      const head = h('div', { class: ['cat-head', collapsed && 'collapsed', unread && 'unread'], dataset: { cat: g.cat.id } },
        h('button', {
          class: 'cat-toggle', type: 'button',
          attrs: { 'aria-expanded': String(!collapsed), 'aria-label': `categoria ${g.cat.name}${mentions ? `, ${mentions} menção(ões)` : unread ? ', com mensagens não lidas' : ''}` },
          on: { click: toggle },
        }, h('span', { class: 'cat-name', text: g.cat.name }), unread && !mentions ? h('span', { class: 'cat-dot', attrs: { 'aria-hidden': 'true' } }) : null, icon('chevronDown', 14, 'chev')),
        mentions ? h('span', { class: 'badge inline', attrs: { 'aria-hidden': 'true' } }, String(mentions)) : null,
        manage ? iconBtn('plus', 'Criar canal', () => openCreateChannel(s, g.cat.id), { size: 16, cls: 'tiny' }) : null);
      // Menu da categoria: recolher e marcar como lida para todos; criar, editar, mover e excluir só para quem
      // gerencia os canais do servidor (o servidor confere de novo cada uma dessas ações).
      const first = gi === 1;
      const last = gi === groups.length - 1;
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const anyUnread = texts.some((c) => isUnread(c.id));
        contextMenu(e.clientX, e.clientY, [
          { label: collapsed ? 'Expandir categoria' : 'Recolher categoria', onClick: toggle },
          anyUnread && { label: 'Marcar como lida', icon: 'check', onClick: () => markRead(texts) },
          'sep',
          manage && { label: 'Criar canal', icon: 'plusCircle', onClick: () => openCreateChannel(s, g.cat.id) },
          manage && { label: 'Editar categoria', icon: 'edit', onClick: () => openEditCategory(s, g.cat) },
          manage && !first && { label: 'Mover para cima', icon: 'arrowUp', onClick: () => moveCategory(s, g.cat.id, -1) },
          manage && !last && { label: 'Mover para baixo', icon: 'arrowDown', onClick: () => moveCategory(s, g.cat.id, 1) },
          'sep',
          manage && { label: 'Excluir categoria', icon: 'trash', danger: true, onClick: () => deleteCategory(s, g.cat) },
        ], { title: g.cat.name });
      });
      if (manage) makeDraggable(head, s, 'category', g.cat.id);
      R.sbScroll.append(head);
    }
    g.list.forEach((c, i) => {
      const inVoice = c.type === 'voice' ? [...(S.voice.get(c.id)?.values() || [])] : [];
      if (collapsed && S.current.channelId !== c.id && !inVoice.length) return;
      R.sbScroll.append(channelRow(s, c, manage, { first: i === 0, last: i === g.list.length - 1 }));
      if (c.type === 'voice' && inVoice.length) {
        const list = h('div', { class: 'voice-users' });
        for (const st of inVoice.sort((a, b) => a.joinedAt - b.joinedAt)) list.append(voiceUserRow(s, st));
        R.sbScroll.append(list);
      }
    });
  });
  if (!s.channels.length) {
    // Servidor sem canal visível: quem gerencia ganha o atalho para criar o primeiro.
    R.sbScroll.append(h('div', { class: 'sb-empty' },
      h('p', { class: 'muted small', text: manage ? 'Este servidor ainda não tem canais.' : 'Nenhum canal disponível para você ainda.' }),
      manage ? h('button', { class: 'btn primary small', type: 'button', attrs: { 'data-testid': 'sb-create-channel' }, on: { click: () => openCreateChannel(s, null) } }, icon('plusCircle', 16), h('span', { text: 'Criar canal' })) : null));
  }
}

async function deleteChannel(c) {
  if (!(await confirmDialog({ title: 'Excluir canal', message: `Tem certeza de que deseja excluir ${c.type === 'text' ? '#' : ''}${c.name}? Todas as mensagens serão apagadas. Não dá para desfazer.`, confirmLabel: 'Excluir canal', danger: true }))) return;
  try { await DELETE(`/api/channels/${c.id}`); toast('Canal excluído.'); } catch (e) { toastError(e); }
}

async function deleteCategory(s, cat) {
  if (!(await confirmDialog({ title: 'Excluir categoria', message: `Excluir a categoria "${cat.name}"? Os canais dela ficam sem categoria (não são apagados).`, confirmLabel: 'Excluir categoria', danger: true }))) return;
  try { await DELETE(`/api/categories/${cat.id}`); toast('Categoria excluída.'); } catch (e) { toastError(e); }
}

/** "Mover para…": escolhe a categoria de destino (o canal vai para o fim dela). Só quem gerencia os canais do servidor. */
function moveToCategory(s, c) {
  const cats = [...s.categories].sort((a, b) => a.position - b.position || a.id - b.id);
  const options = [{ id: null, name: 'Sem categoria' }, ...cats].filter((x) => x.id !== (c.categoryId ?? null));
  const pick = (id) => {
    const { cats: order, lists } = currentLayout(s);
    for (const list of lists.values()) { const i = list.indexOf(c.id); if (i >= 0) list.splice(i, 1); }
    lists.get(id)?.push(c.id);
    saveLayout(s, order, lists);
  };
  let dlg;
  dlg = modal({
    title: `Mover ${c.type === 'text' ? '#' : ''}${c.name}`,
    subtitle: 'Escolha a categoria. O canal vai para o fim da lista dela.',
    cls: 'move-modal',
    body: h('div', { class: 'move-list', attrs: { role: 'list' } }, options.map((o) => h('button', {
      class: 'move-option', type: 'button', attrs: { role: 'listitem', 'data-testid': 'move-to-' + (o.id ?? 'none') },
      on: { click: () => { dlg.close(); pick(o.id); } },
    }, icon(o.id == null ? 'hash' : 'folder', 18), h('span', { class: 'ellipsis', text: o.name })))),
    actions: [{ label: 'Cancelar', kind: 'link' }],
  });
  setTimeout(() => dlg.el.querySelector('.move-option')?.focus({ preventScroll: true }), 40);
}

function channelRow(s, c, manage, { first = false, last = false } = {}) {
  const isText = c.type === 'text';
  const active = isText && S.current.channelId === c.id;
  const unread = isText && isUnread(c.id);
  const n = isText ? mentionCount(c.id) : 0;
  const vcount = c.type === 'voice' ? S.voice.get(c.id)?.size || 0 : 0;
  const connected = c.type === 'voice' && myVoiceChannel() === c.id;
  // Editar: quem gerencia os canais do servidor ou só este canal. Mover/arrastar: só quem gerencia os canais.
  const editable = canManageChannel(s.id, c);
  const flag = isText ? outboxFlag(c.id, active) : null;
  const row = h('div', {
    class: ['channel', c.type, active && 'active', unread && 'unread', connected && 'connected'],
    dataset: { channel: c.id },
  },
  h('button', {
    class: 'channel-btn', type: 'button',
    attrs: { 'data-testid': 'channel-' + c.id, 'aria-label': (isText ? 'canal de texto ' : 'canal de voz ') + (c.private ? 'privado ' : '') + c.name + (n ? `, ${n} menção(ões)` : unread ? ', não lido' : '') + (flag?.say || ''), 'aria-current': active ? 'page' : null },
    on: {
      click: () => { if (isText) go(s.id, c.id); else voice.joinChannel(c.id); closeNavIfPhone(); },
      // Nome cortado pelas reticências: a dica mostra o nome inteiro.
      pointerenter: (e) => { const nm = e.currentTarget.querySelector('.ch-name'); if (nm.scrollWidth > nm.clientWidth + 1) e.currentTarget.dataset.tip = c.name; else delete e.currentTarget.dataset.tip; },
    },
  }, icon(isText ? 'hash' : 'speaker', 18, 'ch-icon'), h('span', { class: 'ch-name', text: c.name }),
  // Canal privado: cadeado depois do nome (só chega a quem já vê o canal; não diz quem foi liberado).
  c.private ? h('span', { class: 'ch-lock', attrs: { 'data-testid': 'channel-lock', 'data-tip': 'Canal privado' } }, icon('lock', 12)) : null),
  c.type === 'voice' && vcount ? h('span', { class: 'ch-count', text: `${vcount}/${Math.min(c.userLimit > 0 ? c.userLimit : Infinity, voiceCap())}` }) : null,
  flag?.el || null,
  n ? h('span', { class: 'badge inline' }, String(n)) : null,
  (editable || can(s.id, P.CREATE_INVITE)) ? h('span', { class: 'ch-tools' },
    can(s.id, P.CREATE_INVITE) ? iconBtn('userPlus', 'Criar convite', () => openInvite(s), { size: 14, cls: 'tiny' }) : null,
    editable ? iconBtn('gear', 'Editar canal', () => openEditChannel(s, c), { size: 14, cls: 'tiny ch-gear' }) : null) : null);
  // Menu do canal: só o que a pessoa pode fazer (o servidor confere de novo cada ação).
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const canInvite = can(s.id, P.CREATE_INVITE);
    contextMenu(e.clientX, e.clientY, [
      isText && unread && { label: 'Marcar como lido', icon: 'check', onClick: () => markRead([c]) },
      !isText && !connected && { label: 'Entrar no canal de voz', icon: 'phone', onClick: () => voice.joinChannel(c.id) },
      !isText && connected && { label: 'Desconectar', icon: 'phoneOff', danger: true, onClick: () => voice.leave() },
      canInvite && { label: 'Convidar pessoas', icon: 'userPlus', onClick: () => openInvite(s) },
      'sep',
      editable && { label: 'Editar canal', icon: 'gear', onClick: () => openEditChannel(s, c) },
      manage && !first && { label: 'Mover para cima', icon: 'arrowUp', onClick: () => moveChannel(s, c.id, -1) },
      manage && !last && { label: 'Mover para baixo', icon: 'arrowDown', onClick: () => moveChannel(s, c.id, 1) },
      manage && s.categories.length > 0 && { label: 'Mover para categoria…', icon: 'folder', onClick: () => moveToCategory(s, c) },
      'sep',
      editable && { label: 'Excluir canal', icon: 'trash', danger: true, onClick: () => deleteChannel(c) },
      'sep',
      { label: 'Copiar ID do canal', icon: 'copy', onClick: () => navigator.clipboard?.writeText(String(c.id)) },
    ], { title: (isText ? '#' : '') + c.name });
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
  // O cabeçalho é refeito quando presença, servidores ou abas mudam: guarda o foco (e o que estava sendo
  // digitado na busca) para devolver depois, sem tirar quem navega pelo teclado do lugar.
  const was = R.header.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = was ? was.dataset.testid || was.getAttribute('aria-label') : null;
  const typed = was?.matches('.header-search') ? { v: was.value, a: was.selectionStart, b: was.selectionEnd } : null;
  clear(R.header);
  R.header.classList.remove('friends-head', 'dm-head');
  const { serverId, channelId } = S.current;
  const right = h('div', { class: 'header-tools' });
  const searchInput = h('input', {
    class: 'header-search', type: 'search', placeholder: 'Buscar', attrs: { 'aria-label': 'Buscar mensagens', 'data-testid': 'search-input' },
  });
  searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && searchInput.value.trim()) openSearch(searchInput.value.trim()); });
  // O ícone fica junto do campo (o rótulo acessível continua no aria-label do campo).
  const searchWrap = h('div', { class: 'header-search-wrap' }, icon('search', 16), searchInput);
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
    if (u) {
      // Quem é a outra pessoa: foto com presença, nome (abre o perfil) e o status por extenso.
      const p = u.presence || 'offline';
      const openCard = (e) => openProfileCard(u.id, R.header.querySelector('.dm-head-name') || e.currentTarget, null);
      R.header.classList.add('dm-head');
      R.header.append(
        h('button', { class: 'dm-head-avatar', type: 'button', attrs: { tabindex: '-1', 'aria-hidden': 'true' }, on: { click: openCard } }, avatarEl(u, 28, { frame: null })),
        h('div', { class: 'dm-head-text' },
          h('h1', { class: 'header-title' }, h('button', {
            class: 'dm-head-name', type: 'button', text: u.displayName, attrs: { 'data-tip': 'Ver perfil', 'data-testid': 'dm-head-name' }, on: { click: openCard },
          })),
          h('span', { class: 'dm-head-status', attrs: { 'data-testid': 'dm-head-status' } },
            h('span', { class: ['presence-dot', p], attrs: { 'aria-hidden': 'true' } }),
            h('span', { class: 'ellipsis', text: PRESENCE_LABEL[p] + (u.customStatus && p !== 'offline' ? ' · ' + u.customStatus : '') }))),
      );
    } else {
      R.header.append(h('span', { class: 'header-at' }, icon('at', 20)), h('h1', { class: 'header-title', text: 'Conta excluída' }));
    }
    if (u) {
      right.append(
        iconBtn('phone', 'Iniciar chamada de voz', () => voice.joinChannel(channelId)),
        iconBtn('video', 'Iniciar chamada de vídeo', () => voice.joinChannel(channelId, { video: true })),
      );
    }
    right.append(iconBtn('pin', 'Mensagens fixadas', (e) => openPins(channelId, e.currentTarget)));
  } else {
    // Amigos: título e abas numa barra só (no tablet e no celular as abas descem para uma segunda linha do
    // mesmo cabeçalho e "Adicionar amigo" vira um botão na linha do título, sem cobrir o contador de pendentes).
    R.header.classList.add('friends-head');
    R.header.append(icon('users', 20, 'header-icon'), h('h1', { class: 'header-title', text: 'Amigos' }),
      h('span', { class: 'header-divider friends-divider' }), friendsTabs());
    right.append(h('button', {
      class: ['btn', 'primary', 'small', 'friends-add-head', F.tab === 'add' && 'active'], type: 'button',
      attrs: { 'data-testid': 'friends-add', 'aria-label': 'Adicionar amigo', 'aria-pressed': String(F.tab === 'add') },
      on: { click: () => openFriendsTab('add') },
    }, icon('userPlus', 16), h('span', { text: 'Adicionar' })));
  }
  if (channelId != null) right.append(searchWrap, searchBtn);
  right.append(iconBtn('inbox', 'Menções recentes', (e) => openMentions(e.currentTarget)));
  R.header.append(right);
  if (focusKey) {
    const back = [...R.header.querySelectorAll('button, input')].find((e) => (e.dataset.testid || e.getAttribute('aria-label')) === focusKey && e.getClientRects().length);
    if (back) {
      if (typed) { back.value = typed.v; back.setSelectionRange?.(typed.a, typed.b); }
      back.focus({ preventScroll: true });
    }
  }
}

// O botão "Adicionar amigo" do cabeçalho acompanha a aba aberta.
on('friends-tab', () => {
  const b = R.header?.querySelector('.friends-add-head');
  if (b) { b.classList.toggle('active', F.tab === 'add'); b.setAttribute('aria-pressed', String(F.tab === 'add')); }
});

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
    // Cabeçalho do grupo: nome + contador em etiqueta.
    R.members.append(h('h3', { class: 'members-title' }, h('span', { text: title }), h('span', { class: 'members-count', text: String(list.length) })));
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
          x.m.role === 'owner' ? h('span', { class: 'crown', attrs: { 'data-tip': 'Dono do servidor' } }, icon('key', 14)) : null,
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
  // No pé da doca: microfone, fone e engrenagem (empilhados) e, por último, o seu avatar. O nome, o status e a
  // atividade aparecem na dica e no painel que o avatar abre.
  const sub = me.activity ? null : me.customStatus || PRESENCE_LABEL[me.presenceSetting] || '';
  R.userPanel.append(
    h('div', { class: 'me-tools' },
      withAudioMenu(iconBtn(prefs.muted || voice.speakBlocked() ? 'micOff' : 'mic',
        voice.speakBlocked() ? 'Sem permissão para falar neste canal (clique direito: opções de áudio)' : prefs.muted ? 'Ativar microfone (clique direito: opções de áudio)' : 'Silenciar microfone (clique direito: opções de áudio)',
        () => voice.toggleMute(), { cls: prefs.muted || voice.speakBlocked() ? 'red' : '' })),
      withAudioMenu(iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio (clique direito: opções de áudio)' : 'Ensurdecer (clique direito: opções de áudio)', () => voice.toggleDeafen(), { cls: prefs.deafened ? 'red' : '' })),
      gearWithReports()),
    h('button', {
      class: 'me-btn', type: 'button',
      attrs: { 'aria-label': `Abrir o seu perfil, ${me.displayName} (status, áudio e configurações)`, 'aria-haspopup': 'dialog', 'data-testid': 'me-button', 'data-tip': sub ? `${me.displayName} · ${sub}` : me.displayName },
      on: {
        click: (e) => {
          // currentTarget só vale durante o clique: pega a âncora antes do import assíncrono.
          const anchor = e.currentTarget.closest('.user-panel') || e.currentTarget;
          import('./userPanel.js').then((m) => m.openUserPanel(anchor)).catch(toastError);
        },
      },
    },
    avatarEl(me, 40, { presence: true })),
  );
}

/** Engrenagem das configurações; para a equipe do Papo, com o número de denúncias esperando análise. */
function gearWithReports() {
  const n = (S.me.admin || S.me.moderator) ? S.modPending : 0;
  const label = n ? `Configurações do usuário (${n === 1 ? '1 denúncia esperando' : n + ' denúncias esperando'} análise)` : 'Configurações do usuário';
  const btn = iconBtn('gear', label, () => openUserSettings(), { cls: n ? 'dn-gear' : '' });
  if (n) btn.append(h('span', { class: 'dn-gear-badge', attrs: { 'aria-hidden': 'true', 'data-testid': 'dn-gear-badge' }, text: n > 99 ? '99+' : String(n) }));
  return btn;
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
