// Amigos: lista, pedidos, bloqueios e busca de pessoas (tela inicial do Papo), com a faixa "Acontecendo agora"
// (o que os amigos estão jogando, ouvindo ou em qual chamada estão) no alto da lista.
import { h, clear, icon } from './dom.js';
import { S, putUser, emit, on, PRESENCE_LABEL, findChannel } from './state.js';
import { GET, POST, PUT, DELETE } from './api.js';
import { avatarEl, toast, toastError, confirmDialog, emptyState, contextMenu } from './ui.js';
import { activityLine, activityCard } from './activity.js';

export const F = {
  friends: new Map(), incoming: new Map(), outgoing: new Map(), blocked: new Map(), loaded: false, tab: 'online', query: '',
};
let root = null; // contêiner atualmente na tela
let listEl = null; // só a lista (redesenhada sem perder o que foi digitado na busca)
let nowEl = null; // faixa "Acontecendo agora"

export async function loadFriends() {
  const d = await GET('/api/friends');
  for (const k of ['friends', 'incoming', 'outgoing', 'blocked']) {
    F[k] = new Map(d[k].map((u) => [u.id, putUser(u)]));
  }
  F.loaded = true;
  emit('friends');
  refresh();
}

export function friendState(userId) {
  if (F.friends.has(userId)) return 'friend';
  if (F.incoming.has(userId)) return 'incoming';
  if (F.outgoing.has(userId)) return 'outgoing';
  if (F.blocked.has(userId)) return 'blocked';
  return 'none';
}

/** Evento do servidor: o estado da amizade com `userId` mudou (visto do meu lado). */
export function onFriendUpdate({ userId, state, user }) {
  const u = putUser(user);
  for (const k of ['friends', 'incoming', 'outgoing']) F[k].delete(userId);
  if (state === 'friend') F.friends.set(userId, u);
  else if (state === 'incoming') {
    F.incoming.set(userId, u);
    // Aviso de pedido novo (Configurações > Notificações > Pedidos de amizade). O pedido aparece na lista do mesmo jeito.
    if (S.me?.settings?.notifications?.friendRequests !== false && S.me?.presenceSetting !== 'dnd') toast(`${u.displayName} quer ser seu amigo.`);
  } else if (state === 'outgoing') F.outgoing.set(userId, u);
  emit('friends');
  refresh();
}

export function onBlockUpdate({ userId, blocked }) {
  if (!blocked) F.blocked.delete(userId);
  else {
    const u = S.users.get(userId);
    if (u) F.blocked.set(userId, u);
    else loadFriends().catch(() => {});
  }
  emit('friends');
  refresh();
}

// ---------------------------------------------------------------- ações
export async function requestFriend(target, { quiet = false } = {}) {
  const body = typeof target === 'number' ? { userId: target } : { username: String(target).trim().replace(/^@/, '') };
  const r = await POST('/api/friends/request', body);
  if (!quiet) toast(r.state === 'friend' ? 'Vocês agora são amigos!' : 'Solicitação enviada.', 'success');
  return r;
}
export const acceptFriend = (id) => POST(`/api/friends/${id}/accept`).catch(toastError);
export const removeFriend = (id) => DELETE(`/api/friends/${id}`).catch(toastError);

export async function blockUser(user) {
  if (!(await confirmDialog({
    title: `Bloquear ${user.displayName}?`,
    message: 'Ela(e) não poderá enviar mensagens diretas, ligar nem te enviar pedidos de amizade. A amizade, se houver, será desfeita.',
    confirmLabel: 'Bloquear', danger: true,
  }))) return;
  try { await PUT(`/api/blocks/${user.id}`); toast(`${user.displayName} foi bloqueado(a).`); } catch (e) { toastError(e); }
}
export const unblockUser = (id) => DELETE(`/api/blocks/${id}`).catch(toastError);

