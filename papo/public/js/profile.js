// Cartão de perfil, menu de status e configurações do usuário.
import { h, icon, iconBtn, clear, fmtLongDate } from './dom.js';
import { S, ROLE_NAMES, nameOf, memberOf, putUser, emit, on, avatarUrl } from './state.js';
import { GET, POST, PATCH, DELETE, upload, fileUrl } from './api.js';
import { avatarEl, popout, modal, toast, toastError, plusBadge, promptDialog, confirmDialog } from './ui.js';
import { go } from './nav.js';
import * as voice from './voice.js';
import { friendState, requestFriend, acceptFriend, removeFriend, blockUser, unblockUser } from './friends.js';

// ===================================================================== cartão de perfil
function bannerEl(u, tall) {
  const b = h('div', { class: ['pc-banner', tall && 'tall'] });
  if (u.banner) b.append(h('img', { src: fileUrl(u.banner), alt: '' }));
  else b.style.setProperty('background-color', u.accentColor || '#5b5fd6');
  return b;
}

export function profileCardContent(u, { serverId = null, mutual = null, compact = false } = {}) {
  const member = serverId ? memberOf(serverId, u.id) : null;
  const shown = serverId ? nameOf(u.id, serverId) : u.displayName;
  const isMe = u.id === S.me.id;
  const card = h('div', { class: 'profile-card', attrs: { 'data-testid': 'profile-card' } },
    bannerEl(u, !!u.banner),
    h('div', { class: 'pc-avatar-row' },
      avatarEl(isMe ? S.me : u, 80, { presence: true, cls: 'pc-avatar' }),
      h('div', { class: 'pc-badges' }, u.plus ? plusBadge() : null)),
    h('div', { class: 'pc-body' },
      h('div', { class: 'pc-name', style: { color: u.plus && u.nameColor ? u.nameColor : null } }, shown),
      h('div', { class: 'pc-username' },
        shown !== u.displayName ? [h('span', { text: u.displayName }), ' · '] : null,
        h('span', { text: '@' + u.username })),
      u.customStatus ? h('div', { class: 'pc-status', text: u.customStatus }) : null,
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
          ])));
  return card;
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

// ===================================================================== menu de status
export function openPresenceMenu(anchor) {
  const opts = [
    ['online', 'Online', null],
    ['idle', 'Ausente', null],
    ['dnd', 'Não perturbe', 'Você não receberá notificações na área de trabalho.'],
    ['invisible', 'Invisível', 'Você aparecerá offline, mas terá acesso a tudo.'],
  ];
  let p;
  const set = async (presence) => {
    p.close();
    try { const { user } = await PATCH('/api/me', { presence }); setMe(user); } catch (e) { toastError(e); }
  };
  const box = h('div', { class: 'menu presence-menu', attrs: { role: 'menu' } },
    opts.map(([key, label, desc]) => h('button', { class: ['menu-item', 'presence-item', S.me.presenceSetting === key && 'current'], type: 'button', attrs: { role: 'menuitem', 'data-testid': 'presence-' + key }, on: { click: () => set(key) } },
      h('span', { class: ['presence', 'static', key === 'invisible' ? 'offline' : key] }),
      h('span', { class: 'pi-text' }, h('span', { text: label }), desc ? h('span', { class: 'pi-desc', text: desc }) : null))),
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item', type: 'button', on: { click: async () => {
      p.close();
      const v = await promptDialog({ title: 'Definir status personalizado', label: 'O que está acontecendo?', value: S.me.customStatus, maxLength: 128, help: 'Aparece abaixo do seu nome para todos.' });
      if (v == null) return;
      try { const { user } = await PATCH('/api/me', { customStatus: v }); setMe(user); } catch (e) { toastError(e); }
    } } }, h('span', { text: S.me.customStatus ? 'Editar status personalizado' : 'Definir status personalizado' }), icon('smile', 16)),
    S.me.customStatus ? h('button', { class: 'menu-item', type: 'button', on: { click: async () => { p.close(); try { const { user } = await PATCH('/api/me', { customStatus: '' }); setMe(user); } catch (e) { toastError(e); } } } }, h('span', { text: 'Limpar status' })) : null,
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item', type: 'button', on: { click: () => { p.close(); openUserSettings('perfil'); } } }, h('span', { text: 'Editar perfil' }), icon('edit', 16)),
  );
  p = popout(anchor, box, { placement: 'top', cls: 'menu-pop' });
}

