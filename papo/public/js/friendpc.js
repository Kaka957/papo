// Friend-PC (Etapa 10): interação visual sobre a tela que um amigo compartilha na chamada.
//
// - Ponteiro de cada pessoa, desenho temporário, destaque de uma área e um "sinal" para apontar algo.
// - É só uma CAMADA DESENHADA POR CIMA DO VÍDEO, em cada aparelho. Nada chega ao computador de quem compartilha:
//   nenhum clique, tecla, comando ou arquivo. Nada é gravado, e as marcações somem sozinhas em segundos.
// - Viaja direto entre os participantes, pelos canais de dados da própria chamada (WebRTC), sem passar pelo
//   servidor. O servidor guarda quem está compartilhando, se a interação está ligada e quem foi bloqueado.
//   Cada aparelho confere essas regras antes de mostrar qualquer coisa recebida, e quem sai da chamada perde a
//   conexão na hora.
// - As coordenadas são normalizadas (de 0 a 1) sobre a imagem compartilhada: a marca aparece no mesmo ponto da
//   imagem em qualquer tamanho ou formato de tela.
//
// Protocolo (v: 1), mensagens JSON. "s" é o dono da tela marcada:
//   p  ponteiro { x, y, n } ou { off: 1, n }  (n cresce a cada envio; o canal rápido pode entregar fora de ordem)
//   d  traço    { id, pts: [x, y, x, y, …] }  (o mesmo id continua o traço)
//   r  destaque { id, x, y, w, h }
//   a  sinal    { x, y }
//   c  limpar   { all?: true }  (sem all: as marcações de quem mandou; com all: só o dono da tela)
//   w  estou vendo a sua tela { on }  (só para o dono; ele pausa o vídeo para quem não está olhando)
//   q  pedido para interagir  (só para o dono; no máximo um a cada 10 s)
import { h, icon, iconBtn } from './dom.js';
import { S, nameOf } from './state.js';
import { toast, contextMenu } from './ui.js';

export const PROTOCOL = 1;
export const LIMITS = Object.freeze({
  maxMessageBytes: 8192,    // maior mensagem aceita
  ratePerSecond: 90,        // mensagens por segundo de cada pessoa (média)…
  burst: 180,               // …com folga para rajadas curtas
  maxStrokePoints: 1500,    // pontos num traço
  maxPointsPerMessage: 120, // pontos numa mensagem
  maxMarksPerUser: 40,      // marcações de uma pessoa numa tela (as mais antigas saem)
  pointerHz: 30,            // ponteiro: no máximo 30 envios por segundo…
  pointerMinMove: 0.002,    // …e só quando mexeu de verdade (0,2% da imagem)
  strokeFlushMs: 50,        // o traço vai em lotes a cada 50 ms
  markTtl: 8000,            // desenho e destaque somem 8 s depois do último ponto…
  markFade: 1500,           // …esmaecendo no último 1,5 s
  pingTtl: 2500,            // o sinal dura 2,5 s
  pointerIdle: 5000,        // ponteiro parado some depois de 5 s
  requestEveryMs: 10000,    // pedido para interagir: no máximo um a cada 10 s
});
const TOOLS = ['pointer', 'draw', 'rect', 'ping'];
const COLORS = 6; // uma cor por pessoa (a sala tem no máximo 6)

let hooks = null;
/** voice.js entrega aqui o que a camada precisa da chamada (sem importação circular). */
export function attach(x) { hooks = x; }

const screens = new Map();     // dono da tela -> { marks: Map<autor, marca[]>, pointers: Map<autor, {x, y, at}> }
const layers = new Map();      // dono da tela -> camada (canvas + ferramentas), reaproveitada entre redesenhos do palco
const buckets = new Map();     // autor -> { tokens, at } (limite de mensagens)
const pointerSeq = new Map();  // autor -> último n de ponteiro aceito
const requestsAt = new Map();  // quem pediu para interagir comigo -> quando
const hiddenMarks = new Set(); // telas em que ESTA pessoa escondeu as marcações (só aqui)
const watchSent = new Map();   // dono da tela -> último "estou vendo" enviado
let visibleScreens = new Set();
let tool = null;   // { sharer, kind }
let stroke = null; // traço em andamento: { sharer, mark, pending, timer }
let draft = null;  // destaque sendo arrastado: { sharer, x0, y0, x1, y1 }
const ptr = { sharer: null, last: null, next: null, sentAt: 0, timer: 0, shown: false, seq: 0 };
let seq = 0;
let lastRequestSent = 0;
let lastMarkNotice = 0;
const stats = { sent: 0, sentPointer: 0, delivered: 0, received: 0, accepted: 0, dropped: {} };

const now = () => Date.now();
const me = () => S.me?.id;
const inUnit = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const round4 = (n) => Math.round(n * 10000) / 10000;
const validId = (id) => Number.isSafeInteger(id) && id > 0 && id < 2147483648;
const nextId = () => { seq = (seq % 2147483646) + 1; return seq; };
function drop(reason) { stats.dropped[reason] = (stats.dropped[reason] || 0) + 1; return false; }
function ok() { stats.accepted++; return true; }

