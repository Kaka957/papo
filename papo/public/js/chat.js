// Área de conversa: mensagens, composição, anexos, respostas, edição, reações e "digitando".
import { h, icon, iconBtn, clear, fmtTime, fmtStamp, fmtFull, fmtLongDate, sameDay, fmtSize } from './dom.js';
import { S, P, can, nameOf, userColor, findChannel, emit, on, putUser, memberOf, CHANNEL_PERM, canInChannel, canManageChannel } from './state.js';
import { GET, POST, PATCH, PUT, DELETE, upload, fileUrl } from './api.js';
import { avatarEl, contextMenu, toast, toastError, confirmDialog, lightbox, plusBadge, modal, promptDialog, skeletonMessages, sheetMenus, closePopout, hasLayer } from './ui.js';
import { renderFriendsHome } from './friends.js';
import { renderContent, plainText, isEmojiOnly } from './markdown.js';
import { openEmojiPicker, emojiNode, replaceShortcodes, quickReactions, rememberEmoji } from './emoji.js';
import { openProfileCard } from './profile.js';
import { openPins } from './panels.js';
import { R } from './layout.js';
import { openNewDm, openInvite, openEditChannel } from './serverSettings.js';
import * as outbox from './outbox.js';

const GROUP_MS = 7 * 60_000;
let C = null; // estado da tela atual de conversa
const pendingAtts = [];
let replyTo = null;
let editingId = null;
let lastTypingSent = 0;
let unreadMarker = null;

function store(channelId) {
  if (!S.messages.has(channelId)) S.messages.set(channelId, { list: [], hasMore: true, loaded: false, history: false });
  return S.messages.get(channelId);
}

// ===================================================================== abrir conversa
export async function openChat(channelId, { messageId = null } = {}) {
  C?.composer?.flushDraft?.(); // o que estava sendo escrito na conversa anterior fica como rascunho
  C?.resizeObs?.disconnect();
  clear(R.chat);
  pendingAtts.length = 0;
  replyTo = null;
  editingId = null;
  closeSide();
  if (channelId == null) {
    C = null;
    R.chat.append(homeWelcome());
    kickRetry();
    return;
  }
  const found = findChannel(channelId);
  if (!found) return;
  const { channel, server, dm } = found;
  const rs = S.readStates.get(channelId);
  unreadMarker = rs && (S.lastMessageIds.get(channelId) || 0) > (rs.lastReadId || 0) ? rs.lastReadId || 0 : null;

  // A lista recebe foco (Tab) e as setas andam entre as mensagens; Enter abre as ações da mensagem.
  const list = h('div', { class: 'messages', attrs: { role: 'log', 'aria-live': 'polite', 'aria-label': 'Mensagens', tabindex: '0', 'data-testid': 'messages' } });
  list.addEventListener('keydown', onListKey);
  const scroller = h('div', { class: 'scroller' }, list);
  const historyBar = h('div', { class: 'history-bar hidden' },
    h('span', { text: 'Você está vendo mensagens antigas' }),
    h('button', { class: 'link', type: 'button', text: 'Ir para o presente', on: { click: () => jumpToPresent() } }));
  const newBar = h('button', { class: 'new-bar hidden', type: 'button', on: { click: () => scrollToBottom(true) } }, 'Novas mensagens abaixo ', icon('arrowDown', 14));
  const typing = h('div', { class: 'typing', attrs: { 'aria-live': 'polite' } });
  const composer = buildComposer(channel, server, dm);
  const wrap = h('div', { class: 'messages-wrap' }, historyBar, scroller, newBar);
  R.chat.append(wrap, typing, composer.el);
  C = { channelId, channel, server, dm, list, scroller, historyBar, newBar, typing, composer, loadingOlder: false, stick: true,
    canSend: !!dm || canInChannel(channel, CHANNEL_PERM.SEND_MESSAGES) };

  scroller.addEventListener('scroll', onScroll);
  // Se a área do chat muda de tamanho (painel da chamada abre/fecha, imagem carrega,
  // janela redimensionada) e você estava no fim, continua no fim.
  C.resizeObs = new ResizeObserver(() => {
    if (C?.scroller !== scroller || !C.stick) return;
    scroller.scrollTop = scroller.scrollHeight;
    ackSoon();
  });
  C.resizeObs.observe(scroller);
  C.resizeObs.observe(list);
  setupDrop(R.chat);

  const st = store(channelId);
  if (messageId) await loadAround(channelId, messageId);
  else if (!st.loaded || st.history) {
    list.append(skeletonMessages(7));
    try {
      const { messages } = await GET(`/api/channels/${channelId}/messages?limit=50`);
      if (C?.channelId !== channelId) return;
      messages.forEach((m) => m.author && putUser(m.author));
      st.list = messages;
      st.hasMore = messages.length === 50;
      st.loaded = true;
      st.history = false;
    } catch (e) {
      toastError(e);
    }
  }
  if (C?.channelId !== channelId) return;
  mergeOutbox(channelId);
  renderList();
  if (messageId) highlight(messageId);
  else scrollToBottom();
  renderTyping();
  composer.focus();
  ackSoon();
  kickRetry();
}

/**
 * Junta à conversa as mensagens deste aparelho que o servidor ainda não confirmou (fila de envio). Sem isto, uma
 * reconexão (que recarrega as conversas) ou recarregar a página fazia as mensagens pendentes ou com erro sumirem.
 * As que o servidor já tem (o mesmo nonce na lista) saem da fila.
 */
function mergeOutbox(channelId) {
  const st = store(channelId);
  if (!st.loaded || st.history) return;
  const local = new Set();
  const confirmed = new Set();
  for (const x of st.list) if (x.nonce) (x.pending || x.failed ? local : confirmed).add(x.nonce);
  for (const e of outbox.entriesFor(channelId)) {
    if (confirmed.has(e.nonce)) { outbox.remove(e.nonce); continue; }
    if (local.has(e.nonce)) continue;
    const m = outbox.toMessage(e);
    if (inflight.has(e.nonce)) Object.assign(m, { failed: false, pending: true, error: null });
    st.list.push(m);
  }
}

function homeWelcome() {
  return h('div', { class: 'home-welcome' },
    renderFriendsHome(),
    h('div', { class: 'home-actions' },
      h('button', { class: 'btn secondary', type: 'button', text: 'Começar uma conversa', on: { click: () => openNewDm() } }),
      h('button', { class: 'btn secondary', type: 'button', text: 'Criar ou entrar em um servidor', on: { click: () => import('./serverSettings.js').then((m) => m.openAddServer()) } })));
}

async function loadAround(channelId, messageId) {
  const st = store(channelId);
  const { messages } = await GET(`/api/channels/${channelId}/messages?around=${messageId}&limit=50`);
  messages.forEach((m) => m.author && putUser(m.author));
  st.list = messages;
  st.loaded = true;
  st.hasMore = true;
  const last = messages[messages.length - 1]?.id || 0;
  st.history = last < (S.lastMessageIds.get(channelId) || 0);
}

async function jumpToPresent() {
  const st = store(C.channelId);
  st.loaded = false;
  st.history = false;
  await openChat(C.channelId);
}

export function jumpTo(channelId, messageId) {
  if (C?.channelId === channelId) {
    const el = C.list.querySelector(`[data-id="${messageId}"]`);
    if (el) { highlight(messageId); return; }
    loadAround(channelId, messageId).then(() => { renderList(); highlight(messageId); }).catch(toastError);
    return;
  }
  const f = findChannel(channelId);
  if (!f) return;
  import('./nav.js').then(({ go }) => go(f.server?.id ?? null, channelId, { messageId }));
}

