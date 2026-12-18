// Cartão de perfil, menu de status e configurações do usuário.
import { h, icon, iconBtn, clear, fmtLongDate, fmtTime, initials, append } from './dom.js';
import * as appearance from './appearance.js';
import { S, ROLE_NAMES, PRESENCE_LABEL, nameOf, memberOf, putUser, emit, on, avatarUrl } from './state.js';
import { activityCard, ACTIVITY_TYPES, native, getPrefs, setPrefs, getManual, setManual, detectedState, detectedActivity, stopEverywhere } from './activity.js';
import { GET, POST, PATCH, DELETE, upload, fileUrl } from './api.js';
import { avatarEl, popout, modal, toast, toastError, plusBadge, promptDialog, confirmDialog, settingsMobile } from './ui.js';

const BRAND = '#6b62f6'; // cor padrão do banner e das cores de perfil
import { go } from './nav.js';
import * as voice from './voice.js';
import * as notif from './notifications.js';
import { renderAdminTab } from './admin.js';
import { avatarWithBubble } from './userPanel.js';
import { FRAMES, frameInfo } from './frames.js';
import { friendState, requestFriend, acceptFriend, removeFriend, blockUser, unblockUser } from './friends.js';

// ===================================================================== cartão de perfil
function bannerEl(u, tall) {
  const b = h('div', { class: ['pc-banner', tall && 'tall'] });
  if (u.banner) b.append(h('img', { src: fileUrl(u.banner), alt: '' }));
  else b.style.setProperty('background-color', u.accentColor || BRAND);
  return b;
}

export function profileCardContent(u, { serverId = null, mutual = null, compact = false } = {}) {
  const member = serverId ? memberOf(serverId, u.id) : null;
  const shown = serverId ? nameOf(u.id, serverId) : u.displayName;
  const isMe = u.id === S.me.id;
  const card = h('div', { class: 'profile-card', attrs: { 'data-testid': 'profile-card' } },
    bannerEl(u, !!u.banner),
    h('div', { class: 'pc-avatar-row' },
      avatarWithBubble(isMe ? { ...S.me, ...u } : u, 80, { presence: true, cls: 'pc-avatar', still: false }),
      h('div', { class: 'pc-badges' }, u.plus ? plusBadge() : null)),
    h('div', { class: 'pc-body' },
      h('div', { class: 'pc-name', style: { color: u.plus && u.nameColor ? u.nameColor : null } }, shown),
      h('div', { class: 'pc-username' },
        shown !== u.displayName ? [h('span', { text: u.displayName }), ' · '] : null,
        h('span', { text: '@' + u.username })),
      u.activity && (isMe || (u.presence || 'offline') !== 'offline') ? activityCard(u.activity) : null,
      h('div', { class: 'pc-divider' }),
      u.bio ? [h('h4', { text: 'Sobre mim' }), h('p', { class: 'pc-bio', text: u.bio })] : null,
      h('h4', { text: 'Membro do Papo desde' }),
      h('p', { class: 'pc-text', text: fmtLongDate(u.createdAt) }),
      member ? [h('h4', { text: 'Neste servidor' }), h('div', { class: 'pc-roles' },
        h('span', { class: ['role-pill', member.role] }, h('i'), ROLE_NAMES[member.role]),
        h('span', { class: 'muted small', text: 'desde ' + fmtLongDate(member.joinedAt) }))] : null,
      mutual && mutual.length && !isMe ? [h('h4', { text: `Servidores em comum — ${mutual.length}` }), h('p', { class: 'pc-text', text: mutual.map((s) => s.name).join(', ') })] : null,
      compact ? null : h('div', { class: 'pc-actions' },
        isMe
          ? h('button', { class: 'btn secondary block', type: 'button', text: 'Editar perfil', on: { click: () => { import('./ui.js').then((ui) => ui.closePopout()); openUserSettings('perfil'); } } })
          : [
            friendState(u.id) === 'blocked' ? null
              : h('button', { class: 'btn primary block', type: 'button', attrs: { 'data-testid': 'send-dm' }, text: 'Enviar mensagem', on: { click: () => openDmWith(u.id) } }),
            friendActions(u),
          ],
        h('button', { class: 'pc-full-link', type: 'button', text: 'Ver perfil completo', attrs: { 'data-testid': 'open-full-profile' }, on: { click: () => { import('./ui.js').then((ui) => ui.closePopout()); openFullProfile(u.id, serverId); } } }))));
  return card;
}

// ===================================================================== perfil completo
/** Perfil em tela grande: banner, ações, atividade, "sobre mim", datas e servidores em comum. */
export async function openFullProfile(userId, serverId = null) {
  let u = userId === S.me.id ? S.me : S.users.get(userId);
  if (!u) return;
  const isMe = userId === S.me.id;
  const body = h('div', { class: 'fp' });
  const m = modal({ cls: 'profile-modal', body });
  const paint = (mutual) => {
    clear(body);
    const member = serverId ? memberOf(serverId, u.id) : null;
    const shown = serverId ? nameOf(u.id, serverId) : u.displayName;
    const presence = isMe ? (S.me.presenceSetting === 'invisible' ? 'offline' : S.me.presenceSetting) : (u.presence || 'offline');
    const actions = h('div', { class: 'fp-actions' });
    if (isMe) actions.append(h('button', { class: 'btn primary small', type: 'button', text: 'Editar perfil', on: { click: () => { m.close(); openUserSettings('perfil'); } } }));
    else if (friendState(u.id) !== 'blocked') actions.append(h('button', { class: 'btn primary small', type: 'button', attrs: { 'data-testid': 'fp-send-dm' }, on: { click: () => { m.close(); openDmWith(u.id); } } }, icon('message', 16), 'Mensagem'));
    if (!isMe) actions.append(friendActions(u));
    const mutualList = (mutual || []).map((s) => S.servers.get(s.id) || s);
    append(body, [ // (o append do dom.js ignora null; o nativo escreveria "null")
      bannerEl(u, true),
      h('div', { class: 'fp-top' },
        avatarWithBubble(isMe ? { ...S.me, ...u } : u, 104, { presence: true, cls: 'pc-avatar', still: false }),
        actions),
      h('div', { class: 'fp-names' },
        h('h2', { class: 'fp-name', style: { color: u.plus && u.nameColor ? u.nameColor : null } }, shown, u.plus ? plusBadge() : null),
        h('div', { class: 'pc-username' }, shown !== u.displayName ? [h('span', { text: u.displayName }), ' · '] : null, h('span', { text: '@' + u.username }),
          h('span', { class: ['fp-presence', presence] }, h('i'), (PRESENCE_LABEL[presence] || 'Offline')))),
      h('div', { class: 'fp-grid' },
        h('div', { class: 'fp-col' },
          u.activity && (isMe || presence !== 'offline') ? [h('h4', { text: 'Atividade' }), activityCard(u.activity)] : null,
          h('h4', { text: 'Sobre mim' }),
          u.bio ? h('p', { class: 'pc-bio', text: u.bio }) : h('p', { class: 'muted small', text: isMe ? 'Você ainda não escreveu nada sobre você.' : 'Nada por aqui ainda.' }),
          h('h4', { text: 'Membro do Papo desde' }), h('p', { class: 'pc-text', text: fmtLongDate(u.createdAt) }),
          member ? [h('h4', { text: 'Neste servidor' }), h('div', { class: 'pc-roles' },
            h('span', { class: ['role-pill', member.role] }, h('i'), ROLE_NAMES[member.role]),
            h('span', { class: 'muted small', text: 'desde ' + fmtLongDate(member.joinedAt) }))] : null),
        isMe ? null : h('div', { class: 'fp-col' },
          h('h4', { text: mutual ? `Servidores em comum — ${mutualList.length}` : 'Servidores em comum' }),
          !mutual ? h('p', { class: 'muted small', text: 'Carregando…' })
            : !mutualList.length ? h('p', { class: 'muted small', text: 'Nenhum servidor em comum.' })
              : h('div', { class: 'fp-servers' }, mutualList.map((s) => h('button', {
                class: 'fp-server', type: 'button', on: { click: () => { m.close(); go(s.id, null); } },
              }, h('span', { class: 'si-server' }, s.icon ? h('img', { src: fileUrl(s.icon), alt: '' }) : initials(s.name)), h('span', { class: 'ellipsis', text: s.name }))))))]);
  };
  paint(null);
  try {
    const res = await GET(`/api/users/${userId}`);
    u = putUser(res.user);
    if (isMe) u = { ...u, ...S.me };
    if (body.isConnected) paint(res.mutualServers || []);
  } catch (e) { if (body.isConnected) paint([]); toastError(e); }
}