function screenOf(sharer) {
  let sc = screens.get(sharer);
  if (!sc) { sc = { marks: new Map(), pointers: new Map() }; screens.set(sharer, sc); }
  return sc;
}
function marksOf(sharer, author) {
  const sc = screenOf(sharer);
  let list = sc.marks.get(author);
  if (!list) { list = []; sc.marks.set(author, list); }
  return list;
}
function pushMark(list, mk) {
  list.push(mk);
  while (list.length > LIMITS.maxMarksPerUser) list.shift();
}

// ===================================================================== regras
/** Regras da tela de `sharer`, como o servidor informou (ou as desta página, se a tela for minha). */
function shareState(sharer) {
  if (!hooks) return null;
  if (sharer === me()) {
    const m = hooks.mySharing();
    return m ? { interact: !!m.interact, blocked: m.blocked } : null;
  }
  const st = hooks.room()?.get(sharer);
  return st?.screen ? { interact: !!st.screenInteract, blocked: new Set(st.screenBlocked || []) } : null;
}
/** `uid` pode marcar a tela de `sharer` agora? Precisa estar na chamada, a interação ligada e ele não bloqueado. */
export function canInteract(uid, sharer) {
  const sh = shareState(sharer);
  if (!sh || !sh.interact) return false;
  if (uid !== sharer && sh.blocked.has(uid)) return false;
  if (uid !== me() && !hooks.room()?.has(uid)) return false;
  return true;
}

