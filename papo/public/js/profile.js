// Perfil (cartão, perfil completo e edição) e status. A central de configurações fica em settings.js.
import { h, icon, iconBtn, clear, fmtLongDate, fmtTime, initials, append } from './dom.js';
import * as appearance from './appearance.js';
import { S, ROLE_NAMES, PRESENCE_LABEL, nameOf, memberOf, putUser, emit, on, avatarUrl } from './state.js';
import { activityCard } from './activity.js';
import { GET, POST, PATCH, DELETE, upload, fileUrl } from './api.js';
import { avatarEl, popout, modal, toast, toastError, plusBadge, promptDialog, confirmDialog, profileBanner, sheetMenus, closePopout, escLayer, zoom } from './ui.js';

// Cor padrão das cores de perfil: o azul principal da marca, lido dos tokens (css/tokens.css).
const brandColor = () => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim();
import { go } from './nav.js';
import * as notif from './notifications.js';
import { openUserSettings } from './settings.js';
import { statusBubble } from './userPanel.js';
import { FRAMES, frameInfo } from './frames.js';
import { friendState, requestFriend, acceptFriend, removeFriend, blockUser, unblockUser, confirmRemove } from './friends.js';

// ===================================================================== apresentação do perfil
// Uma apresentação só para o cartão (ancorado), o perfil completo (janela) e a prévia da edição. Hierarquia (Etapa 12,
// "cartão de visita"): faixa do banner → avatar (com moldura) à esquerda e, ao lado, nome, @usuário, presença, etiqueta
// de status e selos → atividade, "Sobre mim", datas e servidores em comum → ações. Mostra só o que o servidor mandou
// para quem está olhando (publicUser):
// nada de e-mail, configurações ou dados da conta, e nenhuma ação que a pessoa não possa usar.
let viewSeq = 0;

/** Presença mostrada: a sua aparece como você escolheu (inclusive "Invisível"); a dos outros, como o servidor mandou. */
const presenceShown = (u, asOthers = false) => (u.id === S.me.id
  ? (asOthers && S.me.presenceSetting === 'invisible' ? 'offline' : S.me.presenceSetting || 'online')
  : (u.presence || 'offline'));

// Relação com quem está olhando (só o que você já sabe pelo seu lado: amizade, pedido, bloqueio).
const RELATION = {
  friend: ['Amigos', 'userCheck', 'ok'],
  outgoing: ['Pedido enviado', 'userPlus', 'pending'],
  incoming: ['Quer ser seu amigo', 'userPlus', 'pending'],
  blocked: ['Bloqueado', 'ban', 'blocked'],
};
const chip = (text, ic, kind, tid) => h('span', { class: ['pc-chip', kind], attrs: { 'data-testid': tid ? 'pc-chip-' + tid : null } },
  ic ? icon(ic, 13) : null, h('span', { text }));

function identityEl(u, { shown, member, isMe, nameId, level, asOthers = false }) {
  const pres = presenceShown(u, asOthers);
  const chips = [];
  if (member?.role === 'owner') chips.push(chip(`${ROLE_NAMES.owner} do servidor`, 'key', 'owner', 'role'));
  else if (member?.role === 'mod') chips.push(chip(`${ROLE_NAMES.mod} do servidor`, 'shield', 'mod', 'role'));
  if (isMe && !asOthers) chips.push(chip('Você', null, 'me', 'me'));
  else if (RELATION[friendState(u.id)]) { const [t, ic, k] = RELATION[friendState(u.id)]; chips.push(chip(t, ic, k, 'relation')); }
  return h('div', { class: 'pc-identity' },
    h(level, { class: 'pc-name', id: nameId, style: { color: u.plus && u.nameColor ? u.nameColor : null } },
      h('span', { class: 'pc-name-text', text: shown }), u.plus ? plusBadge() : null),
    h('div', { class: 'pc-handle' },
      shown !== u.displayName ? [h('span', { text: u.displayName }), h('span', { class: 'pc-sep', text: '·', attrs: { 'aria-hidden': 'true' } })] : null,
      h('span', { text: '@' + u.username })),
    h('div', { class: 'pc-presence', attrs: { 'data-testid': 'pc-presence' } },
      h('span', { class: ['pc-dot', pres], attrs: { 'aria-hidden': 'true' } }), h('span', { text: PRESENCE_LABEL[pres] || 'Offline' })),
    // status personalizado: etiqueta logo abaixo da presença (só quando a pessoa escreveu um)
    statusBubble({ ...u, presence: pres === 'invisible' ? 'offline' : pres }),
    chips.length ? h('div', { class: 'pc-chips' }, chips) : null);
}

/** Bloco do perfil; title pode ser [nome, quantidade] (o número vai numa etiqueta, como nos grupos de membros). */
const block = (title, ...kids) => h('section', { class: 'pc-block' },
  Array.isArray(title) ? h('h3', { class: 'pc-block-title' }, h('span', { text: title[0] }), h('span', { class: 'members-count', text: String(title[1]) })) : h('h3', { class: 'pc-block-title', text: title }),
  ...kids);

function factsEl(u, member, serverId) {
  const items = [['calendar', 'No Papo desde ', fmtLongDate(u.createdAt)]];
  if (member) items.push(['users', `Em ${S.servers.get(serverId)?.name || 'este servidor'} desde `, fmtLongDate(member.joinedAt)]);
  return h('ul', { class: 'pc-facts', attrs: { 'data-testid': 'pc-facts' } },
    items.map(([ic, label, value]) => h('li', {}, icon(ic, 15), h('span', {}, label, h('strong', { text: value })))));
}

function serversEl(list, { max = Infinity, close }) {
  const goTo = (s) => { close?.(); go(s.id, null); };
  return h('div', { class: 'pc-servers' },
    list.slice(0, max).map((s) => h('button', {
      class: 'fp-server', type: 'button', attrs: { 'aria-label': `Abrir o servidor ${s.name}` }, on: { click: () => goTo(s) },
    }, h('span', { class: 'si-server' }, s.icon ? h('img', { src: fileUrl(s.icon), alt: '' }) : initials(s.name)), h('span', { class: 'ellipsis', text: s.name }))),
    list.length > max ? h('span', { class: 'pc-servers-more', text: `+${list.length - max}` }) : null);
}

/**
 * Ações de quem olha o perfil. Principal em azul (Enviar mensagem / Editar perfil), amizade ao lado e o resto em
 * "Mais ações" (lista que abre no próprio cartão). Só aparece o que a pessoa pode usar; o servidor confere tudo de novo.
 */