function highlight(messageId) {
  const el = C?.list.querySelector(`[data-id="${messageId}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 2000);
}

// ===================================================================== renderização da lista
function isGrouped(prev, m) {
  return prev && prev.type === 0 && m.type === 0 && !m.replyTo && prev.author?.id === m.author?.id
    && m.createdAt - prev.createdAt < GROUP_MS && sameDay(prev.createdAt, m.createdAt);
}

function renderList() {
  if (!C) return;
  const st = store(C.channelId);
  clear(C.list);
  if (!st.hasMore) C.list.append(channelWelcome());
  else C.list.append(h('div', { class: 'load-older' }, skeletonMessages(2)));
  let prev = null;
  let markerDone = false;
  for (const m of st.list) {
    if (!prev || !sameDay(prev.createdAt, m.createdAt)) C.list.append(h('div', { class: 'day-divider' }, h('span', { text: fmtLongDate(m.createdAt) })));
    if (!markerDone && unreadMarker != null && m.id > unreadMarker && m.author?.id !== S.me.id) {
      C.list.append(h('div', { class: 'unread-divider', attrs: { role: 'separator', 'aria-label': 'Novas mensagens' } }, h('span', { text: 'Novas mensagens' })));
      markerDone = true;
    }
    C.list.append(messageEl(m, isGrouped(prev, m) && !(markerDone && prev && prev.id <= unreadMarker)));
    prev = m;
  }
  C.historyBar.classList.toggle('hidden', !st.history);
}

function channelWelcome() {
  const { channel, server, dm } = C;
  if (dm) {
    const u = dm.recipient ? S.users.get(dm.recipient.id) || dm.recipient : null;
    return h('div', { class: 'channel-welcome', attrs: { 'data-testid': 'welcome' } },
      avatarEl(u, 80),
      h('h2', { text: u ? u.displayName : 'Conta excluída' }),
      u ? h('p', { class: 'muted' }, 'Aqui começa a sua conversa com ', h('strong', { text: '@' + u.username }), '. O que vocês mandarem fica guardado a partir daqui.') : null,
      u ? h('div', { class: 'welcome-actions' },
        h('button', { class: 'btn secondary small', type: 'button', on: { click: (e) => openProfileCard(u.id, e.currentTarget, null) } }, icon('info', 16), h('span', { text: 'Ver perfil' }))) : null);
  }
  const isSystem = server?.systemChannelId === channel.id;
  // Atalhos só para quem pode usar (convidar / editar o canal); o servidor confere de novo ao salvar.
  const invite = server && can(server.id, P.CREATE_INVITE);
  const edit = server && canManageChannel(server.id, channel);
  return h('div', { class: 'channel-welcome', attrs: { 'data-testid': 'welcome' } },
    h('div', { class: 'welcome-icon' }, icon('hash', 44), channel.private ? h('span', { class: 'welcome-lock' }, icon('lock', 16)) : null),
    h('p', { class: 'welcome-eyebrow', text: channel.private ? 'Canal privado' : 'Canal de texto' }),
    h('h2', { text: `Aqui começa o #${channel.name}` }),
    h('p', { class: 'muted', text: isSystem && server.description ? server.description : channel.private ? 'Este canal privado só aparece para quem foi liberado. Tudo fica guardado a partir desta linha.' : 'Tudo o que for conversado aqui fica guardado a partir desta linha. Que tal puxar o primeiro assunto?' }),
    invite || edit ? h('div', { class: 'welcome-actions' },
      invite ? h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'welcome-invite' }, on: { click: () => openInvite(server) } }, icon('userPlus', 16), h('span', { text: 'Convidar pessoas' })) : null,
      edit ? h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'welcome-edit' }, on: { click: () => openEditChannel(server, channel) } }, icon('gear', 16), h('span', { text: 'Editar canal' })) : null) : null);
}

// Avisos de entrada (um por mensagem, sempre o mesmo para a mesma mensagem): voz do PAPO, sem gíria pesada.
const JOIN_PHRASES = [
  (n) => [n, ' acabou de puxar uma cadeira.'],
  (n) => [n, ' chegou na roda.'],
  (n) => [n, ' entrou no papo.'],
  (n) => ['Tem gente nova por aqui: ', n, '.'],
  (n) => [n, ' já está na conversa.'],
];

function nameNode(user, serverId) {
  if (!user) return h('span', { class: 'msg-name', text: 'Usuário' });
  const n = h('span', {
    class: 'msg-name', text: nameOf(user.id, serverId), style: { color: userColor(user.id) },
    attrs: { role: 'button', tabindex: '0' },
  });
  n.addEventListener('click', (e) => openProfileCard(user.id, e.currentTarget, serverId));
  return n;
}

function messageEl(m, grouped) {
  const serverId = C.server?.id ?? null;
  if (m.type === 1 || m.type === 2) {
    const who = nameNode(m.author, serverId);
    const content = m.type === 1
      ? [who, ' fixou ', h('button', { class: 'link', type: 'button', text: 'uma mensagem', on: { click: () => m.replyTo?.id && jumpTo(C.channelId, m.replyTo.id) } }),
        ' neste canal. ', h('button', { class: 'link', type: 'button', text: 'Ver todas as mensagens fixadas.', on: { click: (e) => openPins(C.channelId, e.currentTarget) } })]
      : JOIN_PHRASES[m.id % JOIN_PHRASES.length](who);
    return h('div', { class: 'msg system', dataset: { id: m.id } },
      h('div', { class: 'msg-gutter' }, h('span', { class: ['sys-chip', m.type === 2 && 'join'], attrs: { 'aria-hidden': 'true' } }, icon(m.type === 1 ? 'pin' : 'userPlus', 14))),
      h('div', { class: 'msg-body' }, h('div', { class: 'msg-content' }, content, h('span', { class: 'msg-time', text: fmtStamp(m.createdAt), attrs: { title: fmtFull(m.createdAt) } }))));
  }
  const mentioned = m.mentions?.includes(S.me.id);
  const own = m.author?.id === S.me.id;
  const el = h('div', {
    class: ['msg', grouped && 'grouped', mentioned && 'mentioned', own && 'own', m.pinned && 'pinned', m.pending && 'pending', m.failed && 'failed', m.fresh && 'msg-new'],
    dataset: { id: m.id },
    attrs: { 'data-testid': 'msg', 'aria-busy': m.pending ? 'true' : null, role: 'article', 'aria-label': `${m.author ? nameOf(m.author.id, serverId) : 'Usuário'}, ${fmtFull(m.createdAt)}${m.pinned ? ', fixada' : ''}` },
  });
  if (m.replyTo) el.append(replyRef(m.replyTo, serverId));
  if (grouped) el.append(h('div', { class: 'msg-gutter' }, h('span', { class: 'msg-time-hover', text: fmtTime(m.createdAt), attrs: { title: fmtFull(m.createdAt) } })));
  else {
    const av = avatarEl(m.author, 40, { cls: 'msg-avatar' });
    av.addEventListener('click', (e) => m.author && openProfileCard(m.author.id, e.currentTarget, serverId));
    el.append(h('div', { class: 'msg-gutter' }, av));
  }
  const body = h('div', { class: 'msg-body' });
  if (!grouped) {
    const member = serverId ? memberOf(serverId, m.author?.id) : null;
    body.append(h('div', { class: 'msg-head' },
      nameNode(m.author, serverId),
      m.author?.plus ? plusBadge(true) : null,
      member?.role === 'owner' ? h('span', { class: 'role-tag owner', text: 'DONO' }) : member?.role === 'mod' ? h('span', { class: 'role-tag mod', text: 'MOD' }) : null,
      h('span', { class: 'msg-time', text: fmtStamp(m.createdAt), attrs: { title: fmtFull(m.createdAt) } })));
  }
  body.append(contentEl(m, serverId));
  if (m.attachments?.length) body.append(attachmentsEl(m));
  if ((m.pending || m.failed) && m.localAtts?.length) body.append(localAttsEl(m));
  if (m.reactions?.length) body.append(reactionsEl(m));
  if (m.failed) body.append(failedBar(m));
  el.append(body);
  // Mensagem ainda não confirmada pelo servidor (enviando ou com erro): sem reagir/responder/editar.
  if (!m.pending && !m.failed) el.append(actionsEl(m));
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('a, img, video, audio') || m.pending || m.failed) return;
    e.preventDefault();
    // Menu aberto pelo teclado (tecla de menu ou Shift+F10) vem sem coordenadas: abre junto da mensagem.
    const r = el.getBoundingClientRect();
    const kb = !e.clientX && !e.clientY;
    openMessageMenu(m, kb ? r.left + 56 : e.clientX, kb ? r.top + 20 : e.clientY);
  });
  return el;
}

