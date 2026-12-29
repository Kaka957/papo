// Painel do usuário (abre pelo seu avatar, no pé da doca): avatar com moldura, nome, identificação, etiqueta de status,
// atividade, status, áudio e atalhos para o perfil e as configurações. Tudo aqui usa funções que já existem no Papo.
import { h, icon, clear } from './dom.js';
import { S, PRESENCE_LABEL, on } from './state.js';
import { PATCH } from './api.js';
import { avatarEl, popout, toast, toastError, plusBadge, promptDialog, profileBanner } from './ui.js';
import { activityCard, getManual, setManual } from './activity.js';
import * as voice from './voice.js';

const PRESENCES = [
  ['online', 'Online', 'Todos veem que você está disponível.'],
  ['idle', 'Ausente', 'Aparece como ausente.'],
  ['dnd', 'Não perturbe', 'Você não receberá notificações na área de trabalho.'],
  ['invisible', 'Invisível', 'Você aparecerá offline, mas terá acesso a tudo.'],
];

/** Estado de presença que os outros veem (invisível = offline). */
export const presenceOf = (u) => (u?.id === S.me?.id
  ? (S.me.presenceSetting === 'invisible' ? 'offline' : S.me.presenceSetting || 'online')
  : (u?.presence || 'offline'));

/**
 * Etiqueta de status (Etapa 12; antes, um balão de pensamento sobre o avatar): o status personalizado (ou, no seu
 * próprio painel, o seu estado) numa etiqueta ao lado do nome, com o sinal de presença. onClick = editável (botão).
 */
export function statusBubble(u, { onClick = null, own = false } = {}) {
  const custom = (u.customStatus || '').trim();
  if (!custom && !own) return null;
  const presence = presenceOf(u);
  const shownState = u.id === S.me?.id && S.me.presenceSetting === 'invisible' ? 'invisible' : presence;
  const text = custom || (PRESENCE_LABEL[shownState] || 'Online');
  const el = h(onClick ? 'button' : 'div', {
    class: ['status-bubble', 'st-' + shownState, !custom && 'empty'],
    type: onClick ? 'button' : null,
    attrs: { 'data-testid': 'status-bubble', 'aria-label': (custom ? 'Status: ' : 'Estado: ') + text + (onClick ? ' — clique para mudar' : ''), 'data-tip': onClick ? (custom ? 'Editar status personalizado' : 'Definir um status personalizado') : (custom.length > 36 ? custom : null) },
    on: onClick ? { click: onClick } : null,
  },
  h('span', { class: 'sb-body' }, h('span', { class: 'sb-dot', attrs: { 'aria-hidden': 'true' } }), h('span', { class: 'sb-text', text })));
  return el;
}

// ------------------------------------------------------------------ painel
let current = null; // { close, el, off: [] }

export async function editCustomStatus() {
  const v = await promptDialog({ title: 'Definir status personalizado', label: 'O que está rolando?', value: S.me.customStatus, maxLength: 128, help: 'Aparece ao lado do seu nome, para todos.' });
  if (v == null) return;
  try { const { user } = await PATCH('/api/me', { customStatus: v }); (await import('./profile.js')).setMe(user); } catch (e) { toastError(e); }
}

async function setPresence(presence) {
  try { const { user } = await PATCH('/api/me', { presence }); (await import('./profile.js')).setMe(user); } catch (e) { toastError(e); }
}

const settings = (tab) => { current?.close(); import('./profile.js').then((p) => p.openUserSettings(tab)); };

/** Linha do painel. extra = botão pequeno ao lado (ex.: limpar), separado do botão principal. */
function row(iconName, label, sub, { onClick, testid, right = null, pressed, extra = null } = {}) {
  const main = h('button', {
    class: 'up-row', type: 'button',
    attrs: { 'data-testid': testid || null, 'aria-pressed': pressed == null ? null : String(pressed) },
    on: { click: onClick },
  }, h('span', { class: 'up-row-icon' }, icon(iconName, 18)),
  h('span', { class: 'up-row-text' }, h('span', { class: 'up-row-label', text: label }), sub ? h('span', { class: 'up-row-sub', text: sub }) : null),
  right);
  return extra ? h('div', { class: 'up-row-wrap' }, main, extra) : main;
}
const mini = (label, testid, fn) => h('button', { class: 'up-mini', type: 'button', attrs: { 'aria-label': label, 'data-tip': label, 'data-testid': testid || null }, on: { click: fn } }, icon('x', 14));
const sw = (on) => h('span', { class: ['up-switch', on && 'on'], attrs: { 'aria-hidden': 'true' } }, h('i'));

