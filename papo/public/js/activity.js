// Atividade atual (Rich Presence): o que você está fazendo agora — definida por você ou detectada pelo app do Windows.
//
// Privacidade (vale para ESTE aparelho; fica guardada nele):
//  - "Mostrar minha atividade" desligado: nada é enviado.
//  - Detecção automática: só existe no app do Windows (o navegador não vê outros programas). LIGADA por padrão em
//    instalações novas; quem já desligou continua desligado (a escolha salva neste aparelho é respeitada).
//  - A lista de programas abertos nunca sai do computador: só o nome do jogo/aplicativo reconhecido ou a música
//    (e, se "Mostrar imagens" estiver ligado, o ícone do programa ou a capa do álbum).
//  - Uma atividade definida por você tem prioridade sobre a detectada.
// O servidor não guarda nada no banco: a atividade some quando você fecha o app/aba que a enviou.
import { h, icon } from './dom.js';
import { S, emit, on, putUser } from './state.js';
import { PUT, PATCH, DELETE, getConnId } from './api.js';

export const native = window.papoNative?.activity || null; // existe só no app do Windows
export const ACTIVITY_TYPES = [
  ['playing', 'Jogando', 'gamepad'],
  ['listening', 'Ouvindo', 'music'],
  ['watching', 'Assistindo', 'tv'],
  ['streaming', 'Transmitindo', 'broadcast'],
  ['developing', 'Programando', 'code'],
  ['using', 'Usando', 'screen'],
  ['custom', 'Personalizada', 'sparkle'],
];
const TYPE = Object.fromEntries(ACTIVITY_TYPES.map(([k, label, ic]) => [k, { label, icon: ic }]));

// ------------------------------------------------------------------ preferências
// Valem em todos os aparelhos (ficam na conta): mostrar atividade, jogos, música, detalhes e jogos adicionados.
// Só deste aparelho: LIGAR a detecção automática ('auto') — ligar num computador não liga em outro.
const PREFS_KEY = 'papo.activity.prefs';
const SYNCED = ['share', 'games', 'music', 'musicDetails', 'musicOthers', 'apps', 'images', 'customGames'];
const MANUAL_KEY = 'papo.activity.manual';
export const DEFAULT_PREFS = { share: true, auto: true, games: true, music: true, musicDetails: true, musicOthers: false, apps: true, images: true, customGames: [] };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
export function getPrefs() {
  const local = read(PREFS_KEY, {});
  const account = S.me?.settings?.activity || {};
  return { ...DEFAULT_PREFS, ...local, ...account, auto: local.auto ?? DEFAULT_PREFS.auto };
}
export function setPrefs(patch) {
  const local = read(PREFS_KEY, {});
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...local, ...patch })); } catch { /* armazenamento indisponível */ }
  const synced = Object.fromEntries(Object.entries(patch).filter(([k]) => SYNCED.includes(k)));
  if (Object.keys(synced).length && S.me) {
    S.me = { ...S.me, settings: { ...S.me.settings, activity: { ...S.me.settings?.activity, ...synced } } };
    PATCH('/api/me', { settings: { activity: synced } }).catch((e) => console.warn('[atividade]', e.message));
  }
  configureNative();
  sync();
  emit('activity-local');
  return getPrefs();
}
/** Outro aparelho mudou a privacidade da atividade: aplica aqui também. */
export function onAccountSettings() {
  configureNative();
  sync();
  emit('activity-local');
}
export const getManual = () => read(MANUAL_KEY, null);
export function setManual(activity) {
  if (activity) localStorage.setItem(MANUAL_KEY, JSON.stringify(activity));
  else localStorage.removeItem(MANUAL_KEY);
  sync();
  emit('activity-local');
}

// ------------------------------------------------------------------ detecção (app do Windows)
let detected = { supported: !!native, enabled: false, game: null, music: null, app: null, error: null };
export const detectedState = () => detected;

function configureNative() {
  if (!native) return;
  const p = getPrefs();
  native.configure({ enabled: p.auto, games: p.games, music: p.music, musicOthers: p.musicOthers, apps: p.apps, images: p.images, customGames: p.customGames })
    .then((s) => { detected = s; sync(); emit('activity-local'); })
    .catch(() => {});
}

/**
 * Atividade detectada, já com as escolhas de privacidade aplicadas (ou null). Prioridade: jogo > música > aplicativo.
 * Só entra o que o app do Windows realmente detectou: nada de posição de música inventada (sem tempo, sem barra) e
 * nada de "usando" um programa que não está aberto.
 */