// ===================================================================== recebendo
function take(from) {
  const t = now();
  const b = buckets.get(from) || { tokens: LIMITS.burst, at: t };
  b.tokens = Math.min(LIMITS.burst, b.tokens + ((t - b.at) / 1000) * LIMITS.ratePerSecond);
  b.at = t;
  buckets.set(from, b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

/** Mensagem que chegou pelo canal de dados da conexão com `from` (quem mandou é a pessoa daquela conexão). */
export function receive(from, raw) {
  stats.received++;
  if (typeof raw !== 'string' || raw.length > LIMITS.maxMessageBytes) return drop('tamanho');
  if (!take(from)) return drop('excesso');
  let m;
  try { m = JSON.parse(raw); } catch { return drop('formato'); }
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.v !== PROTOCOL || typeof m.t !== 'string' || !Number.isSafeInteger(m.s)) return drop('formato');
  if (from === me() || !hooks?.room()?.has(from)) return drop('fora-da-chamada');
  const sharer = m.s;
  if (m.t === 'w') {
    if (sharer !== me() || typeof m.on !== 'boolean') return drop('formato');
    hooks.onWatch?.(from, m.on);
    return ok();
  }
  if (m.t === 'q') return gotRequest(from, sharer);
  if (!canInteract(from, sharer)) return drop('sem-permissao');
  switch (m.t) {
    case 'p': return gotPointer(from, sharer, m);
    case 'd': return gotStroke(from, sharer, m);
    case 'r': return gotRect(from, sharer, m);
    case 'a': return gotPing(from, sharer, m);
    case 'c': return gotClear(from, sharer, m);
    default: return drop('formato');
  }
}

function gotPointer(from, sharer, m) {
  if (!Number.isSafeInteger(m.n) || m.n <= 0) return drop('formato');
  if (m.n <= (pointerSeq.get(from) || 0)) return drop('antiga');
  const off = m.off === 1 || m.off === true;
  if (!off && (!inUnit(m.x) || !inUnit(m.y))) return drop('formato');
  pointerSeq.set(from, m.n);
  const sc = screenOf(sharer);
  if (off) sc.pointers.delete(from);
  else sc.pointers.set(from, { x: m.x, y: m.y, at: now() });
  kick();
  return ok();
}

function validPoints(pts) {
  if (!Array.isArray(pts) || !pts.length || pts.length % 2 || pts.length > LIMITS.maxPointsPerMessage * 2) return false;
  for (const n of pts) if (!inUnit(n)) return false;
  return true;
}
function gotStroke(from, sharer, m) {
  if (!validId(m.id) || !validPoints(m.pts)) return drop('formato');
  const list = marksOf(sharer, from);
  let mk = list.find((x) => x.type === 'd' && x.id === m.id);
  if (!mk) { mk = { type: 'd', id: m.id, pts: [], at: now() }; pushMark(list, mk); }
  const room = LIMITS.maxStrokePoints * 2 - mk.pts.length;
  if (room <= 0) return drop('traco-longo');
  for (const n of m.pts.slice(0, room)) mk.pts.push(n);
  mk.at = now();
  noticeForMe(from, sharer);
  kick();
  return ok();
}
function gotRect(from, sharer, m) {
  const { x, y, w } = m;
  const hh = m.h;
  if (!validId(m.id) || ![x, y, w, hh].every(inUnit) || w <= 0 || hh <= 0 || x + w > 1.0001 || y + hh > 1.0001) return drop('formato');
  const list = marksOf(sharer, from);
  if (list.some((k) => k.type === 'r' && k.id === m.id)) return drop('repetida');
  pushMark(list, { type: 'r', id: m.id, x, y, w, h: hh, at: now() });
  noticeForMe(from, sharer);
  kick();
  return ok();
}
function gotPing(from, sharer, m) {
  if (!inUnit(m.x) || !inUnit(m.y)) return drop('formato');
  pushMark(marksOf(sharer, from), { type: 'a', x: m.x, y: m.y, at: now() });
  noticeForMe(from, sharer);
  kick();
  return ok();
}
function gotClear(from, sharer, m) {
  if (m.all === true) {
    if (from !== sharer) return drop('sem-permissao'); // só o dono limpa as marcações de todos
    clearScreenLocal(sharer);
  } else {
    clearAuthor(sharer, from);
  }
  kick();
  return ok();
}
function gotRequest(from, sharer) {
  if (sharer !== me() || !hooks.mySharing()) return drop('formato');
  if (canInteract(from, sharer)) return ok(); // já pode
  if (now() - (requestsAt.get(from) || 0) < LIMITS.requestEveryMs) return drop('excesso');
  requestsAt.set(from, now());
  hooks.onRequest?.(from);
  return ok();
}
/** Quem compartilha a tela inteira vê as marcações na prévia, que começa escondida: avisa que alguém marcou. */
function noticeForMe(from, sharer) {
  if (sharer !== me() || !hooks.previewHidden?.() || now() - lastMarkNotice < 15000) return;
  lastMarkNotice = now();
  toast(`${nameOf(from)} marcou algo na sua tela. Mostre a prévia para ver.`, 'info', 6000);
}

// ===================================================================== enviando
/** Manda para todos da chamada (ou só para `to`). Devolve para quantas pessoas foi. */
function send(msg, opts = {}) {
  if (!hooks) return 0;
  stats.sent++;
  const n = hooks.send(JSON.stringify({ v: PROTOCOL, ...msg }), opts) || 0;
  stats.delivered += n;
  return n;
}

function sendPointer(sharer, p) {
  ptr.sharer = sharer;
  ptr.next = p;
  if (ptr.last && Math.hypot(p.x - ptr.last.x, p.y - ptr.last.y) < LIMITS.pointerMinMove) return;
  const wait = 1000 / LIMITS.pointerHz - (performance.now() - ptr.sentAt);
  if (wait <= 0) flushPointer();
  else if (!ptr.timer) ptr.timer = setTimeout(flushPointer, wait);
}
function flushPointer() {
  clearTimeout(ptr.timer);
  ptr.timer = 0;
  const p = ptr.next;
  if (!p || tool?.kind !== 'pointer' || tool.sharer !== ptr.sharer) return;
  if (ptr.last && Math.hypot(p.x - ptr.last.x, p.y - ptr.last.y) < LIMITS.pointerMinMove) return;
  ptr.last = p;
  ptr.sentAt = performance.now();
  ptr.shown = true;
  stats.sentPointer++;
  send({ t: 'p', s: ptr.sharer, x: round4(p.x), y: round4(p.y), n: ++ptr.seq }, { live: true });
}
function hidePointer() {
  clearTimeout(ptr.timer);
  ptr.timer = 0;
  // "Sumiu" vai pelo canal confiável: não pode se perder (senão o ponteiro ficaria parado na tela dos outros).
  if (ptr.shown && ptr.sharer != null) send({ t: 'p', s: ptr.sharer, off: 1, n: ++ptr.seq });
  ptr.shown = false;
  ptr.last = null;
  ptr.next = null;
}

function startStroke(sharer, p) {
  const mark = { type: 'd', id: nextId(), pts: [p.x, p.y], at: now() };
  pushMark(marksOf(sharer, me()), mark);
  stroke = { sharer, mark, pending: [p.x, p.y], timer: 0 };
  scheduleFlush();
}
function addStrokePoint(p) {
  const mk = stroke.mark;
  const n = mk.pts.length;
  if (Math.hypot(p.x - mk.pts[n - 2], p.y - mk.pts[n - 1]) < LIMITS.pointerMinMove) return;
  if (n / 2 >= LIMITS.maxStrokePoints) { const s = stroke.sharer; finishStroke(); startStroke(s, p); return; }
  mk.pts.push(p.x, p.y);
  stroke.pending.push(p.x, p.y);
  mk.at = now();
  scheduleFlush();
}
function scheduleFlush() { if (stroke && !stroke.timer) stroke.timer = setTimeout(flushStroke, LIMITS.strokeFlushMs); }
function flushStroke() {
  if (!stroke) return;
  clearTimeout(stroke.timer);
  stroke.timer = 0;
  while (stroke.pending.length) {
    const pts = stroke.pending.splice(0, LIMITS.maxPointsPerMessage * 2).map(round4);
    send({ t: 'd', s: stroke.sharer, id: stroke.mark.id, pts });
  }
}
function finishStroke() {
  if (!stroke) return;
  flushStroke();
  stroke = null;
}
const rectOf = (d) => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) });