// ---------------------------------------------------------------- teclado na lista de mensagens
function onListKey(e) {
  if (!C || e.defaultPrevented) return;
  const cur = e.target.closest?.('.msg');
  // Só quando o foco está na própria lista ou numa mensagem (não nos botões e links dentro dela).
  if (e.target !== C.list && e.target !== cur) return;
  const items = [...C.list.querySelectorAll(':scope > .msg')];
  if (!items.length) return;
  let next = null;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const i = cur ? items.indexOf(cur) : e.key === 'ArrowUp' ? items.length : -1;
    next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
  } else if (e.key === 'Home') next = items[0];
  else if (e.key === 'End') next = items[items.length - 1];
  else if (cur && e.key === 'Enter') {
    e.preventDefault();
    const r = cur.getBoundingClientRect();
    cur.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 56, clientY: r.top + 20 }));
    return;
  } else if (cur && e.key === 'Escape' && !hasLayer()) { e.preventDefault(); C.composer.focus(); return; }
  if (!next) return;
  e.preventDefault();
  next.tabIndex = -1;
  next.focus();
}

function contentEl(m, serverId) {
  const wrap = h('div', { class: ['msg-content', isEmojiOnly(m.content, m.flags) && 'jumbo'] });
  if (m.content) wrap.append(renderContent(m.content, { flags: m.flags, serverId, onMention: (uid, node) => openProfileCard(uid, node, serverId) }));
  if (m.editedAt) wrap.append(h('span', { class: 'edited', text: ' (editado)', attrs: { title: fmtFull(m.editedAt) } }));
  if (m.pinned) wrap.append(' ', h('span', { class: 'msg-pin', attrs: { 'data-testid': 'msg-pinned', 'data-tip': 'Mensagem fixada neste canal' } }, icon('pin', 12), h('span', { text: 'fixada' })));
  return wrap;
}

/** Anexos de uma mensagem que ainda não chegou ao servidor (nome e tamanho; a prévia só existe depois de enviada). */
function localAttsEl(m) {
  return h('div', { class: 'local-atts' }, m.localAtts.map((a) => h('span', { class: 'local-att' }, icon('paperclip', 14), h('span', { class: 'ellipsis', text: a.name }), h('span', { class: 'muted', text: fmtSize(a.size) }))));
}

/** Mensagem que não foi enviada: motivo + tentar de novo, editar ou descartar. */
function failedBar(m) {
  return h('div', { class: 'msg-failed-bar', attrs: { role: 'alert' } },
    icon('alert', 16),
    h('span', { class: 'mf-text', text: m.error ? `Não foi enviada: ${m.error}` : 'Não foi enviada.' }),
    h('span', { class: 'mf-actions' },
      h('button', { class: 'mf-btn primary', type: 'button', attrs: { 'data-testid': 'msg-retry' }, on: { click: () => retrySend(m) } }, icon('refresh', 14), 'Tentar de novo'),
      m.localAtts?.length ? null : h('button', { class: 'mf-btn', type: 'button', attrs: { 'data-testid': 'msg-edit-failed' }, on: { click: () => editFailed(m) } }, 'Editar'),
      h('button', { class: 'mf-btn danger', type: 'button', attrs: { 'data-testid': 'msg-discard' }, on: { click: () => discardFailed(m) } }, 'Descartar')));
}

function replyRef(ref, serverId) {
  if (ref.deleted || !ref.author) return h('div', { class: 'msg-reply deleted' }, h('span', { class: 'reply-spine' }), h('em', { text: 'A mensagem original foi apagada.' }));
  // Botão de verdade (teclado e leitor de tela): leva até a mensagem respondida.
  return h('button', {
    class: 'msg-reply', type: 'button', attrs: { 'aria-label': `Ir para a mensagem de ${nameOf(ref.author.id, serverId)} que foi respondida` },
    on: { click: () => jumpTo(C.channelId, ref.id) },
  },
    h('span', { class: 'reply-spine' }),
    avatarEl(ref.author, 16),
    h('span', { class: 'reply-name', text: '@' + nameOf(ref.author.id, serverId), style: { color: userColor(ref.author.id) } }),
    h('span', { class: 'reply-text', text: plainText(ref.content, serverId).slice(0, 140) || 'Clique para ver o anexo' }));
}

/** Imagem que mostra um "fantasma" enquanto carrega (sem pular a tela: largura/altura já vêm do servidor). */
function loadingImg(props) {
  const img = h('img', props);
  const done = () => img.parentElement?.classList.remove('loading');
  img.addEventListener('load', done, { once: true });
  img.addEventListener('error', done, { once: true });
  return img;
}
const extOf = (name) => (/\.([a-z0-9]{1,6})$/i.exec(name || '')?.[1] || '').toUpperCase();
function fileCard(a, url, extra = null) {
  const ext = extOf(a.name);
  return h('div', { class: 'att-file' },
    h('div', { class: 'att-file-icon' }, icon(a.mime.startsWith('audio/') ? 'music' : 'file', 24), ext ? h('span', { class: 'att-ext', text: ext }) : null),
    h('div', { class: 'att-info' },
      h('a', { href: url + '?download=1', text: a.name, attrs: { download: a.name, title: a.name } }),
      h('span', { class: 'muted small', text: fmtSize(a.size) }),
      extra),
    h('a', { class: 'icon-btn', href: url + '?download=1', attrs: { download: a.name, 'aria-label': 'Baixar ' + a.name, 'data-tip': 'Baixar' } }, icon('download', 20)));
}

function attachmentsEl(m) {
  const wrap = h('div', { class: 'attachments' });
  const images = m.attachments.filter((a) => a.mime.startsWith('image/'));
  if (images.length === 1) {
    const a = images[0];
    const url = fileUrl(a.id);
    const maxW = 400;
    const maxH = 300;
    let w = a.width || maxW;
    let hh = a.height || maxH;
    const k = Math.min(1, maxW / w, maxH / hh);
    w = Math.round(w * k); hh = Math.round(hh * k);
    wrap.append(h('button', { class: 'att-image loading', type: 'button', attrs: { 'aria-label': 'Abrir imagem ' + a.name }, on: { click: () => lightbox(url, a.name) } },
      loadingImg({ src: url, alt: a.name, loading: 'lazy', width: w, height: hh, style: { width: w + 'px', height: hh + 'px' } })));
  } else if (images.length > 1) {
    // Várias imagens: galeria em grade (2 lado a lado; 3 = uma grande + duas; 4+ em grade de 2 ou 3).
    const n = Math.min(images.length, 10);
    wrap.append(h('div', { class: ['att-gallery', 'g' + (n >= 5 ? 'many' : n)] }, images.slice(0, 10).map((a) => {
      const url = fileUrl(a.id);
      return h('button', { class: 'att-image loading', type: 'button', attrs: { 'aria-label': 'Abrir imagem ' + a.name }, on: { click: () => lightbox(url, a.name) } },
        loadingImg({ src: url, alt: a.name, loading: 'lazy' }));
    })));
  }
  for (const a of m.attachments) {
    if (a.mime.startsWith('image/')) continue;
    const url = fileUrl(a.id);
    if (a.mime.startsWith('video/')) wrap.append(h('video', { class: 'att-video', src: url, controls: true, preload: 'metadata' }));
    else if (a.mime.startsWith('audio/')) wrap.append(fileCard(a, url, h('audio', { src: url, controls: true, preload: 'none' })));
    else wrap.append(fileCard(a, url));
  }
  return wrap;
}

const reactorCache = new Map();
function reactionsEl(m) {
  const wrap = h('div', { class: 'reactions' });
  for (const r of m.reactions) {
    const b = h('button', {
      class: ['reaction', r.me && 'me', r.pop && 'pop'], type: 'button',
      attrs: { 'aria-pressed': String(!!r.me), 'aria-label': `${r.emoji} ${r.count}` },
      on: { click: () => toggleReaction(m, r.emoji) },
    }, emojiNode(r.emoji), h('span', { class: 'count', text: String(r.count) }));
    delete r.pop; // a animação de "nova reação" só acontece uma vez
    b.addEventListener('mouseenter', async () => {
      const key = m.id + '|' + r.emoji + '|' + r.count;
      if (!reactorCache.has(key)) {
        reactorCache.set(key, '…');
        try {
          const { reactions } = await GET(`/api/messages/${m.id}/reactions`);
          const names = reactions.filter((x) => x.emoji === r.emoji).map((x) => x.user.displayName);
          reactorCache.set(key, names.slice(0, 12).join(', ') + (names.length > 12 ? ` e mais ${names.length - 12}` : '') + ' reagiu');
        } catch { reactorCache.delete(key); }
      }
      b.dataset.tip = reactorCache.get(key) || '';
    });
    wrap.append(b);
  }
  wrap.append(h('button', { class: 'reaction add', type: 'button', attrs: { 'aria-label': 'Adicionar reação', 'data-tip': 'Adicionar reação' }, on: { click: (e) => openEmojiPicker(e.currentTarget, (v) => toggleReaction(m, v, true)) } }, icon('smile', 16)));
  return wrap;
}