function actionsEl(u, { full, close }) {
  const row = h('div', { class: 'pc-actions' });
  if (u.id === S.me.id) {
    row.append(h('button', { class: 'btn primary', type: 'button', attrs: { 'data-testid': 'pc-edit-profile' }, on: { click: () => { close?.(); openUserSettings('perfil'); } } },
      icon('edit', 16), h('span', { text: 'Editar perfil' })));
    return [row, null];
  }
  const st = friendState(u.id);
  const btn = (label, kind, ic, fn, tid) => h('button', { class: ['btn', kind], type: 'button', attrs: { 'data-testid': tid }, on: { click: fn } },
    icon(ic, 16), h('span', { text: label }));
  const safely = (fn) => () => Promise.resolve().then(fn).catch(toastError);
  if (st !== 'blocked') row.append(btn(full ? 'Mensagem' : 'Enviar mensagem', 'primary', 'message', () => { close?.(); openDmWith(u.id); }, full ? 'fp-send-dm' : 'send-dm'));
  if (st === 'none') row.append(btn('Adicionar amigo', 'secondary', 'userPlus', safely(() => requestFriend(u.id)), 'add-friend'));
  else if (st === 'outgoing') row.append(btn('Cancelar pedido', 'secondary', 'x', safely(() => removeFriend(u.id)), 'cancel-friend'));
  else if (st === 'incoming') row.append(btn('Aceitar pedido', 'success', 'check', safely(() => acceptFriend(u.id)), 'accept-friend'));
  else if (st === 'blocked') row.append(btn('Desbloquear', 'secondary', 'ban', safely(() => unblockUser(u.id)), 'unblock-user'));

  // "Mais ações": ações menos usadas e as que desfazem algo (precisam de confirmação). Janelas de confirmação não
  // podem ficar atrás do cartão: o cartão fecha antes de abri-las (no perfil completo a confirmação fica por cima).
  const items = [
    st === 'incoming' && ['Recusar pedido', 'x', () => removeFriend(u.id), false, 'decline-friend'],
    st === 'friend' && ['Remover amigo', 'userMinus', () => { if (!full) close?.(); return confirmRemove(u); }, false, 'remove-friend'],
    ['Copiar nome de usuário', 'copy', () => navigator.clipboard.writeText('@' + u.username).then(() => toast('Nome de usuário copiado.', 'success'), () => toast('@' + u.username)), false, 'copy-username'],
    st !== 'blocked' && ['Bloquear', 'ban', () => { if (!full) close?.(); return blockUser(u); }, true, 'block-user'],
  ].filter(Boolean);
  const listId = 'pc-more-' + (++viewSeq);
  const list = h('div', { class: 'pc-more', id: listId, hidden: true, attrs: { role: 'menu', 'aria-label': 'Mais ações' } });
  let release = null;
  const setOpen = (open) => {
    list.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('active', open);
    release?.();
    release = open ? escLayer(() => { setOpen(false); toggle.focus(); }) : null;
    if (open) list.querySelector('.menu-item')?.focus();
  };
  const toggle = h('button', {
    class: 'btn secondary pc-more-btn', type: 'button',
    attrs: { 'aria-label': 'Mais ações', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': listId, 'data-tip': 'Mais ações', 'data-testid': 'profile-more' },
    on: { click: () => setOpen(list.hidden) },
  }, icon('more', 18));
  for (const [label, ic, fn, danger, tid] of items) {
    list.append(h('button', {
      class: ['menu-item', danger && 'danger'], type: 'button', attrs: { role: 'menuitem', 'data-testid': tid },
      on: { click: () => { setOpen(false); safely(fn)(); } },
    }, h('span', { class: 'menu-label', text: label }), icon(ic, 16)));
  }
  list.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...list.querySelectorAll('.menu-item')];
    const i = all.indexOf(document.activeElement);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
    all[j].focus();
  });
  // Clicar fora (no perfil completo, onde a lista flutua) fecha.
  const outside = (e) => { if (!list.hidden && !list.contains(e.target) && !toggle.contains(e.target)) setOpen(false); };
  document.addEventListener('mousedown', outside, true);
  // Limpa quando o perfil sai da tela (só depois de ter entrado: a linha nasce fora do documento).
  let shown = false;
  new MutationObserver((_, obs) => {
    if (row.isConnected) { shown = true; return; }
    if (!shown) return;
    document.removeEventListener('mousedown', outside, true); release?.(); obs.disconnect();
  }).observe(document.body, { childList: true, subtree: true });
  row.append(toggle);
  return [row, list];
}

/**
 * Conteúdo do perfil. variant: 'card' (cartão ancorado ou folha no celular), 'full' (janela) ou 'preview' (prévia
 * da edição: sem ações). mutual: servidores em comum (null = ainda carregando).
 */
export function profileView(u, { variant = 'card', serverId = null, mutual = null, close = null, sheet = false } = {}) {
  const isMe = u.id === S.me.id;
  const member = serverId ? memberOf(serverId, u.id) : null;
  const shown = serverId ? nameOf(u.id, serverId) : u.displayName;
  const full = variant === 'full';
  const preview = variant === 'preview';
  const nameId = 'pc-name-' + (++viewSeq);
  const me = isMe ? { ...S.me, ...u } : u;
  const root = h('article', {
    class: ['profile-card', 'pc-' + variant, sheet && 'in-sheet'],
    attrs: { 'data-testid': full ? 'full-profile' : 'profile-card', 'aria-labelledby': nameId },
    style: { '--pc-color': u.accentColor || null },
  });
  const pres = presenceShown(u, preview);
  const showActivity = u.activity && (isMe || pres !== 'offline');
  const mutualList = (mutual || []).map((s) => S.servers.get(s.id) || s);

  const banner = profileBanner(u, { size: full ? 'full' : 'card' });
  if (full || sheet) banner.append(h('button', { class: 'pc-close', type: 'button', attrs: { 'aria-label': 'Fechar perfil', 'data-tip': 'Fechar', 'data-testid': 'profile-close' }, on: { click: () => close?.() } }, icon('x', 18)));
  if (full || sheet) banner.removeAttribute('aria-hidden'); // o botão de fechar fica dentro do banner

  const avatar = avatarEl(me, full ? 104 : 76, { presence: true, cls: 'pc-avatar', still: false });
  const identity = identityEl(u, { shown, member, isMe, nameId, level: 'h2', asOthers: preview });
  const [actions, more] = preview ? [null, null] : actionsEl(u, { full, close });

  const about = u.bio
    ? block('Sobre mim', h('p', { class: 'pc-bio', text: u.bio }))
    : full || (isMe && !preview)
      ? block('Sobre mim', h('p', { class: 'pc-empty', text: isMe ? 'Você ainda não escreveu nada sobre você.' : 'Nada por aqui ainda.' }),
        isMe && !preview ? h('button', { class: 'btn link small pc-empty-cta', type: 'button', text: 'Escrever agora', on: { click: () => { close?.(); openUserSettings('perfil'); } } }) : null)
      : null;
  const servers = isMe || preview ? null
    : full
      ? block(mutual ? ['Servidores em comum', mutualList.length] : 'Servidores em comum',
        !mutual ? h('div', { class: 'pc-loading', attrs: { role: 'status' } }, h('span', { class: 'skeleton sk-line' }), h('span', { class: 'sr-only', text: 'Carregando…' }))
          : mutualList.length ? serversEl(mutualList, { close }) : h('p', { class: 'pc-empty', text: 'Nenhum servidor em comum.' }))
      : mutualList.length ? block(['Servidores em comum', mutualList.length], serversEl(mutualList, { max: 3, close })) : null;

  if (full) {
    append(root, [
      banner,
      h('div', { class: 'fp-top' }, avatar, identity, h('div', { class: 'fp-actions' }, actions, more)),
      h('div', { class: 'fp-grid' },
        h('div', { class: 'fp-col' }, showActivity ? block('Atividade', activityCard(u.activity)) : null, about, block('Informações', factsEl(u, member, serverId))),
        servers ? h('div', { class: 'fp-col fp-aside' }, servers) : null),
    ]);
    return root;
  }
  append(root, [
    banner,
    h('div', { class: 'pc-head' }, avatar, identity),
    h('div', { class: 'pc-body' },
      showActivity ? activityCard(u.activity) : null,
      about,
      factsEl(u, member, serverId),
      servers),
    actions, more,
    preview ? null : h('button', {
      class: 'pc-full-link', type: 'button', attrs: { 'data-testid': 'open-full-profile' },
      on: { click: () => { close?.(); openFullProfile(u.id, serverId); } },
    }, h('span', { text: 'Ver perfil completo' }), icon('chevronRight', 14)),
  ]);
  return root;
}