/** Botões de amizade/bloqueio do cartão de perfil (refletem o estado atual e se atualizam sozinhos). */
function friendActions(u) {
  const box = h('div', { class: 'pc-friend-actions' });
  const draw = () => {
    clear(box);
    const st = friendState(u.id);
    const b = (label, kind, fn, tid) => h('button', { class: ['btn', kind, 'small'], type: 'button', text: label, attrs: tid ? { 'data-testid': tid } : null, on: { click: fn } });
    if (st === 'none') box.append(b('Adicionar amigo', 'secondary', () => requestFriend(u.id).catch(toastError), 'add-friend'));
    else if (st === 'outgoing') box.append(b('Cancelar pedido', 'secondary', () => removeFriend(u.id)));
    else if (st === 'incoming') box.append(b('Aceitar pedido', 'primary', () => acceptFriend(u.id), 'accept-friend'), b('Recusar', 'secondary', () => removeFriend(u.id)));
    else if (st === 'friend') box.append(b('Remover amigo', 'secondary', () => removeFriend(u.id)));
    box.append(st === 'blocked' ? b('Desbloquear', 'secondary', () => unblockUser(u.id)) : b('Bloquear', 'secondary', () => blockUser(u), 'block-user'));
  };
  draw();
  const off = on('friends', () => { if (box.isConnected) draw(); else off(); });
  return box;
}

export async function openDmWith(userId) {
  try {
    const { dm } = await POST('/api/dms', { userId });
    if (dm.recipient) putUser(dm.recipient);
    if (!S.dms.has(dm.id)) S.dms.set(dm.id, dm);
    import('./ui.js').then((ui) => ui.closePopout());
    go(null, dm.id);
  } catch (e) { toastError(e); }
}

export async function openProfileCard(userId, anchor, serverId = null, placement = 'right') {
  let u = userId === S.me.id ? S.me : S.users.get(userId);
  if (!u) return;
  const p = popout(anchor, profileCardContent(u, { serverId }), { placement: placement === 'left' ? 'left' : 'right', cls: 'profile-pop' });
  try {
    const res = await GET(`/api/users/${userId}`);
    u = putUser(res.user);
    if (!p.el.isConnected) return;
    clear(p.el);
    p.el.append(profileCardContent(userId === S.me.id ? { ...u, ...S.me } : u, { serverId, mutual: res.mutualServers }));
  } catch { /* mantém o que já temos */ }
}

// ===================================================================== status (agora no painel do usuário: userPanel.js)
export function setMe(user) {
  S.me = { ...S.me, ...user };
  putUser(S.me);
  emit('me');
}

// ===================================================================== configurações do usuário
let settingsClose = null;

export function openUserSettings(tab) {
  const initialTab = tab ?? null; // seção pedida explicitamente (no celular, abre direto nela)
  tab = tab ?? 'conta';
  settingsClose?.();
  const nav = h('nav', { class: 'settings-nav', attrs: { 'aria-label': 'Configurações' } });
  const content = h('div', { class: 'settings-content' });
  const overlay = h('div', { class: 'settings-overlay', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Configurações do usuário' } },
    h('div', { class: 'settings-side' }, nav),
    h('div', { class: 'settings-main' }, content,
      h('div', { class: 'settings-close' }, iconBtn('x', 'Fechar', () => close(), { size: 22, cls: 'round' }), h('span', { text: 'ESC' }))));
  // [chave, nome, desenhar, ícone, palavras para a busca]
  const tabs = [
    ['h', 'Usuário'],
    ['conta', 'Minha conta', renderAccount, 'lock', 'conta usuário e-mail email senha sessões sair aparelhos excluir'],
    ['perfil', 'Perfil', renderProfileTab, 'edit', 'avatar foto banner nome exibição sobre mim bio status cor'],
    ['plus', 'Papo Plus', renderPlusTab, 'star', 'plus benefícios assinatura'],
    ['h', 'Privacidade'],
    ['atividade', 'Atividades', renderActivityTab, 'gamepad', 'atividade rich presence jogando ouvindo música jogos detecção compartilhar'],
    ['privacidade', 'Privacidade e dados', renderPrivacyTab, 'shield', 'privacidade dados lgpd exportar baixar termos'],
    ['h', 'Aplicativo'],
    ['aparencia', 'Aparência', renderAppearanceTab, 'palette', 'aparência tema escuro claro meia-noite cores densidade compacta escala zoom tamanho fonte letra animações hora relógio'],
    ['voz', 'Voz e vídeo', renderVoiceTab, 'mic', 'voz vídeo microfone fone alto-falante saída entrada câmera ruído eco volume teste'],
    ['notificacoes', 'Notificações', renderNotifTab, 'bell', 'notificações avisos push sons som'],
    ['atalhos', 'Atalhos de teclado', renderShortcutsTab, 'keyboard', 'atalhos teclado ctrl'],
    // Só aparece para administradores; cada rota de administração confere de novo no servidor.
    ...(S.me.admin ? [['h', 'Administração'], ['admin', 'Painel administrativo', renderAdminTab, 'shield', 'administração admin painel conceder remover plus usuários contas banir banimento suspensão excluir histórico segurança']] : []),
  ];
  const show = (key) => {
    tab = key;
    for (const b of nav.querySelectorAll('.settings-tab')) {
      b.classList.toggle('active', b.dataset.tab === key);
      if (b.dataset.tab) b.setAttribute('aria-current', b.dataset.tab === key ? 'page' : 'false');
    }
    clear(content);
    tabs.find((t) => t[0] === key)?.[2](content, show);
  };
  // Busca nas configurações: filtra as seções pelo nome e por palavras relacionadas (ex.: "zoom" → Aparência).
  const norm = (x) => String(x || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const search = h('input', { class: 'settings-search', type: 'search', placeholder: 'Buscar', attrs: { 'aria-label': 'Buscar nas configurações', 'data-testid': 'settings-search' } });
  const empty = h('p', { class: 'settings-search-empty muted small hidden', text: 'Nenhuma seção encontrada.' });
  const filter = () => {
    const q = norm(search.value.trim());
    let group = null;
    let any = false;
    let groupHas = false;
    const flush = () => { if (group) group.classList.toggle('hidden', !groupHas); };
    for (const el of nav.querySelectorAll('h4, .settings-tab[data-tab]')) {
      if (el.tagName === 'H4') { flush(); group = el; groupHas = false; continue; }
      const t = tabs.find((x) => x[0] === el.dataset.tab);
      const hit = !q || norm(t[1] + ' ' + t[4]).includes(q);
      el.classList.toggle('hidden', !hit);
      if (hit) { groupHas = true; any = true; }
    }
    flush();
    empty.classList.toggle('hidden', any);
  };
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; filter(); }
    if (e.key === 'Enter') { e.preventDefault(); nav.querySelector('.settings-tab[data-tab]:not(.hidden)')?.click(); }
  });
  nav.append(h('div', { class: 'settings-search-wrap' }, icon('search', 15), search), empty);
  for (const t of tabs) {
    if (t[0] === 'h') nav.append(h('h4', { text: t[1] }));
    else nav.append(h('button', { class: 'settings-tab', type: 'button', dataset: { tab: t[0] }, on: { click: () => show(t[0]) } }, icon(t[3], 18), h('span', { text: t[1] })));
  }
  nav.append(h('div', { class: 'settings-sep' }),
    h('button', { class: 'settings-tab danger', type: 'button', attrs: { 'data-testid': 'logout' }, on: { click: async () => {
      if (!(await confirmDialog({ title: 'Sair', message: 'Tem certeza de que deseja sair?', confirmLabel: 'Sair', danger: true }))) return;
      try { await voice.leave(); await notif.disable(); await POST('/api/auth/logout'); } catch { /* ignora */ }
      location.href = '/entrar';
    } } }, icon('logout', 18), h('span', { text: 'Sair' })),
    h('p', { class: 'settings-version muted small' }, 'Papo 2.0 · ', h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Privacidade' })));
  settingsMobile(overlay, nav, initialTab);
  document.body.append(overlay);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop, .popout')) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);
  const offMe = on('me', () => { if (overlay.isConnected && (tab === 'conta' || tab === 'plus')) show(tab); });
  function close() {
    document.removeEventListener('keydown', onKey);
    offMe();
    voice.stopDeviceTest();
    overlay.remove();
    settingsClose = null;
  }
  settingsClose = close;
  show(tab);
}

function section(title, ...children) {
  return h('section', { class: 'settings-section' }, title ? h('h2', { text: title }) : null, ...children);
}

// --------------------------------------------------------------------- Minha conta
function renderAccount(root, show) {
  const me = S.me;
  root.append(section('Minha conta',
    h('div', { class: 'account-card' },
      bannerEl(me, true),
      h('div', { class: 'account-row' },
        avatarEl(me, 80, { presence: true, cls: 'pc-avatar' }),
        h('div', { class: 'account-names' }, h('strong', { text: me.displayName }), h('span', { class: 'muted', text: '@' + me.username }), me.plus ? plusBadge() : null),
        h('button', { class: 'btn primary', type: 'button', text: 'Editar perfil', on: { click: () => show('perfil') } })),
      h('div', { class: 'account-fields' },
        accountField('Nome de usuário', '@' + me.username, 'Editar', changeUsername),
        accountField('Nome de exibição', me.displayName, 'Editar', () => show('perfil')),
        accountField('E-mail', emailLabel(me), me.email ? 'Alterar' : 'Adicionar', changeEmail),
        me.email ? accountField('Remover e-mail', 'Apaga o endereço da sua conta (a recuperação de senha por e-mail deixa de funcionar).', 'Remover', removeEmail) : null,
        accountField('Senha', '••••••••', 'Alterar senha', changePassword),
        accountField('ID da conta', String(me.id), 'Copiar', async () => {
          try { await navigator.clipboard.writeText(String(me.id)); toast('ID copiado.', 'success'); } catch { toast('Não foi possível copiar. ID: ' + me.id); }
        }))),
    me.email && !me.emailVerified
      ? h('p', { class: 'muted small', attrs: { 'data-testid': 'email-pending' } },
        'Falta confirmar o e-mail: abra o link que enviamos. ',
        h('button', { class: 'link', type: 'button', text: 'Reenviar link', on: { click: async () => { try { await POST('/api/me/email/resend'); toast('Link reenviado.'); } catch (e) { toastError(e); } } } }))
      : null,
  ),
  section('Sessões',
    h('p', { class: 'muted', text: 'Saia de todos os navegadores e aparelhos onde sua conta está conectada (inclusive este).' }),
    h('button', { class: 'btn secondary', type: 'button', text: 'Sair de todos os aparelhos', on: { click: async () => {
      if (!(await confirmDialog({ title: 'Sair de todos os aparelhos', message: 'Você precisará entrar de novo em todos eles.', confirmLabel: 'Sair de todos', danger: true }))) return;
      try { await notif.disable(); await POST('/api/auth/logout-all'); } catch { /* ignora */ }
      location.href = '/entrar';
    } } })),
  section('Excluir conta',
    h('p', { class: 'muted', text: 'Apaga sua conta e seus dados pessoais (LGPD, art. 18). Não dá para desfazer.' }),
    h('button', { class: 'btn danger-outline', type: 'button', text: 'Excluir conta', attrs: { 'data-testid': 'delete-account' }, on: { click: deleteAccount } })));
}

function accountField(label, value, action, fn) {
  return h('div', { class: 'account-field' },
    h('div', {}, h('span', { class: 'label', text: label }), h('div', { text: value })),
    h('button', { class: 'btn secondary small', type: 'button', text: action, on: { click: fn } }));
}

const emailLabel = (me) => (me.email ? `${me.email} — ${me.emailVerified ? 'confirmado' : 'aguardando confirmação'}` : 'Nenhum (necessário para recuperar a senha)');

async function changeEmail() {
  const { getFeatures } = await import('./auth.js');
  if (!(await getFeatures()).emailRecovery) {
    toast('Este servidor não envia e-mails, então não é possível cadastrar um e-mail agora.', 'error');
    return;
  }
  const email = h('input', { class: 'input', type: 'email', value: S.me.email || '', maxLength: 254, autocomplete: 'email', attrs: { autocapitalize: 'none', 'data-testid': 'new-email' } });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  modal({
    title: 'E-mail da conta', subtitle: 'Enviaremos um link para confirmar. Só depois de confirmado o e-mail serve para recuperar a senha.',
    body: [h('label', { class: 'field' }, h('span', { class: 'label', text: 'E-mail' }), email), h('label', { class: 'field' }, h('span', { class: 'label', text: 'Senha atual' }), pw)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Enviar link', kind: 'primary', submit: true, onClick: async () => {
      await POST('/api/me/email', { email: email.value.trim(), password: pw.value });
      const { user } = await GET('/api/me');
      setMe(user);
      toast('Enviamos um link de confirmação para o seu e-mail.');
    } }],
  });
}