export async function confirmRemove(u) {
  if (await confirmDialog({ title: 'Remover amigo', message: `Remover ${u.displayName} dos seus amigos? Vocês continuam podendo conversar se dividirem um servidor.`, confirmLabel: 'Remover amizade', danger: true })) removeFriend(u.id);
}
async function openDm(id) {
  const { openDmWith } = await import('./profile.js');
  openDmWith(id);
}
/** Abre a conversa direta e já liga (voz ou vídeo). */
async function call(u, video = false) {
  try {
    const { dm } = await POST('/api/dms', { userId: u.id });
    if (dm.recipient) putUser(dm.recipient);
    if (!S.dms.has(dm.id)) S.dms.set(dm.id, dm);
    const [{ go }, voice] = await Promise.all([import('./nav.js'), import('./voice.js')]);
    go(null, dm.id);
    voice.joinChannel(dm.id, { video });
  } catch (e) { toastError(e); }
}
async function openProfile(u, anchor) {
  const { openProfileCard } = await import('./profile.js');
  openProfileCard(u.id, anchor, null);
}

// ---------------------------------------------------------------- tela
const TABS = [
  ['online', 'Online'],
  ['all', 'Todos'],
  ['pending', 'Pendentes'],
  ['blocked', 'Bloqueados'],
  ['add', 'Adicionar amigo'],
];
const norm = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const presenceOf = (u) => u.presence || 'offline';

/** Botão redondo só com ícone (ações da linha). */
function act(name, label, fn, { testid, cls } = {}) {
  return h('button', {
    class: ['friend-act', cls], type: 'button', attrs: { 'aria-label': label, 'data-tip': label, 'data-testid': testid },
    on: { click: (e) => { e.stopPropagation(); fn(e); } },
  }, icon(name, 18));
}

/** Linha "o que a pessoa está fazendo": atividade > status personalizado > presença. */
function subline(u, fallback) {
  if (presenceOf(u) !== 'offline' && u.activity) return activityLine(u.activity, 'friend-sub');
  if (presenceOf(u) !== 'offline' && u.customStatus) return h('span', { class: 'friend-sub', text: u.customStatus });
  return h('span', { class: 'friend-sub', text: fallback ?? (PRESENCE_LABEL[presenceOf(u)] || 'Offline') });
}

function row(u, actions, sub) {
  const el = h('div', { class: 'friend-row', attrs: { 'data-testid': 'friend-' + u.username } },
    avatarEl(u, 40, { presence: true }),
    h('div', { class: 'friend-text' },
      h('div', { class: 'friend-name-row' },
        h('span', { class: 'friend-name', text: u.displayName, style: { color: u.plus && u.nameColor ? u.nameColor : null } }),
        h('span', { class: 'friend-username', text: '@' + u.username })),
      sub),
    h('div', { class: 'friend-actions' }, ...actions));
  el.addEventListener('click', (e) => { if (!e.target.closest('button, a')) openProfile(u, el.querySelector('.avatar')); });
  return el;
}

function friendRow(u) {
  return row(u, [
    act('message', 'Enviar mensagem', () => openDm(u.id), { testid: 'friend-dm' }),
    act('phone', 'Iniciar chamada de voz', () => call(u)),
    act('more', 'Mais opções', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      contextMenu(r.left - 160, r.bottom + 4, [
        { label: 'Ver perfil', icon: 'users', onClick: () => openProfile(u, e.target) },
        { label: 'Iniciar chamada de vídeo', icon: 'video', onClick: () => call(u, true) },
        'sep',
        { label: 'Remover amizade', danger: true, onClick: () => confirmRemove(u) },
        { label: 'Bloquear', danger: true, onClick: () => blockUser(u) },
      ]);
    }, { testid: 'friend-more' }),
  ], subline(u));
}

/** Cabeçalho de grupo: nome + contador em etiqueta (o mesmo desenho dos grupos de membros). */
const header = (text, n = null) => h('div', { class: 'friends-count' }, h('span', { text }), n != null ? h('span', { class: 'members-count', text: String(n) }) : null);

function filtered(list) {
  const q = norm(F.query.trim().replace(/^@/, ''));
  const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR');
  return list.filter((u) => !q || norm(u.displayName).includes(q) || u.username.includes(q)).sort(byName);
}