function actionsEl(m) {
  const own = m.author?.id === S.me.id;
  return h('div', { class: 'msg-actions' },
    // Reações rápidas: as mais recentes de quem está usando (clicar de novo tira a reação).
    h('div', { class: 'msg-quick' }, quickReactions().map((v) => h('button', {
      class: 'quick-react', type: 'button', attrs: { 'aria-label': 'Reagir com ' + (v.startsWith('px:') ? ':' + v.slice(3) + ':' : v), 'data-tip': 'Reagir', 'data-testid': 'quick-react' },
      on: { click: () => { rememberEmoji(v); toggleReaction(m, v); } },
    }, emojiNode(v)))),
    h('span', { class: 'msg-actions-sep' }),
    iconBtn('smile', 'Adicionar reação', (e) => openEmojiPicker(e.currentTarget, (v) => toggleReaction(m, v, true), { placement: 'left' }), { size: 18 }),
    iconBtn('reply', 'Responder', () => startReply(m), { size: 18 }),
    own ? iconBtn('edit', 'Editar', () => startEdit(m.id), { size: 18 }) : null,
    iconBtn('more', 'Mais', (e) => { const r = e.currentTarget.getBoundingClientRect(); openMessageMenu(m, r.left - 150, r.bottom); }, { size: 18 }));
}

function canManageMessages() {
  return C.server ? can(C.server.id, P.MANAGE_MESSAGES) : false;
}

// Só as ações que a pessoa pode usar (o servidor confere de novo cada uma): responder e reagir primeiro,
// depois as de quem escreveu ou modera, as destrutivas por último.
function messageMenu(m) {
  const own = m.author?.id === S.me.id;
  const canPin = C.dm ? true : canManageMessages();
  const canDelete = own || canManageMessages();
  return [
    { label: 'Responder', icon: 'reply', onClick: () => startReply(m) },
    { label: 'Adicionar reação', icon: 'smile', onClick: () => { const el = C.list.querySelector(`[data-id="${m.id}"] .msg-actions`); openEmojiPicker(el?.getClientRects().length ? el : C.composer.el, (v) => toggleReaction(m, v, true), { placement: 'left' }); } },
    m.content && { label: 'Copiar texto', icon: 'copy', onClick: () => navigator.clipboard?.writeText(plainText(m.content, C.server?.id)).then(() => toast('Texto copiado.')) },
    own && { label: 'Editar mensagem', icon: 'edit', onClick: () => startEdit(m.id) },
    canPin && { label: m.pinned ? 'Desafixar mensagem' : 'Fixar mensagem', icon: 'pin', onClick: () => togglePin(m) },
    'sep',
    !own && { label: 'Denunciar mensagem', icon: 'flag', onClick: () => reportMessage(m) },
    canDelete && { label: 'Apagar mensagem', icon: 'trash', danger: true, onClick: () => deleteMessage(m) },
    'sep',
    { label: 'Copiar ID da mensagem', icon: 'hash', onClick: () => navigator.clipboard?.writeText(String(m.id)) },
  ];
}

/** Menu da mensagem; no celular (folha que sobe do pé) traz as reações rápidas no topo. */
function openMessageMenu(m, x, y) {
  const head = sheetMenus() ? h('div', { class: 'sheet-reactions', attrs: { role: 'group', 'aria-label': 'Reações rápidas' } },
    quickReactions().map((v) => h('button', {
      class: 'sheet-react', type: 'button', attrs: { 'aria-label': 'Reagir com ' + (v.startsWith('px:') ? ':' + v.slice(3) + ':' : v), 'data-testid': 'sheet-react' },
      on: { click: () => { closePopout(); rememberEmoji(v); toggleReaction(m, v); } },
    }, emojiNode(v)))) : null;
  contextMenu(x, y, messageMenu(m), { title: m.author ? `Mensagem de ${nameOf(m.author.id, C.server?.id)}` : 'Mensagem', head });
}

// ===================================================================== ações de mensagem
async function toggleReaction(m, emoji, forceAdd = false) {
  const cur = store(m.channelId).list.find((x) => x.id === m.id) || m;
  const mine = cur.reactions?.find((r) => r.emoji === emoji)?.me;
  try {
    if (mine && !forceAdd) await DELETE(`/api/messages/${m.id}/reactions`, { emoji });
    else if (!mine) await PUT(`/api/messages/${m.id}/reactions`, { emoji });
  } catch (e) { toastError(e); }
}

async function togglePin(m) {
  try {
    if (m.pinned) await DELETE(`/api/messages/${m.id}/pin`);
    else await PUT(`/api/messages/${m.id}/pin`);
    toast(m.pinned ? 'Mensagem desafixada.' : 'Mensagem fixada.');
  } catch (e) { toastError(e); }
}

async function deleteMessage(m) {
  const preview = h('div', { class: 'msg-preview' }, h('strong', { text: nameOf(m.author?.id, C.server?.id) }), h('p', { text: plainText(m.content, C.server?.id).slice(0, 300) || '(anexo)' }));
  const ok = await confirmDialog({ title: 'Apagar mensagem', message: 'Tem certeza de que deseja apagar esta mensagem? Não dá para desfazer.', confirmLabel: 'Apagar', danger: true, extra: preview });
  if (!ok) return;
  try { await DELETE(`/api/messages/${m.id}`); } catch (e) { toastError(e); }
}

async function reportMessage(m) {
  const reason = await promptDialog({
    title: 'Denunciar mensagem', label: 'O que há de errado com esta mensagem?', maxLength: 1000, confirmLabel: 'Enviar denúncia',
    help: 'Vai para a equipe de moderação do Papo, com uma cópia da mensagem. Quem escreveu não sabe quem denunciou. Acompanhe em Configurações › Privacidade e segurança.',
  });
  if (reason == null) return;
  try {
    const r = await POST(`/api/messages/${m.id}/report`, { reason });
    toast(r?.already ? 'Você já denunciou esta mensagem: ela já está com a equipe de moderação.' : 'Denúncia enviada. Obrigado.');
  } catch (e) { toastError(e); }
}

function startReply(m) {
  replyTo = { message: m, mention: true };
  C.composer.renderReply();
  C.composer.focus();
}