function removeEmail() {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', attrs: { 'data-testid': 'remove-email-pw' } });
  modal({
    title: 'Remover e-mail', subtitle: 'Seu e-mail será apagado da conta. Sem ele, só o suporte do servidor consegue ajudar se você esquecer a senha.',
    body: [h('label', { class: 'field' }, h('span', { class: 'label', text: 'Senha atual' }), pw)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Remover e-mail', kind: 'danger', submit: true, onClick: async () => {
      await DELETE('/api/me/email', { password: pw.value });
      const { user } = await GET('/api/me');
      setMe(user);
      toast('E-mail removido.');
    } }],
  });
}

function changeUsername() {
  const user = h('input', { class: 'input', value: S.me.username, maxLength: 32, attrs: { autocapitalize: 'none' } });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  modal({
    title: 'Alterar nome de usuário', subtitle: 'Digite o novo nome de usuário e sua senha atual.',
    body: [h('label', { class: 'field' }, h('span', { class: 'label', text: 'Nome de usuário' }), user), h('label', { class: 'field' }, h('span', { class: 'label', text: 'Senha atual' }), pw)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Concluído', kind: 'primary', submit: true, onClick: async () => {
      const { user: u } = await POST('/api/me/username', { username: user.value, password: pw.value });
      setMe(u);
      toast('Nome de usuário alterado.');
    } }],
  });
}

function changePassword() {
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxLength: 128 });
  const next2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', maxLength: 128 });
  const f = (l, i) => h('label', { class: 'field' }, h('span', { class: 'label', text: l }), i);
  modal({
    title: 'Alterar sua senha', subtitle: 'Os outros aparelhos conectados serão desconectados.',
    body: [f('Senha atual', cur), f('Nova senha', next), f('Confirme a nova senha', next2)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Concluído', kind: 'primary', submit: true, onClick: async () => {
      if (next.value !== next2.value) throw new Error('As senhas novas não conferem.');
      await POST('/api/me/password', { current: cur.value, next: next.value });
      toast('Senha alterada.');
    } }],
  });
}

function deleteAccount() {
  const owned = [...S.servers.values()].filter((s) => s.myRole === 'owner');
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const confirmIn = h('input', { class: 'input', placeholder: 'EXCLUIR', attrs: { 'data-testid': 'delete-confirm' } });
  modal({
    title: 'Excluir conta',
    cls: 'danger-modal',
    body: [
      h('div', { class: 'warning-box' },
        h('p', { text: 'Ao excluir sua conta, apagamos:' }),
        h('ul', {},
          h('li', { text: 'seu perfil (nome, foto, banner, bio, status);' }),
          h('li', { text: 'todas as mensagens, reações e arquivos que você enviou;' }),
          h('li', { text: 'suas sessões e participações em servidores;' }),
          owned.length ? h('li', {}, h('strong', { text: `os servidores dos quais você é dono (${owned.map((s) => s.name).join(', ')}), com todo o conteúdo deles. ` }), 'Se quiser mantê-los, transfira a propriedade antes.') : null),
        h('p', { class: 'small', text: 'Os registros de acesso (data, hora e IP) ficam guardados em sigilo por 6 meses, como exige o Marco Civil da Internet (art. 15), e depois são apagados automaticamente.' })),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Senha' }), pw),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Digite EXCLUIR para confirmar' }), confirmIn),
    ],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Excluir conta definitivamente', kind: 'danger', onClick: async () => {
      await voice.leave();
      await DELETE('/api/me', { password: pw.value, confirm: confirmIn.value.trim() });
      location.href = '/entrar?conta=excluida';
    } }],
  });
}