/** Redesenha um perfil aberto sem perder o lugar do foco (ex.: depois de "Adicionar amigo"). */
function repaint(host, build) {
  const at = document.activeElement;
  const tid = host.contains(at) ? at.getAttribute('data-testid') : null;
  clear(host).append(build());
  if (tid) (host.querySelector(`[data-testid="${tid}"]`) || host.querySelector('.pc-actions .btn'))?.focus({ preventScroll: true });
}

/** Cartão ancorado que cresceu depois de carregar (ex.: servidores em comum) continua inteiro dentro da tela. */
function keepInView(el) {
  if (el.classList.contains('sheet')) return;
  const z = zoom();
  const r = el.getBoundingClientRect();
  const vh = innerHeight / z;
  const top = r.top / z;
  const hgt = r.height / z;
  if (top + hgt > vh - 8) el.style.setProperty('top', Math.max(8, vh - hgt - 8) + 'px');
}

// ===================================================================== perfil completo
/** Perfil em janela: banner grande, ações, atividade, "Sobre mim", informações e servidores em comum. */
export async function openFullProfile(userId, serverId = null) {
  let u = userId === S.me.id ? S.me : S.users.get(userId);
  if (!u) return;
  const isMe = userId === S.me.id;
  const body = h('div', { class: 'fp' });
  let offs = [];
  // Ao fechar, as inscrições saem na hora (antes da Etapa 11 só saíam no próximo aviso de amigos/conta, e cada perfil fechado
  // ficava na memória até lá).
  const m = modal({ cls: 'profile-modal', body, onClose: () => offs.forEach((f) => f()) });
  let mutual = isMe ? [] : null;
  const view = () => profileView(isMe ? { ...u, ...S.me } : u, { variant: 'full', serverId, mutual, close: m.close });
  const label = () => m.el.setAttribute('aria-label', `Perfil de ${serverId ? nameOf(u.id, serverId) : u.displayName}`);
  repaint(body, view);
  label();
  offs = [on('friends', () => { if (body.isConnected) repaint(body, view); else offs.forEach((f) => f()); }),
    on('me', () => { if (body.isConnected && isMe) repaint(body, view); else if (!body.isConnected) offs.forEach((f) => f()); })];
  try {
    const res = await GET(`/api/users/${userId}`);
    u = putUser(res.user);
    mutual = res.mutualServers || [];
  } catch (e) { mutual = []; if (body.isConnected) toastError(e); }
  if (body.isConnected) { repaint(body, view); label(); }
}

export async function openDmWith(userId) {
  try {
    const { dm } = await POST('/api/dms', { userId });
    if (dm.recipient) putUser(dm.recipient);
    if (!S.dms.has(dm.id)) S.dms.set(dm.id, dm);
    closePopout();
    go(null, dm.id);
  } catch (e) { toastError(e); }
}

/** Cartão de perfil ancorado (no celular e em telas só de toque, uma folha que sobe do pé da tela). */
export async function openProfileCard(userId, anchor, serverId = null, placement = 'right') {
  let u = userId === S.me.id ? S.me : S.users.get(userId);
  if (!u) return;
  const isMe = userId === S.me.id;
  const sheet = sheetMenus();
  const host = h('div', { class: 'pc-host' });
  let mutual = null;
  let p = null;
  const view = () => profileView(isMe ? { ...u, ...S.me } : u, { variant: 'card', serverId, mutual, close: () => p?.close(), sheet });
  host.append(view());
  p = popout(anchor, host, { placement: placement === 'left' ? 'left' : 'right', cls: 'profile-pop', sheet });
  p.el.setAttribute('aria-label', `Perfil de ${serverId ? nameOf(u.id, serverId) : u.displayName}`);
  const offs = [on('friends', () => { if (host.isConnected) repaint(host, view); else offs.forEach((f) => f()); }),
    on('me', () => { if (host.isConnected && isMe) repaint(host, view); else if (!host.isConnected) offs.forEach((f) => f()); })];
  // O cartão fecha de vários jeitos (fora, Esc, outro cartão): quando sai da página, as inscrições saem junto.
  new MutationObserver((_, obs) => { if (!p.el.isConnected) { offs.forEach((f) => f()); obs.disconnect(); } }).observe(document.body, { childList: true });
  try {
    const res = await GET(`/api/users/${userId}`);
    u = putUser(res.user);
    mutual = res.mutualServers || [];
    if (!host.isConnected) return;
    repaint(host, view);
    keepInView(p.el);
  } catch { /* mantém o que já temos */ }
}

// ===================================================================== status (agora no painel do usuário: userPanel.js)
export function setMe(user) {
  S.me = { ...S.me, ...user };
  putUser(S.me);
  emit('me');
}

// ===================================================================== configurações do usuário
// A central de configurações fica em settings.js (Etapa 7). Daqui saem a aba Perfil e a pergunta
// "Descartar alterações?" que ela registra.
function section(title, ...children) {
  return h('section', { class: 'settings-section' }, title ? h('h2', { text: title }) : null, ...children);
}

// --------------------------------------------------------------------- Perfil (edição)
// Organização: Imagens · Identidade · Cores · Moldura, com a prévia ao lado ("como os outros veem você").
// Nada muda para os outros até "Salvar alterações"; sair com alterações pendentes pede confirmação.
// Tudo o que importa é conferido de novo no servidor (PATCH /api/me): tamanhos, formatos, dono do arquivo e Plus.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
// Recorte: avatar quadrado (aparece em círculo) e banner 5:2. A imagem recortada é gerada de novo no aparelho
// (sem os metadados da foto, como a localização) e nunca maior que o necessário para a tela.
const CROP = {
  avatar: { ratio: 1, out: 512, round: true, title: 'Ajustar avatar', hint: 'Arraste para posicionar e use o controle para aproximar. O que fica dentro do círculo é o seu avatar.' },
  banner: { ratio: 5 / 2, out: 1200, round: false, title: 'Ajustar banner', hint: 'Arraste para posicionar e use o controle para aproximar. O retângulo é o que aparece no topo do seu perfil.' },
};
// Cores sugeridas (escolhas do usuário, não tokens de interface). "Padrão" = sem cor própria.
const PROFILE_COLORS = [['#5a67d8', 'Índigo'], ['#8b4fd6', 'Violeta'], ['#c2417f', 'Framboesa'], ['#d95f3b', 'Coral'], ['#c4901c', 'Âmbar'], ['#1f9d6b', 'Esmeralda'], ['#13879b', 'Petróleo'], ['#4a5568', 'Grafite']];
export const NAME_COLORS = [['#6aaeff', 'Céu'], ['#9d94ff', 'Lavanda'], ['#e07ad8', 'Orquídea'], ['#ff7a7a', 'Coral'], ['#ffa94d', 'Laranja'], ['#e9c14a', 'Ouro'], ['#4fd18b', 'Menta'], ['#3cc6d0', 'Turquesa']];