function listFor(tab) {
  const out = [];
  if (tab === 'online' || tab === 'all') {
    const all = filtered([...F.friends.values()]);
    if (tab === 'online') {
      const list = all.filter((u) => presenceOf(u) !== 'offline');
      if (!list.length) {
        if (F.query) return [emptyState('Nenhum amigo encontrado', `Ninguém online com "${F.query}".`, 'search')];
        return [emptyState('Ninguém online agora', 'Quando seus amigos entrarem, eles aparecem aqui.', 'users')];
      }
      out.push(header('Online', list.length));
      for (const u of list) out.push(friendRow(u));
      return out;
    }
    if (!all.length) {
      if (F.query) return [emptyState('Nenhum amigo encontrado', `Ninguém na sua lista com "${F.query}".`, 'search')];
      return [emptyState('Você ainda não tem amigos', 'Use "Adicionar amigo" para enviar um pedido pelo nome de usuário.', 'userPlus')];
    }
    // "Todos": agrupados pela presença (online, ausentes, não perturbe, offline).
    for (const [key, title] of [['online', 'Online'], ['idle', 'Ausentes'], ['dnd', 'Não perturbe'], ['offline', 'Offline']]) {
      const g = all.filter((u) => presenceOf(u) === key);
      if (!g.length) continue;
      out.push(header(title, g.length));
      for (const u of g) out.push(friendRow(u));
    }
  } else if (tab === 'pending') {
    const inc = filtered([...F.incoming.values()]);
    const outg = filtered([...F.outgoing.values()]);
    if (!inc.length && !outg.length) return [emptyState('Nenhum pedido pendente', 'Os pedidos de amizade enviados e recebidos aparecem aqui.', 'inbox')];
    if (inc.length) out.push(header('Recebidos', inc.length));
    for (const u of inc) {
      out.push(row(u, [
        act('check', 'Aceitar', () => acceptFriend(u.id), { testid: 'friend-accept', cls: 'ok' }),
        act('x', 'Recusar', () => removeFriend(u.id), { cls: 'danger' }),
        act('more', 'Mais opções', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left - 160, r.bottom + 4, [{ label: 'Ver perfil', onClick: () => openProfile(u, e.target) }, 'sep', { label: 'Bloquear', danger: true, onClick: () => blockUser(u) }]); }),
      ], subline(u, 'Pedido de amizade recebido')));
    }
    if (outg.length) out.push(header('Enviados', outg.length));
    for (const u of outg) out.push(row(u, [act('x', 'Cancelar pedido', () => removeFriend(u.id), { cls: 'danger' })], h('span', { class: 'friend-sub', text: 'Pedido de amizade enviado' })));
  } else if (tab === 'blocked') {
    const list = filtered([...F.blocked.values()]);
    if (!list.length) return [emptyState(F.query ? 'Ninguém encontrado' : 'Você não bloqueou ninguém', F.query ? `Ninguém bloqueado com "${F.query}".` : 'Pessoas bloqueadas não conseguem te enviar mensagens, pedidos ou ligações.', 'shield')];
    out.push(header('Bloqueados', list.length));
    for (const u of list) out.push(row(u, [h('button', { class: 'btn secondary small', type: 'button', text: 'Desbloquear', on: { click: (e) => { e.stopPropagation(); unblockUser(u.id); } } })], h('span', { class: 'friend-sub', text: 'Bloqueado' })));
  }
  return out;
}

// ---------------------------------------------------------------- "Acontecendo agora"
function inVoiceOf(uid) {
  for (const [cid, m] of S.voice) {
    if (!m.has(uid)) continue;
    const f = findChannel(cid);
    if (f?.server) return f;
  }
  return null;
}
function renderActiveNow() {
  if (!nowEl) return;
  clear(nowEl);
  nowEl.append(h('h3', { class: 'active-now-title', text: 'Acontecendo agora' }));
  const items = [...F.friends.values()]
    .filter((u) => presenceOf(u) !== 'offline')
    .map((u) => ({ u, a: u.activity, v: inVoiceOf(u.id) }))
    .filter((x) => x.a || x.v)
    .sort((a, b) => (b.a?.startedAt || 0) - (a.a?.startedAt || 0));
  nowEl.classList.toggle('quiet', !items.length);
  if (!items.length) {
    nowEl.append(h('p', { class: 'active-now-empty muted small', text: 'Nada rolando agora. Quando um amigo estiver jogando, ouvindo música ou numa chamada de voz, aparece aqui.' }));
    return;
  }
  const grid = h('div', { class: 'active-now-list' });
  nowEl.append(grid);
  for (const { u, a, v } of items) {
    const card = h('button', { class: 'now-card', type: 'button', on: { click: (e) => openProfile(u, e.currentTarget) } },
      h('div', { class: 'now-who' }, avatarEl(u, 32, { presence: true }), h('div', { class: 'now-name' }, h('strong', { class: 'ellipsis', text: u.displayName }), a ? h('span', { class: 'muted small ellipsis', text: a.app || '' }) : null)),
      a ? activityCard(a, { compact: true }) : null,
      v ? h('div', { class: 'now-voice' }, icon('speaker', 14), h('span', { class: 'ellipsis', text: `${v.channel.name} · ${v.server.name}` })) : null);
    grid.append(card);
  }
}