export function detectedActivity(p = getPrefs()) {
  if (!p.auto || !detected.enabled) return null;
  const img = (x) => (p.images && typeof x === 'string' && x.startsWith('data:image/') ? x : null);
  if (p.games && detected.game) return { type: 'playing', name: detected.game.name, startedAt: detected.game.startedAt, image: img(detected.game.icon), source: 'auto' };
  if (p.music && detected.music) {
    const m = detected.music;
    if (!p.musicDetails) return { type: 'listening', name: 'Música', app: m.app, source: 'auto' };
    return {
      type: 'listening', name: m.name, details: m.artist ? 'de ' + m.artist : null, state: m.album ? 'em ' + m.album : null,
      app: m.app, startedAt: m.startedAt, endsAt: m.endsAt, image: img(m.cover), source: 'auto',
    };
  }
  if (p.apps && detected.app) {
    const a = detected.app;
    return { type: a.type === 'developing' ? 'developing' : 'using', name: a.name, startedAt: a.startedAt, image: img(a.icon), source: 'auto' };
  }
  return null;
}

/** O que este aparelho deve mostrar agora. */
export function effectiveActivity() {
  const p = getPrefs();
  if (!p.share) return null;
  return getManual() || detectedActivity(p);
}

// ------------------------------------------------------------------ envio ao servidor
// Texto da última atividade enviada por ESTA conexão. undefined = conexão nova (o servidor não tem nada dela).
let lastSent;
let syncTimer = null;
export function sync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(doSync, 400);
}
async function doSync() {
  if (!S.me || !getConnId()) return; // ainda sem conexão em tempo real: envia ao conectar
  const a = effectiveActivity();
  const key = JSON.stringify(a);
  if (key === lastSent) return;
  if (!a && lastSent === undefined) { lastSent = key; return; } // nada a apagar numa conexão nova
  const prev = lastSent;
  lastSent = key;
  try {
    if (a) await PUT('/api/me/activity', clean(a));
    else await DELETE('/api/me/activity');
  } catch (e) {
    lastSent = prev; // tenta de novo na próxima mudança/reconexão
    if (e.status !== 409) console.warn('[atividade]', e.message);
  }
}
const clean = (a) => Object.fromEntries(Object.entries(a).filter(([, v]) => v != null && v !== ''));

/** Para tudo em todos os aparelhos, já (e desliga o compartilhamento neste). */
export async function stopEverywhere() {
  setPrefs({ share: false });
  lastSent = 'null';
  await DELETE('/api/me/activity?all=1');
}

// ------------------------------------------------------------------ eventos em tempo real
/** Evento "activity" do servidor: a atividade de alguém (ou a sua, vinda de outro aparelho) mudou. */
export function onActivityEvent({ userId, activity }) {
  if (userId === S.me?.id) { S.me = { ...S.me, activity }; putUser(S.me); emit('me'); }
  else { const u = S.users.get(userId); if (u) u.activity = activity; }
  emit('people');
}

export function initActivity() {
  // Preferências que antes ficavam só neste aparelho: leva para a conta uma única vez (se a conta ainda não tiver).
  const local = read(PREFS_KEY, {});
  const toUpload = Object.fromEntries(SYNCED.filter((k) => k in local && JSON.stringify(local[k]) !== JSON.stringify(DEFAULT_PREFS[k])).map((k) => [k, local[k]]));
  if (S.me && !S.me.settings?.activity && Object.keys(toUpload).length) setPrefs(toUpload);
  // Conectou (ou reconectou): a atividade desta conexão precisa ser enviada de novo.
  on('rt-connected', () => { lastSent = undefined; sync(); });
  if (native) {
    native.onChange((s) => { detected = s; sync(); emit('activity-local'); });
    native.state().then((s) => { detected = s; }).catch(() => {}).finally(() => configureNative());
  }
  sync();
}

// ------------------------------------------------------------------ desenho
export const typeLabel = (t) => TYPE[t]?.label || '';
export const typeIcon = (t) => TYPE[t]?.icon || 'sparkle';

/** Texto curto: "Jogando Xadrez", "Ouvindo Aquarela", ou só o nome (personalizada). */
export function activityText(a) {
  if (!a) return '';
  const label = a.type === 'custom' ? '' : typeLabel(a.type) + ' ';
  if (a.type === 'listening' && a.name === 'Música' && a.app) return `Ouvindo música no ${a.app}`;
  if (a.type === 'developing' && a.source === 'auto') return `Programando no ${a.name}`;
  return label + a.name;
}