// ===================================================================== ferramentas (desta pessoa)
export const activeTool = () => (tool ? { ...tool } : null);
/** Liga uma ferramenta na tela de `sharer` (ou desliga, com kind null). Só uma de cada vez. */
export function setTool(sharer, kind) {
  if (kind && (!TOOLS.includes(kind) || !canInteract(me(), sharer))) kind = null;
  if (!kind && tool?.sharer !== sharer) return; // nada ligado nesta tela
  if (tool) endInput();
  tool = kind ? { sharer, kind } : null;
  refreshToolbars();
}
function endInput() {
  finishStroke();
  draft = null;
  hidePointer();
}
export function clearMine(sharer) {
  clearAuthor(sharer, me());
  send({ t: 'c', s: sharer });
  kick();
}
/** Só quem compartilha: apaga as marcações de todos na própria tela. */
export function clearAll(sharer) {
  if (sharer !== me()) return;
  clearScreenLocal(sharer);
  send({ t: 'c', s: sharer, all: true });
  kick();
}
export function toggleHidden(sharer) {
  if (hiddenMarks.has(sharer)) hiddenMarks.delete(sharer); else hiddenMarks.add(sharer);
  refreshToolbars();
  kick();
}
/** Pede para quem compartilha liberar a interação. */
export function requestInteraction(sharer) {
  if (now() - lastRequestSent < LIMITS.requestEveryMs) { toast('Você já pediu. Espere alguns segundos para pedir de novo.'); return; }
  if (!send({ t: 'q', s: sharer }, { to: sharer })) { toast('Ainda conectando com essa pessoa. Tente de novo em instantes.', 'error'); return; }
  lastRequestSent = now();
  toast(`Pedido enviado para ${nameOf(sharer)}.`, 'success');
}
function clearAuthor(sharer, author) {
  const sc = screens.get(sharer);
  if (!sc) return;
  sc.marks.delete(author);
  sc.pointers.delete(author);
}
function clearScreenLocal(sharer) {
  const sc = screens.get(sharer);
  if (sc) { sc.marks.clear(); sc.pointers.clear(); }
}

// Esc sai da ferramenta (a transmissão continua).
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tool) setTool(tool.sharer, null); }, true);

// ===================================================================== ciclo de vida
/** As regras da tela de `sharer` mudaram: tira o que não é mais permitido e atualiza as ferramentas. */
export function applyPermissions(sharer) {
  const sh = shareState(sharer);
  const sc = screens.get(sharer);
  if (sc) {
    if (!sh || !sh.interact) { sc.marks.clear(); sc.pointers.clear(); }
    else for (const uid of sh.blocked) { sc.marks.delete(uid); sc.pointers.delete(uid); }
  }
  if (tool?.sharer === sharer && !canInteract(me(), sharer)) {
    setTool(sharer, null);
    if (sharer !== me()) toast(sh?.interact ? `${nameOf(sharer)} tirou a sua interação com a tela.` : `${nameOf(sharer)} desligou a interação com a tela.`, 'info', 5000);
  }
  refreshToolbars();
  kick();
}
/** Estado de voz de alguém mudou (veio do servidor). */
export function onState(uid, state) {
  if (!state) { forgetUser(uid); return; }
  if (!state.screen) { if (screens.has(uid) || layers.has(uid) || tool?.sharer === uid) endShare(uid); return; }
  applyPermissions(uid);
}
/** Alguém saiu da chamada (ou a conexão com essa pessoa foi refeita): some tudo o que era dela. */
export function forgetUser(uid) {
  endShare(uid);
  for (const sc of screens.values()) { sc.marks.delete(uid); sc.pointers.delete(uid); }
  buckets.delete(uid);
  pointerSeq.delete(uid);
  requestsAt.delete(uid);
  watchSent.delete(uid);
  kick();
}
/** A transmissão de `sharer` acabou: apaga as marcações, os ponteiros e a camada dela. */
export function endShare(sharer) {
  if (tool?.sharer === sharer) { endInput(); tool = null; }
  if (stroke?.sharer === sharer) { clearTimeout(stroke.timer); stroke = null; }
  if (draft?.sharer === sharer) draft = null;
  screens.delete(sharer);
  const L = layers.get(sharer);
  if (L) {
    L.ro?.disconnect();
    L.video?.removeEventListener('resize', L.onVideoResize);
    L.root.remove();
    L.toolbar?.remove();
    layers.delete(sharer);
  }
  hiddenMarks.delete(sharer);
  watchSent.delete(sharer);
  if (sharer === me()) requestsAt.clear();
  refreshToolbars();
  kick();
}
/** Saiu da chamada: nada fica na memória. */
export function reset() {
  for (const s of [...new Set([...screens.keys(), ...layers.keys()])]) endShare(s);
  screens.clear();
  buckets.clear();
  pointerSeq.clear();
  requestsAt.clear();
  watchSent.clear();
  hiddenMarks.clear();
  visibleScreens = new Set();
  if (stroke) clearTimeout(stroke.timer);
  clearTimeout(ptr.timer);
  tool = null;
  stroke = null;
  draft = null;
  Object.assign(ptr, { sharer: null, last: null, next: null, sentAt: 0, timer: 0, shown: false });
}