export function setMe(user) {
  S.me = { ...S.me, ...user };
  putUser(S.me);
  emit('me');
}

// ===================================================================== configurações do usuário
let settingsClose = null;

export function openUserSettings(tab = 'conta') {
  settingsClose?.();
  const nav = h('nav', { class: 'settings-nav', attrs: { 'aria-label': 'Configurações' } });
  const content = h('div', { class: 'settings-content' });
  const overlay = h('div', { class: 'settings-overlay', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Configurações do usuário' } },
    h('div', { class: 'settings-side' }, nav),
    h('div', { class: 'settings-main' }, content,
      h('div', { class: 'settings-close' }, iconBtn('x', 'Fechar', () => close(), { size: 22, cls: 'round' }), h('span', { text: 'ESC' }))));
  const tabs = [
    ['h', 'Configurações de usuário'],
    ['conta', 'Minha conta', renderAccount],
    ['perfil', 'Perfil', renderProfileTab],
    ['plus', 'Papo Plus', renderPlusTab],
    ['h', 'Aplicativo'],
    ['voz', 'Voz e vídeo', renderVoiceTab],
    ['notificacoes', 'Notificações', renderNotifTab],
    ['privacidade', 'Privacidade e dados', renderPrivacyTab],
  ];
  const show = (key) => {
    tab = key;
    for (const b of nav.querySelectorAll('.settings-tab')) b.classList.toggle('active', b.dataset.tab === key);
    clear(content);
    tabs.find((t) => t[0] === key)?.[2](content, show);
  };
  for (const t of tabs) {
    if (t[0] === 'h') nav.append(h('h4', { text: t[1] }));
    else nav.append(h('button', { class: 'settings-tab', type: 'button', dataset: { tab: t[0] }, text: t[1], on: { click: () => show(t[0]) } }));
  }
  nav.append(h('div', { class: 'settings-sep' }),
    h('button', { class: 'settings-tab danger', type: 'button', text: 'Sair', attrs: { 'data-testid': 'logout' }, on: { click: async () => {
      if (!(await confirmDialog({ title: 'Sair', message: 'Tem certeza de que deseja sair?', confirmLabel: 'Sair', danger: true }))) return;
      try { await voice.leave(); await POST('/api/auth/logout'); } catch { /* ignora */ }
      location.href = '/entrar';
    } } }),
    h('p', { class: 'settings-version muted small' }, 'Papo 1.0 · ', h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Privacidade' })));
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
        accountField('Senha', '••••••••', 'Alterar senha', changePassword))),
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
      try { await POST('/api/auth/logout-all'); } catch { /* ignora */ }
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
  const me = S.me;
  const draft = {};
  const preview = h('div', { class: 'profile-preview' });
  const refresh = () => {
    clear(preview);
    const u = { ...me, ...draft };
    if ('avatar' in draft) u.avatar = draft.avatar;
    if ('banner' in draft) u.banner = draft.banner;
    preview.append(h('h4', { text: 'Prévia' }), profileCardContent(u, { compact: true }));
  };
  const saveBar = h('div', { class: 'save-bar hidden' },
    h('span', { text: 'Cuidado — você tem alterações não salvas!' }),
    h('button', { class: 'link', type: 'button', text: 'Redefinir', on: { click: () => { clear(root); renderProfileTab(root); } } }),
    h('button', { class: 'btn primary small', type: 'button', text: 'Salvar alterações', attrs: { 'data-testid': 'save-profile' }, on: { click: save } }));
  const dirty = () => { saveBar.classList.toggle('hidden', !Object.keys(draft).length); refresh(); };

  const imagePicker = (field, label, kind, hint) => {
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', class: 'hidden', attrs: { 'data-testid': field + '-input' } });
    const status = h('span', { class: 'muted small' });
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.value = '';
      if (!f) return;
      status.textContent = 'Enviando…';
      try {
        const r = await upload(kind, f, (p) => { status.textContent = `Enviando… ${Math.round(p * 100)}%`; });
        draft[field] = r.id;
        status.textContent = r.animated ? 'Imagem animada pronta (Papo Plus).' : 'Pronto. Clique em "Salvar alterações".';
        dirty();
      } catch (e) { status.textContent = ''; toastError(e); }
    });
    return h('div', { class: 'field' },
      h('span', { class: 'label', text: label }),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary small', type: 'button', text: `Alterar ${label.toLowerCase()}`, on: { click: () => input.click() } }),
        h('button', { class: 'btn link small', type: 'button', text: 'Remover', on: { click: () => { draft[field] = null; status.textContent = 'Será removido ao salvar.'; dirty(); } } }),
        status, input),
      h('span', { class: 'help', text: hint }));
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
    const input = h('input', { type: 'color', class: 'color-input', value: value || '#5b5fd6', disabled: locked, attrs: { 'data-testid': field + '-input' } });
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
      for (const k of Object.keys(draft)) delete draft[k];
      dirty();
      toast('Perfil salvo.');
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
        colorField('nameColor', 'Cor do nome', me.rawNameColor, { locked: !me.plus, help: 'Como seu nome aparece nas conversas.' })),
      preview)),
  saveBar);
  refresh();
}