/** GIF e PNG/WebP animados vão como estão: recortar tiraria a animação (o servidor confere se a conta pode). */
async function isAnimatedImage(file) {
  if (file.type === 'image/gif') return true;
  if (file.type !== 'image/webp' && file.type !== 'image/png') return false;
  const buf = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
  const tag = [...(file.type === 'image/webp' ? 'ANIM' : 'acTL')].map((c) => c.charCodeAt(0));
  for (let i = 0; i <= buf.length - 4; i++) if (buf[i] === tag[0] && buf[i + 1] === tag[1] && buf[i + 2] === tag[2] && buf[i + 3] === tag[3]) return true;
  return false;
}

const canvasBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));

/** Janela de recorte: arrastar (mouse, dedo ou setas) e aproximar (controle, roda ou + e −). Devolve o arquivo recortado ou null. */
function cropImage(file, kind) {
  const cfg = CROP[kind];
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível abrir a imagem. Confira se o arquivo é mesmo PNG, JPEG, GIF ou WebP.')); };
    img.onload = () => {
      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const pic = h('img', { class: 'crop-img', src: url, alt: '', draggable: false });
      const frame = h('div', {
        class: ['crop-frame', cfg.round && 'round'],
        attrs: { tabindex: '0', role: 'group', 'aria-roledescription': 'área de recorte', 'aria-label': 'Recorte. Setas movem a imagem; mais e menos aproximam e afastam.', 'data-testid': 'crop-area' },
        style: { 'aspect-ratio': String(cfg.ratio) },
      }, pic, cfg.round ? h('div', { class: 'crop-mask', attrs: { 'aria-hidden': 'true' } }) : null);
      const range = h('input', { type: 'range', class: 'range', min: 1, max: 4, step: 0.01, value: 1, attrs: { 'aria-label': 'Aproximar', 'data-testid': 'crop-zoom' } });
      let W = 0; let H = 0; let base = 1; let z = 1; let ox = 0; let oy = 0;
      const layout = () => {
        const w0 = W; const h0 = H;
        W = frame.clientWidth; H = frame.clientHeight;
        base = Math.max(W / iw, H / ih);
        if (!w0) { ox = (W - iw * base) / 2; oy = (H - ih * base) / 2; } else { ox *= W / w0; oy *= H / h0; }
      };
      const paint = () => {
        const s = base * z;
        ox = Math.min(0, Math.max(W - iw * s, ox));
        oy = Math.min(0, Math.max(H - ih * s, oy));
        pic.style.setProperty('width', iw * s + 'px');
        pic.style.setProperty('height', ih * s + 'px');
        pic.style.setProperty('transform', `translate(${ox}px, ${oy}px)`);
        range.style.setProperty('--fill', ((z - 1) / 3) * 100 + '%');
      };
      const setZoom = (nz, cx = W / 2, cy = H / 2) => {
        nz = Math.min(4, Math.max(1, nz));
        const k = nz / z;
        ox = cx - (cx - ox) * k;
        oy = cy - (cy - oy) * k;
        z = nz;
        range.value = String(nz);
        paint();
      };
      range.addEventListener('input', () => setZoom(Number(range.value)));
      // A escala da interface (zoom do CSS) muda a relação entre os pixels da tela e os da página.
      const scale = () => (frame.getBoundingClientRect().width / (frame.clientWidth || 1)) || 1;
      let drag = null;
      frame.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox, oy, k: scale() }; frame.setPointerCapture(e.pointerId); frame.classList.add('dragging'); });
      frame.addEventListener('pointermove', (e) => { if (!drag) return; ox = drag.ox + (e.clientX - drag.x) / drag.k; oy = drag.oy + (e.clientY - drag.y) / drag.k; paint(); });
      const endDrag = () => { drag = null; frame.classList.remove('dragging'); };
      frame.addEventListener('pointerup', endDrag);
      frame.addEventListener('pointercancel', endDrag);
      frame.addEventListener('wheel', (e) => {
        e.preventDefault();
        const r = frame.getBoundingClientRect(); const k = scale();
        setZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), (e.clientX - r.left) / k, (e.clientY - r.top) / k);
      }, { passive: false });
      frame.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 40 : 10;
        const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (mv) { e.preventDefault(); ox += mv[0]; oy += mv[1]; paint(); } else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(z + 0.1); } else if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoom(z - 0.1); }
      });
      let result = null;
      const apply = async () => {
        const s = base * z;
        const sw = W / s; const sh = H / s;
        const outW = Math.max(64, Math.min(cfg.out, Math.round(sw)));
        const outH = Math.round(outW / cfg.ratio);
        const c = document.createElement('canvas');
        c.width = outW; c.height = outH;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, -ox / s, -oy / s, sw, sh, 0, 0, outW, outH);
        let blob = await canvasBlob(c, 'image/webp', 0.92);
        if (!blob || blob.type !== 'image/webp') blob = await canvasBlob(c, kind === 'avatar' ? 'image/png' : 'image/jpeg', 0.92);
        if (!blob) throw new Error('Não foi possível preparar a imagem. Tente outra.');
        const ext = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[blob.type] || 'png';
        result = new File([blob], `${kind}.${ext}`, { type: blob.type });
      };
      const ro = new ResizeObserver(() => { layout(); paint(); });
      modal({
        title: cfg.title, subtitle: cfg.hint, cls: 'crop-modal',
        body: [frame,
          h('div', { class: 'crop-zoom' }, iconBtn('zoomOut', 'Afastar', () => setZoom(z - 0.25), { size: 18 }), range, iconBtn('zoomIn', 'Aproximar', () => setZoom(z + 0.25), { size: 18 })),
          h('p', { class: 'help', text: 'A imagem recortada é gerada de novo neste aparelho, sem os dados escondidos da foto (como a localização).' })],
        actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Aplicar', kind: 'primary', onClick: apply }],
        onClose: () => { ro.disconnect(); URL.revokeObjectURL(url); resolve(result); },
      });
      ro.observe(frame);
      frame.focus({ preventScroll: true }); // setas e + / − funcionam assim que a janela abre
    };
    img.src = url;
  });
}

/** "Descartar alterações?" — o foco começa em "Continuar editando" (Enter não descarta por engano). */
function confirmDiscard() {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal({
      title: 'Descartar alterações?', cls: 'discard-modal',
      body: h('p', { class: 'dialog-text', text: 'Você mudou o seu perfil e ainda não salvou. Se sair agora, essas mudanças se perdem.' }),
      actions: [{ label: 'Continuar editando', kind: 'secondary' }, { label: 'Descartar', kind: 'danger', onClick: () => { ok = true; } }],
      onClose: () => resolve(ok),
    });
    // Foco já na abertura (sem intervalo em que o Enter não faz nada); o foco inicial da janela respeita isso.
    m.el.querySelector('.modal-foot .btn.secondary')?.focus({ preventScroll: true });
  });
}