// --------------------------------------------------------------------- Perfil
function renderProfileTab(root) {
  let me = S.me;
  const draft = {};
  // O perfil pode mudar com a aba aberta (ex.: o Plus venceu ou foi retirado pela administração): acompanha.
  // Sem rascunho e com o Plus diferente, redesenha tudo (cor do nome, dicas, molduras); com rascunho, só a prévia
  // e as molduras, para não perder o que a pessoa está editando. Um marcador por desenho evita ouvintes repetidos.
  const token = {};
  root._profileTab = token;
  const offMe = on('me', () => {
    if (!root.isConnected || root._profileTab !== token) { offMe(); return; }
    const before = me;
    me = S.me;
    if (before.plus !== me.plus && !Object.keys(draft).length) { offMe(); clear(root); renderProfileTab(root); } else refresh();
  });
  const preview = h('div', { class: 'profile-preview' });
  let trying; // moldura em prévia ("experimentar"): só muda a prévia, não é salva
  const refresh = () => {
    clear(preview);
    const u = { ...me, ...draft };
    if ('avatar' in draft) u.avatar = draft.avatar;
    if ('banner' in draft) u.banner = draft.banner;
    u.avatarFrame = trying !== undefined ? trying : 'avatarFrame' in draft ? draft.avatarFrame : me.avatarFrame;
    preview.append(h('h4', { text: trying !== undefined && trying !== equippedFrame() ? 'Prévia (experimentando)' : 'Prévia' }), profileCardContent(u, { compact: true }));
    paintFrames();
  };

  // ---- Molduras: todos veem e experimentam as 8; as exclusivas só são equipadas com o Plus (conferido no servidor).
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
    // (append nativo do DOM escreveria "null": os opcionais são filtrados)
    framesBox.append(...[
      h('div', { class: 'frames-head' },
        h('span', { class: 'label', text: 'Molduras' }),
        h('span', { class: 'muted small', text: '3 gratuitas e 5 exclusivas do Papo Plus. Clique em uma para experimentar: a prévia mostra como fica, sem salvar.' })),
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
  const saveBar = h('div', { class: 'save-bar hidden' },
    h('span', { text: 'Cuidado — você tem alterações não salvas!' }),
    h('button', { class: 'link', type: 'button', text: 'Redefinir', on: { click: () => { clear(root); renderProfileTab(root); } } }),
    h('button', { class: 'btn primary small', type: 'button', text: 'Salvar alterações', attrs: { 'data-testid': 'save-profile' }, on: { click: save } }));
  const dirty = () => { saveBar.classList.toggle('hidden', !Object.keys(draft).length); refresh(); };

  // Escolher (ou arrastar) a imagem: confere tipo e tamanho antes de enviar, mostra o progresso e erros claros.
  // A imagem vai para o armazenamento permanente do servidor; só entra no perfil ao clicar em "Salvar alterações".
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  const imagePicker = (field, label, kind, hint) => {
    const input = h('input', { type: 'file', accept: IMAGE_TYPES.join(','), class: 'hidden', attrs: { 'data-testid': field + '-input' } });
    const status = h('span', { class: 'muted small', attrs: { 'data-testid': field + '-status', role: 'status' } });
    const bar = h('div', { class: 'upload-bar hidden' }, h('div', { class: 'upload-bar-fill' }));
    const removeBtn = h('button', { class: 'btn link small', type: 'button', text: 'Remover', on: { click: () => { draft[field] = null; say('Será removido ao salvar.'); dirty(); paintRemove(); } } });
    const paintRemove = () => removeBtn.classList.toggle('hidden', !(field in draft ? draft[field] : me[field]));
    const say = (msg, kindCls = '') => { status.textContent = msg; status.className = ['small', kindCls || 'muted'].join(' '); };
    let busy = false;
    const send = async (f) => {
      if (!f || busy) return;
      const maxMB = Math.min(S.limits.maxUploadMB, me.plus ? 16 : 8);
      if (!IMAGE_TYPES.includes(f.type)) return say('Formato não aceito. Use PNG, JPEG, GIF ou WebP.', 'error-text');
      if (f.size > maxMB * 1048576) return say(`Imagem grande demais (${(f.size / 1048576).toFixed(1)} MB). O máximo é ${maxMB} MB.`, 'error-text');
      busy = true;
      bar.classList.remove('hidden');
      const fill = bar.firstChild;
      fill.style.width = '0%';
      say('Enviando… 0%');
      try {
        const r = await upload(kind, f, (p) => { fill.style.width = Math.round(p * 100) + '%'; say(`Enviando… ${Math.round(p * 100)}%`); });
        draft[field] = r.id;
        say(r.animated ? 'Imagem animada pronta (Papo Plus). Clique em "Salvar alterações".' : 'Pronto. Clique em "Salvar alterações".', 'ok-text');
        dirty();
        paintRemove();
      } catch (e) {
        say(e.status === 0 ? 'Sem conexão com o servidor. Tente de novo.' : e.message || 'Não foi possível enviar a imagem.', 'error-text');
      } finally { busy = false; bar.classList.add('hidden'); }
    };
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; send(f); });
    const wrap = h('div', { class: 'field image-drop' },
      h('span', { class: 'label', text: label }),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary small', type: 'button', text: `Alterar ${label.toLowerCase()}`, on: { click: () => input.click() } }),
        removeBtn, status, input),
      bar,
      h('span', { class: 'help', text: hint + ' Você também pode arrastar a imagem para cá.' }));
    // Arrastar e soltar um arquivo de imagem sobre o campo.
    wrap.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); wrap.classList.add('drag'); } });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('drag'); });
    wrap.addEventListener('drop', (e) => { e.preventDefault(); wrap.classList.remove('drag'); send(e.dataTransfer.files[0]); });
    paintRemove();
    return wrap;
  };

  const textField = (field, label, value, max, { multiline = false, help = '' } = {}) => {
    const input = multiline
      ? h('textarea', { class: 'input', value: value || '', maxLength: max, rows: 4 })
      : h('input', { class: 'input', value: value || '', maxLength: max });
    const count = h('span', { class: 'counter muted small', text: `${max - (value || '').length}` });
    input.addEventListener('input', () => { draft[field] = input.value; count.textContent = String(max - input.value.length); dirty(); });
    return h('label', { class: 'field' }, h('span', { class: 'label' }, label, count), input, help ? h('span', { class: 'help', text: help }) : null);
  };

  const colorField = (field, label, value, { locked = false, help = '' } = {}) => {
    const input = h('input', { type: 'color', class: 'color-input', value: value || BRAND, disabled: locked, attrs: { 'data-testid': field + '-input' } });
    input.addEventListener('input', () => { draft[field] = input.value; dirty(); });
    return h('div', { class: ['field', locked && 'locked'] },
      h('span', { class: 'label' }, label, locked ? h('span', { class: 'lock-tag' }, icon('lock', 12), ' Papo Plus') : null),
      h('div', { class: 'row gap' }, input,
        locked ? null : h('button', { class: 'btn link small', type: 'button', text: 'Padrão', on: { click: () => { draft[field] = null; dirty(); } } })),
      help ? h('span', { class: 'help', text: help }) : null);
  };

  async function save() {
    try {
      const { user } = await PATCH('/api/me', draft);
      setMe(user);
      toast('Perfil salvo.', 'success');
      clear(root); renderProfileTab(root); // recomeça do perfil salvo (sem rascunho e sem avisos antigos)
    } catch (e) { toastError(e); }
  }

  root.append(section('Perfil',
    h('div', { class: 'profile-edit' },
      h('div', { class: 'profile-fields' },
        imagePicker('avatar', 'Avatar', 'avatar', me.plus ? 'PNG, JPEG, GIF ou WebP. GIF animado liberado (Papo Plus).' : 'PNG, JPEG, GIF ou WebP. Avatar animado é benefício do Papo Plus.'),
        imagePicker('banner', 'Banner', 'banner', me.plus ? 'Recomendado 600×240. Banner animado liberado (Papo Plus).' : 'Recomendado 600×240. Banner animado é benefício do Papo Plus.'),
        textField('displayName', 'Nome de exibição', me.displayName, 32),
        textField('bio', 'Sobre mim', me.bio, 190, { multiline: true, help: 'Pode usar formatação simples. Aparece no seu cartão de perfil.' }),
        textField('customStatus', 'Status personalizado', me.customStatus, 128),
        colorField('accentColor', 'Cor de destaque', me.accentColor, { help: 'Usada no topo do seu cartão quando não há banner.' }),
        colorField('nameColor', 'Cor do nome', me.rawNameColor, { locked: !me.plus, help: 'Como seu nome aparece nas conversas.' }),
        framesBox),
      preview)),
  saveBar);
  refresh();
}