function addTab() {
  const input = h('input', { class: 'friend-add-input', placeholder: 'Digite o nome de usuário (ex.: ana_souza)', maxLength: 40, attrs: { autocapitalize: 'none', spellcheck: 'false', 'data-testid': 'friend-username', 'aria-label': 'Nome de usuário' } });
  const msg = h('div', { class: 'form-error', attrs: { role: 'status' } });
  const results = h('div', { class: 'friend-results' });
  const send = async (target, button) => {
    msg.textContent = '';
    msg.classList.remove('ok');
    if (button) button.disabled = true;
    try {
      const r = await requestFriend(target, { quiet: true }); // o resultado aparece aqui mesmo, sem toast
      msg.classList.add('ok');
      msg.textContent = r.state === 'friend' ? 'Vocês agora são amigos!' : 'Solicitação enviada!';
      if (typeof target !== 'number') input.value = '';
      search();
    } catch (e) { msg.textContent = e.message; } finally { if (button) button.disabled = false; }
  };
  let seq = 0;
  let timer;
  async function search() {
    const q = input.value.trim().replace(/^@/, '');
    const my = ++seq;
    if (q.length < 3) { clear(results); return; }
    try {
      const { users } = await GET('/api/users/search?q=' + encodeURIComponent(q));
      if (my !== seq) return;
      clear(results);
      if (users.length) results.append(header('Sugestões'));
      for (const u of users) {
        const st = u.friendState;
        const known = S.users.get(u.id);
        results.append(row({ ...u, presence: known?.presence || 'offline', activity: known?.activity || null }, [
          st === 'friend' ? h('span', { class: 'muted small', text: 'Já são amigos' })
            : st === 'outgoing' ? h('span', { class: 'muted small', text: 'Pedido enviado' })
              : h('button', { class: 'btn primary small', type: 'button', text: st === 'incoming' ? 'Aceitar pedido' : 'Adicionar', on: { click: (e) => { e.stopPropagation(); if (st === 'incoming') acceptFriend(u.id); else send(u.id, e.currentTarget); } } }),
        ], h('span', { class: 'friend-sub', text: '@' + u.username })));
      }
      if (!users.length) results.append(h('p', { class: 'muted small', text: 'Ninguém encontrado com esse nome.' }));
    } catch (e) { if (my === seq) { clear(results); results.append(h('p', { class: 'form-error', text: e.message })); } }
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  const form = h('form', { class: 'friend-add', on: { submit: (e) => { e.preventDefault(); if (input.value.trim()) send(input.value, e.submitter); } } },
    h('h2', { text: 'Adicionar amigo' }),
    h('p', { class: 'muted', text: 'Você pode adicionar amigos pelo nome de usuário. Digitando 3 letras ou mais, mostramos sugestões.' }),
    h('div', { class: 'friend-add-row' }, input, h('button', { class: 'btn primary small', type: 'submit', text: 'Enviar pedido de amizade', attrs: { 'data-testid': 'friend-send' } })),
    msg, results);
  setTimeout(() => input.focus(), 30);
  return [form];
}

function renderList() {
  if (!listEl) return;
  clear(listEl);
  listEl.append(...listFor(F.tab));
  renderActiveNow();
}

// Abas de amigos: moram no cabeçalho do palco (título + abas numa barra só; no tablet e no celular, as abas
// ficam numa segunda linha do mesmo cabeçalho e "Adicionar amigo" vai para a linha do título).
let tabsEl = null;
export function friendsTabs() {
  if (!tabsEl) {
    tabsEl = h('div', { class: 'friends-tabs', attrs: { role: 'tablist', 'aria-label': 'Amigos' } });
    // Setas, Home e End andam entre as abas (padrão de abas do teclado).
    tabsEl.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      const tabs = [...tabsEl.querySelectorAll('[role="tab"]')].filter((t) => t.getClientRects().length);
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[j].focus();
    });
  }
  paintTabs();
  return tabsEl;
}
function paintTabs() {
  if (!tabsEl) return;
  const hadFocus = tabsEl.contains(document.activeElement);
  clear(tabsEl);
  const pending = F.incoming.size;
  // As quatro listas formam um controle segmentado (trilho com a aba aberta em relevo); "Adicionar amigo" fica à parte.
  const tab = ([id, label]) => h('button', {
    class: ['friends-tab', F.tab === id && 'active', id === 'add' && 'add'], type: 'button',
    attrs: { role: 'tab', 'aria-selected': String(F.tab === id), tabindex: F.tab === id ? '0' : '-1', 'data-testid': 'tab-' + id },
    on: { click: () => openFriendsTab(id) },
  }, id === 'add' ? icon('userPlus', 16) : null, label, id === 'pending' && pending ? h('span', { class: 'badge inline', text: String(pending), attrs: { 'aria-label': `${pending} pedido(s)` } }) : null);
  tabsEl.append(h('span', { class: 'friends-seg', attrs: { role: 'none' } }, ...TABS.filter(([id]) => id !== 'add').map(tab)), ...TABS.filter(([id]) => id === 'add').map(tab));
  if (hadFocus) tabsEl.querySelector('.friends-tab.active')?.focus({ preventScroll: true });
}
/** Abre uma aba (também usado pelo botão "Adicionar amigo" do cabeçalho no tablet e no celular). */
export function openFriendsTab(id) {
  F.tab = id;
  F.query = '';
  render();
  emit('friends-tab'); // o cabeçalho marca o botão "Adicionar amigo" quando essa aba está aberta
}