// ===================================================================== "estou vendo" (para quem compartilha pausar o vídeo)
/** Telas de outras pessoas que estão no palco agora (o palco avisa a cada redesenho). */
export function setVisibleScreens(uids) {
  visibleScreens = new Set(uids);
  syncWatching();
}
export function syncWatching() {
  const room = hooks?.room();
  if (!room) return;
  const visible = document.visibilityState === 'visible';
  for (const [uid, st] of room) {
    if (uid === me()) continue;
    if (!st.screen) { watchSent.delete(uid); continue; }
    const on = visible && visibleScreens.has(uid);
    if (watchSent.get(uid) === on) continue;
    if (hooks.send(JSON.stringify({ v: PROTOCOL, t: 'w', s: uid, on }), { to: uid })) watchSent.set(uid, on);
  }
}
document.addEventListener('visibilitychange', () => syncWatching());
/** O canal de dados com `uid` abriu: manda de novo se estou vendo a tela dele. */
export function peerOpen(uid) {
  watchSent.delete(uid);
  syncWatching();
}

// ===================================================================== camada sobre o vídeo
function layerFor(sharer) {
  let L = layers.get(sharer);
  if (L) return L;
  const canvas = h('canvas', { class: 'fpc-canvas' });
  const root = h('div', { class: 'fpc-layer', attrs: { 'aria-hidden': 'true', 'data-testid': 'fpc-layer-' + sharer } }, canvas);
  L = { sharer, root, canvas, ctx: canvas.getContext('2d'), video: null, onVideoResize: null, box: null, toolbar: null, ro: null };
  const layer = L;
  canvas.addEventListener('pointerdown', (e) => onDown(layer, e));
  canvas.addEventListener('pointermove', (e) => onMove(layer, e));
  canvas.addEventListener('pointerup', (e) => onUp(layer, false));
  canvas.addEventListener('pointercancel', () => onUp(layer, true));
  canvas.addEventListener('pointerleave', () => { if (tool?.kind === 'pointer' && tool.sharer === sharer) hidePointer(); });
  // Com uma ferramenta ligada, clicar na imagem é usar a ferramenta (não destaca nem põe o bloco em tela cheia).
  for (const ev of ['click', 'dblclick', 'contextmenu']) canvas.addEventListener(ev, (e) => { if (tool?.sharer === sharer) { e.preventDefault(); e.stopPropagation(); } });
  if (typeof ResizeObserver !== 'undefined') { L.ro = new ResizeObserver(() => { fit(layer, true); kick(); }); L.ro.observe(root); }
  layers.set(sharer, L);
  return L;
}

/**
 * Põe a camada no bloco da tela de `sharer`. O palco é redesenhado a toda hora: a camada e as marcações continuam
 * as mesmas, só mudam de bloco. `toolbar`: mostra as ferramentas (nos blocos pequenos da faixa lateral, não).
 */
export function mount(tile, sharer, video, { toolbar = true } = {}) {
  const L = layerFor(sharer);
  if (L.video !== video) {
    L.video?.removeEventListener('resize', L.onVideoResize);
    L.video = video;
    L.onVideoResize = () => { fit(L, true); kick(); };
    video.addEventListener('resize', L.onVideoResize);
  }
  tile.append(L.root);
  L.root.classList.toggle('active', tool?.sharer === sharer);
  L.root.dataset.tool = tool?.sharer === sharer ? tool.kind : '';
  L.toolbar = toolbar ? buildToolbar(sharer) : null;
  if (L.toolbar) tile.append(L.toolbar);
  fit(L, true);
  kick();
}

/** O canvas cobre exatamente a imagem dentro do bloco (o vídeo é "contain": sobra faixa preta em volta). */
function fit(L, force = false) {
  const tile = L.root.parentElement;
  if (!tile || !L.root.isConnected) return null;
  const W = tile.clientWidth;
  const H = tile.clientHeight;
  if (!W || !H) return null;
  tile.classList.toggle('fpc-narrow', W < 560); // celular: ações das marcações no menu "mais"
  const vw = L.video?.videoWidth || 16;
  const vh = L.video?.videoHeight || 9;
  const k = Math.min(W / vw, H / vh);
  const cw = Math.max(1, Math.round(vw * k));
  const ch = Math.max(1, Math.round(vh * k));
  const left = Math.round((W - cw) / 2);
  const top = Math.round((H - ch) / 2);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const b = L.box;
  if (force || !b || b.cw !== cw || b.ch !== ch || b.left !== left || b.top !== top || b.dpr !== dpr) {
    const c = L.canvas;
    c.style.setProperty('left', left + 'px');
    c.style.setProperty('top', top + 'px');
    c.style.setProperty('width', cw + 'px');
    c.style.setProperty('height', ch + 'px');
    const pw = Math.round(cw * dpr);
    const ph = Math.round(ch * dpr);
    if (c.width !== pw) c.width = pw;
    if (c.height !== ph) c.height = ph;
    L.box = { left, top, cw, ch, dpr };
  }
  return L.box;
}