function startEdit(id) {
  const st = store(C.channelId);
  const m = st.list.find((x) => x.id === id);
  if (!m) return;
  editingId = id;
  const el = C.list.querySelector(`[data-id="${id}"]`);
  const content = el?.querySelector('.msg-content');
  if (!content) return;
  const ta = h('textarea', { class: 'edit-box', value: toEditable(m.content), attrs: { 'aria-label': 'Editar mensagem' } });
  const box = h('div', { class: 'edit-wrap' }, ta,
    h('div', { class: 'edit-hint' }, 'esc para ', h('button', { class: 'link', type: 'button', text: 'cancelar', on: { click: cancel } }),
      ' • enter para ', h('button', { class: 'link', type: 'button', text: 'salvar', on: { click: save } })));
  content.replaceWith(box);
  autosize(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  ta.addEventListener('input', () => autosize(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
  });
  function cancel() { editingId = null; box.replaceWith(contentEl(m, C.server?.id)); C.composer.focus(); }
  async function save() {
    const text = replaceShortcodes(ta.value).trim();
    if (text === toEditable(m.content).trim()) return cancel();
    if (!text && !m.attachments?.length) { cancel(); return deleteMessage(m); }
    try {
      await PATCH(`/api/messages/${m.id}`, { content: text });
      // O evento "mensagem editada" pode chegar antes desta resposta (e ser ignorado enquanto a caixa de
      // edição está aberta): por isso fechamos a caixa aqui, redesenhando com a versão mais nova da lista.
      editingId = null;
      rerenderMessage(store(m.channelId).list.find((x) => x.id === m.id) || m);
      C?.composer.focus();
    } catch (e) { toastError(e); }
  }
}

/** "<@id>" → "@usuario" para edição. */
function toEditable(content) {
  return String(content || '').replace(/<@(\d{1,15})>/g, (mm, id) => {
    const u = S.users.get(Number(id));
    return u ? '@' + u.username : mm;
  });
}

// ===================================================================== composição
function autosize(ta) {
  ta.style.setProperty('height', 'auto');
  ta.style.setProperty('height', Math.min(ta.scrollHeight, 300) + 'px');
}

function buildComposer(channel, server, dm) {
  const placeholder = dm
    ? `Escreva para ${dm.recipient?.displayName || 'conta excluída'}`
    : `Escreva em #${channel.name}`;
  const ta = h('textarea', { class: 'composer-input', rows: 1, placeholder, maxLength: 8000, attrs: { 'aria-label': placeholder, 'data-testid': 'composer' } });
  const fileInput = h('input', { type: 'file', multiple: true, class: 'hidden', attrs: { 'aria-hidden': 'true', tabindex: '-1' } });
  const replyBar = h('div', { class: 'reply-bar hidden' });
  const attList = h('div', { class: 'att-pending hidden' });
  const counter = h('span', { class: 'char-count hidden' });
  const suggestId = 'suggest-' + channel.id;
  const suggest = h('div', { class: 'suggest hidden', id: suggestId, attrs: { role: 'listbox', 'aria-label': 'Sugestões de menção' } });
  // Sem "Enviar mensagens" neste canal (regra do canal): a caixa fica desligada e diz por quê.
  const noSend = !dm && !canInChannel(channel, CHANNEL_PERM.SEND_MESSAGES);
  const disabled = (dm && !dm.recipient) || noSend;
  if (dm && !dm.recipient) { ta.disabled = true; ta.placeholder = 'Esta conta foi excluída.'; }
  else if (noSend) { ta.disabled = true; ta.placeholder = 'Você não tem permissão para enviar mensagens neste canal.'; ta.setAttribute('aria-label', ta.placeholder); }
  if (!disabled) ta.setAttribute('aria-autocomplete', 'list');
  // Rascunho: o texto que ficou no campo desta conversa (trocar de canal ou recarregar não apaga).
  if (!disabled) ta.value = outbox.getDraft(channel.id);
  let draftTimer = 0;
  const saveDraft = () => { clearTimeout(draftTimer); draftTimer = 0; if (!disabled) outbox.setDraft(channel.id, ta.value); };

  const sendBtn = iconBtn('send', 'Enviar (Enter)', () => send(), { size: 20, cls: 'send-btn' });
  sendBtn.setAttribute('data-testid', 'send-button');
  // Sem poder escrever: um cadeado no lugar dos botões (que não fariam nada) e o motivo no próprio campo.
  const box = h('div', { class: ['composer', disabled && 'readonly'] },
    disabled
      ? h('span', { class: 'composer-lock', attrs: { 'aria-hidden': 'true', 'data-testid': 'composer-lock' } }, icon('lock', 18))
      : iconBtn('plusCircle', 'Enviar arquivo', () => fileInput.click(), { size: 22, cls: 'attach-btn' }),
    ta,
    disabled ? null : iconBtn('smile', 'Emoji', (e) => openEmojiPicker(e.currentTarget, (v) => insertAtCaret(ta, v.startsWith('px:') ? `:${v.slice(3)}: ` : v)), { size: 22, cls: 'emoji-btn' }),
    disabled ? null : sendBtn);
  // O botão de enviar aparece quando há algo para enviar (no celular, sempre: lá o Enter quebra linha).
  const syncSend = () => box.classList.toggle('has-content', !!ta.value.trim() || pendingAtts.some((a) => !a.error));
  // Moldura única: resposta, anexos e campo ficam dentro do mesmo contorno (com divisórias finas entre eles),
  // que ganha o anel azul quando o campo está em foco.
  const frame = h('div', { class: ['composer-frame', disabled && 'readonly'], attrs: { 'data-testid': 'composer-frame' } }, replyBar, attList, box);
  const el = h('div', { class: 'composer-wrap' }, suggest, frame, counter, fileInput);

  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });
  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  // ------------------------------------------------- sugestões de menção (@)
  let sugg = [];
  let suggIdx = 0;
  function mentionQuery() {
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const m = /(^|\s)@([a-z0-9_.]{0,32})$/i.exec(before);
    return m ? { q: m[2].toLowerCase(), start: pos - m[2].length - 1, end: pos } : null;
  }
  function candidates(q) {
    let people;
    if (server) people = [...(S.members.get(server.id)?.values() || [])].map((mm) => S.users.get(mm.userId) || mm.user);
    else people = [S.me, dm?.recipient && (S.users.get(dm.recipient.id) || dm.recipient)].filter(Boolean);
    return people
      .filter((u) => u && (u.username.includes(q) || nameOf(u.id, server?.id).toLowerCase().includes(q)))
      .sort((a, b) => (a.username.startsWith(q) ? 0 : 1) - (b.username.startsWith(q) ? 0 : 1) || a.username.localeCompare(b.username))
      .slice(0, 8);
  }
  function setSuggestOpen(open) {
    suggest.classList.toggle('hidden', !open);
    if (disabled) return;
    ta.setAttribute('aria-expanded', String(open));
    if (open) ta.setAttribute('aria-controls', suggestId); else ta.removeAttribute('aria-controls');
    if (!open) ta.removeAttribute('aria-activedescendant');
  }
  function renderSuggest() {
    const mq = mentionQuery();
    sugg = mq ? candidates(mq.q) : [];
    clear(suggest);
    setSuggestOpen(!!sugg.length);
    if (!sugg.length) return;
    suggIdx = Math.min(suggIdx, sugg.length - 1);
    suggest.append(h('div', { class: 'suggest-title', text: 'Membros', attrs: { 'aria-hidden': 'true' } }));
    sugg.forEach((u, i) => {
      suggest.append(h('button', {
        class: ['suggest-item', i === suggIdx && 'active'], type: 'button', id: `${suggestId}-${i}`,
        attrs: { role: 'option', 'aria-selected': String(i === suggIdx), tabindex: '-1' },
        on: { mousedown: (e) => { e.preventDefault(); applySuggest(i); } },
      }, avatarEl(u, 24), h('span', { class: 'suggest-name', text: nameOf(u.id, server?.id) }), h('span', { class: 'muted suggest-user', text: '@' + u.username })));
    });
    // O leitor de tela anuncia a sugestão escolhida pelas setas sem tirar o foco do campo.
    ta.setAttribute('aria-activedescendant', `${suggestId}-${suggIdx}`);
  }
  function applySuggest(i) {
    const mq = mentionQuery();
    const u = sugg[i];
    if (!mq || !u) return;
    ta.value = ta.value.slice(0, mq.start) + '@' + u.username + ' ' + ta.value.slice(mq.end);
    const caret = mq.start + u.username.length + 2;
    ta.setSelectionRange(caret, caret);
    sugg = [];
    setSuggestOpen(false);
    autosize(ta);
  }

  ta.addEventListener('input', () => {
    autosize(ta);
    renderSuggest();
    updateCounter();
    syncSend();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 400);
    if (ta.value.trim() && Date.now() - lastTypingSent > 6000) {
      lastTypingSent = Date.now();
      POST(`/api/channels/${channel.id}/typing`).catch(() => {});
    }
  });
  ta.addEventListener('keydown', (e) => {
    if (sugg.length && !suggest.classList.contains('hidden')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); suggIdx = (suggIdx + 1) % sugg.length; renderSuggest(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); suggIdx = (suggIdx - 1 + sugg.length) % sugg.length; renderSuggest(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applySuggest(suggIdx); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); sugg = []; setSuggestOpen(false); return; }
    }
    // No celular o Enter quebra a linha (o teclado não tem Shift); para enviar há o botão.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); send(); return; }
    if (e.key === 'Escape' && replyTo) { e.preventDefault(); e.stopPropagation(); replyTo = null; renderReply(); return; }
    // Esc com o campo vazio: marca o canal como lido e volta para as mensagens mais novas.
    if (e.key === 'Escape' && !ta.value) { e.preventDefault(); markChannelRead(); return; }
    if (e.key === 'ArrowUp' && !ta.value) {
      const mine = [...store(channel.id).list].reverse().find((m) => m.author?.id === S.me.id && m.type === 0 && !m.pending && !m.failed);
      if (mine) { e.preventDefault(); startEdit(mine.id); }
    }
  });
  ta.addEventListener('blur', () => setTimeout(() => setSuggestOpen(false), 150));

  function updateCounter() {
    const max = S.limits.maxMessage;
    const len = ta.value.length;
    counter.classList.toggle('hidden', len < max - 200);
    counter.classList.toggle('over', len > max);
    counter.textContent = String(max - len);
  }

  function renderReply() {
    clear(replyBar);
    replyBar.classList.toggle('hidden', !replyTo);
    frame.classList.toggle('with-reply', !!replyTo);
    if (!replyTo) return;
    const m = replyTo.message;
    const own = m.author?.id === S.me.id;
    const snippet = plainText(m.content, server?.id).slice(0, 120) || (m.attachments?.length ? 'Anexo' : '');
    replyBar.append(
      icon('reply', 14),
      h('span', { class: 'reply-who' }, 'Respondendo a ', h('strong', { text: nameOf(m.author?.id, server?.id) })),
      snippet ? h('span', { class: 'reply-snippet', text: snippet }) : null,
      h('span', { class: 'spacer' }),
      // Liga/desliga a notificação para quem escreveu a mensagem respondida (botão com estado: aria-pressed).
      own ? null : h('button', {
        class: ['mention-toggle', replyTo.mention ? 'on' : 'off'], type: 'button',
        attrs: {
          'aria-pressed': String(replyTo.mention), 'data-testid': 'reply-mention',
          'data-tip': replyTo.mention ? 'O autor será notificado. Clique para não notificar.' : 'O autor não será notificado. Clique para notificar.',
        },
        on: { click: () => { replyTo.mention = !replyTo.mention; renderReply(); replyBar.querySelector('.mention-toggle')?.focus(); } },
      }, icon('at', 14), h('span', { text: replyTo.mention ? 'Notificar' : 'Sem notificar' })),
      iconBtn('x', 'Cancelar resposta', () => { replyTo = null; renderReply(); }, { size: 16, cls: 'tiny' }));
  }

  function renderAtts() {
    clear(attList);
    attList.classList.toggle('hidden', !pendingAtts.length);
    syncSend();
    for (const a of pendingAtts) {
      const isImg = a.file.type.startsWith('image/') && a.preview;
      const uploading = !a.done && !a.error;
      attList.append(h('div', { class: ['att-chip', a.error && 'error', uploading && 'uploading'], attrs: { 'data-testid': 'att-chip' } },
        isImg ? h('img', { src: a.preview, alt: '' }) : h('div', { class: 'att-chip-icon' }, icon('file', 30), extOf(a.file.name) ? h('span', { class: 'att-ext', text: extOf(a.file.name) }) : null),
        h('span', { class: 'att-chip-name', text: a.file.name, attrs: { title: a.file.name } }),
        a.error
          ? h('span', { class: 'att-chip-error' }, h('span', { class: 'ellipsis', text: a.error }),
            h('button', { class: 'link', type: 'button', text: 'Tentar de novo', on: { click: () => startUpload(a) } }))
          : h('span', { class: 'muted small', text: a.done ? fmtSize(a.file.size) : `Enviando… ${Math.round(a.progress * 100)}%` }),
        uploading ? h('div', { class: 'att-progress' }, h('i', { style: { width: Math.round(a.progress * 100) + '%' } })) : null,
        iconBtn('trash', 'Remover anexo', () => removeAtt(a), { size: 16, cls: 'tiny att-remove', danger: true })));
    }
  }

  function startUpload(a) {
    a.error = null;
    a.progress = 0;
    a.promise = upload('attachment', a.file, (p) => { a.progress = p; renderAtts(); })
      .then((r) => { a.id = r.id; a.done = true; renderAtts(); })
      .catch((e) => { a.error = e.message; renderAtts(); });
    renderAtts();
  }

  function removeAtt(a) {
    const i = pendingAtts.indexOf(a);
    if (i >= 0) pendingAtts.splice(i, 1);
    if (a.preview) URL.revokeObjectURL(a.preview);
    if (a.id) DELETE(`/api/uploads/${a.id}`).catch(() => {});
    renderAtts();
  }

  function addFiles(files) {
    if (disabled) return;
    const maxBytes = S.limits.maxUploadMB * 1048576;
    for (const f of files) {
      if (pendingAtts.length >= 10) { toast('No máximo 10 anexos por mensagem.', 'error'); break; }
      if (f.size > maxBytes) {
        toast(`"${f.name}" passa do limite de ${S.limits.maxUploadMB} MB${S.me.plus ? '' : ' (com Papo Plus o limite é maior)'}.`, 'error');
        continue;
      }
      const a = { file: f, progress: 0, done: false, id: null, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : null };
      pendingAtts.push(a);
      startUpload(a);
    }
    renderAtts();
    ta.focus();
  }

  async function send() {
    if (disabled) return;
    const text = replaceShortcodes(ta.value).trim();
    if (text.length > S.limits.maxMessage) { toast(`Mensagem longa demais (máximo ${S.limits.maxMessage} caracteres).`, 'error'); return; }
    const uploading = pendingAtts.filter((a) => !a.done && !a.error);
    if (uploading.length) await Promise.all(uploading.map((a) => a.promise));
    const ready = pendingAtts.filter((a) => a.done && a.id);
    if (!text && !ready.length) return;
    const nonce = 'n' + Date.now() + Math.random().toString(36).slice(2, 8);
    const rt = replyTo;
    const pending = {
      id: 'p-' + nonce, nonce, pending: true, channelId: channel.id, type: 0, author: S.me, content: text, flags: 0,
      replyTo: rt ? { id: rt.message.id, author: rt.message.author, content: rt.message.content } : null,
      attachments: [], reactions: [], mentions: [], createdAt: Date.now(),
      localAtts: ready.map((a) => ({ name: a.file.name, size: a.file.size })),
      // o que vai para o servidor (guardado para "tentar de novo" se falhar)
      payload: { content: text, attachments: ready.map((a) => a.id), replyTo: rt?.message.id ?? null, mentionReply: rt ? rt.mention : undefined },
    };
    ta.value = '';
    clearTimeout(draftTimer);
    draftTimer = 0;
    outbox.clearDraft(channel.id);
    autosize(ta);
    updateCounter();
    replyTo = null;
    renderReply();
    for (const a of ready) { pendingAtts.splice(pendingAtts.indexOf(a), 1); if (a.preview) URL.revokeObjectURL(a.preview); }
    renderAtts();
    addMessageLocal(pending);
    outbox.add(pending); // fica guardada neste aparelho até o servidor confirmar
    await deliver(pending);
  }

  // Rascunho restaurado: ajusta a altura, o contador e o botão de enviar quando o campo já está na tela.
  if (ta.value) requestAnimationFrame(() => { autosize(ta); updateCounter(); syncSend(); });

  return {
    el,
    focus: () => { if (!disabled && !matchMedia('(pointer: coarse)').matches) ta.focus(); },
    renderReply,
    addFiles,
    input: ta,
    flushDraft: () => { if (draftTimer) saveDraft(); },
  };
}