function paint(body) {
  const me = S.me;
  const prefs = voice.prefs;
  const presence = me.presenceSetting || 'online';
  const manual = getManual();
  clear(body);
  // Mesmo banner do perfil (imagem ou a "aura" da cor do perfil), na altura do painel.
  const banner = profileBanner(me, { size: 'panel', cls: 'up-banner' });
  // (append nativo do DOM escreveria "null" como texto: os opcionais são filtrados)
  body.append(...[
    banner,
    // Cabeçalho de "cartão de visita": avatar à esquerda e, ao lado, nome, @usuário, ID e a etiqueta de status.
    h('div', { class: 'up-head' },
      avatarEl(me, 72, { presence: true, cls: 'up-avatar', still: false }),
      h('div', { class: 'up-id' },
        h('div', { class: 'up-name', style: { color: me.plus && me.nameColor ? me.nameColor : null } }, h('span', { class: 'ellipsis', text: me.displayName }), me.plus ? plusBadge(true) : null),
        h('div', { class: 'up-user' },
          h('span', { text: '@' + me.username }),
          h('button', {
            class: 'up-chip', type: 'button', attrs: { 'data-tip': 'Copiar o ID da conta', 'data-testid': 'copy-id' },
            on: { click: () => navigator.clipboard?.writeText(String(me.id)).then(() => toast('ID copiado.'), () => toast('ID da conta: ' + me.id)) },
          }, 'ID ', h('strong', { text: String(me.id) }))),
        statusBubble(me, { own: true, onClick: () => editCustomStatus() }))),
    me.activity ? h('div', { class: 'up-activity' }, activityCard(me.activity, { compact: true })) : null,

    h('div', { class: 'up-section' },
      h('div', { class: 'up-title', text: 'Status' }),
      h('div', { class: 'up-presence', attrs: { role: 'radiogroup', 'aria-label': 'Status' } },
        PRESENCES.map(([key, label, desc]) => h('button', {
          class: ['up-pres', presence === key && 'current'], type: 'button',
          attrs: { role: 'radio', 'aria-checked': String(presence === key), 'data-testid': 'presence-' + key, 'data-tip': desc },
          on: { click: () => { current?.close(); if (presence !== key) setPresence(key); } }, // como o menu antigo: escolheu, fecha
        }, h('span', { class: ['presence', 'static', key === 'invisible' ? 'offline' : key] }), h('span', { text: label })))),
      row('smile', me.customStatus ? 'Status personalizado' : 'Definir status personalizado', me.customStatus || 'Aparece ao lado do seu nome', {
        onClick: () => editCustomStatus(), testid: 'set-custom-status',
        extra: me.customStatus ? mini('Limpar status', 'clear-custom-status', async () => {
          try { const { user } = await PATCH('/api/me', { customStatus: '' }); (await import('./profile.js')).setMe(user); } catch (err) { toastError(err); }
        }) : null,
      }),
      row('gamepad', manual ? 'Editar atividade' : 'Definir atividade', manual ? manual.name : 'Jogando, ouvindo, assistindo…', {
        onClick: () => { current?.close(); import('./profile.js').then((p) => p.openActivityDialog()); }, testid: 'set-activity',
        extra: manual ? mini('Limpar atividade', 'clear-activity', () => { setManual(null); toast('Atividade removida.'); paint(body); }) : null,
      })),

    h('div', { class: 'up-section' },
      h('div', { class: 'up-title', text: 'Áudio' }),
      row(prefs.muted ? 'micOff' : 'mic', 'Microfone', prefs.muted ? 'Silenciado' : 'Ativado', { onClick: () => voice.toggleMute(), testid: 'up-mic', pressed: !prefs.muted, right: sw(!prefs.muted) }),
      row(prefs.deafened ? 'headphonesOff' : 'headphones', 'Áudio', prefs.deafened ? 'Ensurdecido — você não ouve ninguém' : 'Ativado', { onClick: () => voice.toggleDeafen(), testid: 'up-deafen', pressed: !prefs.deafened, right: sw(!prefs.deafened) }),
      row('speaker', 'Dispositivos de áudio', 'Entrada, saída e supressão de ruído', {
        testid: 'up-devices',
        onClick: (e) => { const r = e.currentTarget.getBoundingClientRect(); current?.close(); voice.openAudioMenu(r.right + 8, r.top).catch(toastError); },
        right: icon('chevronRight', 16),
      }),
      row('gear', 'Voz e vídeo', 'Volume, câmera, teste de microfone', { onClick: () => settings('voz'), right: icon('chevronRight', 16) })),

    h('div', { class: 'up-foot' },
      h('button', { class: 'btn primary small', type: 'button', attrs: { 'data-testid': 'up-edit-profile' }, on: { click: () => settings('perfil') } }, icon('edit', 16), ' Editar perfil'),
      h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'up-settings' }, on: { click: () => settings() } }, icon('gear', 16), ' Configurações')),
  ].filter(Boolean));
}

/** Abre (ou fecha, se já estiver aberto) o painel, ao lado do pé da doca (avatar e controles de áudio). */
export function openUserPanel(anchor) {
  if (current?.el.isConnected && !current.el.classList.contains('leaving')) { current.close(); return; }
  const body = h('div', { class: 'up-panel', attrs: { 'data-testid': 'user-panel', 'aria-label': 'Seu perfil' } });
  paint(body);
  const p = popout(anchor, body, { placement: 'right', cls: 'up-pop', animateOut: true });
  const offs = [];
  const me = { close: () => { offs.forEach((f) => f()); p.close(); if (current === me) current = null; }, el: p.el };
  current = me;
  // Enquanto aberto, acompanha mudanças (status, microfone, atividade) sem fechar.
  const repaint = () => { if (body.isConnected && !p.el.classList.contains('leaving')) paint(body); else offs.forEach((f) => f()); };
  offs.push(on('me', repaint), on('voice', repaint), on('activity', repaint));
  // Fechou por fora (clique fora, Esc): solta os ouvintes.
  new MutationObserver((_, obs) => { if (!p.el.isConnected) { offs.forEach((f) => f()); obs.disconnect(); if (current === me) current = null; } }).observe(document.body, { childList: true });
}