/** Linha compacta para listas (membros, conversas, amigos). */
export function activityLine(a, cls = '') {
  if (!a) return null;
  return h('span', { class: ['activity-line', cls], attrs: { title: activityText(a) } },
    icon(typeIcon(a.type), 13), h('span', { class: 'ellipsis', text: activityText(a) }));
}

const two = (n) => String(n).padStart(2, '0');
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  return hh ? `${hh}:${two(mm)}:${two(s % 60)}` : `${mm}:${two(s % 60)}`;
}

/** Endereço de imagem aceito no cartão: só do próprio servidor do Papo (capa do catálogo / imagem da atividade) ou data URL local. */
const safeImg = (u) => (typeof u === 'string' && (/^\/api\/(art\/steam\/\d{1,9}|activity-art\/[a-f0-9]{32})$/.test(u) || /^data:image\/(png|jpeg|webp);base64,/.test(u)) ? u : null);

/**
 * Imagem grande do cartão: capa oficial do jogo (catálogo) > imagem enviada (ícone do programa / capa do álbum) >
 * ícone do tipo de atividade. Se a imagem não carregar, volta para o ícone (nunca fica um quadro quebrado).
 */
function artEl(a, compact) {
  const fallback = () => icon(typeIcon(a.type), compact ? 20 : 26);
  const src = safeImg(a.art) || safeImg(a.image);
  const box = h('div', { class: ['ac-art', src && 'has-img', src && src === safeImg(a.art) && 'cover'] });
  if (!src) { box.append(fallback()); return box; }
  const img = h('img', { src, alt: '', draggable: false, loading: 'lazy', attrs: { 'data-testid': 'activity-art' } });
  img.addEventListener('error', () => {
    // capa indisponível: tenta a imagem enviada; depois o ícone
    const next = src === safeImg(a.art) ? safeImg(a.image) : null;
    if (next) { img.src = next; box.classList.remove('cover'); return; }
    box.classList.remove('has-img', 'cover');
    img.replaceWith(fallback());
  }, { once: false });
  box.append(img);
  if (src === safeImg(a.art) || a.type === 'listening') box.append(h('span', { class: 'ac-badge' }, icon(typeIcon(a.type), 12)));
  return box;
}

/** Cartão completo (perfil, "Acontecendo agora"): imagem, tipo, nome, detalhes, tempo ao vivo ou barra da música. */
export function activityCard(a, { compact = false } = {}) {
  if (!a) return null;
  const head = a.type === 'custom' ? 'Atividade' : typeLabel(a.type) + (a.app && a.type !== 'playing' ? ` no ${a.app}` : '');
  const card = h('div', { class: ['activity-card', a.type, compact && 'compact'] },
    h('div', { class: 'ac-head', text: head }),
    h('div', { class: 'ac-row' },
      artEl(a, compact),
      h('div', { class: 'ac-text' },
        h('div', { class: 'ac-name', text: a.name }),
        a.details ? h('div', { class: 'ac-sub', text: a.details }) : null,
        a.state ? h('div', { class: 'ac-sub', text: a.state }) : null,
        a.startedAt && !(a.endsAt && a.type === 'listening') ? h('div', { class: 'ac-sub ac-time', dataset: { since: a.startedAt } }, '') : null)));
  if (a.type === 'listening' && a.startedAt && a.endsAt) {
    card.append(h('div', { class: 'ac-progress', dataset: { from: a.startedAt, to: a.endsAt } },
      h('span', { class: 'ac-cur' }), h('div', { class: 'ac-bar' }, h('i')), h('span', { class: 'ac-total', text: fmtClock(a.endsAt - a.startedAt) })));
  }
  tickOne(card);
  return card;
}

// Atualiza os tempos ("12:34 decorridos") e as barras de música que estiverem na tela. Confere 4x por segundo (cada
// atividade começou num instante diferente; com 1x por segundo o relógio podia ficar quase 1 s atrasado) e só mexe na
// página quando o texto muda.
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
function tickOne(root) {
  const now = Date.now();
  for (const el of root.querySelectorAll('[data-since]')) setText(el, fmtClock(now - Number(el.dataset.since)) + ' decorrido(s)');
  for (const el of root.querySelectorAll('[data-from]')) {
    const from = Number(el.dataset.from);
    const to = Number(el.dataset.to);
    const cur = Math.min(Math.max(now - from, 0), to - from);
    const label = el.querySelector('.ac-cur');
    if (label.textContent === fmtClock(cur)) continue;
    label.textContent = fmtClock(cur);
    el.querySelector('.ac-bar i').style.setProperty('width', ((cur / (to - from)) * 100).toFixed(1) + '%');
  }
}
setInterval(() => { if (document.querySelector('[data-since], [data-from]')) tickOne(document); }, 250);