// --------------------------------------------------------------------- Atividade (Rich Presence)
const NAME_LABEL = { playing: 'Nome do jogo', listening: 'O que você está ouvindo', watching: 'O que você está assistindo', streaming: 'O que você está transmitindo', developing: 'No que você está trabalhando', custom: 'O que você está fazendo' };
const NAME_HINT = { playing: 'Ex.: Xadrez, Minecraft', listening: 'Ex.: nome da música ou do podcast', watching: 'Ex.: nome da série ou do filme', streaming: 'Ex.: Partida ao vivo', developing: 'Ex.: Papo', custom: 'Ex.: Estudando para a prova' };

/** Definir (ou editar) uma atividade à mão. Fica salva neste aparelho e aparece enquanto você estiver conectado. */
export function openActivityDialog() {
  const cur = getManual();
  let type = cur?.type || 'playing';
  const name = h('input', { class: 'input', value: cur?.name || '', maxLength: 80, attrs: { 'data-testid': 'activity-name' } });
  const details = h('input', { class: 'input', value: cur?.details || '', maxLength: 128, placeholder: 'Opcional', attrs: { 'data-testid': 'activity-details' } });
  const showTime = h('input', { type: 'checkbox', checked: cur ? !!cur.startedAt : true });
  const nameLabel = h('span', { class: 'label' });
  const types = h('div', { class: 'activity-types', attrs: { role: 'radiogroup', 'aria-label': 'Tipo de atividade' } });
  const paint = () => {
    nameLabel.textContent = NAME_LABEL[type];
    name.placeholder = NAME_HINT[type];
    clear(types);
    for (const [k, label, ic] of ACTIVITY_TYPES) {
      types.append(h('button', {
        class: ['activity-type', k === type && 'active'], type: 'button', attrs: { role: 'radio', 'aria-checked': String(k === type), 'data-testid': 'activity-type-' + k },
        on: { click: () => { type = k; paint(); } },
      }, icon(ic, 18), h('span', { text: label })));
    }
  };
  paint();
  modal({
    title: cur ? 'Editar atividade' : 'Definir atividade',
    subtitle: 'Mostre o que você está fazendo. Fica salva neste aparelho e aparece para amigos e membros dos seus servidores enquanto você estiver online.',
    body: [
      h('span', { class: 'label', text: 'Tipo' }), types,
      h('label', { class: 'field' }, nameLabel, name),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Detalhes' }), details),
      h('label', { class: 'check' }, showTime, h('span', { text: cur?.startedAt ? 'Mostrar há quanto tempo (se mudar o tipo ou o nome, o relógio recomeça)' : 'Mostrar há quanto tempo (o relógio começa agora)' })),
      getPrefs().share ? null : h('div', { class: 'info-box' }, 'O compartilhamento de atividade está desligado neste aparelho. Ligue em Configurações > Atividades e privacidade para os outros verem.'),
    ],
    actions: [
      cur && { label: 'Remover', kind: 'danger-outline', onClick: () => { setManual(null); toast('Atividade removida.'); } },
      { label: 'Cancelar', kind: 'link' },
      { label: 'Salvar', kind: 'primary', submit: true, onClick: () => {
        const n = name.value.trim();
        if (!n) throw new Error('Preencha o nome da atividade.');
        const keepTime = cur && cur.type === type && cur.name === n && cur.startedAt;
        setManual({ type, name: n, details: details.value.trim() || null, startedAt: showTime.checked ? (keepTime || Date.now()) : null, source: 'manual' });
        toast('Atividade definida.', 'success');
      } },
    ].filter(Boolean),
  });
}

/** Linha de configuração com chave liga/desliga. */
function toggleRow(label, help, checked, onChange, { disabled = false, testid = null } = {}) {
  const input = h('input', { type: 'checkbox', checked, disabled, attrs: { 'data-testid': testid, 'aria-label': label } });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: ['toggle-row', disabled && 'disabled'] },
    h('div', { class: 'tr-text' }, h('span', { class: 'tr-label', text: label }), help ? h('span', { class: 'help', text: help }) : null),
    h('span', { class: 'switch' }, input, h('span')));
}

function renderActivityTab(root) {
  // Caixa própria: as atualizações em tempo real redesenham só esta aba (e param quando você troca de aba).
  const box = h('div');
  root.append(box);
  const draw = () => {
    clear(box);
    const p = getPrefs();
    const det = detectedState();
    const manual = getManual();
    const invisible = S.me.presenceSetting === 'invisible';
    const shown = S.me.activity;

    // ---------------- o que aparece agora
    box.append(section('Atividades e privacidade',
      h('p', { class: 'muted', text: 'Mostre o que você está fazendo — jogando, ouvindo música, assistindo… Quem vê: seus amigos e os membros dos servidores em que você está, enquanto você estiver online.' }),
      h('div', { class: 'activity-now-box' },
        h('div', { class: 'label', text: 'O que os outros veem agora' }),
        shown ? activityCard(shown) : h('p', { class: 'muted small', attrs: { 'data-testid': 'activity-none' }, text: p.share ? 'Nenhuma atividade no momento.' : 'Nada: o compartilhamento está desligado neste aparelho.' }),
        invisible ? h('div', { class: 'info-box' }, icon('eyeOff', 16), ' Você está invisível: ninguém vê sua atividade até você voltar a ficar online.') : null,
        h('div', { class: 'row gap', style: { 'margin-top': '12px', 'flex-wrap': 'wrap' } },
          h('button', { class: 'btn primary small', type: 'button', text: manual ? 'Editar minha atividade' : 'Definir atividade', attrs: { 'data-testid': 'settings-set-activity' }, on: { click: () => openActivityDialog() } }),
          manual ? h('button', { class: 'btn secondary small', type: 'button', text: 'Remover a que eu defini', on: { click: () => setManual(null) } }) : null))),

    // ---------------- privacidade
    section('Privacidade',
      toggleRow('Mostrar minha atividade', 'Desligado, este aparelho não envia nada (nem a atividade definida por você, nem a detectada).', p.share, (v) => setPrefs({ share: v }), { testid: 'activity-share' }),
      h('button', { class: 'btn danger-outline small', type: 'button', text: 'Parar de compartilhar em todos os aparelhos agora', on: { click: async () => {
        try { await stopEverywhere(); toast('Pronto: nenhuma atividade sua aparece agora. O compartilhamento foi desligado neste aparelho.'); } catch (e) { toastError(e); }
      } } })),

    // ---------------- detecção automática
    native ? section('Detecção automática',
      toggleRow('Detectar jogos, músicas e aplicativos automaticamente', 'Ligado por padrão (você pode desligar quando quiser). O Papo confere quais programas estão abertos e o que está tocando nos controles de mídia do Windows — tudo neste computador. Só o nome do jogo, da música ou do aplicativo reconhecido é compartilhado.', p.auto, (v) => setPrefs({ auto: v }), { testid: 'activity-auto' }),
      h('div', { class: ['toggle-group', !p.auto && 'disabled'] },
        toggleRow('Jogos', 'Reconhece jogos conhecidos e os que você adicionar abaixo.', p.games, (v) => setPrefs({ games: v }), { disabled: !p.auto }),
        toggleRow('Música', 'Spotify, Apple Music, Media Player, Deezer, TIDAL e outros apps de música.', p.music, (v) => setPrefs({ music: v }), { disabled: !p.auto }),
        toggleRow('Mostrar o nome da música e do artista', 'Desligado, aparece só "Ouvindo música no Spotify".', p.musicDetails, (v) => setPrefs({ musicDetails: v }), { disabled: !p.auto || !p.music }),
        toggleRow('Incluir navegadores e outros aplicativos', 'Ex.: vídeos e músicas tocando no Chrome ou no Edge. Atenção: o título do que está tocando passa a aparecer.', p.musicOthers, (v) => setPrefs({ musicOthers: v }), { disabled: !p.auto || !p.music }),
        toggleRow('Aplicativos', 'Programas reconhecidos abertos, como VS Code, Blender, Photoshop ou OBS ("Programando no Visual Studio Code", "Usando Blender"). O título das janelas nunca é lido.', p.apps, (v) => setPrefs({ apps: v }), { disabled: !p.auto, testid: 'activity-apps' }),
        toggleRow('Mostrar imagens', 'Capa oficial do jogo (para jogos do catálogo do Papo), ícone do programa e capa do álbum que está tocando. Desligado, aparece só um ícone do Papo.', p.images, (v) => setPrefs({ images: v }), { disabled: !p.auto, testid: 'activity-images' })),
      p.auto ? h('div', { class: 'activity-now-box' },
        h('div', { class: 'label', text: 'Detectado agora neste computador' }),
        det.error ? h('p', { class: 'form-error', text: det.error }) : null,
        detectedActivity(p) ? activityCard(detectedActivity(p), { compact: true }) : h('p', { class: 'muted small', text: 'Nada detectado no momento.' }),
        manual && detectedActivity(p) ? h('p', { class: 'help', text: 'A atividade definida por você tem prioridade: remova-a para mostrar a detectada.' }) : null) : null,
      h('h4', { text: 'Jogos adicionados por você' }),
      p.customGames.length
        ? h('div', { class: 'custom-games' }, p.customGames.map((g) => h('div', { class: 'custom-game' }, icon('gamepad', 18),
          h('div', { class: 'grow' }, h('strong', { class: 'ellipsis', text: g.name }), h('span', { class: 'muted small', text: g.exe })),
          iconBtn('trash', 'Remover ' + g.name, () => setPrefs({ customGames: p.customGames.filter((x) => x.exe !== g.exe) }), { danger: true, size: 16 }))))
        : h('p', { class: 'muted small', text: 'Nenhum. Se um jogo não for reconhecido, adicione-o aqui.' }),
      h('button', { class: 'btn secondary small', type: 'button', text: 'Adicionar jogo', on: { click: () => openAddGame() } }))
      : section('Detecção automática',
        h('div', { class: 'info-box' }, h('strong', { text: 'Disponível no app do Papo para Windows. ' }),
          'Por segurança, o navegador não deixa sites verem quais programas estão abertos nem o que está tocando. Aqui você pode definir sua atividade manualmente.')),

    // ---------------- como funciona
    section('Como funciona',
      h('ul', { class: 'plain-list' },
        h('li', { text: 'Sua atividade não é guardada no banco de dados: ela some quando você fecha o app ou a aba que a enviou.' }),
        h('li', { text: 'A lista de programas abertos nunca sai do seu computador; só o nome do jogo, da música ou do aplicativo reconhecido é enviado (e, se você deixar, o ícone do programa ou a capa do álbum).' }),
        h('li', { text: 'As capas de jogos são as imagens oficiais das lojas, buscadas pelo servidor do Papo só para jogos conferidos no catálogo. Jogo fora do catálogo aparece com o ícone do próprio programa.' }),
        h('li', { text: 'No modo Invisível, ninguém vê sua atividade. Pessoas bloqueadas e quem não divide servidor ou amizade com você também não.' }),
        h('li', { text: 'A detecção automática liga e desliga por aparelho; as outras escolhas valem para a sua conta em todos os aparelhos.' }))));
  };
  draw();
  const offs = [on('activity-local', () => { if (box.isConnected) draw(); else offs.forEach((f) => f()); }),
    on('me', () => { if (box.isConnected) draw(); else offs.forEach((f) => f()); })];
}

