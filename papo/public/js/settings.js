// Configurações do usuário (Etapa 7).
//
// Organização: "Conta" (Minha conta, Perfil, Privacidade e segurança, Dispositivos e sessões, Atividade, Papo Plus),
// "Aplicativo" (Aparência, Acessibilidade, Notificações, Voz e vídeo, Aplicativo e sistema) e, só para quem
// administra, "Administração". Cada página tem um cabeçalho (título e uma frase sobre o que ela faz) e grupos em
// cartões com linhas "rótulo + explicação | controle". Nenhuma opção é decorativa: cada controle muda algo de verdade,
// e tudo o que importa é conferido de novo no servidor (sessões, privacidade, notificações, preferências).
// No celular, a navegação vira uma lista de seções (com uma linha de descrição) e cada seção abre por cima.
import { h, icon, iconBtn, clear, append, fmtLongDate, fmtTime } from './dom.js';
import * as appearance from './appearance.js';
import { S, on } from './state.js';
import { activityCard, ACTIVITY_TYPES, native, getPrefs, setPrefs, getManual, setManual, detectedState, detectedActivity, stopEverywhere } from './activity.js';
import { GET, POST, PATCH, PUT, DELETE } from './api.js';
import { avatarEl, modal, toast, toastError, plusBadge, confirmDialog, settingsMobile, settingsShell, profileBanner } from './ui.js';
import * as voice from './voice.js';
import * as notif from './notifications.js';
import * as pwa from './pwa.js';
import { renderAdminTab } from './admin.js';
import { F, loadFriends, unblockUser } from './friends.js';
import { serverIcon } from './layout.js';
import { renderProfileTab, profileLeaveGuard, clearProfileGuard, setMe } from './profile.js';
import { renderPlusTab } from './plusPage.js';
import { renderReportsCenter, myReportsBox } from './reports.js';
import * as outbox from './outbox.js';

// ===================================================================== estrutura
let settingsClose = null;
const ALIASES = { atalhos: 'acessibilidade' }; // seções antigas que passaram a fazer parte de outra
const ANCHORS = { atalhos: 'teclado' };

/** [chave, nome, desenhar, ícone, descrição (lista do celular e busca), palavras para a busca] */
function sectionsFor(me) {
  return [
    ['h', 'Conta'],
    ['conta', 'Minha conta', renderAccount, 'lock', 'Usuário, e-mail, senha e situação da conta', 'conta usuário e-mail email senha status situação id excluir'],
    ['perfil', 'Perfil', (root, show) => renderProfileTab(root, show), 'edit', 'Foto, banner, nome, cores e moldura', 'avatar foto banner nome exibição sobre mim bio status cor moldura'],
    ['privacidade', 'Privacidade e segurança', renderPrivacy, 'shield', 'Quem fala com você, bloqueios e seus dados', 'privacidade segurança pedidos amizade mensagens diretas dm conversa bloqueados bloquear desbloquear dados lgpd exportar baixar termos senha'],
    ['sessoes', 'Dispositivos e sessões', renderSessions, 'devices', 'Onde sua conta está conectada', 'sessões sessão dispositivos aparelhos conectados sair encerrar desconectar celular computador navegador'],
    ['atividade', 'Atividade', renderActivityTab, 'gamepad', 'O que você está jogando, ouvindo ou fazendo', 'atividade rich presence jogando ouvindo música jogos detecção compartilhar'],
    ['plus', 'Papo Plus', renderPlusTab, 'star', 'Benefícios, validade e histórico', 'plus benefícios assinatura premium molduras cor do nome limites'],
    ['h', 'Aplicativo'],
    ['aparencia', 'Aparência', renderAppearance, 'palette', 'Tema, densidade e formato da hora', 'aparência tema escuro claro meia-noite cores densidade compacta hora relógio'],
    ['acessibilidade', 'Acessibilidade', renderAccessibility, 'accessibility', 'Tamanho, contraste, movimento e teclado', 'acessibilidade tamanho fonte letra zoom escala contraste links sublinhar animações movimento teclado atalhos ctrl'],
    ['notificacoes', 'Notificações', renderNotifications, 'bell', 'Avisos, sons e servidores', 'notificações avisos push sons som toque chamada servidores menções mensagens diretas silenciar'],
    ['voz', 'Voz e vídeo', renderVoice, 'mic', 'Microfone, saída, câmera e testes', 'voz vídeo microfone fone alto-falante saída entrada câmera ruído eco volume teste qualidade tela'],
    ['sistema', 'Aplicativo e sistema', renderSystem, 'window', 'Este aparelho, versão e dados guardados aqui', 'aplicativo sistema versão windows baixar download aparelho dados locais restaurar sobre'],
    // Só para a equipe do Papo; cada rota de administração e de denúncias confere de novo no servidor.
    // Moderadores do Papo veem só a central de denúncias (o painel administrativo é da administração).
    ...(me.admin ? [['h', 'Administração'], ['admin', 'Painel administrativo', renderAdminTab, 'crown', 'Contas, Papo Plus e moderação', 'administração admin painel conceder remover plus usuários contas banir banimento suspensão excluir histórico segurança'], REPORTS_TAB]
      : me.moderator ? [['h', 'Moderação'], REPORTS_TAB] : []),
  ];
}
const REPORTS_TAB = ['denuncias', 'Denúncias', renderReportsCenter, 'flag', 'Mensagens denunciadas para analisar', 'denúncias denunciar moderação moderador fila análise resolver rejeitar reabrir histórico'];