// Fechar ou recarregar a página no meio da digitação: o rascunho é gravado na hora.
addEventListener('pagehide', () => C?.composer?.flushDraft?.());

// "Enviar mensagens" foi liberado ou negado no canal aberto (regra do canal ou cargo mudou): refaz a caixa de texto.
on('server-structure', (sid) => {
  if (!C || C.dm || C.server?.id !== sid) return;
  const ch = findChannel(C.channelId)?.channel;
  if (!ch) return;
  const canSend = canInChannel(ch, CHANNEL_PERM.SEND_MESSAGES);
  if (canSend === C.canSend) return;
  C.composer.flushDraft(); // o texto digitado volta na caixa nova (rascunho)
  const fresh = buildComposer(ch, C.server, null);
  C.composer.el.replaceWith(fresh.el);
  C.composer = fresh;
  C.canSend = canSend;
});

function insertAtCaret(ta, text) {
  const s = ta.selectionStart ?? ta.value.length;
  const e = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
  ta.setSelectionRange(s + text.length, s + text.length);
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

// ===================================================================== envio, erro e "tentar de novo"
// Mensagens saindo agora (nonce): a mesma mensagem nunca é enviada duas vezes ao mesmo tempo (clique em "Tentar de
// novo" durante a nova tentativa automática, por exemplo). E mesmo que fosse, o servidor reconhece o nonce.
const inflight = new Set();

/** Envia ao servidor uma mensagem que já está na tela (pendente). Se falhar, ela fica marcada com o motivo. */
async function deliver(m) {
  if (inflight.has(m.nonce)) return;
  inflight.add(m.nonce);
  outbox.sending(m.nonce);
  try {
    const { message } = await POST(`/api/channels/${m.channelId}/messages`, { ...m.payload, nonce: m.nonce });
    outbox.remove(m.nonce);
    receiveMessage(message);
  } catch (e) {
    outbox.fail(m.nonce, e.message, e.status);
    const cur = S.messages.get(m.channelId)?.list.find((x) => x.nonce === m.nonce && (x.pending || x.failed));
    if (!cur) return; // a mensagem já chegou pelo tempo real (a resposta é que se perdeu), ou a conversa não está carregada
    cur.pending = false;
    cur.failed = true;
    cur.error = e.message;
    rerenderMessage(cur);
  } finally {
    inflight.delete(m.nonce);
  }
}

function retrySend(m) {
  if (inflight.has(m.nonce)) return;
  m.failed = false;
  m.pending = true;
  m.error = null;
  rerenderMessage(m);
  deliver(m);
}

/**
 * A conexão voltou (ou o app abriu): manda de novo, uma de cada vez e na ordem, o que falhou por rede ou servidor.
 * Para na primeira que falhar sem conexão (não adianta insistir nas outras). Recusas do servidor esperam a pessoa.
 */
let retrying = false;
export async function retryQueued() {
  if (retrying || !S.me) return;
  retrying = true;
  try {
    for (const e of outbox.retryable()) {
      if (!outbox.has(e.nonce) || inflight.has(e.nonce)) continue;
      if (!findChannel(e.channelId)) { outbox.remove(e.nonce); continue; } // a conversa não existe mais (ou perdeu o acesso)
      let m = S.messages.get(e.channelId)?.list.find((x) => x.nonce === e.nonce && (x.pending || x.failed));
      if (m) { Object.assign(m, { failed: false, pending: true, error: null }); rerenderMessage(m); } else m = outbox.toMessage(e);
      await deliver(m);
      if (outbox.has(e.nonce) && outbox.retryable().some((x) => x.nonce === e.nonce && x.status === 0)) break;
    }
  } finally {
    retrying = false;
  }
}
// Primeira conversa aberta depois de carregar o app: hora de mandar o que ficou da visita anterior.
let startupRetry = false;
function kickRetry() { if (!startupRetry) { startupRetry = true; retryQueued(); } }
// Reconectou (depois de recarregar as conversas): tenta de novo o que falhou enquanto estava sem conexão.
on('rt-connected', () => { if (startupRetry) retryQueued(); });

function dropLocal(m) {
  outbox.remove(m.nonce);
  const st = store(m.channelId);
  st.list = st.list.filter((x) => x !== m);
  if (C?.channelId === m.channelId) C.list.querySelector(`[data-id="${m.id}"]`)?.remove();
}

/** Descartar: some da conversa e os arquivos que já tinham subido são apagados do servidor. */
function discardFailed(m) {
  dropLocal(m);
  for (const id of m.payload?.attachments || []) DELETE(`/api/uploads/${id}`).catch(() => {});
}

/** Editar uma mensagem que não foi enviada: o texto volta para o campo (se ele estiver vazio). */
function editFailed(m) {
  const ta = C?.composer.input;
  if (!ta) return;
  if (ta.value.trim()) { toast('Termine ou apague o que está no campo de mensagem antes.', 'error'); return; }
  dropLocal(m);
  ta.value = toEditable(m.payload?.content || m.content);
  ta.dispatchEvent(new Event('input'));
  C.composer.focus();
}

/** Esc no campo vazio: marca o canal como lido e volta para o fim. */
function markChannelRead() {
  if (!C) return;
  const st = store(C.channelId);
  if (st.history) { jumpToPresent(); return; }
  const last = [...st.list].reverse().find((m) => !m.pending && !m.failed);
  scrollToBottom(true);
  unreadMarker = null;
  C.list.querySelector('.unread-divider')?.remove();
  if (!last) return;
  S.readStates.set(C.channelId, { lastReadId: last.id, mentions: 0 });
  POST(`/api/channels/${C.channelId}/ack`, { messageId: last.id }).catch(() => {});
  emit('unread');
}

// ===================================================================== atalhos de teclado
export const SHORTCUTS = [
  ['Navegação', [
    [['Ctrl', 'K'], 'Troca rápida: ir para qualquer servidor, canal ou conversa'],
    [['Ctrl', '/'], 'Mostrar esta lista de atalhos'],
    [['Esc'], 'Fechar janela, menu ou painel aberto'],
  ]],
  ['Mensagens', [
    [['Enter'], 'Enviar a mensagem'],
    [['Shift', 'Enter'], 'Nova linha'],
    [['↑'], 'Com o campo vazio: editar sua última mensagem'],
    [['Esc'], 'Cancelar resposta ou edição; com o campo vazio, marcar o canal como lido'],
    [['@'], 'Mencionar alguém (↑ ↓ e Enter escolhem)'],
    [['↑', '↓'], 'Na lista de mensagens (chegue nela pelo Tab): andar entre as mensagens'],
    [['Enter'], 'Numa mensagem selecionada: abrir as ações (responder, reagir, copiar…)'],
    [['Esc'], 'Numa mensagem selecionada: voltar para o campo de mensagem'],
  ]],
  ['Chamadas', [
    [['Ctrl', 'Shift', 'M'], 'Ativar/silenciar o microfone (durante a chamada)'],
    [['Ctrl', 'Shift', 'D'], 'Ensurdecer / ativar o áudio (durante a chamada)'],
    [['Enter'], 'Num bloco da chamada: destacar / tirar do destaque'],
    [['F'], 'Num bloco com vídeo: tela cheia'],
  ]],
];
export function shortcutsList() {
  return h('div', { class: 'shortcuts' }, SHORTCUTS.map(([title, rows]) => h('section', {},
    h('h4', { text: title }),
    rows.map(([keys, text]) => h('div', { class: 'shortcut' }, h('span', { text }), h('span', { class: 'keys' }, keys.map((k) => h('kbd', { class: 'kbd', text: k }))))))));
}
export function openShortcuts() {
  if (document.querySelector('.shortcuts-modal')) return;
  modal({ title: 'Atalhos de teclado', cls: 'shortcuts-modal', body: shortcutsList(), actions: [{ label: 'Fechar', kind: 'primary' }] });
}

// A área do chat (R.chat) é a mesma o tempo todo: os ouvintes de arrastar e soltar entram UMA vez. Antes (até a Etapa 11)
// entravam de novo a cada conversa aberta: acumulavam e, depois de trocar de conversa N vezes, um arquivo solto virava N anexos.
let drop = null;
function setupDrop(area) {
  if (drop?.area === area) { drop.depth = 0; drop.overlay.classList.add('hidden'); area.append(drop.overlay); return; }
  const overlay = h('div', { class: 'drop-overlay hidden' }, h('div', { class: 'drop-box' }, icon('upload', 40), h('p', { text: 'Solte para enviar' })));
  const d = drop = { area, overlay, depth: 0 };
  area.append(overlay);
  area.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { d.depth++; overlay.classList.remove('hidden'); } });
  area.addEventListener('dragleave', () => { d.depth = Math.max(0, d.depth - 1); if (!d.depth) overlay.classList.add('hidden'); });
  area.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  area.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    d.depth = 0;
    overlay.classList.add('hidden');
    C?.composer.addFiles([...e.dataTransfer.files]);
  });
}