function render() {
  paintTabs();
  if (!root) return;
  clear(root);
  nowEl = h('section', { class: 'active-now', attrs: { 'aria-label': 'Acontecendo agora' } });
  if (F.tab === 'add') {
    listEl = null;
    root.append(h('div', { class: 'friends-main', attrs: { role: 'tabpanel', 'aria-label': 'Adicionar amigo' } }, h('div', { class: 'friends-body' }, ...addTab(), nowEl)));
    renderActiveNow();
    return;
  }
  const search = h('input', {
    class: 'friends-search', type: 'search', placeholder: 'Buscar', value: F.query, maxLength: 40,
    attrs: { 'aria-label': 'Buscar na lista de amigos', 'data-testid': 'friends-search', spellcheck: 'false' },
  });
  search.addEventListener('input', () => { F.query = search.value; renderList(); });
  listEl = h('div', { class: 'friends-list' });
  const label = TABS.find(([id]) => id === F.tab)?.[1] || 'Amigos';
  root.append(h('div', { class: 'friends-main', attrs: { role: 'tabpanel', 'aria-label': label } },
    h('div', { class: 'friends-body' }, nowEl, h('div', { class: 'friends-search-wrap' }, icon('search', 16), search), listEl)));
  renderList();
}

// Não redesenha a aba "Adicionar amigo" inteira: apagaria o que a pessoa está digitando.
function refresh() {
  // Atualiza o contador de pendentes nas abas sem recriar a busca.
  const pendTab = tabsEl?.querySelector('[data-testid="tab-pending"]');
  if (pendTab) {
    pendTab.querySelector('.badge')?.remove();
    if (F.incoming.size) pendTab.append(h('span', { class: 'badge inline', text: String(F.incoming.size), attrs: { 'aria-label': `${F.incoming.size} pedido(s)` } }));
  }
  if (!root?.isConnected) return;
  if (F.tab === 'add') { renderActiveNow(); return; }
  renderList();
}
on('people', refresh); // presença/atividade dos amigos mudou
on('voice', () => { if (root?.isConnected) renderActiveNow(); });

export function renderFriendsHome() {
  root = h('div', { class: 'friends' });
  render();
  if (!F.loaded) loadFriends().catch(() => {});
  return root;
}