/** Adicionar um jogo que não está na lista (escolhendo entre os programas abertos ou digitando o .exe). */
async function openAddGame() {
  const exe = h('input', { class: 'input', placeholder: 'jogo.exe', maxLength: 120, attrs: { list: 'papo-procs', spellcheck: 'false', 'data-testid': 'game-exe' } });
  const name = h('input', { class: 'input', placeholder: 'Nome que vai aparecer', maxLength: 80, attrs: { 'data-testid': 'game-name' } });
  const list = h('datalist', { id: 'papo-procs' });
  const status = h('p', { class: 'help', text: 'Carregando programas abertos…' });
  exe.addEventListener('change', () => {
    if (!name.value.trim() && exe.value) name.value = exe.value.replace(/\.exe$/i, '').replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80);
  });
  modal({
    title: 'Adicionar jogo',
    subtitle: 'Escolha o programa do jogo (ele precisa estar aberto para aparecer na lista) ou digite o nome do arquivo .exe.',
    body: [h('label', { class: 'field' }, h('span', { class: 'label', text: 'Programa (.exe)' }), exe, list, status), h('label', { class: 'field' }, h('span', { class: 'label', text: 'Nome do jogo' }), name)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Adicionar', kind: 'primary', submit: true, onClick: () => {
      const e = exe.value.trim().toLowerCase();
      const n = name.value.trim();
      if (!/^[^\\/:*?"<>|]+\.exe$/.test(e)) throw new Error('Informe o nome de um arquivo .exe (ex.: meujogo.exe).');
      if (!n) throw new Error('Informe o nome do jogo.');
      const games = getPrefs().customGames.filter((g) => g.exe !== e);
      if (games.length >= 50) throw new Error('Limite de 50 jogos adicionados.');
      setPrefs({ customGames: [...games, { exe: e, name: n }] });
      toast(`${n} adicionado.`, 'success');
    } }],
  });
  try {
    const names = await native.processes();
    for (const n of names) list.append(h('option', { value: n }));
    status.textContent = names.length ? `${names.length} programas abertos — comece a digitar para filtrar.` : 'Nenhum programa encontrado.';
  } catch { status.textContent = 'Não foi possível listar os programas abertos; digite o nome do arquivo.'; }
}

// --------------------------------------------------------------------- Papo Plus
// Tudo aqui vem do servidor (GET /api/me/plus): estado, prazo, benefícios com os limites reais e o histórico.
const PERK_ICONS = { badge: 'star', nameColor: 'palette', frames: 'sparkle', emojis: 'smile', messages: 'message', uploads: 'upload', animated: 'image', screen: 'screen' };
function renderPlusTab(root) {
  const box = h('div', { attrs: { 'data-testid': 'plus-page' } }, h('p', { class: 'muted', text: 'Carregando…' }));
  root.append(box);
  GET('/api/me/plus').then((d) => { if (box.isConnected) drawPlus(box, d); })
    .catch((e) => { if (box.isConnected) clear(box).append(h('p', { class: 'form-error', text: e.message })); });
}
function drawPlus(box, { status: p, perks, limits, history }) {
  const lead = p.permanent ? 'Seu Papo Plus é permanente.'
    : p.active ? `Válido até ${fmtLongDate(p.until)} — ${p.daysLeft === 1 ? 'falta 1 dia' : `faltam ${p.daysLeft} dias`}.`
      : p.expired ? `Seu Plus terminou em ${fmtLongDate(p.until)}. Os benefícios voltam assim que ele for renovado.`
        : 'O plano do Papo para quem quer ir além: mais espaço, mais cor e tela em Full HD.';
  clear(box).append(section('Papo Plus',
    h('div', { class: ['plus-hero', p.active && 'active'], attrs: { 'data-testid': 'plus-status', 'data-active': String(p.active) } },
      h('div', { class: 'plus-hero-icon' }, icon('star', 40)),
      h('div', {},
        h('h3', { text: p.active ? 'Seu Papo Plus está ativo' : p.expired ? 'Seu Papo Plus venceu' : 'Conheça o Papo Plus' }),
        h('p', { text: lead }))),
    h('h4', { text: p.active ? 'O que você tem agora' : 'O que o Plus libera' }),
    h('ul', { class: 'plus-perks', attrs: { 'data-testid': 'plus-perks' } }, perks.map((x) => h('li', {},
      h('span', { class: ['plus-perk-icon', p.active && 'on'] }, icon(PERK_ICONS[x.key] || 'check', 18)),
      h('div', {}, h('strong', { text: x.title }), h('span', { class: 'muted', text: ' — ' + x.text }))))),
    h('h4', { text: 'Seus limites agora' }),
    h('div', { class: 'plus-limits' },
      limitCard('Mensagem', `${limits.maxMessage.toLocaleString('pt-BR')} caracteres`),
      limitCard('Arquivo', `${limits.maxUploadMB} MB`),
      limitCard('Tela', `${limits.screen.height}p · ${limits.screen.fps} fps`)),
    h('h4', { text: 'Como conseguir' }),
    h('div', { class: 'info-box' },
      'O Papo Plus é concedido pela administração do Papo — ainda não existe pagamento dentro do aplicativo. ',
      'Para pedir, fale com quem administra o Papo e informe o seu ID de conta: ',
      h('strong', { text: String(S.me.id) }), '.'),
    history.length ? h('h4', { text: 'Histórico' }) : null,
    history.length ? h('ol', { class: 'admin-history' }, history.map((g) => h('li', {},
      h('strong', { text: { grant: 'Concedido', extend: 'Estendido', set: 'Prazo alterado', revoke: 'Removido' }[g.action] || g.action }),
      g.action === 'revoke' ? null : h('span', { text: ` — até ${g.until >= 253402300799000 ? 'sem data de término' : fmtLongDate(g.until)}` }),
      h('span', { class: 'muted small', text: ' · ' + fmtLongDate(g.createdAt) })))) : null));
}
/** Apresentação do Plus ao tentar equipar uma moldura exclusiva (sem pagamento: explica como conseguir). */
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
    h('div', { class: 'info-box small' },
      'O Papo Plus é concedido pela administração do Papo — ainda não existe pagamento dentro do aplicativo. Para pedir, informe o seu ID de conta: ',
      h('strong', { text: String(S.me.id) }), '.'));
  modal({
    cls: 'plus-showcase-modal', body,
    actions: [{ label: 'Agora não' }, { label: 'Conhecer o Papo Plus', kind: 'primary', onClick: () => { openUserSettings('plus'); } }],
  });
}