function point(L, e) {
  const r = L.canvas.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
}
function onDown(L, e) {
  if (tool?.sharer !== L.sharer) return;
  if (!canInteract(me(), L.sharer)) { setTool(L.sharer, null); return; }
  if (e.button > 0) return;
  e.preventDefault();
  e.stopPropagation();
  const p = point(L, e);
  if (!p) return;
  try { L.canvas.setPointerCapture(e.pointerId); } catch { /* ignora */ }
  const s = L.sharer;
  if (tool.kind === 'draw') startStroke(s, p);
  else if (tool.kind === 'rect') draft = { sharer: s, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  else if (tool.kind === 'ping') {
    pushMark(marksOf(s, me()), { type: 'a', x: p.x, y: p.y, at: now() });
    send({ t: 'a', s, x: round4(p.x), y: round4(p.y) });
  } else if (tool.kind === 'pointer') sendPointer(s, p);
  kick();
}
function onMove(L, e) {
  if (tool?.sharer !== L.sharer) return;
  const p = point(L, e);
  if (!p) return;
  if (tool.kind === 'pointer') sendPointer(L.sharer, p);
  else if (stroke?.sharer === L.sharer) { addStrokePoint(p); kick(); }
  else if (draft?.sharer === L.sharer) { draft.x1 = p.x; draft.y1 = p.y; kick(); }
}
function onUp(L, cancelled) {
  if (stroke?.sharer === L.sharer) finishStroke();
  if (draft?.sharer === L.sharer) {
    const r = rectOf(draft);
    draft = null;
    if (!cancelled && r.w > 0.004 && r.h > 0.004 && canInteract(me(), L.sharer)) {
      const id = nextId();
      pushMark(marksOf(L.sharer, me()), { type: 'r', id, ...r, at: now() });
      send({ t: 'r', s: L.sharer, id, x: round4(r.x), y: round4(r.y), w: round4(r.w), h: round4(r.h) });
    }
    kick();
  }
}

// ===================================================================== barra de ferramentas (no bloco da tela)
function buildToolbar(sharer) {
  const mine = sharer === me();
  const sh = shareState(sharer);
  const stop = (e) => e.stopPropagation(); // cliques e teclas na barra não destacam nem põem o bloco em tela cheia
  const bar = h('div', {
    class: 'fpc-tools',
    attrs: { role: 'toolbar', 'aria-label': mine ? 'Interação com a sua tela' : 'Interação com a tela de ' + nameOf(sharer), 'data-testid': 'fpc-tools-' + sharer },
    on: { click: stop, dblclick: stop, keydown: stop, contextmenu: stop, pointerdown: stop },
  });
  if (!sh) return bar;
  if (!sh.interact) {
    bar.classList.add('off');
    bar.append(h('span', { class: 'fpc-chip', attrs: { 'data-testid': 'fpc-off' } }, icon('hand', 14), h('span', { text: 'Interação desligada' })));
    if (mine) bar.append(h('button', { class: 'btn small fpc-chip-btn', type: 'button', text: 'Ligar', attrs: { 'data-testid': 'fpc-enable' }, on: { click: () => hooks.setInteract?.(true) } }));
    else bar.append(h('button', { class: 'btn small fpc-chip-btn', type: 'button', text: 'Pedir para interagir', attrs: { 'data-testid': 'fpc-request' }, on: { click: () => requestInteraction(sharer) } }));
    return bar;
  }
  if (!mine && sh.blocked.has(me())) {
    bar.classList.add('off');
    bar.append(h('span', { class: 'fpc-chip', attrs: { 'data-testid': 'fpc-blocked' } }, icon('ban', 14), h('span', { text: `${nameOf(sharer)} não liberou a interação para você` })));
    return bar;
  }
  const engaged = tool?.sharer === sharer;
  bar.classList.toggle('engaged', engaged);
  const toolBtn = (kind, ic, label) => {
    const on = engaged && tool.kind === kind;
    return h('button', {
      class: ['icon-btn', 'fpc-tool', on && 'on'], type: 'button',
      attrs: { 'aria-label': label, 'data-tip': label, 'aria-pressed': String(on), 'data-testid': 'fpc-tool-' + kind },
      on: { click: () => setTool(sharer, on ? null : kind) },
    }, icon(ic, 16));
  };
  const hidden = hiddenMarks.has(sharer);
  const act = (ic, label, testid, fn) => { const b = iconBtn(ic, label, fn, { size: 16, cls: 'fpc-tool' }); b.setAttribute('data-testid', testid); return b; };
  const moreBtn = iconBtn('more', 'Mais opções de marcação', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 4, actions.map((a) => ({ label: a.label, icon: a.icon, onClick: a.run })), { title: 'Marcações' });
  }, { size: 16, cls: 'fpc-tool fpc-more' });
  moreBtn.setAttribute('data-testid', 'fpc-more');
  const actions = [
    { icon: 'trash', label: 'Limpar as minhas marcações', testid: 'fpc-clear-mine', run: () => clearMine(sharer) },
    mine && { icon: 'x', label: 'Limpar as marcações de todos', testid: 'fpc-clear-all', run: () => clearAll(sharer) },
    { icon: hidden ? 'eye' : 'eyeOff', label: hidden ? 'Mostrar as marcações' : 'Esconder as marcações (só para você)', testid: 'fpc-hide', run: () => toggleHidden(sharer) },
  ].filter(Boolean);
  // (Element.append escreve "null" como texto: itens ausentes saem da lista antes.)
  bar.append(...[
    toolBtn('pointer', 'cursor', 'Ponteiro'),
    toolBtn('draw', 'edit', 'Desenhar'),
    toolBtn('rect', 'square', 'Destacar uma área'),
    toolBtn('ping', 'target', 'Apontar (sinal)'),
    h('span', { class: 'fpc-sep', attrs: { 'aria-hidden': 'true' } }),
    h('span', { class: 'fpc-secondary' }, actions.map((a) => act(a.icon, a.label, a.testid, a.run))),
    // Blocos estreitos (celular): as ações vão para um menu, para a barra caber sem cortar.
    moreBtn,
    engaged ? h('button', { class: 'btn small fpc-exit', type: 'button', attrs: { 'data-testid': 'fpc-exit', 'aria-label': 'Sair da interação (Esc)' }, on: { click: () => setTool(sharer, null) } }, icon('x', 14), h('span', { text: 'Sair' })) : null,
  ].filter(Boolean));
  return bar;
}
function refreshToolbars() {
  for (const L of layers.values()) {
    const engaged = tool?.sharer === L.sharer;
    L.root.classList.toggle('active', engaged);
    L.root.dataset.tool = engaged ? tool.kind : '';
    if (!L.toolbar?.isConnected) continue;
    const focused = L.toolbar.contains(document.activeElement) ? document.activeElement.getAttribute('data-testid') : null;
    const fresh = buildToolbar(L.sharer);
    L.toolbar.replaceWith(fresh);
    L.toolbar = fresh;
    if (focused) (fresh.querySelector(`[data-testid="${focused}"]`) || fresh.querySelector('button'))?.focus();
  }
}