// --------------------------------------------------------------------- Papo Plus
function renderPlusTab(root) {
  const me = S.me;
  const active = me.plus;
  root.append(section('Papo Plus',
    h('div', { class: ['plus-hero', active && 'active'] },
      h('div', { class: 'plus-hero-icon' }, icon('star', 40)),
      h('div', {},
        h('h3', { text: active ? 'Seu Papo Plus está ativo' : 'Papo Plus' }),
        h('p', { text: active ? `Válido até ${fmtLongDate(me.plusUntil)}.` : 'Recursos extras para quem quer mais.' }))),
    h('ul', { class: 'plus-perks' },
      perk('Selo Plus', 'Um selo ao lado do seu nome e no seu perfil.'),
      perk('Cor do nome', 'Escolha a cor do seu nome nas conversas.'),
      perk('Emojis extras', `Pacote exclusivo com ${S.plusEmojis.length} emojis, incluindo animados.`),
      perk('Mensagens maiores', `Até ${active ? S.limits.maxMessage : 4000} caracteres por mensagem (grátis: 2000).`),
      perk('Arquivos maiores', `Envios de até ${active ? S.limits.maxUploadMB : 50} MB (grátis: 8 MB).`),
      perk('Avatar e banner animados', 'Use GIF, PNG ou WebP animados no perfil.'),
      perk('Compartilhamento de tela em Full HD', '1080p a 60 quadros por segundo (grátis: 720p a 30).')),
    h('div', { class: 'info-box' },
      h('strong', { text: 'Como conseguir? ' }),
      'O Papo Plus é concedido pela administração deste site. Não existe pagamento dentro do aplicativo. ',
      'Fale com quem administra o Papo.')));
}
function perk(title, text) { return h('li', {}, icon('check', 18, 'green'), h('div', {}, h('strong', { text: title }), h('span', { class: 'muted', text: ' — ' + text }))); }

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
      clear(sel);
      sel.append(h('option', { value: '', text: 'Padrão do sistema' }));
      devs.filter((d) => d.kind === kind).forEach((d, i) => sel.append(h('option', { value: d.deviceId, text: d.label || `${kind === 'audioinput' ? 'Microfone' : kind === 'audiooutput' ? 'Alto-falante' : 'Câmera'} ${i + 1}`, selected: prefs[key] === d.deviceId })));
    }
  };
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
  const supported = 'Notification' in window;
  const state = supported ? Notification.permission : 'unsupported';
  const sounds = h('input', { type: 'checkbox', checked: localStorage.getItem('papo.sounds') !== '0' });
  sounds.addEventListener('change', () => localStorage.setItem('papo.sounds', sounds.checked ? '1' : '0'));
  root.append(section('Notificações',
    h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Notificações na área de trabalho' }),
      supported
        ? state === 'granted'
          ? h('p', { class: 'muted', text: 'Ativadas. Você será avisado quando alguém te mencionar ou mandar mensagem direta.' })
          : h('button', { class: 'btn primary small', type: 'button', text: state === 'denied' ? 'Bloqueadas no navegador' : 'Ativar notificações', disabled: state === 'denied', on: { click: async () => { await Notification.requestPermission(); const r = root; clear(r); renderNotifTab(r); } } })
        : h('p', { class: 'muted', text: 'Seu navegador não suporta notificações.' })),
    h('label', { class: 'check' }, sounds, h('span', { text: 'Tocar sons (menções, mensagens diretas, entrar/sair da voz)' })),
    h('p', { class: 'muted small', text: 'Você é avisado quando alguém te menciona (@seu_nome), responde a você ou manda mensagem direta. No status "Não perturbe" nenhuma notificação ou som é exibido.' })));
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