// ---- contraste da cor do nome nos três temas (só um aviso: a escolha é da pessoa)
function hexRgb(x) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(x).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Temas em que a cor fica com menos de 3:1 sobre o fundo das conversas (--bg-2 de cada tema). */
function lowContrastThemes(color) {
  const c = hexRgb(color);
  if (!c) return [];
  return appearance.THEMES.filter(([k]) => {
    const probe = h('div', { attrs: { 'data-theme': k, 'aria-hidden': 'true' }, class: 'sr-only' });
    document.body.append(probe);
    const bg = hexRgb(getComputedStyle(probe).getPropertyValue('--bg-2'));
    probe.remove();
    return bg && contrast(c, bg) < 3;
  }).map(([, label]) => label);
}

let leaveGuard = null; // a aba Perfil registra aqui a pergunta "Descartar alterações?"
let profileUnload = null; // aviso do navegador ao fechar a página (um só, o da aba Perfil aberta)
/** Usados pela central de configurações (settings.js) antes de trocar de seção ou fechar. */
export const profileLeaveGuard = () => leaveGuard;
export const clearProfileGuard = () => { leaveGuard = null; };

export function renderProfileTab(root, show) {
  let me = S.me;
  const draft = {};
  const invalid = new Set();
  const token = {};
  root._profileTab = token;
  const isDirty = () => Object.keys(draft).length > 0;
  const rerender = () => { clear(root); renderProfileTab(root, show); };
  // O perfil pode mudar com a aba aberta (ex.: o Plus venceu ou foi retirado pela administração): acompanha.
  // Sem rascunho e com o Plus diferente, redesenha tudo; com rascunho, só a prévia e as molduras.
  const offMe = on('me', () => {
    if (!root.isConnected || root._profileTab !== token) { offMe(); return; }
    const before = me;
    me = S.me;
    if (before.plus !== me.plus && !isDirty()) { offMe(); rerender(); } else refresh();
  });
  leaveGuard = async () => (!root.isConnected || root._profileTab !== token || !isDirty() ? true : confirmDiscard());
  // Fora do app do Windows, fechar ou recarregar a aba com alterações pendentes também pergunta (o navegador mostra o aviso).
  const onUnload = (e) => {
    if (!root.isConnected || root._profileTab !== token) { removeEventListener('beforeunload', onUnload); return; }
    if (isDirty()) { e.preventDefault(); e.returnValue = ''; }
  };
  if (!notif.isDesktopApp) {
    if (profileUnload) removeEventListener('beforeunload', profileUnload);
    profileUnload = onUnload;
    addEventListener('beforeunload', onUnload);
  }

  // ---------------- prévia
  const preview = h('aside', { class: 'profile-preview', attrs: { 'aria-label': 'Prévia do perfil', 'data-testid': 'profile-preview' } });
  let trying; // moldura em prévia ("experimentar"): só muda a prévia, não é salva
  const current = () => {
    const u = { ...me, ...draft };
    u.avatarFrame = trying !== undefined ? trying : 'avatarFrame' in draft ? draft.avatarFrame : me.avatarFrame;
    if ('nameColor' in draft) u.nameColor = draft.nameColor;
    return u;
  };
  const chatSample = (u) => h('div', { class: 'pp-chat', attrs: { 'aria-hidden': 'true' } },
    h('div', { class: 'msg' },
      h('div', { class: 'msg-gutter' }, avatarEl(u, 40, { cls: 'msg-avatar' })),
      h('div', { class: 'msg-body' },
        h('div', { class: 'msg-head' }, h('span', { class: 'msg-name', style: { color: u.plus && u.nameColor ? u.nameColor : null }, text: u.displayName || me.displayName }),
          u.plus ? plusBadge(true) : null, h('span', { class: 'msg-time', text: 'Hoje às ' + fmtTime(Date.now()) })),
        h('div', { class: 'msg-content', text: 'Oi! É assim que eu apareço nas conversas.' }))));
  function refresh() {
    const u = current();
    clear(preview).append(
      h('div', { class: 'pp-head' }, h('h3', { text: 'Prévia' }),
        h('span', { class: 'muted small', text: trying !== undefined && trying !== equippedFrame() ? 'Experimentando uma moldura' : 'Como os outros veem você' })),
      profileView(u, { variant: 'preview' }),
      h('h3', { class: 'pp-sub', text: 'Nas conversas' }),
      chatSample(u));
    paintFrames();
  }

  // ---------------- molduras: todos veem e experimentam as 8; as exclusivas só são equipadas com o Plus (conferido no servidor)
  const framesBox = h('div', { class: 'frames-picker', attrs: { 'data-testid': 'frames-section' } });
  const equippedFrame = () => ('avatarFrame' in draft ? draft.avatarFrame : me.rawAvatarFrame) || null;
  const setFrame = (id) => {
    if ((id || null) === (me.rawAvatarFrame || null)) delete draft.avatarFrame; else draft.avatarFrame = id || null;
    trying = undefined;
    dirty();
  };
  function paintFrames() {
    clear(framesBox);
    const equipped = equippedFrame();
    const cur = trying !== undefined ? trying : equipped;
    const saved = me.rawAvatarFrame ? frameInfo(me.rawAvatarFrame) : null;
    const card = (f) => {
      const id = f ? f.id : null;
      return h('button', {
        class: ['frame-card', cur === id && 'selected', f?.plus && 'plus', equipped === id && 'equipped'], type: 'button',
        attrs: { role: 'option', 'aria-selected': String(cur === id), 'data-testid': 'frame-' + (id || 'none'), 'aria-label': (f ? f.name : 'Sem moldura') + (f?.plus ? ' (Papo Plus)' : '') + (equipped === id ? ' — em uso' : '') },
        on: { click: () => { trying = id; refresh(); } },
      },
      avatarEl(me, 52, { frame: id, still: cur !== id }),
      h('span', { class: 'fc-name', text: f ? f.name : 'Nenhuma' }),
      f?.plus ? h('span', { class: 'fc-tag plus' }, icon('star', 11), 'Plus') : h('span', { class: 'fc-tag', text: f ? 'Grátis' : '—' }),
      equipped === id ? h('span', { class: 'fc-on', attrs: { 'aria-hidden': 'true' } }, icon('check', 12)) : null);
    };
    const f = cur ? frameInfo(cur) : null;
    const locked = !!f?.plus && !me.plus;
    const btn = (label, kind, fn, tid, ic) => h('button', { class: ['btn', kind, 'small'], type: 'button', attrs: { 'data-testid': tid }, on: { click: fn } }, ic ? icon(ic, 15) : null, label);
    const action = !f
      ? (equipped ? btn('Ficar sem moldura', 'secondary', () => setFrame(null), 'frame-remove') : h('span', { class: 'muted small', text: 'Seu avatar está sem moldura.' }))
      : locked ? btn(' Equipar', 'plus-cta', () => openPlusShowcase(f.id), 'frame-equip', 'star')
        : equipped === f.id ? btn('Remover moldura', 'secondary', () => setFrame(null), 'frame-remove')
          : btn('Equipar', 'primary', () => setFrame(f.id), 'frame-equip');
    framesBox.append(...[
      h('p', { class: 'help frames-help', text: `${FRAMES.filter((f) => !f.plus).length} gratuitas e ${FRAMES.filter((f) => f.plus).length} exclusivas do Papo Plus. Clique em uma para experimentar: a prévia mostra como fica, sem salvar.` }),
      saved?.plus && !me.plus ? h('div', { class: 'info-box warn small', attrs: { 'data-testid': 'frame-paused' } },
        `Sua moldura ${saved.name} está pausada porque o Papo Plus não está ativo: ninguém a vê agora. Ela volta se o Plus for renovado — ou escolha uma gratuita.`) : null,
      h('div', { class: 'frames-grid', attrs: { role: 'listbox', 'aria-label': 'Molduras' } }, card(null), FRAMES.map(card)),
      h('div', { class: ['frame-detail', locked && 'locked'], attrs: { 'data-testid': 'frame-detail' } },
        avatarEl(me, 64, { frame: cur, still: false, cls: 'fd-avatar' }),
        h('div', { class: 'fd-text' },
          h('strong', { text: f ? f.name : 'Sem moldura' }),
          f?.plus ? h('span', { class: 'fc-tag plus' }, icon('star', 11), 'Papo Plus') : null,
          h('p', { class: 'muted small', text: f ? f.text : 'Seu avatar aparece sem enfeites.' }),
          locked ? h('p', { class: 'small plus-note', text: 'Exclusiva do Papo Plus: você pode ver a prévia à vontade, mas só quem tem o Plus ativo pode equipar.' }) : null),
        action),
    ].filter(Boolean));
  }

  // ---------------- barra de salvar
  const saveErr = h('span', { class: 'save-bar-error', attrs: { role: 'alert', 'data-testid': 'save-error' } });
  const saveBtn = h('button', { class: 'btn primary small', type: 'button', text: 'Salvar alterações', attrs: { 'data-testid': 'save-profile' }, on: { click: () => save() } });
  const saveBar = h('div', { class: 'save-bar hidden', attrs: { role: 'region', 'aria-label': 'Alterações não salvas', 'data-testid': 'save-bar' } },
    h('span', { class: 'save-bar-text' }, icon('alert', 16), h('span', { text: 'Você tem alterações não salvas.' })),
    saveErr,
    h('button', { class: 'btn link small', type: 'button', text: 'Descartar', attrs: { 'data-testid': 'discard-profile' }, on: { click: () => rerender() } }),
    saveBtn);
  let saving = false;
  const dirty = () => {
    saveBar.classList.toggle('hidden', !isDirty());
    saveBtn.disabled = saving || invalid.size > 0;
    if (!isDirty()) saveErr.textContent = '';
    refresh();
  };
  async function save() {
    if (saving || invalid.size || !isDirty()) return;
    saving = true;
    saveBtn.disabled = true;
    saveBtn.setAttribute('aria-busy', 'true');
    saveErr.textContent = '';
    try {
      const { user } = await PATCH('/api/me', draft);
      for (const k of Object.keys(draft)) delete draft[k];
      setMe(user);
      toast('Perfil salvo.', 'success');
      if (root._profileTab === token) rerender(); // recomeça do perfil salvo (sem rascunho e sem avisos antigos)
    } catch (e) {
      saveErr.textContent = e?.status === 0 ? 'Sem conexão com o servidor. Suas alterações continuam aqui: tente de novo.' : (e?.message || 'Não foi possível salvar.');
    } finally {
      saving = false;
      saveBtn.removeAttribute('aria-busy');
      saveBtn.disabled = invalid.size > 0;
    }
  }

  // ---------------- imagens (avatar e banner)
  // Confere tipo e tamanho antes de enviar, abre o recorte, mostra o progresso e erros claros. A imagem vai para o
  // armazenamento do servidor, mas só entra no perfil ao clicar em "Salvar alterações".
  const mediaField = (field) => {
    const isAvatar = field === 'avatar';
    const word = isAvatar ? 'avatar' : 'banner';
    const input = h('input', { type: 'file', accept: IMAGE_TYPES.join(','), class: 'hidden', attrs: { 'data-testid': field + '-input', tabindex: '-1', 'aria-hidden': 'true' } });
    const status = h('span', { class: 'media-status muted small', attrs: { 'data-testid': field + '-status', role: 'status' } });
    const bar = h('div', { class: 'upload-bar hidden', attrs: { 'aria-hidden': 'true' } }, h('div', { class: 'upload-bar-fill' }));
    const thumb = h('div', { class: ['media-thumb', isAvatar ? 'round' : 'wide'], attrs: { 'aria-hidden': 'true', 'data-testid': field + '-thumb' } });
    let busy = false;
    let localUrl = null;
    const valueNow = () => (field in draft ? draft[field] : me[field]);
    const changeLabel = h('span');
    const changeBtn = h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': field + '-change' }, on: { click: () => input.click() } }, icon('upload', 15), changeLabel);
    const removeBtn = h('button', { class: 'btn link small', type: 'button', text: 'Remover', attrs: { 'data-testid': field + '-remove' }, on: { click: () => {
      if (me[field]) draft[field] = null; else delete draft[field];
      say(me[field] ? 'Será removido ao salvar.' : '');
      paint();
      dirty();
    } } });
    const say = (msg, kindCls = '') => { status.textContent = msg; status.className = ['media-status', 'small', kindCls || 'muted'].join(' '); };
    const paint = () => {
      const id = valueNow();
      changeLabel.textContent = id ? `Trocar ${word}` : `Enviar ${word}`;
      removeBtn.classList.toggle('hidden', !id);
      changeBtn.disabled = busy;
      thumb.classList.toggle('busy', busy);
      clear(thumb);
      if (localUrl) thumb.append(h('img', { src: localUrl, alt: '' }));
      else if (isAvatar) thumb.append(avatarEl({ ...me, avatar: id }, 72, { frame: null }));
      else thumb.append(profileBanner({ ...me, ...draft, banner: id }, { size: 'thumb' }));
      if (busy) thumb.append(h('span', { class: 'media-spinner' }));
    };
    const send = async (f) => {
      if (!f || busy) return;
      const maxMB = Math.min(S.limits.maxUploadMB, me.plus ? 16 : 8);
      if (!IMAGE_TYPES.includes(f.type)) return say('Formato não aceito. Use PNG, JPEG, GIF ou WebP.', 'error-text');
      if (f.size > maxMB * 1048576) return say(`Imagem grande demais (${(f.size / 1048576).toFixed(1)} MB). O máximo é ${maxMB} MB.`, 'error-text');
      let file = f;
      try {
        if (!(await isAnimatedImage(f))) {
          file = await cropImage(f, field);
          if (!file) return say('Envio cancelado. Nada mudou.');
        }
      } catch (e) { return say(e.message, 'error-text'); }
      busy = true;
      localUrl = URL.createObjectURL(file);
      bar.classList.remove('hidden');
      const fill = bar.firstChild;
      fill.style.width = '0%';
      say('Enviando… 0%');
      paint();
      try {
        const r = await upload(field, file, (p) => { fill.style.width = Math.round(p * 100) + '%'; say(`Enviando… ${Math.round(p * 100)}%`); });
        draft[field] = r.id;
        say(r.animated ? 'Imagem animada pronta (Papo Plus). Clique em "Salvar alterações".' : 'Pronto. Clique em "Salvar alterações".', 'ok-text');
      } catch (e) {
        say(e.status === 0 ? 'Sem conexão com o servidor. Tente de novo.' : e.message || 'Não foi possível enviar a imagem.', 'error-text');
      } finally {
        busy = false;
        URL.revokeObjectURL(localUrl);
        localUrl = null;
        bar.classList.add('hidden');
        paint();
        dirty();
      }
    };
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; send(f); });
    const maxMB = Math.min(S.limits.maxUploadMB, me.plus ? 16 : 8);
    const hint = isAvatar
      ? `PNG, JPEG, GIF ou WebP · até ${maxMB} MB. Você ajusta o recorte antes de enviar.`
      : `Formato largo (5:2), como 1200×480 · até ${maxMB} MB. Sem banner, o topo usa a cor do perfil.`;
    // O servidor recusa imagem animada sem Plus (403); aqui só avisamos antes.
    const animNote = h('span', { class: ['media-plus', me.plus ? 'on' : ''], attrs: { 'data-testid': field + '-anim-note' } },
      icon('star', 12), h('span', { text: me.plus ? (isAvatar ? 'Avatar animado incluído no seu Papo Plus' : 'Banner animado incluído no seu Papo Plus') : (isAvatar ? 'Avatar animado (GIF/WebP) é do Papo Plus' : 'Banner animado (GIF/WebP) é do Papo Plus') }));
    const wrap = h('div', { class: ['field', 'image-drop', 'media-field', field], attrs: { role: 'group', 'aria-labelledby': 'pe-' + field + '-label' } },
      thumb,
      h('div', { class: 'media-text' },
        h('span', { class: 'label', id: 'pe-' + field + '-label', text: isAvatar ? 'Avatar' : 'Banner' }),
        h('span', { class: 'help', text: hint }),
        animNote,
        h('div', { class: 'media-actions' }, changeBtn, removeBtn, input, h('span', { class: 'media-drop-hint', text: 'ou arraste a imagem até aqui' })),
        status, bar));
    // Arrastar e soltar um arquivo de imagem sobre o campo.
    wrap.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); wrap.classList.add('drag'); } });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('drag'); });
    wrap.addEventListener('drop', (e) => { e.preventDefault(); wrap.classList.remove('drag'); send(e.dataTransfer.files[0]); });
    paint();
    mediaRepaint.push(paint);
    return wrap;
  };
  const mediaRepaint = [];

  // ---------------- textos
  const textField = (field, label, value, max, { multiline = false, help = '', required = false, clearable = false } = {}) => {
    const id = 'pe-' + field;
    const input = multiline
      ? h('textarea', { class: 'input', id, value: value || '', maxLength: max, rows: 4, attrs: { 'aria-describedby': id + '-help', 'data-testid': field + '-field' } })
      : h('input', { class: 'input', id, value: value || '', maxLength: max, attrs: { 'aria-describedby': id + '-help', 'data-testid': field + '-field', 'aria-required': required ? 'true' : null } });
    const count = h('span', { class: 'counter', attrs: { 'aria-hidden': 'true' } });
    const err = h('span', { class: 'field-error', attrs: { role: 'alert', 'data-testid': field + '-error' } });
    const clearBtn = clearable ? h('button', { class: 'btn link small field-clear', type: 'button', text: 'Limpar', on: { click: () => { input.value = ''; input.dispatchEvent(new Event('input')); input.focus(); } } }) : null;
    const paintCount = () => {
      const n = input.value.length;
      count.textContent = `${n}/${max}`;
      count.classList.toggle('near', max - n <= Math.max(5, Math.round(max * 0.1)));
      clearBtn?.classList.toggle('hidden', !n);
    };
    const validate = () => {
      const bad = required && !input.value.trim();
      input.setAttribute('aria-invalid', String(bad));
      err.textContent = bad ? 'Escreva um nome: ele aparece para todo mundo.' : '';
      if (bad) invalid.add(field); else invalid.delete(field);
    };
    input.addEventListener('input', () => {
      if (input.value === (value || '')) delete draft[field]; else draft[field] = input.value;
      paintCount();
      validate();
      dirty();
    });
    paintCount();
    return h('div', { class: 'field pe-text' },
      h('div', { class: 'pe-label-row' }, h('label', { class: 'label', for: id, text: label }), count),
      clearable ? h('div', { class: 'pe-input-row' }, input, clearBtn) : input,
      err,
      h('span', { class: 'help', id: id + '-help', text: help }));
  };

  // ---------------- cores (amostras + cor personalizada)
  const colorField = (field, label, current, presets, { locked = false, help = '', defaultName = 'Padrão', defaultCls = '', onPick = null } = {}) => {
    let value = current || null;
    const group = h('div', { class: ['swatches', locked && 'locked'], attrs: { role: 'radiogroup', 'aria-label': label, 'data-testid': field + '-swatches' } });
    const custom = h('input', { type: 'color', class: 'swatch-input', value: value || brandColor(), disabled: locked, attrs: { tabindex: '-1', 'aria-hidden': 'true', 'data-testid': field + '-input' } });
    const items = [[null, defaultName], ...presets];
    const isPreset = (v) => items.some(([c]) => (c || null) === (v || null));
    const pick = (v) => {
      value = v || null;
      if ((value || null) === (current || null)) delete draft[field]; else draft[field] = value;
      paint();
      onPick?.(value);
      dirty();
    };
    const paint = () => {
      for (const b of group.querySelectorAll('[role="radio"]')) {
        const v = b.dataset.value || null;
        const on = v === 'custom' ? !!value && !isPreset(value) : (v || null) === value;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        if (v === 'custom') b.style.setProperty('--sw', value && !isPreset(value) ? value : null);
      }
      if (![...group.querySelectorAll('[role="radio"]')].some((b) => b.tabIndex === 0)) group.querySelector('[role="radio"]').tabIndex = 0;
    };
    for (const [c, name] of items) {
      group.append(h('button', {
        class: ['swatch', !c && 'default', !c && defaultCls], type: 'button', disabled: locked, dataset: { value: c || '' },
        attrs: { role: 'radio', 'aria-label': name, 'data-tip': name, 'data-testid': `${field}-swatch-${c ? c.slice(1) : 'padrao'}` },
        style: { '--sw': c },
        on: { click: () => pick(c) },
      }, h('span', { class: 'swatch-check', attrs: { 'aria-hidden': 'true' } }, icon('check', 14))));
    }
    const customBtn = h('label', {
      class: ['swatch', 'custom'], dataset: { value: 'custom' },
      attrs: { role: 'radio', 'aria-label': 'Outra cor', 'data-tip': 'Outra cor', 'aria-disabled': locked ? 'true' : null },
    }, icon('palette', 16), custom);
    group.append(customBtn);
    custom.addEventListener('input', () => pick(custom.value));
    customBtn.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !locked) { e.preventDefault(); custom.click(); } });
    group.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d || locked) return;
      e.preventDefault();
      const all = [...group.querySelectorAll('[role="radio"]')];
      const next = all[(all.indexOf(document.activeElement) + d + all.length) % all.length];
      next.focus();
      if (next.dataset.value !== 'custom') next.click();
    });
    paint();
    return h('div', { class: ['field', 'pe-color', locked && 'locked'] },
      h('div', { class: 'pe-label-row' }, h('span', { class: 'label', text: label }), locked ? h('span', { class: 'lock-tag' }, icon('lock', 12), ' Papo Plus') : null),
      group,
      help ? h('span', { class: 'help', text: help }) : null);
  };

  const nameHint = h('p', { class: 'help pe-hint', attrs: { 'data-testid': 'name-color-hint', 'aria-live': 'polite' } });
  const paintNameHint = (c) => {
    const bad = c ? lowContrastThemes(c) : [];
    nameHint.textContent = bad.length ? `Pouco contraste no tema ${bad.join(' e no tema ')}: seu nome pode ficar difícil de ler lá.` : '';
    nameHint.classList.toggle('hidden', !bad.length);
  };

  const group = (title, ic, ...kids) => {
    const slug = title.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const id = 'pe-g-' + slug;
    // data-anchor: a página do Papo Plus leva direto ao grupo certo ("Escolher moldura", "Escolher cor"…).
    return h('section', { class: 'pe-group', attrs: { 'aria-labelledby': id }, dataset: { anchor: 'pe-' + slug } }, h('h3', { class: 'pe-group-title', id }, icon(ic, 16), h('span', { text: title })), ...kids);
  };

  // ---------------- Papo Plus: o que é gratuito e o que é do Plus, sem esconder nada de quem não tem
  const st = me.plusStatus || {};
  const plusStrip = me.plus
    ? h('div', { class: 'pe-plus on', attrs: { 'data-testid': 'profile-plus-on' } }, h('span', { class: 'pe-plus-icon' }, icon('star', 15)),
      h('p', {}, h('strong', { text: 'Papo Plus ativo' }), st.permanent ? ' · sem data de término' : st.until ? ` · até ${fmtLongDate(st.until)}` : '',
        h('span', { class: 'muted', text: '. Cor do nome, molduras exclusivas e avatar e banner animados estão liberados.' })))
    : h('div', { class: 'pe-plus', attrs: { 'data-testid': 'profile-plus-off' } }, h('span', { class: 'pe-plus-icon' }, icon('star', 15)),
      h('p', {}, h('strong', { text: 'Tudo aqui é gratuito, ' }), h('span', { class: 'muted', text: `menos o que tem o selo Plus: cor do nome, ${FRAMES.filter((f) => f.plus).length} molduras exclusivas e avatar e banner animados.` })),
      h('button', { class: 'btn link small', type: 'button', text: 'Conhecer o Papo Plus', attrs: { 'data-testid': 'profile-plus-learn' }, on: { click: () => show?.('plus') } }));

  const accentField = colorField('accentColor', 'Cor do perfil', me.accentColor, PROFILE_COLORS, {
    defaultCls: 'brand', help: 'Pinta o topo do seu perfil quando você não usa banner e o contorno do seu cartão.',
    onPick: () => mediaRepaint.forEach((f) => f()),
  });
  const nameField = colorField('nameColor', 'Cor do nome', me.plus ? me.rawNameColor : null, NAME_COLORS, {
    locked: !me.plus, defaultName: 'Sem cor', defaultCls: 'plain',
    help: me.plus ? 'Como o seu nome aparece nas conversas e na lista de membros.' : 'Benefício do Papo Plus: seu nome colorido nas conversas e na lista de membros.',
    onPick: paintNameHint,
  });
  paintNameHint(me.plus ? me.rawNameColor : null);

  root.append(section('Perfil',
    h('p', { class: 'muted pe-lead', text: 'Como você aparece para amigos e nos servidores. Nada muda para os outros até você salvar.' }),
    plusStrip,
    h('div', { class: 'profile-edit' },
      h('div', { class: 'profile-fields' },
        group('Imagens', 'image', mediaField('avatar'), mediaField('banner')),
        group('Identidade', 'edit',
          textField('displayName', 'Nome de exibição', me.displayName, 32, { required: true, help: 'Como todo mundo vê você. Até 32 caracteres.' }),
          textField('customStatus', 'Status personalizado', me.customStatus, 128, { clearable: true, help: 'Aparece no balão sobre o seu avatar. Até 128 caracteres.' }),
          textField('bio', 'Sobre mim', me.bio, 190, { multiline: true, help: 'Aparece no seu perfil, do jeito que você escrever (as quebras de linha ficam). Até 190 caracteres.' })),
        group('Cores', 'palette', accentField, nameField, nameHint),
        group('Moldura', 'sparkle', framesBox)),
      preview)),
  saveBar);
  refresh();
}

