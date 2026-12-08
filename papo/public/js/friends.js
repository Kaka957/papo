// Amigos: lista, pedidos, bloqueios e busca de pessoas (tela inicial do Papo).
import { h, clear, icon } from './dom.js';
import { S, putUser, emit, on, PRESENCE_LABEL } from './state.js';
import { GET, POST, PUT, DELETE } from './api.js';
import { avatarEl, toast, toastError, confirmDialog, emptyState } from './ui.js';

export const F = {
  friends: new Map(), incoming: new Map(), outgoing: new Map(), blocked: new Map(), loaded: false, tab: 'online',
};
let root = null; // contêiner atualmente na tela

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
    toast(`${u.displayName} quer ser seu amigo.`);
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
  if (!quiet) toast(r.state === 'friend' ? 'Vocês agora são amigos!' : 'Solicitação enviada.', 'info');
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

async function openDm(id) {
  const { openDmWith } = await import('./profile.js');
  openDmWith(id);
}

// ---------------------------------------------------------------- tela
const TABS = [
  ['online', 'Online'],
  ['all', 'Todos'],
  ['pending', 'Pendentes'],
  ['blocked', 'Bloqueados'],
  ['add', 'Adicionar amigo'],
];

function row(u, actions) {
  const pres = u.presence || 'offline';
  return h('div', { class: 'friend-row', attrs: { 'data-testid': 'friend-' + u.username } },
    avatarEl(u, 40, { presence: true }),
    h('div', { class: 'friend-text' },
      h('span', { class: 'friend-name', text: u.displayName, style: { color: u.plus && u.nameColor ? u.nameColor : null } }),
      h('span', { class: 'muted small', text: `@${u.username} · ${PRESENCE_LABEL[pres] || pres}` })),
    h('div', { class: 'friend-actions' }, ...actions));
}
const btn = (label, kind, fn, tid) => h('button', { class: ['btn', kind, 'small'], type: 'button', text: label, attrs: tid ? { 'data-testid': tid } : null, on: { click: fn } });

function listFor(tab) {
  const out = [];
  const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR');
  if (tab === 'online' || tab === 'all') {
    let list = [...F.friends.values()].sort(byName);
    if (tab === 'online') list = list.filter((u) => (u.presence || 'offline') !== 'offline');
    if (!list.length) return [emptyState(tab === 'online' ? 'Ninguém online agora' : 'Você ainda não tem amigos', tab === 'online' ? 'Quando seus amigos entrarem, eles aparecem aqui.' : 'Use "Adicionar amigo" para enviar um pedido pelo nome de usuário.', 'users')];
    out.push(h('div', { class: 'friends-count muted small', text: `${tab === 'online' ? 'Online' : 'Amigos'} — ${list.length}` }));
    for (const u of list) {
      out.push(row(u, [
        btn('Mensagem', 'primary', () => openDm(u.id), 'friend-dm'),
        btn('Remover', 'secondary', async () => { if (await confirmDialog({ title: 'Remover amigo', message: `Remover ${u.displayName} dos seus amigos?`, confirmLabel: 'Remover', danger: true })) removeFriend(u.id); }),
        btn('Bloquear', 'secondary', () => blockUser(u)),
      ]));
    }
  } else if (tab === 'pending') {
    const inc = [...F.incoming.values()].sort(byName);
    const outg = [...F.outgoing.values()].sort(byName);
    if (!inc.length && !outg.length) return [emptyState('Nenhum pedido pendente', 'Os pedidos de amizade enviados e recebidos aparecem aqui.', 'users')];
    if (inc.length) out.push(h('div', { class: 'friends-count muted small', text: `Recebidos — ${inc.length}` }));
    for (const u of inc) out.push(row(u, [btn('Aceitar', 'primary', () => acceptFriend(u.id), 'friend-accept'), btn('Recusar', 'secondary', () => removeFriend(u.id)), btn('Bloquear', 'secondary', () => blockUser(u))]));
    if (outg.length) out.push(h('div', { class: 'friends-count muted small', text: `Enviados — ${outg.length}` }));
    for (const u of outg) out.push(row(u, [btn('Cancelar', 'secondary', () => removeFriend(u.id))]));
  } else if (tab === 'blocked') {
    const list = [...F.blocked.values()].sort(byName);
    if (!list.length) return [emptyState('Você não bloqueou ninguém', 'Pessoas bloqueadas não conseguem te enviar mensagens, pedidos ou ligações.', 'shield')];
    out.push(h('div', { class: 'friends-count muted small', text: `Bloqueados — ${list.length}` }));
    for (const u of list) out.push(row(u, [btn('Desbloquear', 'secondary', () => unblockUser(u.id))]));
  }
  return out;
}

function addTab() {
  const input = h('input', { class: 'input', placeholder: 'nome_de_usuario', maxLength: 40, attrs: { autocapitalize: 'none', spellcheck: 'false', 'data-testid': 'friend-username' } });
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
      for (const u of users) {
        const st = u.friendState;
        results.append(row({ ...u, presence: S.users.get(u.id)?.presence || 'offline' }, [
          st === 'friend' ? h('span', { class: 'muted small', text: 'Já são amigos' })
            : st === 'outgoing' ? h('span', { class: 'muted small', text: 'Pedido enviado' })
              : btn(st === 'incoming' ? 'Aceitar pedido' : 'Adicionar', 'primary', (e) => (st === 'incoming' ? acceptFriend(u.id) : send(u.id, e.currentTarget))),
        ]));
      }
      if (!users.length) results.append(h('p', { class: 'muted small', text: 'Ninguém encontrado com esse nome.' }));
    } catch (e) { if (my === seq) { clear(results); results.append(h('p', { class: 'form-error', text: e.message })); } }
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  const form = h('form', { class: 'friend-add', on: { submit: (e) => { e.preventDefault(); if (input.value.trim()) send(input.value, e.submitter); } } },
    h('h2', { text: 'Adicionar amigo' }),
    h('p', { class: 'muted', text: 'Digite o nome de usuário da pessoa (ex.: ana_souza). Digitando 3 letras ou mais, mostramos sugestões.' }),
    h('div', { class: 'friend-add-row' }, input, h('button', { class: 'btn primary', type: 'submit', text: 'Enviar pedido', attrs: { 'data-testid': 'friend-send' } })),
    msg, results);
  return [form];
}

function render() {
  if (!root) return;
  clear(root);
  const pending = F.incoming.size;
  const tabs = h('div', { class: 'friends-tabs', attrs: { role: 'tablist' } },
    h('div', { class: 'friends-title' }, icon('users', 20), h('strong', { text: 'Amigos' })),
    ...TABS.map(([id, label]) => h('button', {
      class: ['friends-tab', F.tab === id && 'active', id === 'add' && 'add'], type: 'button', attrs: { role: 'tab', 'aria-selected': String(F.tab === id), 'data-testid': 'tab-' + id },
      on: { click: () => { F.tab = id; render(); } },
    }, label, id === 'pending' && pending ? h('span', { class: 'badge inline', text: String(pending) }) : null)));
  const body = h('div', { class: 'friends-body' }, ...(F.tab === 'add' ? addTab() : listFor(F.tab)));
  root.append(tabs, body);
}

// Não redesenha a aba "Adicionar amigo": apagaria o que a pessoa está digitando.
function refresh() { if (root?.isConnected && F.tab !== 'add') render(); }
on('people', refresh); // presença dos amigos mudou

export function renderFriendsHome() {
  root = h('div', { class: 'friends' });
  render();
  if (!F.loaded) loadFriends().catch(() => {});
  return root;
}