// ===================================================================== rolagem / leitura
function atBottom() {
  const s = C.scroller;
  return s.scrollHeight - s.scrollTop - s.clientHeight < 60;
}
function scrollToBottom(smooth = false) {
  if (!C) return;
  C.scroller.scrollTo({ top: C.scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  C.newBar.classList.add('hidden');
  // imagens que carregam depois mudam a altura
  requestAnimationFrame(() => { if (C) C.scroller.scrollTop = C.scroller.scrollHeight; });
}

async function onScroll() {
  if (!C) return;
  const st = store(C.channelId);
  C.stick = atBottom();
  if (C.stick) {
    C.newBar.classList.add('hidden');
    ackSoon();
    if (st.history && !C.loadingNewer) loadNewer();
  }
  if (C.scroller.scrollTop < 200 && st.hasMore && !C.loadingOlder && st.list.length) {
    C.loadingOlder = true;
    const channelId = C.channelId;
    try {
      const { messages } = await GET(`/api/channels/${channelId}/messages?before=${st.list[0].id}&limit=50`);
      if (C?.channelId !== channelId) return;
      messages.forEach((m) => m.author && putUser(m.author));
      st.hasMore = messages.length === 50;
      const prevH = C.scroller.scrollHeight;
      const prevTop = C.scroller.scrollTop;
      st.list = [...messages, ...st.list];
      renderList();
      C.scroller.scrollTop = C.scroller.scrollHeight - prevH + prevTop;
    } catch (e) { toastError(e); } finally { if (C) C.loadingOlder = false; }
  }
}

async function loadNewer() {
  const st = store(C.channelId);
  const last = st.list[st.list.length - 1];
  if (!last) return;
  C.loadingNewer = true;
  const channelId = C.channelId;
  try {
    const { messages } = await GET(`/api/channels/${channelId}/messages?after=${last.id}&limit=50`);
    if (C?.channelId !== channelId) return;
    messages.forEach((m) => m.author && putUser(m.author));
    st.list.push(...messages);
    if (messages.length < 50) st.history = false;
    const top = C.scroller.scrollTop;
    renderList();
    C.scroller.scrollTop = top;
  } finally { if (C) C.loadingNewer = false; }
}

let ackTimer = null;
function ackSoon() {
  clearTimeout(ackTimer);
  ackTimer = setTimeout(() => {
    if (!C || document.hidden || !document.hasFocus()) return;
    const st = store(C.channelId);
    const last = [...st.list].reverse().find((m) => !m.pending);
    if (!last || st.history) return;
    const rs = S.readStates.get(C.channelId) || { lastReadId: 0, mentions: 0 };
    if (last.id <= rs.lastReadId && !rs.mentions) return;
    if (!atBottom()) return;
    S.readStates.set(C.channelId, { lastReadId: Math.max(last.id, rs.lastReadId), mentions: 0 });
    POST(`/api/channels/${C.channelId}/ack`, { messageId: last.id }).catch(() => {});
    emit('unread');
  }, 400);
}
window.addEventListener('focus', () => ackSoon());
document.addEventListener('visibilitychange', () => ackSoon());

// ===================================================================== eventos em tempo real
function addMessageLocal(m) {
  const st = store(m.channelId);
  st.list.push(m);
  if (C?.channelId !== m.channelId || st.history) return;
  const stick = atBottom() || m.author?.id === S.me.id;
  const prev = st.list[st.list.length - 2];
  if (prev && !sameDay(prev.createdAt, m.createdAt)) C.list.append(h('div', { class: 'day-divider' }, h('span', { text: fmtLongDate(m.createdAt) })));
  m.fresh = true; // chegou agora: entra com uma animação curta (só desta vez)
  C.list.append(messageEl(m, isGrouped(prev, m)));
  delete m.fresh;
  if (stick) scrollToBottom();
  else C.newBar.classList.remove('hidden');
}

/** Mensagem nova (do servidor). Retorna true se estava visível na tela. */
export function receiveMessage(m) {
  if (m.author) putUser(m.author);
  if (m.nonce && m.author?.id === S.me?.id) outbox.remove(m.nonce); // chegou ao servidor: sai da fila deste aparelho
  const st = S.messages.get(m.channelId);
  S.lastMessageIds.set(m.channelId, Math.max(S.lastMessageIds.get(m.channelId) || 0, m.id));
  if (!st || !st.loaded) return false;
  if (st.list.some((x) => x.id === m.id)) return C?.channelId === m.channelId;
  // A mensagem que este aparelho enviou (pendente ou marcada com erro) é trocada pela versão do servidor.
  const pi = m.nonce ? st.list.findIndex((x) => (x.pending || x.failed) && x.nonce === m.nonce) : -1;
  if (pi >= 0) {
    st.list[pi] = m;
    if (C?.channelId === m.channelId) {
      const el = C.list.querySelector(`[data-id="p-${m.nonce}"]`);
      if (el) el.replaceWith(messageEl(m, isGrouped(st.list[pi - 1], m)));
      ackSoon();
    }
    return C?.channelId === m.channelId;
  }
  if (st.history) return false;
  addMessageLocal(m);
  if (C?.channelId === m.channelId) { ackSoon(); return true; }
  return false;
}

export function updateMessage(patch) {
  const st = S.messages.get(patch.channelId);
  if (!st) return;
  const m = st.list.find((x) => x.id === patch.id);
  if (!m) return;
  Object.assign(m, patch);
  rerenderMessage(m);
}

export function removeMessage({ id, channelId }) {
  const st = S.messages.get(channelId);
  if (st) st.list = st.list.filter((x) => x.id !== id);
  // respostas a esta mensagem passam a dizer "apagada"
  if (st) for (const x of st.list) if (x.replyTo?.id === id) { x.replyTo = { id, deleted: true }; rerenderMessage(x); }
  if (C?.channelId === channelId) {
    const el = C.list.querySelector(`[data-id="${id}"]`);
    if (el) {
      const next = el.nextElementSibling;
      el.remove();
      // se a próxima estava agrupada com esta, redesenha a lista para corrigir cabeçalhos
      if (next?.classList.contains('grouped')) renderList();
    }
  }
}

export function reactionEvent({ messageId, channelId, emoji, userId }, add) {
  const st = S.messages.get(channelId);
  const m = st?.list.find((x) => x.id === messageId);
  if (!m) return;
  m.reactions = m.reactions || [];
  let r = m.reactions.find((x) => x.emoji === emoji);
  if (add) {
    if (!r) { r = { emoji, count: 0, me: false }; m.reactions.push(r); }
    r.count++;
    r.pop = true;
    if (userId === S.me.id) r.me = true;
  } else if (r) {
    r.count--;
    if (userId === S.me.id) r.me = false;
    if (r.count <= 0) m.reactions = m.reactions.filter((x) => x !== r);
  }
  rerenderMessage(m);
}

function rerenderMessage(m) {
  if (C?.channelId !== m.channelId || editingId === m.id) return;
  const el = C.list.querySelector(`[data-id="${m.id}"]`);
  if (!el) return;
  const stick = atBottom();
  const hadFocus = document.activeElement === el;
  const fresh = messageEl(m, el.classList.contains('grouped'));
  el.replaceWith(fresh);
  if (hadFocus) { fresh.tabIndex = -1; fresh.focus({ preventScroll: true }); }
  if (stick) scrollToBottom();
}

export function rerenderVisible() {
  if (!C) return;
  const top = C.scroller.scrollTop;
  const stick = atBottom();
  renderList();
  if (stick) scrollToBottom(); else C.scroller.scrollTop = top;
}

// ---------------------------------------------------------------- "fulano está digitando…"
export function typingEvent({ channelId, userId }) {
  if (!S.typing.has(channelId)) S.typing.set(channelId, new Map());
  S.typing.get(channelId).set(userId, Date.now() + 9000);
  if (C?.channelId === channelId) renderTyping();
}
export function stopTyping(channelId, userId) {
  S.typing.get(channelId)?.delete(userId);
  if (C?.channelId === channelId) renderTyping();
}
function renderTyping() {
  if (!C) return;
  clear(C.typing);
  const m = S.typing.get(C.channelId);
  if (!m) return;
  const t = Date.now();
  const ids = [...m.entries()].filter(([, exp]) => exp > t).map(([id]) => id);
  if (!ids.length) return;
  const names = ids.map((id) => nameOf(id, C.server?.id));
  const strong = (n) => h('strong', { text: n });
  let text;
  if (names.length === 1) text = [strong(names[0]), ' está digitando…'];
  else if (names.length === 2) text = [strong(names[0]), ' e ', strong(names[1]), ' estão digitando…'];
  else if (names.length === 3) text = [strong(names[0]), ', ', strong(names[1]), ' e ', strong(names[2]), ' estão digitando…'];
  else text = ['Várias pessoas estão digitando…'];
  C.typing.append(h('span', { class: 'typing-dots' }, h('i'), h('i'), h('i')), h('span', {}, text));
}
setInterval(renderTyping, 1000);

// ---------------------------------------------------------------- painel lateral (busca/fixadas)
export function closeSide() {
  if (!R.side) return;
  clear(R.side);
  R.side.classList.add('hidden');
  emit('side-closed');
}

export const currentChat = () => C;
export { modal };