function limitCard(label, value) { return h('div', { class: 'plus-limit' }, h('span', { class: 'muted small', text: label }), h('strong', { text: value })); }

// --------------------------------------------------------------------- Voz e vídeo
function renderVoiceTab(root) {
  const prefs = voice.prefs;
  const inSel = h('select', { class: 'input' });
  const outSel = h('select', { class: 'input' });
  const camSel = h('select', { class: 'input' });
  const meter = h('div', { class: 'meter' }, h('div', { class: 'meter-fill' }));
  const camBox = h('div', { class: 'cam-preview' });
  const fill = async () => {
    const devs = await voice.listDevices();
    for (const [sel, kind, key] of [[inSel, 'audioinput', 'inputId'], [outSel, 'audiooutput', 'outputId'], [camSel, 'videoinput', 'cameraId']]) {
      const { items, defaultName } = voice.devicesOfKind(devs, kind);
      clear(sel);
      sel.append(h('option', { value: '', text: 'Padrão do sistema' + (defaultName ? ` (${defaultName})` : '') }));
      for (const d of items) sel.append(h('option', { value: d.id, text: d.name }));
      sel.value = items.some((d) => d.id === prefs[key]) ? prefs[key] : '';
    }
  };
  // Plugou/desplugou um fone ou microfone: a lista se atualiza sozinha enquanto a tela está aberta.
  const onDeviceChange = () => { if (inSel.isConnected) fill(); else navigator.mediaDevices?.removeEventListener('devicechange', onDeviceChange); };
  navigator.mediaDevices?.addEventListener('devicechange', onDeviceChange);
  inSel.addEventListener('change', () => voice.setPref('inputId', inSel.value));
  outSel.addEventListener('change', () => voice.setPref('outputId', outSel.value));
  camSel.addEventListener('change', () => voice.setPref('cameraId', camSel.value));
  const check = (key, label) => {
    const c = h('input', { type: 'checkbox', checked: prefs[key] !== false });
    c.addEventListener('change', () => voice.setPref(key, c.checked));
    return h('label', { class: 'check' }, c, h('span', { text: label }));
  };
  const sinkSupported = 'setSinkId' in HTMLMediaElement.prototype;
  root.append(section('Voz e vídeo',
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Dispositivo de entrada' }), inSel),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Dispositivo de saída' }), outSel, sinkSupported ? null : h('span', { class: 'help', text: 'Seu navegador não permite escolher a saída.' }))),
    h('div', { class: 'field' }, h('span', { class: 'label', text: 'Teste de microfone' }),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary small', type: 'button', text: 'Testar', on: { click: async (e) => {
          const b = e.currentTarget;
          if (b.dataset.on) { voice.stopDeviceTest(); b.textContent = 'Testar'; delete b.dataset.on; return; }
          try { await voice.startMicTest((lvl) => meter.firstChild.style.setProperty('width', Math.round(lvl * 100) + '%')); b.textContent = 'Parar'; b.dataset.on = '1'; fill(); }
          catch (err) { toastError(err); }
        } } }),
        meter)),
    check('noiseSuppression', 'Supressão de ruído'),
    check('echoCancellation', 'Cancelamento de eco'),
    check('autoGainControl', 'Controle automático de volume'),
    h('div', { class: 'settings-sep' }),
    h('label', { class: 'field' }, h('span', { class: 'label', text: 'Câmera' }), camSel),
    h('button', { class: 'btn secondary small', type: 'button', text: 'Testar câmera', on: { click: async () => {
      try { const v = await voice.startCamTest(); clear(camBox); camBox.append(v); fill(); } catch (err) { toastError(err); }
    } } }),
    camBox,
    h('div', { class: 'info-box' },
      h('strong', { text: 'Privacidade nas chamadas: ' }),
      'as chamadas são diretas entre os navegadores (peer-to-peer). Por isso, os outros participantes podem ver o seu endereço IP. ',
      'O áudio e o vídeo usam a criptografia padrão do WebRTC no caminho, mas o Papo não oferece criptografia de ponta a ponta verificável.')));
  fill();
}

// --------------------------------------------------------------------- Notificações
function renderNotifTab(root) {
  const redraw = () => { clear(root); renderNotifTab(root); };
  const perm = notif.permission();
  const mode = notif.getMode();
  const sounds = h('input', { type: 'checkbox', checked: localStorage.getItem('papo.sounds') !== '0' });
  sounds.addEventListener('change', () => localStorage.setItem('papo.sounds', sounds.checked ? '1' : '0'));

  const status = !notif.supported
    ? h('p', { class: 'muted', text: 'Este navegador não suporta notificações.' })
    : perm === 'granted'
      ? h('p', { class: 'muted', text: notif.isDesktopApp
        ? 'Ativadas. O Papo avisa na área de trabalho do Windows sempre que chegar mensagem (ele continua na bandeja ao fechar a janela).'
        : notif.hasPush()
          ? 'Ativadas neste aparelho, inclusive com o Papo fechado.'
          : 'Ativadas enquanto o Papo estiver aberto.' })
      : perm === 'denied'
        ? h('p', { class: 'muted', text: 'Bloqueadas. Libere as notificações do Papo nas configurações do navegador ou do aparelho e volte aqui.' })
        : h('button', { class: 'btn primary small', type: 'button', text: 'Ativar notificações', on: { click: async () => { try { await notif.enable(); } catch (e) { toastError(e); } redraw(); } } });

  const radio = (value, label, help) => {
    const r = h('input', { type: 'radio', name: 'notifymode', value, checked: mode === value });
    r.addEventListener('change', async () => { await notif.setMode(value); redraw(); });
    return h('label', { class: 'check' }, r, h('span', {}, h('strong', { text: label }), h('span', { class: 'muted', text: ' — ' + help })));
  };

  root.append(section('Notificações',
    h('div', { class: 'field' }, h('span', { class: 'label', text: 'Notificações no aparelho' }), status),
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Quais mensagens avisar' }),
      radio('all', 'Todas as mensagens', 'mensagens diretas e de todos os canais dos seus servidores.'),
      radio('mentions', 'Só diretas e menções', 'mensagens diretas, @você e respostas a você.'),
      radio('off', 'Nenhuma', 'sem notificações do sistema.')),
    notif.pushSupported && perm === 'granted' && mode !== 'off'
      ? h('button', { class: 'btn secondary small', type: 'button', text: 'Enviar notificação de teste', on: { click: async () => {
        try { await notif.syncPush(); await POST('/api/push/test'); toast('Teste enviado. Deve aparecer em instantes.'); } catch (e) { toastError(e); }
      } } })
      : null,
    notif.isIos && !notif.isStandalone
      ? h('div', { class: 'info-box' }, h('strong', { text: 'iPhone/iPad: ' }), 'para receber com o Papo fechado, toque em Compartilhar e escolha "Adicionar à Tela de Início". Abra o Papo por esse ícone e ative as notificações aqui.')
      : null,
    h('label', { class: 'check' }, sounds, h('span', { text: 'Tocar sons (mensagens, entrar/sair da voz)' })),
    h('p', { class: 'muted small', text: 'Com o Papo aberto e em primeiro plano você vê as mensagens na tela, então o sistema só avisa quando você está em outra janela ou aplicativo. No status "Não perturbe" nenhuma notificação ou som é exibido. O texto das notificações passa pelo serviço de push do seu navegador/aparelho (Google, Apple ou Mozilla), com criptografia.' })));
}