// ===================================================================== desenho
let raf = 0;
function kick() { if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); }

function alphaOf(mk, t) {
  if (mk.type === 'a') { const k = (t - mk.at) / LIMITS.pingTtl; return k >= 1 ? 0 : 1 - k; }
  const left = mk.at + LIMITS.markTtl - t;
  return left <= 0 ? 0 : Math.min(1, left / LIMITS.markFade);
}

const pal = { at: 0, colors: [], halo: '', font: '' };
function palette(el) {
  const t = now();
  if (t - pal.at < 1000 && pal.colors.length) return pal;
  const cs = getComputedStyle(el);
  pal.colors = Array.from({ length: COLORS }, (_, i) => cs.getPropertyValue(`--annot-${i + 1}`).trim());
  pal.halo = cs.getPropertyValue('--annot-halo').trim();
  pal.font = cs.fontFamily || 'sans-serif';
  pal.at = t;
  return pal;
}
/** Cor de cada pessoa: a posição dela entre os participantes (ids em ordem) — todos veem a mesma cor. */
function colorFn(p) {
  const ids = [...(hooks?.room()?.keys() || [])].sort((a, b) => a - b);
  return (uid) => { const i = ids.indexOf(uid); return p.colors[(i < 0 ? Math.abs(uid) : i) % COLORS]; };
}

function tick() {
  raf = 0;
  const t = now();
  let busy = !!draft || !!stroke;
  for (const [sharer, sc] of screens) {
    for (const [author, list] of sc.marks) {
      for (let i = list.length - 1; i >= 0; i--) if (alphaOf(list[i], t) <= 0) list.splice(i, 1);
      if (!list.length) sc.marks.delete(author);
    }
    for (const [author, p] of sc.pointers) if (t - p.at > LIMITS.pointerIdle) sc.pointers.delete(author);
    if (sc.marks.size || sc.pointers.size) busy = true;
    else if (!layers.has(sharer)) screens.delete(sharer);
  }
  let p = null;
  let colorOf = null;
  for (const L of layers.values()) {
    if (!L.root.isConnected) continue;
    p ||= palette(L.root);
    colorOf ||= colorFn(p);
    render(L, t, p, colorOf);
  }
  if (busy) kick();
}