export function openUserSettings(requested) {
  const initialTab = requested ? ALIASES[requested] || requested : null; // no celular, abre direto na seção pedida
  let tab = initialTab || 'conta';
  settingsClose?.();
  const tabs = sectionsFor(S.me);
  if (!tabs.some((t) => t[0] === tab)) tab = 'conta';
  const nav = h('nav', { class: 'settings-nav', attrs: { 'aria-label': 'Configurações' } });
  const content = h('div', { class: 'settings-content' });
  const { overlay, main, setSection } = settingsShell({ label: 'Configurações do usuário', title: 'Configurações', nav, content, onClose: () => requestClose() });

  // Trocar de seção ou fechar com alterações não salvas no Perfil pergunta antes ("Descartar alterações?").
  const show = async (key, { anchor = null, params = null } = {}) => {
    key = ALIASES[key] || key;
    const guard = profileLeaveGuard();
    if (key !== tab && guard && !(await guard())) {
      const back = overlay.querySelector('.settings-back .ellipsis'); // celular: o título volta para a seção atual
      if (back) back.textContent = tabs.find((t) => t[0] === tab)?.[1] || '';
      nav.querySelector(`.settings-tab[data-tab="${tab}"]`)?.focus();
      return;
    }
    clearProfileGuard();
    tab = key;
    for (const b of nav.querySelectorAll('.settings-tab[data-tab]')) {
      b.classList.toggle('active', b.dataset.tab === key);
      b.setAttribute('aria-current', b.dataset.tab === key ? 'page' : 'false');
    }
    clear(content);
    main.scrollTop = 0;
    setSection(tabs.find((t) => t[0] === key)?.[1]);
    tabs.find((t) => t[0] === key)?.[2](content, show, params);
    if (anchor) requestAnimationFrame(() => content.querySelector(`[data-anchor="${anchor}"]`)?.scrollIntoView({ block: 'start' }));
  };

  // Busca: filtra as seções pelo nome, pela descrição e por palavras relacionadas (ex.: "zoom" → Acessibilidade).
  const norm = (x) => String(x || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const search = h('input', { class: 'settings-search', type: 'search', placeholder: 'Buscar', attrs: { 'aria-label': 'Buscar nas configurações', 'data-testid': 'settings-search' } });
  const empty = h('p', { class: 'settings-search-empty muted small hidden', attrs: { role: 'status' }, text: 'Nenhuma seção encontrada.' });
  const filter = () => {
    const q = norm(search.value.trim());
    let group = null;
    let any = false;
    let groupHas = false;
    const flush = () => { if (group) group.classList.toggle('hidden', !groupHas); };
    for (const el of nav.querySelectorAll('h4, .settings-tab[data-tab]')) {
      if (el.tagName === 'H4') { flush(); group = el; groupHas = false; continue; }
      const t = tabs.find((x) => x[0] === el.dataset.tab);
      const hit = !q || norm(`${t[1]} ${t[4]} ${t[5]}`).includes(q);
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
  put(nav, h('div', { class: 'settings-search-wrap' }, icon('search', 15), search), empty);
  for (const t of tabs) {
    if (t[0] === 'h') { put(nav, h('h4', { text: t[1] })); continue; }
    put(nav, h('button', { class: 'settings-tab', type: 'button', dataset: { tab: t[0] }, on: { click: () => show(t[0]) } },
      h('span', { class: 'st-icon' }, icon(t[3], 18)),
      h('span', { class: 'st-text' }, h('span', { class: 'st-name', text: t[1] }), h('span', { class: 'st-desc', text: t[4] })),
      t[0] === 'denuncias' ? h('span', { class: 'dn-nav-count hidden', attrs: { 'data-testid': 'dn-nav-count' } }) : null,
      icon('chevronRight', 16, 'st-chevron')));
  }
  // Denúncias esperando análise (equipe do Papo): número ao lado de "Denúncias", atualizado em tempo real.
  const paintReports = () => {
    const el = nav.querySelector('.dn-nav-count');
    if (!el) return;
    const n = S.modPending || 0;
    el.textContent = n > 99 ? '99+' : String(n);
    el.classList.toggle('hidden', !n);
    el.setAttribute('aria-label', n === 1 ? '1 denúncia esperando análise' : `${n} denúncias esperando análise`);
  };
  paintReports();
  const offReports = on('mod-reports', paintReports);
  put(nav, h('div', { class: 'settings-sep' }),
    h('button', { class: 'settings-tab danger', type: 'button', attrs: { 'data-testid': 'logout' }, on: { click: async () => {
      const unsent = outbox.queuedCount();
      const message = unsent
        ? `${unsent === 1 ? 'Uma mensagem ainda não foi enviada' : `${unsent} mensagens ainda não foram enviadas`}. Ao sair, ela${unsent === 1 ? '' : 's'} e os rascunhos deste aparelho são apagados. Sair mesmo assim?`
        : 'Tem certeza de que deseja sair deste aparelho? Os rascunhos guardados aqui são apagados.';
      if (!(await confirmDialog({ title: 'Sair', message, confirmLabel: 'Sair', danger: true }))) return;
      try { await voice.leave(); await notif.disable(); await POST('/api/auth/logout'); } catch { /* ignora */ }
      outbox.clearAll(); // fila de envio e rascunhos ficam só neste aparelho: não sobram para quem usar o navegador depois
      location.href = '/entrar';
    } } }, h('span', { class: 'st-icon' }, icon('logout', 18)), h('span', { class: 'st-text' }, h('span', { class: 'st-name', text: 'Sair' }))),
    h('p', { class: 'settings-version muted small' }, 'Papo 2.0 · ', h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Privacidade' })));
  settingsMobile(overlay, nav, initialTab);
  put(document.body, overlay);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop, .popout')) { e.preventDefault(); requestClose(); } };
  async function requestClose() { const g = profileLeaveGuard(); if (g && !(await g())) return; close(); }
  document.addEventListener('keydown', onKey);
  // Mudanças na conta (outro aparelho, Plus concedido…) redesenham as páginas que mostram esses dados.
  // Papo Plus se atualiza sozinho, no lugar (plusPage.js), sem voltar ao topo nem piscar o carregamento.
  const offMe = on('me', () => { if (overlay.isConnected && tab === 'conta') show(tab); });
  function close() {
    document.removeEventListener('keydown', onKey);
    offMe();
    offReports();
    voice.stopDeviceTest();
    overlay.remove();
    settingsClose = null;
    clearProfileGuard();
  }
  settingsClose = close;
  show(tab, { anchor: ANCHORS[requested] || null });
}

// ===================================================================== peças comuns
/** Acrescenta filhos ignorando null/false (o append nativo escreveria "null" na tela). */
function put(el, ...kids) { return append(el, kids); }
// Peças de layout reaproveitadas pela página do Papo Plus (plusPage.js), para as páginas terem o mesmo desenho.
export { head, group, row, btn, chip };

/** Cabeçalho da página: título e uma frase sobre o que ela faz. */
function head(root, title, lead) {
  put(root, h('header', { class: 'settings-section settings-head' }, h('h2', { text: title }), lead ? h('p', { class: 'settings-lead', text: lead }) : null));
}

/** Grupo de opções: título pequeno, ajuda opcional e um cartão com as linhas (ou conteúdo livre, card: false). */
function group(title, { help = null, card = true, tid = null, status = null, anchor = null } = {}, ...children) {
  return h('section', { class: 'settings-section set-group', attrs: { 'data-testid': tid }, dataset: anchor ? { anchor } : null },
    h('div', { class: 'set-group-head' }, h('h3', { class: 'set-group-title', text: title }), status),
    help ? h('p', { class: 'set-group-help', text: help }) : null,
    h('div', { class: card ? 'set-card' : 'set-plain' }, ...children));
}

/** Linha: rótulo e explicação à esquerda, controle à direita (no celular, o controle desce). */
function row(label, help, control = null, { tid = null, cls = null } = {}) {
  return h('div', { class: ['set-row', cls], attrs: { 'data-testid': tid } },
    h('div', { class: 'set-row-text' },
      h('span', { class: 'set-row-label', text: label }),
      help == null ? null : typeof help === 'string' ? h('span', { class: 'set-row-help', text: help }) : help),
    control ? h('div', { class: 'set-row-control' }, control) : null);
}

const btn = (text, onClick, kind = 'secondary', tid = null) => h('button', { class: ['btn', kind, 'small'], type: 'button', text, attrs: { 'data-testid': tid }, on: { click: onClick } });
const chip = (text, kind = '') => h('span', { class: ['set-chip', kind], text });
const emptyRow = (title, text) => h('div', { class: 'set-empty' }, h('strong', { text: title }), text ? h('span', { text }) : null);

/** Indicador "Salvando… / Salvo / erro" ao lado do título do grupo (anunciado pelo leitor de tela). */
function saveState() {
  const el = h('span', { class: 'set-status', attrs: { role: 'status', 'aria-live': 'polite' } });
  let timer = null;
  const paint = (text, kind, ic) => {
    clearTimeout(timer);
    el.className = 'set-status ' + kind;
    put(clear(el), icon(ic, 14), h('span', { text }));
    if (kind === 'ok') timer = setTimeout(() => clear(el), 2500);
  };
  return { el, saving: () => paint('Salvando…', 'busy', 'refresh'), ok: () => paint('Salvo', 'ok', 'check'), error: (m) => paint(m, 'error', 'alert') };
}

/** Grava preferências da conta (validadas no servidor) e mostra o resultado. Retorna true se deu certo. */
async function saveSettings(patch, st) {
  st?.saving();
  try {
    const { user } = await PATCH('/api/me', { settings: patch });
    setMe(user);
    st?.ok();
    return true;
  } catch (e) {
    st?.error('Não salvou');
    toastError(e);
    return false;
  }
}

/** Linha com chave liga/desliga (a linha inteira é clicável). */
function toggleRow(label, help, checked, onChange, { disabled = false, testid = null } = {}) {
  const input = h('input', { type: 'checkbox', checked, disabled, attrs: { 'data-testid': testid, 'aria-label': label } });
  input.addEventListener('change', () => onChange(input.checked, input));
  return h('label', { class: ['toggle-row', disabled && 'disabled'] },
    h('div', { class: 'tr-text' }, h('span', { class: 'tr-label', text: label }), help ? h('span', { class: 'help', text: help }) : null),
    h('span', { class: 'switch' }, input, h('span')));
}

/** Grupo de opções em cartões (escolha única), acessível como radiogroup e navegável pelas setas. */
function choiceCards(name, options, value, onPick, { cls = '', label = null } = {}) {
  const group = h('div', { class: ['choice-cards', cls], attrs: { role: 'radiogroup', 'aria-label': label || name } });
  const paint = (v) => {
    for (const b of group.children) {
      const sel = b.dataset.value === v;
      b.classList.toggle('active', sel);
      b.setAttribute('aria-checked', String(sel));
      b.tabIndex = sel ? 0 : -1;
    }
  };
  for (const [v, text, desc, extra] of options) {
    put(group, h('button', {
      class: 'choice-card', type: 'button', dataset: { value: v }, attrs: { role: 'radio', 'data-testid': `${name}-${v}` },
      on: { click: () => { if (group.querySelector('.choice-card.active')?.dataset.value === v) return; paint(v); onPick(v); } },
    }, extra || null, h('span', { class: 'cc-label', text }), desc ? h('span', { class: 'cc-desc', text: desc }) : null, h('span', { class: 'cc-check' }, icon('check', 14))));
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
  group.setValue = paint; // para desfazer a escolha quando o servidor recusa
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
  return h('div', { class: 'range-row' }, h('div', { class: 'range-head' }, h('span', { class: 'set-row-label', text: label }), out), input,
    h('div', { class: 'range-ticks' }, h('span', { text: format(min) }), h('span', { text: format(max) })));
}

const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
/** "há 5 minutos", "ontem"… (até 30 dias; depois, a data). */
function ago(ts) {
  const s = (ts - Date.now()) / 1000;
  const a = Math.abs(s);
  if (a < 90) return 'agora mesmo';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 30 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  return 'em ' + fmtLongDate(ts);
}

/** Resumo do aparelho atual (o mesmo critério do servidor para a lista de sessões). */
function describeHere(ua = navigator.userAgent) {
  const platform = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const client = /Edg(A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return { client, platform };
}

/** E-mail mascarado ("an•••@gmail.com"): a pessoa escolhe quando mostrar o endereço inteiro. */
function maskEmail(e) {
  const [user, domain] = String(e).split('@');
  if (!domain) return '•••';
  return `${user.slice(0, Math.min(2, user.length))}${'•'.repeat(Math.max(3, Math.min(8, user.length - 2)))}@${domain}`;
}

// ===================================================================== Minha conta
function renderAccount(root, show) {
  const me = S.me;
  head(root, 'Minha conta', 'Seus dados de acesso, a segurança e a situação da conta.');
  let revealed = false;
  const emailText = h('span', { class: 'set-email', attrs: { 'data-testid': 'account-email' } });
  const paintEmail = () => { emailText.textContent = me.email ? (revealed ? me.email : maskEmail(me.email)) : 'Nenhum e-mail cadastrado'; };
  paintEmail();
  const reveal = me.email ? h('button', {
    class: 'btn link small', type: 'button', text: 'Mostrar', attrs: { 'aria-pressed': 'false', 'aria-label': 'Mostrar o e-mail completo', 'data-testid': 'email-reveal' },
    on: { click: (e) => {
      revealed = !revealed;
      e.currentTarget.textContent = revealed ? 'Ocultar' : 'Mostrar';
      e.currentTarget.setAttribute('aria-pressed', String(revealed));
      e.currentTarget.setAttribute('aria-label', revealed ? 'Ocultar o e-mail' : 'Mostrar o e-mail completo');
      paintEmail();
    } },
  }) : null;
  const sessionsInfo = h('span', { class: 'set-row-help', attrs: { 'data-testid': 'account-sessions' }, text: 'Carregando…' });
  GET('/api/me/sessions').then(({ sessions }) => {
    const n = sessions.length;
    sessionsInfo.textContent = n <= 1 ? 'Só este aparelho está conectado.' : `${n} sessões ativas: este aparelho e mais ${n - 1}.`;
  }).catch(() => { sessionsInfo.textContent = 'Não foi possível carregar agora. Abra "Gerenciar" para tentar de novo.'; });
  const recovery = me.email && me.emailVerified ? ['ok', 'Ativa', 'Se você esquecer a senha, dá para criar outra pelo e-mail confirmado.']
    : me.email ? ['warn', 'Pendente', 'Confirme o e-mail para poder recuperar a senha por ele.']
      : ['warn', 'Sem e-mail', 'Sem e-mail, se você esquecer a senha só o suporte consegue ajudar.'];
  const permanent = me.plusUntil >= 253402300799000;
  put(root,
    h('div', { class: 'account-card' },
      profileBanner(me, { size: 'account' }),
      h('div', { class: 'account-row' },
        avatarEl(me, 72, { presence: true, cls: 'pc-avatar' }),
        h('div', { class: 'account-names' }, h('strong', { text: me.displayName }), h('span', { class: 'muted', text: '@' + me.username }), me.plus ? plusBadge() : null),
        h('button', { class: 'btn primary', type: 'button', text: 'Editar perfil', on: { click: () => show('perfil') } }))),
    group('Dados da conta', {},
      row('Nome de usuário', '@' + me.username, btn('Alterar', changeUsername, 'secondary', 'change-username')),
      row('Nome de exibição', me.displayName, btn('Editar', () => show('perfil'))),
      row('E-mail', h('span', { class: 'set-row-help' }, emailText, me.email ? chip(me.emailVerified ? 'Confirmado' : 'Aguardando confirmação', me.emailVerified ? 'ok' : 'warn') : null),
        h('div', { class: 'set-actions' }, reveal, btn(me.email ? 'Alterar' : 'Adicionar', changeEmail, 'secondary', 'change-email'))),
      me.email && !me.emailVerified
        ? h('p', { class: 'set-note', attrs: { 'data-testid': 'email-pending' } }, 'Falta confirmar o e-mail: abra o link que enviamos. ',
          h('button', { class: 'link', type: 'button', text: 'Reenviar link', on: { click: async () => { try { await POST('/api/me/email/resend'); toast('Link reenviado.'); } catch (e) { toastError(e); } } } }))
        : null,
      row('ID da conta', String(me.id), btn('Copiar', async () => {
        try { await navigator.clipboard.writeText(String(me.id)); toast('ID copiado.', 'success'); } catch { toast('Não foi possível copiar. ID: ' + me.id); }
      }))),
    group('Segurança', {},
      row('Senha', 'Ao trocar, os outros aparelhos saem da conta na hora.', btn('Alterar senha', changePassword, 'secondary', 'change-password')),
      row('Recuperação de acesso', recovery[2], chip(recovery[1], recovery[0]), { tid: 'account-recovery' }),
      row('Sessões ativas', sessionsInfo, btn('Gerenciar', () => show('sessoes'), 'secondary', 'manage-sessions'))),
    group('Situação da conta', {},
      row('Conta', `No Papo desde ${fmtLongDate(me.createdAt)}.`, chip('Ativa', 'ok')),
      row('Papo Plus', me.plus ? (permanent ? 'Ativo, sem data de término.' : `Ativo até ${fmtLongDate(me.plusUntil)}.`) : 'Não ativo.',
        btn(me.plus ? 'Ver benefícios' : 'Conhecer', () => show('plus'))),
      me.admin ? row('Função', me.owner ? 'Proprietário do Papo (controle total).' : 'Administração do Papo.', chip(me.owner ? 'Proprietário' : 'Admin', 'info')) : null),
    group('Zona de risco', { help: 'Ações que não dá para desfazer. Pedimos a sua senha antes.' },
      me.email ? row('Remover e-mail', 'Apaga o endereço da conta. A recuperação de senha por e-mail deixa de funcionar.', btn('Remover e-mail', removeEmail, 'danger-outline')) : null,
      row('Excluir conta', 'Apaga sua conta e seus dados pessoais (LGPD, art. 18).', btn('Excluir conta', deleteAccount, 'danger-outline', 'delete-account'))));
}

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
    title: 'Alterar sua senha', subtitle: 'Os outros aparelhos conectados saem da conta na hora.',
    body: [f('Senha atual', cur), f('Nova senha', next), f('Confirme a nova senha', next2)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Concluído', kind: 'primary', submit: true, onClick: async () => {
      if (next.value !== next2.value) throw new Error('As senhas novas não conferem.');
      await POST('/api/me/password', { current: cur.value, next: next.value });
      toast('Senha alterada. Os outros aparelhos saíram da conta.', 'success');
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

// ===================================================================== Privacidade e segurança
function renderPrivacy(root, show) {
  head(root, 'Privacidade e segurança', 'Escolha quem pode falar com você, gerencie bloqueios e cuide dos seus dados.');
  const pv = { friendRequests: 'everyone', dms: 'servers', ...S.me.settings?.privacy };
  const st = saveState();
  // Cada escolha é gravada na hora e conferida pelo servidor; se ele recusar, a opção anterior volta.
  const pick = (name, key, label, options) => {
    const cards = choiceCards(name, options, pv[key], async (v) => {
      const prev = pv[key];
      pv[key] = v;
      if (!(await saveSettings({ privacy: { [key]: v } }, st))) { pv[key] = prev; cards.setValue(prev); }
    }, { label });
    return h('div', { class: 'set-block' }, h('span', { class: 'set-row-label', text: label }), cards);
  };
  const blockedBox = h('div', { attrs: { 'data-testid': 'blocked-list', 'aria-live': 'polite' } });
  const drawBlocked = () => {
    clear(blockedBox);
    if (!F.loaded) { put(blockedBox, h('p', { class: 'set-empty', text: 'Carregando…' })); return; }
    const list = [...F.blocked.values()];
    if (!list.length) { put(blockedBox, emptyRow('Você não bloqueou ninguém.', 'Quem você bloquear aparece aqui, e dá para desbloquear quando quiser.')); return; }
    for (const u of list) {
      put(blockedBox, h('div', { class: 'set-row person-row', attrs: { 'data-testid': 'blocked-' + u.id } },
        avatarEl(u, 36),
        h('div', { class: 'set-row-text' }, h('span', { class: 'set-row-label', text: u.displayName }), h('span', { class: 'set-row-help', text: '@' + u.username })),
        h('div', { class: 'set-row-control' }, btn('Desbloquear', async () => {
          if (!(await confirmDialog({ title: `Desbloquear ${u.displayName}?`, message: 'A pessoa volta a poder te enviar pedidos de amizade e mensagens, conforme as suas escolhas acima.', confirmLabel: 'Desbloquear' }))) return;
          await unblockUser(u.id);
        }, 'secondary', 'unblock-' + u.id))));
    }
  };
  drawBlocked();
  if (!F.loaded) loadFriends().catch((e) => { if (blockedBox.isConnected) put(clear(blockedBox), emptyRow('Não foi possível carregar a lista.', e.message)); });
  const off = on('friends', () => { if (blockedBox.isConnected) drawBlocked(); else off(); });

  put(root,
    group('Quem pode falar com você', { status: st.el, help: 'Vale em todos os seus aparelhos e é conferido pelo servidor.', tid: 'privacy-who' },
      pick('pedidos', 'friendRequests', 'Pedidos de amizade', [
        ['everyone', 'Qualquer pessoa', 'Quem souber o seu nome de usuário.'],
        ['servers', 'Servidores em comum', 'Só quem participa de um servidor com você.'],
        ['none', 'Ninguém', 'Ninguém consegue te enviar pedidos. Você continua podendo enviar.'],
      ]),
      pick('conversas', 'dms', 'Conversas novas (mensagens diretas)', [
        ['servers', 'Amigos e servidores em comum', 'O padrão do Papo.'],
        ['friends', 'Só amigos', 'Quem não é seu amigo não consegue abrir uma conversa nova com você.'],
      ]),
      h('p', { class: 'set-note', text: 'Conversas que já existem continuam abertas. Para parar de receber mensagens de alguém, bloqueie a pessoa.' })),
    group('Pessoas bloqueadas', { help: 'Quem você bloqueia não consegue te mandar mensagem nem pedido de amizade, e vocês deixam de ser amigos.' }, blockedBox),
    group('Suas denúncias', { help: 'As mensagens que você denunciou e a situação de cada uma. Quem foi denunciado não sabe quem denunciou.', tid: 'privacy-reports' }, myReportsBox()),
    group('Segurança da conta', {},
      row('Senha', 'Trocar a senha também desconecta os outros aparelhos.', btn('Alterar senha', changePassword)),
      row('Dispositivos e sessões', 'Veja onde sua conta está conectada e encerre o que não reconhecer.', btn('Abrir', () => show('sessoes'), 'secondary', 'open-sessions')),
      row('Atividade compartilhada', 'Escolha se os outros veem o que você está jogando ou ouvindo.', btn('Abrir', () => show('atividade')))),
    group('Seus dados (LGPD, art. 18)', {},
      row('Baixar meus dados', 'Uma cópia do perfil, das mensagens que você enviou, reações, lista de arquivos e registros de acesso.',
        h('a', { class: 'btn secondary small', href: '/api/me/export', attrs: { download: 'papo-meus-dados.json', 'data-testid': 'export-data' }, text: 'Baixar' })),
      h('div', { class: 'set-block' },
        h('span', { class: 'set-row-label', text: 'O que o Papo guarda' }),
        h('ul', { class: 'plain-list' },
          h('li', { text: 'Nome de usuário, nome de exibição e a senha transformada em hash (nunca a senha em si).' }),
          h('li', { text: 'Perfil que você preencher, mensagens, reações e arquivos enviados.' }),
          h('li', { text: 'Sessões: quando cada uma começou, o último uso e o tipo de aparelho (navegador e sistema), para você poder encerrá-las.' }),
          h('li', { text: 'Registros de acesso (data, hora e IP) por 6 meses, conforme o Marco Civil da Internet.' }),
          h('li', { text: 'Denúncias que você faz ou recebe: a equipe de moderação guarda a denúncia com uma cópia do texto da mensagem; os anexos da mensagem ficam guardados enquanto a denúncia é analisada e por até 6 meses depois da decisão, mesmo que a mensagem ou a conta sejam apagadas.' }),
          h('li', { text: 'Não há criptografia de ponta a ponta: a administração do servidor tecnicamente consegue acessar as mensagens armazenadas.' }),
          h('li', { text: 'Em chamadas, seu IP fica visível para os outros participantes.' }))),
      row('Documentos', h('span', { class: 'set-row-help' }, h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos de Uso' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Política de Privacidade' }))),
      row('Excluir conta', 'Fica em Minha conta, na zona de risco.', btn('Ir para Minha conta', () => show('conta')))));
}

// ===================================================================== Dispositivos e sessões
function renderSessions(root) {
  head(root, 'Dispositivos e sessões', 'Onde sua conta está conectada agora. Encerre qualquer sessão que você não reconheça.');
  const box = h('div', { class: 'sessions', attrs: { 'data-testid': 'sessions', 'aria-busy': 'true' } },
    h('div', { class: 'set-card' }, [0, 1].map(() => h('div', { class: 'set-row skeleton-row' }, h('span', { class: 'skeleton sk-icon' }), h('span', { class: 'skeleton sk-row-line' })))));
  put(root, box);

  const sessionRow = (s, onRevoke) => {
    const known = !!(s.client || s.platform);
    const phone = /iPhone|iPad|Android/.test(s.platform);
    const name = known ? [s.client || 'Navegador', s.platform].filter(Boolean).join(' · ') : 'Aparelho não identificado';
    const when = s.current ? 'Ativa agora' : `Último uso ${ago(s.lastSeen)}`;
    return h('div', { class: ['set-row', 'session-row', s.current && 'current'], attrs: { 'data-testid': s.current ? 'session-current' : 'session-other' } },
      h('span', { class: 'session-icon', attrs: { 'aria-hidden': 'true' } }, icon(phone ? 'smartphone' : 'monitor', 20)),
      h('div', { class: 'set-row-text' },
        h('span', { class: 'set-row-label' }, h('span', { text: name }), s.current ? chip('Este aparelho', 'ok') : null),
        h('span', { class: 'set-row-help', text: `${when} · Entrou em ${fmtLongDate(s.createdAt)}` }),
        known ? null : h('span', { class: 'set-row-help', text: 'Conectado antes de o Papo registrar o tipo de aparelho.' })),
      onRevoke ? h('div', { class: 'set-row-control' }, btn('Encerrar', onRevoke, 'secondary', 'revoke-session')) : null);
  };

  const load = async () => {
    box.setAttribute('aria-busy', 'true');
    try {
      const d = await GET('/api/me/sessions');
      if (box.isConnected) draw(d);
    } catch (e) {
      if (!box.isConnected) return;
      box.setAttribute('aria-busy', 'false');
      put(clear(box), h('div', { class: 'set-error', attrs: { role: 'alert' } }, icon('alert', 18),
        h('div', {}, h('strong', { text: 'Não foi possível carregar as sessões.' }), h('span', { text: e.message })),
        btn('Tentar de novo', load, 'secondary', 'sessions-retry')));
    }
  };
  const revoke = async (s) => {
    const name = [s.client, s.platform].filter(Boolean).join(' · ') || 'Aparelho não identificado';
    if (!(await confirmDialog({ title: 'Encerrar esta sessão?', message: `"${name}" sai da sua conta na hora. Para voltar, será preciso entrar com a senha.`, confirmLabel: 'Encerrar sessão', danger: true }))) return;
    try { await DELETE(`/api/me/sessions/${encodeURIComponent(s.id)}`); toast('Sessão encerrada. Aquele aparelho saiu da sua conta.', 'success'); } catch (e) { toastError(e); }
    load();
  };
  const revokeOthers = async (n) => {
    if (!(await confirmDialog({ title: 'Encerrar as outras sessões?', message: `${n === 1 ? 'A outra sessão sai' : `As outras ${n} sessões saem`} da sua conta na hora. Este aparelho continua conectado.`, confirmLabel: 'Encerrar todas', danger: true }))) return;
    try {
      const { revoked } = await POST('/api/me/sessions/revoke-others');
      toast(revoked === 1 ? '1 sessão encerrada.' : `${revoked} sessões encerradas.`, 'success');
    } catch (e) { toastError(e); }
    load();
  };
  const logoutAll = async () => {
    if (!(await confirmDialog({ title: 'Sair de todos os aparelhos', message: 'Todas as sessões terminam, inclusive esta. Você vai precisar entrar de novo em cada aparelho.', confirmLabel: 'Sair de todos', danger: true }))) return;
    try { await notif.disable(); await POST('/api/auth/logout-all'); } catch { /* ignora */ }
    location.href = '/entrar';
  };
  const draw = ({ sessions, maxAgeDays }) => {
    box.setAttribute('aria-busy', 'false');
    const cur = sessions.find((s) => s.current);
    const others = sessions.filter((s) => !s.current);
    put(clear(box),
      group('Este aparelho', {}, cur ? sessionRow(cur) : emptyRow('Sessão não encontrada.', 'Recarregue a página.')),
      group('Outras sessões', {
        tid: 'other-sessions',
        help: others.length ? `${others.length === 1 ? 'Uma sessão' : `${others.length} sessões`} em outros navegadores ou aparelhos.` : null,
        status: others.length ? btn('Encerrar todas as outras', () => revokeOthers(others.length), 'danger-outline', 'revoke-others') : null,
      }, others.length ? others.map((s) => sessionRow(s, () => revoke(s))) : emptyRow('Nenhuma outra sessão ativa.', 'Sua conta está conectada só neste aparelho.')),
      group('Sair de todos os lugares', {},
        row('Sair de todos os aparelhos', 'Encerra todas as sessões, inclusive esta.', btn('Sair de todos', logoutAll, 'danger-outline', 'logout-all'))),
      h('div', { class: 'info-box small' },
        `Uma sessão vence depois de ${maxAgeDays} dias sem uso. Trocar a senha também encerra as outras sessões. `,
        'Por segurança, esta lista não mostra endereços IP nem códigos internos das sessões.'));
  };
  load();
}

// ===================================================================== Atividade (Rich Presence)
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
      put(types, h('button', {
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
      getPrefs().share ? null : h('div', { class: 'info-box' }, 'O compartilhamento de atividade está desligado neste aparelho. Ligue em Configurações > Atividade para os outros verem.'),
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

function renderActivityTab(root) {
  head(root, 'Atividade', 'Mostre o que você está fazendo: jogando, ouvindo música, assistindo… Quem vê: seus amigos e os membros dos seus servidores, enquanto você estiver online.');
  // Caixa própria: as atualizações em tempo real redesenham só esta aba (e param quando você troca de aba).
  const box = h('div');
  put(root, box);
  const draw = () => {
    clear(box);
    const p = getPrefs();
    const det = detectedState();
    const manual = getManual();
    const invisible = S.me.presenceSetting === 'invisible';
    const shown = S.me.activity;
    put(box,
      group('O que os outros veem agora', { card: false },
        h('div', { class: 'activity-now-box' },
          shown ? activityCard(shown) : h('p', { class: 'muted small', attrs: { 'data-testid': 'activity-none' }, text: p.share ? 'Nenhuma atividade no momento.' : 'Nada: o compartilhamento está desligado neste aparelho.' }),
          invisible ? h('div', { class: 'info-box' }, icon('eyeOff', 16), ' Você está invisível: ninguém vê sua atividade até você voltar a ficar online.') : null,
          h('div', { class: 'set-actions' },
            h('button', { class: 'btn primary small', type: 'button', text: manual ? 'Editar minha atividade' : 'Definir atividade', attrs: { 'data-testid': 'settings-set-activity' }, on: { click: () => openActivityDialog() } }),
            manual ? h('button', { class: 'btn secondary small', type: 'button', text: 'Remover a que eu defini', on: { click: () => setManual(null) } }) : null))),
      group('Privacidade', {},
        toggleRow('Mostrar minha atividade', 'Desligado, este aparelho não envia nada (nem a atividade definida por você, nem a detectada).', p.share, (v) => setPrefs({ share: v }), { testid: 'activity-share' }),
        row('Parar em todos os aparelhos', 'Some agora a atividade que qualquer aparelho seu estiver mostrando.', btn('Parar agora', async () => {
          try { await stopEverywhere(); toast('Pronto: nenhuma atividade sua aparece agora. O compartilhamento foi desligado neste aparelho.'); } catch (e) { toastError(e); }
        }, 'danger-outline'))),
      native
        ? group('Detecção automática', {},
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
            manual && detectedActivity(p) ? h('p', { class: 'help', text: 'A atividade definida por você tem prioridade: remova-a para mostrar a detectada.' }) : null) : null)
        : group('Detecção automática', { card: false },
          h('div', { class: 'info-box' }, h('strong', { text: 'Disponível no app do Papo para Windows. ' }),
            'Por segurança, o navegador não deixa sites verem quais programas estão abertos nem o que está tocando. Aqui você pode definir sua atividade manualmente.')),
      native ? group('Jogos adicionados por você', {},
        p.customGames.length
          ? h('div', { class: 'custom-games' }, p.customGames.map((g) => h('div', { class: 'custom-game' }, icon('gamepad', 18),
            h('div', { class: 'grow' }, h('strong', { class: 'ellipsis', text: g.name }), h('span', { class: 'muted small', text: g.exe })),
            iconBtn('trash', 'Remover ' + g.name, () => setPrefs({ customGames: p.customGames.filter((x) => x.exe !== g.exe) }), { danger: true, size: 16 }))))
          : emptyRow('Nenhum jogo adicionado.', 'Se um jogo não for reconhecido, adicione-o aqui.'),
        h('div', { class: 'set-actions' }, btn('Adicionar jogo', () => openAddGame()))) : null,
      group('Como funciona', { card: false },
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
    for (const n of names) put(list, h('option', { value: n }));
    status.textContent = names.length ? `${names.length} programas abertos — comece a digitar para filtrar.` : 'Nenhum programa encontrado.';
  } catch { status.textContent = 'Não foi possível listar os programas abertos; digite o nome do arquivo.'; }
}

// ===================================================================== Papo Plus
// A página do plano fica em plusPage.js (Etapa 8): apresentação, situação, benefícios com prévia, comparação,
// planos (quando há provedor de pagamento), pagamentos e histórico.


// ===================================================================== Aparência e Acessibilidade
/** "Salvo na sua conta" ou "só neste aparelho": as duas páginas seguem a mesma escolha. */
const syncNote = (top = false) => {
  const only = appearance.deviceOnly();
  return h('div', { class: ['sync-note', only && 'device', top && 'top'] }, icon(only ? 'lock' : 'check', 16),
    h('span', { text: only ? 'Estes ajustes valem só neste aparelho.' : 'Salvo na sua conta: vale em todos os seus aparelhos.' }));
};

/** Página que redesenha quando a aparência muda em outro aparelho (a mudança feita aqui só repinta o necessário). */
function appearancePage(root, draw, onLocal = () => {}) {
  const box = h('div');
  put(root, box);
  let localChange = false;
  const change = (patch) => { localChange = true; appearance.set(patch); };
  const redraw = () => { clear(box); draw(box, change, redraw); };
  redraw();
  const off = on('appearance', () => {
    if (!box.isConnected) { off(); return; }
    if (localChange) { localChange = false; onLocal(); return; }
    redraw(); // mudou em outro aparelho
  });
}

function renderAppearance(root, show) {
  head(root, 'Aparência', 'Escolha como o Papo fica na sua tela. As mudanças aparecem na hora.');
  const preview = h('div', { class: 'appearance-preview', attrs: { 'aria-label': 'Prévia das mensagens', role: 'img' } });
  const paintPreview = () => {
    clear(preview);
    const now = Date.now();
    const msg = (u, name, text, grouped = false, t = now) => h('div', { class: ['msg', grouped && 'grouped'] },
      h('div', { class: 'msg-gutter' }, grouped ? h('span', { class: 'msg-time-hover', text: fmtTime(t) }) : avatarEl(u, 40, { cls: 'msg-avatar' })),
      h('div', { class: 'msg-body' },
        grouped ? null : h('div', { class: 'msg-head' }, h('span', { class: 'msg-name', text: name }), h('span', { class: 'msg-time', text: 'Hoje às ' + fmtTime(t) })),
        h('div', { class: 'msg-content', text })));
    put(preview,
      msg(S.me, S.me.displayName, 'É assim que as mensagens vão ficar.', false, now - 120_000),
      msg(S.me, S.me.displayName, 'Escolha o tema, a densidade e o formato da hora que forem mais confortáveis.', true, now - 60_000),
      msg({ id: 3 }, 'Papo', 'As mudanças aparecem na hora e ficam salvas.', false, now));
  };
  appearancePage(root, (box, change, redraw) => {
    const v = appearance.current();
    const only = appearance.deviceOnly();
    paintPreview();
    put(box,
      group('Prévia', { card: false }, preview, syncNote()),
      group('Tema', { card: false },
        choiceCards('tema', appearance.THEMES.map(([k, label, desc]) => [k, label, desc, h('span', { class: ['theme-mock', k], attrs: { 'aria-hidden': 'true', 'data-theme': k } }, h('i'), h('i'), h('i'))]), v.theme, (t) => change({ theme: t }), { cls: 'themes', label: 'Tema' })),
      group('Densidade', { card: false },
        choiceCards('densidade', [
          ['comfortable', 'Confortável', 'Mais espaço entre mensagens e itens. O padrão.'],
          ['compact', 'Compacta', 'Mais conteúdo na tela: menos espaço e avatares menores.'],
        ], v.density, (d) => change({ density: d }), { label: 'Densidade' })),
      group('Formato da hora', { card: false },
        choiceCards('hora', [['24h', '24 horas', 'Ex.: 15:07'], ['12h', '12 horas', 'Ex.: 3:07 PM']], v.timeFormat, (t) => change({ timeFormat: t }), { label: 'Formato da hora' })),
      group('Onde salvar', {},
        toggleRow('Usar ajustes só neste aparelho', 'Ligado, este aparelho guarda os próprios ajustes de aparência e acessibilidade (ex.: celular compacto e computador confortável) e não muda os da sua conta.', only, (onOff) => { appearance.setDeviceOnly(onOff); redraw(); }, { testid: 'appearance-device-only' }),
        row('Restaurar padrões', 'Volta tema, densidade, hora, tamanho, contraste, links e animações ao padrão.', btn('Restaurar', async () => {
          if (!(await confirmDialog({ title: 'Restaurar a aparência?', message: 'Tema, densidade, formato da hora, tamanho, contraste, links e animações voltam ao padrão.', confirmLabel: 'Restaurar' }))) return;
          appearance.reset(); redraw(); toast('Aparência restaurada.');
        }, 'secondary', 'appearance-reset'))),
      h('p', { class: 'set-note' }, 'Tamanho do texto, contraste, links e animações ficam em ',
        h('button', { class: 'link', type: 'button', text: 'Acessibilidade', on: { click: () => show('acessibilidade') } }), '.'));
  }, paintPreview);
}

function renderAccessibility(root) {
  head(root, 'Acessibilidade', 'Deixe o Papo mais fácil de ler e de usar. Cada opção muda o aplicativo na hora.');
  appearancePage(root, (box, change) => {
    const v = appearance.current();
    put(box,
      syncNote(true),
      group('Tamanho', { card: false },
        rangeRow({ label: 'Escala da interface', min: 80, max: 130, step: 5, value: v.scale, format: (x) => x + '%', live: false, onChange: (x) => change({ scale: x }), testid: 'scale' }),
        h('p', { class: 'help', text: 'Aumenta ou diminui tudo: textos, botões e espaços. Vale ao soltar o controle.' }),
        rangeRow({ label: 'Tamanho da fonte das mensagens', min: 12, max: 20, step: 1, value: v.fontSize, format: (x) => x + ' px', onChange: (x) => change({ fontSize: x }), testid: 'font-size' }),
        h('p', { class: 'help', text: 'Só o texto das conversas e do campo de mensagem.' })),
      group('Contraste', { card: false },
        choiceCards('contraste', [
          ['normal', 'Padrão', 'As cores do tema escolhido.'],
          ['high', 'Alto', 'Textos secundários, bordas e o contorno de foco mais fortes.'],
        ], v.contrast, (c) => change({ contrast: c }), { label: 'Contraste' })),
      group('Links', {},
        toggleRow('Sempre sublinhar links', 'Links nas mensagens e no aplicativo ficam sublinhados, sem depender só da cor para serem reconhecidos.', v.underlineLinks, (u) => change({ underlineLinks: u }), { testid: 'a11y-underline' })),
      group('Movimento', { card: false },
        choiceCards('animacoes', [
          ['system', 'Seguir o sistema', 'Reduz se o computador ou o celular pedir menos movimento.'],
          ['reduce', 'Reduzir', 'Sem animações nem transições.'],
          ['full', 'Completas', 'Sempre com animações.'],
        ], v.motion, (m) => change({ motion: m }), { label: 'Animações' })),
      group('Teclado', { card: false, anchor: 'teclado' },
        h('ul', { class: 'plain-list' },
          h('li', { text: 'Tab e Shift+Tab passam por todos os botões e campos; o item em foco ganha um contorno azul.' }),
          h('li', { text: 'Esc fecha janelas, menus e estas configurações.' }),
          h('li', { text: 'Nas listas de opções (como as desta página), as setas mudam a escolha.' })),
        h('div', { class: 'shortcuts-box', attrs: { 'aria-label': 'Atalhos de teclado' } }, h('p', { class: 'muted small', text: 'Carregando os atalhos…' }))));
    import('./chat.js').then(({ shortcutsList }) => {
      const sb = box.querySelector('.shortcuts-box');
      if (sb) put(clear(sb), h('p', { class: 'muted small', text: 'Em qualquer lugar do Papo, Ctrl+/ mostra esta lista.' }), shortcutsList());
    });
  });
}

// ===================================================================== Notificações
const LEVEL_LABEL = [['', 'Seguir o aparelho'], ['all', 'Todas as mensagens'], ['mentions', 'Só menções'], ['none', 'Nenhuma']];
const localOn = (key, fallback = null) => (localStorage.getItem(key) ?? (fallback ? localStorage.getItem(fallback) : null)) !== '0';
const setLocal = (key, v) => { try { localStorage.setItem(key, v ? '1' : '0'); } catch { /* armazenamento indisponível */ } };

function renderNotifications(root, show) {
  head(root, 'Notificações', 'Escolha o que merece um aviso: em cada aparelho, por tipo de mensagem e em cada servidor.');
  const box = h('div');
  put(root, box);
  const draw = () => {
    clear(box);
    const perm = notif.permission();
    const mode = notif.getMode();
    const n = { dms: true, friendRequests: true, ...S.me.settings?.notifications };
    const st = saveState();
    const status = !notif.supported
      ? row('Avisos do sistema', 'Este navegador não mostra notificações.', chip('Indisponível', 'warn'))
      : perm === 'granted'
        ? row('Avisos do sistema', notif.isDesktopApp
          ? 'Ativados. O Papo avisa na área de trabalho do Windows (ele continua na bandeja ao fechar a janela).'
          : notif.hasPush() ? 'Ativados neste aparelho, inclusive com o Papo fechado.' : 'Ativados enquanto o Papo estiver aberto.', chip('Ativados', 'ok'), { tid: 'notif-permission' })
        : perm === 'denied'
          ? row('Avisos do sistema', 'Bloqueados. Libere as notificações do Papo nas configurações do navegador ou do aparelho e volte aqui.', chip('Bloqueados', 'warn'), { tid: 'notif-permission' })
          : row('Avisos do sistema', 'Desligados neste aparelho.', btn('Ativar', async () => { try { await notif.enable(); } catch (e) { toastError(e); } draw(); }, 'primary', 'notif-enable'), { tid: 'notif-permission' });

    const servers = [...S.servers.values()];
    const serverRow = (s) => {
      const sel = h('select', { class: 'input small', attrs: { 'aria-label': `Notificações de ${s.name}`, 'data-testid': 'notif-server-' + s.id } },
        LEVEL_LABEL.map(([v, label]) => h('option', { value: v, text: label })));
      sel.value = S.notifyPrefs.get(s.id) || '';
      const rs = saveState();
      sel.addEventListener('change', async () => {
        const prev = S.notifyPrefs.get(s.id) || '';
        const level = sel.value || null;
        rs.saving();
        try {
          await PUT(`/api/servers/${s.id}/notifications`, { level });
          if (level) S.notifyPrefs.set(s.id, level); else S.notifyPrefs.delete(s.id);
          rs.ok();
        } catch (e) { sel.value = prev; rs.error('Não salvou'); toastError(e); }
      });
      return h('div', { class: 'set-row server-notif-row' },
        h('span', { class: 'srv-mini', attrs: { 'aria-hidden': 'true' } }, serverIcon(s, 32)),
        h('div', { class: 'set-row-text' }, h('span', { class: 'set-row-label', text: s.name }), rs.el),
        h('div', { class: 'set-row-control' }, sel));
    };

    put(box,
      group('Neste aparelho', { help: 'Valem só para este navegador ou aplicativo.' },
        status,
        h('div', { class: 'set-block' },
          h('span', { class: 'set-row-label', text: 'Quais mensagens avisar' }),
          choiceCards('notif', [
            ['all', 'Todas', 'Mensagens diretas e de todos os canais dos seus servidores.'],
            ['mentions', 'Diretas e menções', 'Mensagens diretas, @você e respostas a você.'],
            ['off', 'Nenhuma', 'Sem avisos do sistema neste aparelho.'],
          ], mode, async (v) => { await notif.setMode(v); draw(); }, { label: 'Quais mensagens avisar' })),
        notif.pushSupported && perm === 'granted' && mode !== 'off'
          ? row('Testar', 'Envia um aviso de teste para este aparelho.', btn('Enviar teste', async () => {
            try { await notif.syncPush(); await POST('/api/push/test'); toast('Teste enviado. Deve aparecer em instantes.'); } catch (e) { toastError(e); }
          }, 'secondary', 'notif-test'))
          : null,
        notif.isIos && !notif.isStandalone
          ? h('div', { class: 'info-box small' }, h('strong', { text: 'iPhone/iPad: ' }), 'para receber com o Papo fechado, toque em Compartilhar e escolha "Adicionar à Tela de Início". Abra o Papo por esse ícone e ative as notificações aqui.')
          : null),
      group('Tipos de aviso', { help: 'Valem em todos os seus aparelhos.', status: st.el },
        toggleRow('Mensagens diretas', 'Aviso e som quando alguém te manda uma mensagem direta.', n.dms, async (v, input) => {
          if (!(await saveSettings({ notifications: { dms: v ? null : false } }, st))) input.checked = !v;
        }, { testid: 'notif-dms' }),
        toggleRow('Pedidos de amizade', 'Aviso na tela quando alguém quer ser seu amigo. O pedido aparece na lista de qualquer jeito.', n.friendRequests, async (v, input) => {
          if (!(await saveSettings({ notifications: { friendRequests: v ? null : false } }, st))) input.checked = !v;
        }, { testid: 'notif-friends' })),
      group('Por servidor', { help: '"Seguir o aparelho" usa a escolha acima. As outras opções valem para o servidor em todos os seus aparelhos (exceto quando o aparelho está em "Nenhuma").', tid: 'notif-servers' },
        servers.length ? servers.map(serverRow) : emptyRow('Você ainda não participa de nenhum servidor.', 'Quando entrar em um, ele aparece aqui.')),
      group('Sons neste aparelho', {},
        toggleRow('Sons de mensagens', 'Quando chega mensagem direta, menção ou mensagem com o Papo em segundo plano.', localOn('papo.sounds'), (v) => setLocal('papo.sounds', v), { testid: 'sound-messages' }),
        toggleRow('Sons de voz', 'Entrar e sair de canais de voz e ligar ou desligar o microfone.', localOn('papo.voiceSounds', 'papo.sounds'), (v) => setLocal('papo.voiceSounds', v), { testid: 'sound-voice' }),
        toggleRow('Toque de chamada recebida', 'A janela da chamada aparece de qualquer jeito; isto liga ou desliga só o toque.', localOn('papo.ringtone'), (v) => setLocal('papo.ringtone', v), { testid: 'sound-ring' })),
      h('p', { class: 'set-note', text: 'Com o Papo aberto e em primeiro plano você vê as mensagens na tela, então o sistema só avisa quando você está em outra janela ou aplicativo. No status "Não perturbe" nenhum aviso ou som aparece. O texto dos avisos com o Papo fechado passa pelo serviço de push do seu navegador ou aparelho (Google, Apple ou Mozilla), com criptografia.' }),
      h('p', { class: 'set-note' }, 'Quer silenciar alguém por completo? ', h('button', { class: 'link', type: 'button', text: 'Veja bloqueios e privacidade', on: { click: () => show('privacidade') } }), '.'));
  };
  draw();
}

// ===================================================================== Voz e vídeo
/** Toca um som curto no dispositivo de saída escolhido (o mesmo que as chamadas usam). */
async function playTestTone(outputId) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const dest = ctx.createMediaStreamDestination();
  let t = ctx.currentTime + 0.05;
  for (const f of [523, 659, 784]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.3);
    t += 0.3;
  }
  const el = new Audio();
  el.srcObject = dest.stream;
  try {
    if (outputId && el.setSinkId) await el.setSinkId(outputId);
    await el.play();
  } finally {
    setTimeout(() => { el.pause(); el.srcObject = null; ctx.close().catch(() => {}); }, 1300);
  }
}

function renderVoice(root) {
  head(root, 'Voz e vídeo', 'Escolha os aparelhos e teste antes de entrar numa chamada.');
  const prefs = voice.prefs;
  const inSel = h('select', { class: 'input', attrs: { 'data-testid': 'voice-input' } });
  const outSel = h('select', { class: 'input', attrs: { 'data-testid': 'voice-output' } });
  const camSel = h('select', { class: 'input', attrs: { 'data-testid': 'voice-camera' } });
  const meter = h('div', { class: 'meter', attrs: { role: 'meter', 'aria-label': 'Nível do microfone', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' } }, h('div', { class: 'meter-fill' }));
  const camBox = h('div', { class: 'cam-preview' });
  const fill = async () => {
    const devs = await voice.listDevices();
    for (const [sel, kind, key] of [[inSel, 'audioinput', 'inputId'], [outSel, 'audiooutput', 'outputId'], [camSel, 'videoinput', 'cameraId']]) {
      const { items, defaultName } = voice.devicesOfKind(devs, kind);
      clear(sel);
      put(sel, h('option', { value: '', text: 'Padrão do sistema' + (defaultName ? ` (${defaultName})` : '') }));
      for (const d of items) put(sel, h('option', { value: d.id, text: d.name }));
      sel.value = items.some((d) => d.id === prefs[key]) ? prefs[key] : '';
    }
  };
  // Plugou/desplugou um fone ou microfone: a lista se atualiza sozinha enquanto a tela está aberta.
  const onDeviceChange = () => { if (inSel.isConnected) fill(); else navigator.mediaDevices?.removeEventListener('devicechange', onDeviceChange); };
  navigator.mediaDevices?.addEventListener('devicechange', onDeviceChange);
  inSel.addEventListener('change', () => voice.setPref('inputId', inSel.value));
  outSel.addEventListener('change', () => voice.setPref('outputId', outSel.value));
  camSel.addEventListener('change', () => voice.setPref('cameraId', camSel.value));
  const sinkSupported = 'setSinkId' in HTMLMediaElement.prototype;
  const field = (label, control, help) => h('label', { class: 'set-field' }, h('span', { class: 'set-row-label', text: label }), control, help ? h('span', { class: 'help', text: help }) : null);
  const micBtn = h('button', { class: 'btn primary small', type: 'button', text: 'Testar microfone', attrs: { 'aria-pressed': 'false', 'data-testid': 'mic-test' }, on: { click: async () => {
    if (micBtn.dataset.on) { voice.stopDeviceTest(); micBtn.textContent = 'Testar microfone'; micBtn.setAttribute('aria-pressed', 'false'); delete micBtn.dataset.on; meter.firstChild.style.setProperty('width', '0%'); return; }
    try {
      await voice.startMicTest((lvl) => { const pct = Math.round(lvl * 100); meter.firstChild.style.setProperty('width', pct + '%'); meter.setAttribute('aria-valuenow', String(pct)); });
      micBtn.textContent = 'Parar teste'; micBtn.setAttribute('aria-pressed', 'true'); micBtn.dataset.on = '1'; fill();
    } catch (err) { toastError(err); }
  } } });
  const screen = S.limits?.screen;
  put(root,
    group('Microfone', {},
      h('div', { class: 'set-block' },
        field('Dispositivo de entrada', inSel),
        h('div', { class: 'mic-test' }, micBtn, meter),
        h('p', { class: 'help', text: 'Fale normalmente: a barra deve se mover. O teste não é gravado nem enviado.' }))),
    group('Saída de áudio', {},
      h('div', { class: 'set-block' },
        field('Dispositivo de saída', outSel, sinkSupported ? null : 'Este navegador não permite escolher a saída: o som sai no padrão do sistema.'),
        h('div', { class: 'set-actions' }, btn('Tocar som de teste', async () => {
          try { await playTestTone(outSel.value); } catch (e) { toastError(new Error('Não foi possível tocar no dispositivo escolhido. ' + (e.message || ''))); }
        }, 'secondary', 'output-test')))),
    group('Processamento do microfone', { help: 'Aplicado na hora, inclusive durante uma chamada.' },
      toggleRow('Supressão de ruído', 'Reduz barulhos constantes, como ventilador e teclado.', prefs.noiseSuppression !== false, (v) => voice.setPref('noiseSuppression', v), { testid: 'voice-noise' }),
      toggleRow('Cancelamento de eco', 'Evita que os outros ouçam a própria voz saindo do seu alto-falante.', prefs.echoCancellation !== false, (v) => voice.setPref('echoCancellation', v), { testid: 'voice-echo' }),
      toggleRow('Controle automático de volume', 'Ajusta o volume do microfone sozinho para você ser ouvido por igual.', prefs.autoGainControl !== false, (v) => voice.setPref('autoGainControl', v), { testid: 'voice-agc' })),
    group('Câmera', {},
      h('div', { class: 'set-block' },
        field('Câmera usada', camSel),
        h('span', { class: 'set-row-label', text: 'Qualidade da câmera' }),
        choiceCards('camera', [
          ['hd', 'Alta (720p)', 'Mais nitidez. O padrão.'],
          ['sd', 'Econômica (360p)', 'Usa menos internet; boa para conexões lentas.'],
        ], prefs.camQuality === 'sd' ? 'sd' : 'hd', (q) => voice.setPref('camQuality', q), { label: 'Qualidade da câmera' }),
        h('div', { class: 'set-actions' }, btn('Testar câmera', async () => {
          try { const v = await voice.startCamTest(); put(clear(camBox), v); fill(); } catch (err) { toastError(err); }
        }, 'secondary', 'cam-test')),
        camBox)),
    screen ? group('Compartilhamento de tela', {},
      row('Qualidade máxima', `Até ${screen.height}p a ${screen.fps} quadros por segundo${S.limits.plus ? ' (Papo Plus).' : '. Com o Papo Plus: 1080p a 60 quadros por segundo.'}`, chip(`${screen.height}p · ${screen.fps} fps`, S.limits.plus ? 'info' : ''))) : null,
    h('div', { class: 'info-box' },
      h('strong', { text: 'Privacidade nas chamadas: ' }),
      'as chamadas são diretas entre os aparelhos (peer-to-peer). Por isso, os outros participantes podem ver o seu endereço IP. ',
      'O áudio e o vídeo usam a criptografia padrão do WebRTC no caminho, mas o Papo não oferece criptografia de ponta a ponta verificável.'));
  fill();
}

// ===================================================================== Aplicativo e sistema
// Preferências que ficam só neste aparelho e podem voltar ao padrão sem mexer na conta.
const LOCAL_PREFS = ['papo.sounds', 'papo.voiceSounds', 'papo.ringtone', 'papo.voice', 'papo.voice.volumes', 'papo.appearance.local', 'papo.collapsed', 'papo.members', 'papo.emoji.recent', 'papo.callDockHeight', 'papo.lastChannel'];

// Instalar o PAPO como app (PWA). O botão "Instalar" só aparece quando o navegador oferece a instalação de verdade;
// nos outros casos (iPhone, navegador sem o convite), o caminho é a página /instalar, com os passos do aparelho.
function installGroup() {
  if (notif.isDesktopApp || pwa.isStandalone()) return null;
  const help = h('span', { class: 'set-row-help' });
  const ctl = h('div', { class: 'set-row-control' });
  const paint = () => {
    if (pwa.canInstall()) {
      help.textContent = 'Ícone na tela inicial e janela própria, com a mesma conta. O navegador pede a confirmação.';
      ctl.replaceChildren(btn('Instalar', async () => {
        const r = await pwa.promptInstall();
        if (r === 'accepted') toast('Instalando o PAPO. O ícone aparece em instantes.', 'success');
        else if (r === 'unavailable') toast('O navegador não abriu a instalação agora. Veja outras formas em "Como instalar".');
      }, 'primary', 'pwa-install'));
    } else {
      help.textContent = pwa.isIos
        ? 'No Safari: toque em Compartilhar e depois em "Adicionar à Tela de Início".'
        : 'Veja como instalar no Android, no iPhone e no computador.';
      ctl.replaceChildren(h('a', { class: 'btn secondary small', href: '/instalar', attrs: { target: '_blank', rel: 'noopener', 'data-testid': 'pwa-howto' }, text: 'Como instalar' }));
    }
  };
  paint();
  const off = pwa.onInstallChange(() => { if (!ctl.isConnected) { off(); return; } paint(); });
  return group('Instalar o PAPO', { tid: 'pwa-group' },
    h('div', { class: 'set-row' }, h('div', { class: 'set-row-text' }, h('span', { class: 'set-row-label', text: 'App do PAPO neste aparelho' }), help), ctl));
}

// Página oficial de versões do app para Windows (a mesma de /instalar e da central de downloads do site).
const WINDOWS_RELEASES = 'https://github.com/Kaka957/papo/releases/latest';

function renderSystem(root, show) {
  head(root, 'Aplicativo e sistema', 'Informações deste aparelho e do Papo, e as preferências guardadas aqui.');
  const ua = navigator.userAgent;
  const desktopVersion = (ua.match(/papo-desktop\/([\d.]+)/i) || [])[1];
  const here = describeHere(ua);
  const perm = notif.permission();
  const download = h('span', { class: 'set-row-help', text: 'Procurando o instalador…' });
  const downloadCtl = h('div', { class: 'set-row-control' });
  if (!notif.isDesktopApp) {
    import('./auth.js').then(({ getDownload }) => getDownload()).then((d) => {
      if (!download.isConnected) return;
      if (!d) {
        // Servidor sem instalador próprio (o oficial publica no GitHub Releases, o mesmo canal da atualização automática)
        download.textContent = 'Detecta jogos e músicas automaticamente e fica na bandeja do sistema. Baixe pela página oficial de versões do PAPO.';
        put(downloadCtl, h('a', { class: 'btn secondary small', href: WINDOWS_RELEASES, target: '_blank', rel: 'noopener', text: 'Baixar para Windows', attrs: { 'data-testid': 'download-desktop-releases' } }));
        return;
      }
      download.textContent = `Versão ${d.version || 'mais recente'}: detecta jogos e músicas automaticamente e fica na bandeja do sistema.`;
      put(downloadCtl, h('a', { class: 'btn secondary small', href: '/downloads/' + encodeURIComponent(d.file), text: 'Baixar para Windows', attrs: { 'data-testid': 'download-desktop' } }));
    }).catch(() => { download.textContent = 'Não foi possível verificar agora.'; });
  }
  put(root,
    group('Este aparelho', {},
      row('Você está usando', notif.isDesktopApp
        ? `App do Papo para Windows${desktopVersion ? ` · versão ${desktopVersion}` : ''}`
        : `${here.client || 'Um navegador'}${here.platform ? ` no ${here.platform}` : ''}${pwa.isStandalone() ? ' · app instalado' : ''}`, null, { tid: 'system-client' }),
      row('Notificações', perm === 'granted' ? 'Permitidas neste aparelho.' : perm === 'denied' ? 'Bloqueadas nas configurações do navegador ou do aparelho.' : perm === 'unsupported' ? 'Não disponíveis neste navegador.' : 'Ainda não permitidas.',
        btn('Ajustar', () => show('notificacoes'))),
      row('Sessões', 'Este aparelho aparece em "Dispositivos e sessões" como "Este aparelho".', btn('Abrir', () => show('sessoes')))),
    installGroup(),
    notif.isDesktopApp ? null : group('App para Windows', {},
      h('div', { class: 'set-row' }, h('div', { class: 'set-row-text' }, h('span', { class: 'set-row-label', text: 'Papo para Windows' }), download), downloadCtl)),
    group('Dados deste aparelho', { help: 'Preferências guardadas só neste navegador ou aplicativo. Não afetam sua conta nem os seus outros aparelhos.' },
      h('div', { class: 'set-block' },
        h('ul', { class: 'plain-list' },
          h('li', { text: 'sons e toque de chamada;' }),
          h('li', { text: 'microfone, saída, câmera e o volume de cada pessoa nas chamadas;' }),
          h('li', { text: 'ajustes de aparência "só neste aparelho" (se você ligou essa opção);' }),
          h('li', { text: 'categorias recolhidas, lista de membros, emojis recentes e o último canal aberto.' })),
        h('p', { class: 'set-note', text: 'Também ficam aqui os rascunhos e as mensagens que ainda não foram enviadas. Restaurar não mexe neles; sair da conta apaga. Uma mensagem que fica mais de 2 dias sem ser enviada vira rascunho.' })),
      row('Restaurar preferências deste aparelho', 'Volta tudo isso ao padrão e recarrega o Papo. Sua conta, mensagens, notificações e configurações da conta não mudam.',
        btn('Restaurar', async () => {
          if (!(await confirmDialog({ title: 'Restaurar este aparelho?', message: 'Sons, aparelhos de voz e vídeo, volumes, aparência "só neste aparelho" e o estado das listas voltam ao padrão. O Papo vai recarregar.', confirmLabel: 'Restaurar e recarregar', danger: true }))) return;
          for (const k of LOCAL_PREFS) { try { localStorage.removeItem(k); } catch { /* ignora */ } }
          location.reload();
        }, 'danger-outline', 'reset-local'))),
    group('Sobre o Papo', {},
      row('Versão', 'Papo 2.0'),
      row('Documentos', h('span', { class: 'set-row-help' }, h('a', { href: '/termos', target: '_blank', rel: 'noopener', text: 'Termos de Uso' }), ' · ', h('a', { href: '/privacidade', target: '_blank', rel: 'noopener', text: 'Política de Privacidade' })))));
}