// --------------------------------------------------------------------- Papo Plus (vitrine das molduras)
/** Apresentação do Plus ao tentar equipar uma moldura exclusiva (explica como conseguir, com ou sem assinatura no app). */
export function openPlusShowcase(focusId) {
  const plusFrames = FRAMES.filter((f) => f.plus);
  let cur = frameInfo(focusId)?.plus ? focusId : plusFrames[0].id;
  const stage = h('div', { class: 'ps-stage' });
  const picks = h('div', { class: 'ps-picks', attrs: { role: 'radiogroup', 'aria-label': 'Molduras exclusivas' } });
  const paint = () => {
    const f = frameInfo(cur);
    clear(stage).append(avatarEl(S.me, 120, { frame: cur, still: false }),
      h('div', { class: 'ps-frame-name', text: f.name }), h('p', { class: 'ps-frame-text', text: f.text }));
    clear(picks).append(...plusFrames.map((x) => h('button', {
      class: ['ps-pick', x.id === cur && 'on'], type: 'button',
      attrs: { role: 'radio', 'aria-checked': String(x.id === cur), 'aria-label': x.name, 'data-tip': x.name, 'data-testid': 'ps-pick-' + x.id },
      on: { click: () => { cur = x.id; paint(); } },
    }, avatarEl(S.me, 40, { frame: x.id }))));
  };
  paint();
  const body = h('div', { class: 'plus-showcase', attrs: { 'data-testid': 'plus-showcase' } },
    h('div', { class: 'ps-badge' }, icon('star', 14), 'Papo Plus'),
    h('h2', { class: 'ps-title', text: 'Molduras exclusivas do Papo Plus' }),
    h('p', { class: 'ps-lead', text: 'Cinco molduras animadas que todo mundo vê: no seu perfil, nas conversas e na lista de membros.' }),
    stage, picks,
    h('ul', { class: 'ps-perks' }, ['Molduras exclusivas', 'Cor do nome', 'Avatar e banner animados', 'Tela em Full HD a 60 fps', 'Mensagens e arquivos maiores', 'Emojis exclusivos']
      .map((t) => h('li', {}, icon('check', 14), t))),
    S.billing?.available
      ? h('div', { class: 'info-box small', text: 'A assinatura fica na seção Papo Plus das configurações, com os planos, os valores e o que muda na sua conta.' })
      : h('div', { class: 'info-box small' },
        'O Papo Plus é concedido pela equipe do Papo — a assinatura pelo aplicativo ainda não está disponível. Para pedir, informe o seu ID de conta: ',
        h('strong', { text: String(S.me.id) }), '.'));
  modal({
    cls: 'plus-showcase-modal', body,
    actions: [{ label: 'Agora não' }, { label: 'Conhecer o Papo Plus', kind: 'primary', onClick: () => { openUserSettings('plus'); } }],
  });
}

export { avatarUrl };
// Quem já importava daqui continua funcionando (layout.js, userPanel.js, voice.js e os testes).
export { openUserSettings, openActivityDialog } from './settings.js';