function render(L, t, p, colorOf) {
  const b = fit(L);
  const { ctx, canvas } = L;
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!b || hiddenMarks.has(L.sharer)) return;
  const sc = screens.get(L.sharer);
  const W = canvas.width;
  const H = canvas.height;
  const base = Math.min(W, H);
  const d = b.dpr;
  const lw = Math.max(2.5 * d, base * 0.005);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (sc) {
    for (const [author, list] of sc.marks) {
      const col = colorOf(author);
      for (const mk of list) {
        const a = alphaOf(mk, t);
        if (a <= 0) continue;
        ctx.globalAlpha = a;
        if (mk.type === 'd') drawStroke(ctx, mk.pts, W, H, lw, col, p.halo, d);
        else if (mk.type === 'r') drawRect(ctx, mk, W, H, lw, col, p.halo, d);
        else if (mk.type === 'a') drawPing(ctx, mk, W, H, base, col, p.halo, d, t);
      }
    }
  }
  if (draft?.sharer === L.sharer) { ctx.globalAlpha = 1; drawRect(ctx, rectOf(draft), W, H, lw, colorOf(me()), p.halo, d); }
  if (sc) {
    for (const [author, pt] of sc.pointers) {
      const idle = t - pt.at;
      if (idle > LIMITS.pointerIdle) continue;
      ctx.globalAlpha = Math.min(1, (LIMITS.pointerIdle - idle) / 1000);
      drawCursor(ctx, pt.x * W, pt.y * H, W, H, colorOf(author), p, d, nameOf(author));
    }
  }
  ctx.globalAlpha = 1;
}

function drawStroke(ctx, pts, W, H, lw, col, halo, d) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0] * W, pts[1] * H);
  if (pts.length === 2) ctx.lineTo(pts[0] * W + 0.1, pts[1] * H); // um toque só vira um ponto
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * W, pts[i + 1] * H);
  ctx.strokeStyle = halo; ctx.lineWidth = lw + 3 * d; ctx.stroke();
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
}
function drawRect(ctx, r, W, H, lw, col, halo, d) {
  const x = r.x * W;
  const y = r.y * H;
  const w = r.w * W;
  const hh = r.h * H;
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * 0.16;
  ctx.fillStyle = col;
  ctx.fillRect(x, y, w, hh);
  ctx.globalAlpha = a;
  ctx.strokeStyle = halo; ctx.lineWidth = lw + 3 * d; ctx.strokeRect(x, y, w, hh);
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.strokeRect(x, y, w, hh);
}
const reducedMotion = () => document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
function drawPing(ctx, mk, W, H, base, col, halo, d, t) {
  const k = Math.min(1, (t - mk.at) / LIMITS.pingTtl);
  const x = mk.x * W;
  const y = mk.y * H;
  const still = reducedMotion(); // movimento reduzido: anéis parados (só esmaecem)
  for (const phase of [0, 0.45]) {
    const kk = still ? 0.3 + phase : (k * 1.6 + phase) % 1;
    const r = base * (0.012 + 0.05 * kk);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = halo; ctx.lineWidth = 5 * d; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = 3 * d; ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y, 4 * d, 0, Math.PI * 2);
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = halo; ctx.lineWidth = 2 * d; ctx.stroke();
}
const ARROW = [0, 0, 0, 17, 4.6, 13, 7.8, 20, 10.6, 18.8, 7.6, 12, 13, 12];
function drawCursor(ctx, x, y, W, H, col, p, d, name) {
  ctx.beginPath();
  for (let i = 0; i < ARROW.length; i += 2) {
    const px = x + ARROW[i] * d;
    const py = y + ARROW[i + 1] * d;
    if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = col; ctx.fill();
  ctx.strokeStyle = p.halo; ctx.lineWidth = 1.5 * d; ctx.stroke();
  // Nome de quem aponta, numa etiqueta escura (legível sobre qualquer imagem); vira para dentro perto da borda.
  const label = name.length > 24 ? name.slice(0, 23) + '…' : name;
  ctx.font = `600 ${12 * d}px ${p.font}`;
  const tw = ctx.measureText(label).width;
  const pad = 6 * d;
  const bw = tw + pad * 2;
  const bh = 18 * d;
  let bx = x + 14 * d;
  let by = y + 16 * d;
  if (bx + bw > W) bx = Math.max(0, x - bw - 4 * d);
  if (by + bh > H) by = Math.max(0, y - bh - 4 * d);
  ctx.fillStyle = p.halo;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 5 * d); else ctx.rect(bx, by, bw, bh);
  ctx.fill();
  ctx.fillStyle = col;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx + pad, by + bh / 2);
}

// ===================================================================== diagnóstico (testes automatizados)
export function debugState() {
  return {
    tool: activeTool(),
    screens: [...screens].map(([sharer, sc]) => ({
      sharer,
      marks: [...sc.marks].map(([author, list]) => ({ author, kinds: list.map((m) => m.type), points: list.reduce((n, m) => n + (m.pts ? m.pts.length / 2 : 0), 0) })),
      pointers: [...sc.pointers].map(([author, pt]) => ({ author, x: pt.x, y: pt.y })),
    })),
    layers: [...layers.keys()],
    toolbars: [...layers.values()].filter((L) => L.toolbar?.isConnected).map((L) => L.sharer),
    watching: Object.fromEntries(watchSent),
    hidden: [...hiddenMarks],
    stats: { ...stats, dropped: { ...stats.dropped } },
    drawing: raf !== 0,
  };
}
/** Manda uma mensagem crua pelos canais da chamada (testes de mensagens inválidas ou forjadas). */
export function debugSendRaw(text, opts = {}) { return hooks?.send(String(text), opts) || 0; }