// --------------------------------------------------------------------- Aparência
/** Grupo de opções em cartões (escolha única), acessível como radiogroup e navegável pelas setas. */
function choiceCards(name, options, value, onPick, { cls = '' } = {}) {
  const group = h('div', { class: ['choice-cards', cls], attrs: { role: 'radiogroup', 'aria-label': name } });
  const paint = (v) => {
    for (const b of group.children) {
      const on = b.dataset.value === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  };
  for (const [v, label, desc, extra] of options) {
    group.append(h('button', {
      class: 'choice-card', type: 'button', dataset: { value: v }, attrs: { role: 'radio', 'data-testid': `${name}-${v}` },
      on: { click: () => { paint(v); onPick(v); } },
    }, extra || null, h('span', { class: 'cc-label', text: label }), desc ? h('span', { class: 'cc-desc', text: desc }) : null, h('span', { class: 'cc-check' }, icon('check', 14))));
  }
  group.addEventListener('keydown', (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const items = [...group.children];
    const i = items.indexOf(document.activeElement);
    const next = items[(i + keys[e.key] + items.length) % items.length];
    next.click();
    next.focus();
  });
  paint(value);
  return group;
}

/** Controle deslizante com valor ao lado. `live` aplica enquanto arrasta; senão, ao soltar. */
function rangeRow({ label, min, max, step, value, format, onChange, live = true, testid }) {
  const out = h('span', { class: 'range-value', text: format(value) });
  const input = h('input', { type: 'range', class: 'range', min, max, step, value, attrs: { 'aria-label': label, 'data-testid': testid } });
  const fill = () => input.style.setProperty('--fill', ((input.value - min) / (max - min)) * 100 + '%');
  input.addEventListener('input', () => { out.textContent = format(Number(input.value)); fill(); if (live) onChange(Number(input.value)); });
  input.addEventListener('change', () => { if (!live) onChange(Number(input.value)); });
  fill();
  return h('div', { class: 'range-row' }, h('div', { class: 'range-head' }, h('span', { class: 'label', text: label }), out), input,
    h('div', { class: 'range-ticks' }, h('span', { text: format(min) }), h('span', { text: format(max) })));
}

function renderAppearanceTab(root) {
  const box = h('div');
  root.append(box);
  let localChange = false; // mudança feita aqui mesmo: só a prévia precisa ser redesenhada
  const change = (patch) => { localChange = true; appearance.set(patch); };
  const preview = h('div', { class: 'appearance-preview', attrs: { 'aria-label': 'Prévia', role: 'img' } });
  const paintPreview = () => {
    clear(preview);
    const now = Date.now();
    const msg = (u, name, text, grouped = false, t = now) => h('div', { class: ['msg', grouped && 'grouped'] },
      h('div', { class: 'msg-gutter' }, grouped ? h('span', { class: 'msg-time-hover', text: fmtTime(t) }) : avatarEl(u, 40, { cls: 'msg-avatar' })),
      h('div', { class: 'msg-body' },
        grouped ? null : h('div', { class: 'msg-head' }, h('span', { class: 'msg-name', text: name }), h('span', { class: 'msg-time', text: 'Hoje às ' + fmtTime(t) })),
        h('div', { class: 'msg-content', text })));
    preview.append(
      msg(S.me, S.me.displayName, 'É assim que as mensagens vão ficar.', false, now - 120_000),
      msg(S.me, S.me.displayName, 'Escolha o tema, a densidade e o tamanho da fonte que forem mais confortáveis.', true, now - 60_000),
      msg({ id: 3 }, 'Papo', 'As mudanças aparecem na hora e ficam salvas.', false, now));
  };
  const draw = () => {
    clear(box);
    const v = appearance.current();
    const only = appearance.deviceOnly();
    paintPreview();
    box.append(
      section('Aparência',
        h('p', { class: 'muted', text: 'Escolha como o Papo fica na sua tela. As mudanças aparecem na hora.' }),
        preview,
        h('div', { class: ['sync-note', only && 'device'] }, icon(only ? 'lock' : 'check', 16),
          h('span', { text: only ? 'Estes ajustes valem só neste aparelho.' : 'Salvo na sua conta: vale em todos os seus aparelhos.' }))),
      section('Tema',
        choiceCards('tema', appearance.THEMES.map(([k, label, desc]) => [k, label, desc, h('span', { class: ['theme-mock', k], attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'))]), v.theme, (t) => change({ theme: t }), { cls: 'themes' })),
      section('Densidade',
        choiceCards('densidade', [
          ['comfortable', 'Confortável', 'Mais espaço entre mensagens e itens. O padrão.'],
          ['compact', 'Compacta', 'Mais conteúdo na tela: menos espaço e avatares menores.'],
        ], v.density, (d) => change({ density: d }))),
      section('Tamanho',
        rangeRow({ label: 'Escala da interface', min: 80, max: 130, step: 5, value: v.scale, format: (x) => x + '%', live: false, onChange: (x) => change({ scale: x }), testid: 'scale' }),
        h('p', { class: 'help', text: 'Aumenta ou diminui tudo: textos, botões e espaços. Vale ao soltar o controle.' }),
        rangeRow({ label: 'Tamanho da fonte das mensagens', min: 12, max: 20, step: 1, value: v.fontSize, format: (x) => x + ' px', onChange: (x) => change({ fontSize: x }), testid: 'font-size' }),
        h('p', { class: 'help', text: 'Só o texto das conversas e do campo de mensagem.' })),
      section('Formato da hora',
        choiceCards('hora', [['24h', '24 horas', 'Ex.: 15:07'], ['12h', '12 horas', 'Ex.: 3:07 PM']], v.timeFormat, (t) => change({ timeFormat: t }))),
      section('Animações',
        choiceCards('animacoes', [
          ['system', 'Seguir o sistema', 'Reduz se o computador ou o celular pedir menos movimento.'],
          ['reduce', 'Reduzir', 'Sem animações nem transições.'],
          ['full', 'Completas', 'Sempre com animações.'],
        ], v.motion, (m) => change({ motion: m }))),
      section('Onde salvar',
        toggleRow('Usar ajustes só neste aparelho', 'Ligado, este aparelho guarda os próprios ajustes (ex.: celular compacto e computador confortável) e não muda os da sua conta.', only, (on) => { appearance.setDeviceOnly(on); draw(); }, { testid: 'appearance-device-only' }),
        h('button', { class: 'btn secondary small', type: 'button', text: 'Restaurar padrões', attrs: { 'data-testid': 'appearance-reset' }, on: { click: () => { appearance.reset(); draw(); toast('Aparência restaurada.'); } } })));
  };
  draw();
  const off = on('appearance', () => {
    if (!box.isConnected) { off(); return; }
    if (localChange) { localChange = false; paintPreview(); return; }
    draw(); // mudou em outro aparelho
  });
}

// --------------------------------------------------------------------- Atalhos de teclado
function renderShortcutsTab(root) {
  import('./chat.js').then(({ shortcutsList }) => {
    root.append(section('Atalhos de teclado', h('p', { class: 'muted', text: 'Em qualquer lugar do Papo, Ctrl+/ mostra esta lista.' }), shortcutsList()));
  });
}

// --------------------------------------------------------------------- Privacidade e dados
function renderPrivacyTab(root) {
  root.append(section('Privacidade e dados',
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Seus dados (LGPD, art. 18)' }),
      h('p', { class: 'muted', text: 'Baixe uma cópia dos seus dados: perfil, mensagens que você enviou, reações, lista de arquivos e registros de acesso.' }),
      h('a', { class: 'btn primary small', href: '/api/me/export', attrs: { download: 'papo-meus-dados.json' }, text: 'Baixar meus dados' })),
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'O que o Papo guarda' }),
      h('ul', { class: 'plain-list' },
        h('li', { text: 'Nome de usuário, nome de exibição e a senha transformada em hash (nunca a senha em si).' }),
        h('li', { text: 'Perfil que você preencher, mensagens, reações e arquivos enviados.' }),
        h('li', { text: 'Registros de acesso (data, hora e IP) por 6 meses, conforme o Marco Civil da Internet.' }),
        h('li', { text: 'Não há criptografia de ponta a ponta: a administração do servidor tecnicamente consegue acessar as mensagens armazenadas.' }),
        h('li', { text: 'Em chamadas, seu IP fica visível para os outros participantes.' }))),
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Documentos' }),
      h('p', {}, h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos de Uso' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Política de Privacidade' }))),
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Excluir conta' }),
      h('p', { class: 'muted', text: 'Você pode excluir sua conta a qualquer momento em "Minha conta".' }))));
}

export { avatarUrl };
