// Voz, câmera e tela com WebRTC em malha (cada participante conecta direto com os outros; até 6 por sala).
// O servidor só repassa a sinalização (ofertas, respostas e candidatos ICE).
//
// Conexões robustas:
//  - "negociação perfeita" para ofertas simultâneas (polite/impolite);
//  - cada conexão tem uma GERAÇÃO: quando trava, o lado "impolite" a recria (sinal reset) e sinais de gerações
//    antigas são descartados — antes, uma resposta velha podia estragar a conexão nova;
//  - recarregar a página no meio da chamada: o servidor manda os outros fecharem a conexão antiga (rtc_leave reset);
//  - queda de internet: ICE restart automático; queda do tempo real: reentra na sala sem derrubar o áudio.
//
// Palco (estilo próprio do Papo, organizado como as chamadas de apps de comunidade):
//  - três modos: "chamada" (ocupa a área principal), "acoplado" (acima da conversa, altura ajustável) e "mini";
//  - grade calculada pelo tamanho real da área (ResizeObserver): maximizar, redimensionar ou entrar em tela cheia
//    nunca distorce nem some com os vídeos; o destaque respeita a proporção real da tela compartilhada.
import { h, icon, iconBtn, clear } from './dom.js';
import { S, emit, nameOf, findChannel, userColor, myVoiceChannel } from './state.js';
import { POST, getConnId, beacon } from './api.js';
import { toast, toastError, avatarEl, modal, contextMenu, popout } from './ui.js';
import { sounds, startRinging, stopRinging } from './sounds.js';

const PREF_KEY = 'papo.voice';
export const prefs = Object.assign({
  muted: false, deafened: false, inputId: '', outputId: '', cameraId: '',
  noiseSuppression: true, echoCancellation: true, autoGainControl: true,
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })());
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* armazenamento indisponível */ } };
const soundOn = () => localStorage.getItem('papo.sounds') !== '0' && S.me?.presenceSetting !== 'dnd';

// Identifica ESTA página para o servidor: recarregar gera outra e os outros participantes descartam a conexão antiga.
const RTC_SESSION = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^\w-]/g, '').slice(0, 48);

let session = null;
let stageEl = null;
let panelEl = null;
const videoEls = new Map();
const speaking = new Set();
let audioCtx = null;

export const inCall = () => !!session;
export const currentRoom = () => session?.channelId ?? null;

// ===================================================================== modo do palco
const DOCK_KEY = 'papo.callDockHeight';
let viewMode = 'full'; // 'full' | 'docked' | 'mini'
let lastBigMode = 'full';
export const stageMode = () => viewMode;
export function setStageMode(mode) {
  if (!['full', 'docked', 'mini'].includes(mode)) return;
  if (mode !== 'mini') lastBigMode = mode;
  viewMode = mode;
  renderCallStage();
}
/** Clicou no canal de voz em que já está: mostra a chamada grande. */
export function openStage() { if (session) setStageMode('full'); }
/** Foi para outra conversa: a chamada sai do caminho (fica acoplada acima da conversa). */
export function onNavigate() {
  if (!session || viewMode !== 'full') return;
  const f = findChannel(session.channelId);
  const here = S.current.channelId === session.channelId;
  if (f?.server && !here) setStageMode('docked');
}

// ===================================================================== mídia local
function micConstraints(channelId = null) {
  const ch = channelId ? findChannel(channelId)?.channel : null;
  return {
    audio: {
      deviceId: prefs.inputId ? { exact: prefs.inputId } : undefined,
      echoCancellation: prefs.echoCancellation !== false,
      noiseSuppression: ch?.noiseCancellation === false ? false : prefs.noiseSuppression !== false,
      autoGainControl: prefs.autoGainControl !== false,
    },
    video: false,
  };
}
async function getMic(channelId = null) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite usar o microfone (é preciso HTTPS ou localhost).');
  try {
    return await navigator.mediaDevices.getUserMedia(micConstraints(channelId));
  } catch (e) {
    // O microfone escolhido foi desconectado: tenta o padrão do sistema em vez de entrar mudo.
    if ((e.name === 'OverconstrainedError' || e.name === 'NotFoundError') && prefs.inputId) {
      prefs.inputId = '';
      savePrefs();
      return navigator.mediaDevices.getUserMedia(micConstraints(channelId));
    }
    throw e;
  }
}
async function getCam() {
  const want = (id) => navigator.mediaDevices.getUserMedia({
    video: { deviceId: id ? { exact: id } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    audio: false,
  });
  try { return await want(prefs.cameraId); } catch (e) {
    if ((e.name === 'OverconstrainedError' || e.name === 'NotFoundError') && prefs.cameraId) { prefs.cameraId = ''; savePrefs(); return want(''); }
    throw e;
  }
}
const mediaError = (e) => (e?.name === 'NotAllowedError' ? 'permissão negada' : e?.name === 'NotFoundError' ? 'nenhum aparelho encontrado'
  : e?.name === 'NotReadableError' ? 'o aparelho está sendo usado por outro programa' : e?.message || 'erro desconhecido');

function applyMicEnabled() {
  const enabled = !prefs.muted && !prefs.deafened;
  session?.mic?.getAudioTracks().forEach((t) => { t.enabled = enabled; });
}
function applyDeafen() {
  if (!session) return;
  for (const p of session.peers.values()) applyPeerAudio(p);
}

// ===================================================================== volume de cada pessoa (só neste aparelho)
// Ajusta o elemento de áudio de cada participante aqui: ninguém mais ouve diferente e nada vai para o servidor.
const VOL_KEY = 'papo.voice.volumes';
const volumes = (() => { try { return JSON.parse(localStorage.getItem(VOL_KEY) || '{}') || {}; } catch { return {}; } })();
const saveVolumes = () => { try { localStorage.setItem(VOL_KEY, JSON.stringify(volumes)); } catch { /* armazenamento indisponível */ } };
export function userVolume(uid) { const v = Number(volumes[uid]?.v); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; }
export const userMutedLocally = (uid) => !!volumes[uid]?.m;
function applyPeerAudio(peer) {
  for (const a of peer.audioEls.values()) {
    a.volume = userVolume(peer.userId);
    a.muted = prefs.deafened || userMutedLocally(peer.userId);
  }
}
function storeVolume(uid, patch) {
  const next = { ...volumes[uid], ...patch };
  if ((next.v == null || next.v === 1) && !next.m) delete volumes[uid]; else volumes[uid] = next;
  saveVolumes();
  const p = session?.peers.get(uid);
  if (p) applyPeerAudio(p);
}
export function setUserVolume(uid, v) { storeVolume(uid, { v: Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 100) / 100 }); }
export function setUserMutedLocally(uid, m) { storeVolume(uid, { m: !!m }); renderCallStage(); emit('voice'); }

/** Janela de volume de uma pessoa (âncora: elemento ou {x, y}). */
export function openVolumeMenu(uid, anchor) {
  const name = nameOf(uid);
  const value = h('span', { class: 'vol-value' });
  const range = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(userVolume(uid) * 100), class: 'vol-range', attrs: { 'aria-label': 'Volume de ' + name, 'data-testid': 'user-volume' } });
  const mute = h('input', { type: 'checkbox', checked: userMutedLocally(uid), attrs: { 'data-testid': 'user-local-mute' } });
  const paint = () => { value.textContent = range.value + '%'; range.style.setProperty('--fill', range.value + '%'); };
  range.addEventListener('input', () => { setUserVolume(uid, range.value / 100); paint(); });
  mute.addEventListener('change', () => setUserMutedLocally(uid, mute.checked));
  paint();
  popout(anchor, h('div', { class: 'vol-menu' },
    h('div', { class: 'vol-head' }, avatarEl(S.users.get(uid), 32), h('div', { class: 'vol-who' }, h('strong', { class: 'ellipsis', text: name }), h('span', { class: 'muted small', text: 'Só muda o que você ouve.' }))),
    h('div', { class: 'vol-row' }, h('span', { class: 'label', text: 'Volume' }), value),
    range,
    h('label', { class: 'check' }, mute, h('span', { text: 'Silenciar para mim' })),
    h('button', { class: 'btn link small vol-reset', type: 'button', text: 'Voltar ao padrão (100%)', on: { click: () => { setUserVolume(uid, 1); setUserMutedLocally(uid, false); range.value = 100; mute.checked = false; paint(); } } })),
  { placement: 'bottom', cls: 'vol-pop' });
}

// ===================================================================== entrar / sair
export async function joinChannel(channelId, { video = false } = {}) {
  if (session?.channelId === channelId) {
    if (video && !session.cam) toggleCamera();
    if (findChannel(channelId)?.server) setStageMode('full');
    return;
  }
  if (!getConnId()) { toast('Conectando ao servidor… tente de novo em instantes.', 'error'); return; }
  if (session) await leave(true);
  stopRinging();
  closeRingModal();
  let mic = null;
  let micError = null;
  try { mic = await getMic(channelId); } catch (e) { micError = e; }
  if (micError) toast(`Sem acesso ao microfone (${mediaError(micError)}). Você entrou só para ouvir; clique no microfone para tentar de novo.`, 'error', 7000);
  const isServer = !!findChannel(channelId)?.server;
  viewMode = isServer ? 'full' : 'docked';
  lastBigMode = viewMode;
  session = {
    channelId, peers: new Map(), mic, cam: null, screen: null, iceServers: S.iceServers || [], screenLimits: S.limits?.screen,
    audioLimits: { bitrate: findChannel(channelId)?.channel?.audioBitrate || 64000 }, sendQueue: Promise.resolve(), joining: true,
    startedAt: Date.now(), pendingGen: new Map(),
  };
  applyMicEnabled();
  watchLevel(S.me.id, mic);
  renderAll();
  try {
    const res = await POST('/api/voice/join', { channelId, muted: prefs.muted || !mic, deafened: prefs.deafened, rtcSession: RTC_SESSION });
    if (!session || session.channelId !== channelId) return;
    session.joining = false;
    session.iceServers = res.iceServers || [];
    session.screenLimits = res.screen || session.screenLimits;
    session.audioLimits = res.audio || session.audioLimits;
    setRoomStates(channelId, res.participants);
    for (const p of res.participants) if (p.userId !== S.me.id && !session.peers.has(p.userId)) createPeer(p.userId, true);
    if (soundOn()) sounds.join();
    if (video) await toggleCamera();
  } catch (e) {
    toastError(e);
    teardown();
  }
  renderAll();
}

export async function leave(silent = false) {
  if (!session) return;
  const cid = session.channelId;
  teardown();
  S.voice.get(cid)?.delete(S.me.id);
  try { await POST('/api/voice/leave'); } catch { /* ignora */ }
  if (!silent && soundOn()) sounds.leave();
  renderAll();
  emit('voice');
}

function teardown() {
  if (!session) return;
  for (const p of session.peers.values()) closePeer(p);
  for (const s of [session.mic, session.cam, session.screen]) s?.getTracks().forEach((t) => t.stop());
  session = null;
  for (const v of videoEls.values()) v.srcObject = null;
  videoEls.clear();
  for (const l of levels.values()) { try { l.src.disconnect(); } catch { /* ignora */ } }
  levels.clear();
  speaking.clear();
  pinned = null;
  gridOnly = false;
  if (document.fullscreenElement && stageEl?.contains(document.fullscreenElement)) document.exitFullscreen().catch(() => {});
}

// Fechou a janela/aba: sai da chamada na hora (sem isto os outros esperavam alguns segundos vendo você "travado").
window.addEventListener('pagehide', () => { if (session) beacon('/api/voice/leave'); });

/** Reentra após reconexão do tempo real (nova conexão SSE). As conexões WebRTC continuam vivas. */
export async function rejoinAfterReconnect() {
  if (!session || session.joining) return;
  const s = session;
  try {
    const res = await POST('/api/voice/join', { channelId: s.channelId, muted: prefs.muted || !s.mic, deafened: prefs.deafened, rtcSession: RTC_SESSION });
    if (session !== s) return;
    setRoomStates(s.channelId, res.participants);
    pushState();
    for (const p of res.participants) if (p.userId !== S.me.id && !s.peers.has(p.userId)) createPeer(p.userId, true);
    for (const uid of [...s.peers.keys()]) if (!res.participants.some((p) => p.userId === uid)) { closePeer(s.peers.get(uid)); s.peers.delete(uid); }
    renderAll();
  } catch (e) {
    if (session !== s) return;
    toast('A conexão de voz caiu: ' + e.message, 'error');
    teardown();
    renderAll();
  }
}

function setRoomStates(channelId, list) {
  const m = new Map();
  for (const st of list) m.set(st.userId, st);
  S.voice.set(channelId, m);
  emit('voice');
}

function pushState() {
  if (!session) return;
  POST('/api/voice/state', {
    muted: prefs.muted || !session.mic, deafened: prefs.deafened,
    video: !!session.cam, screen: !!session.screen,
    camStream: session.cam?.id || null, screenStream: session.screen?.id || null,
  }).catch(() => {});
}

// ===================================================================== conexões (peers)
function signal(to, data) {
  if (!session) return;
  const s = session;
  s.sendQueue = s.sendQueue.then(() => (session === s ? POST('/api/voice/signal', { to, data }) : null)).catch((e) => console.warn('[sinal]', e.message));
}

function createPeer(userId, initiator, gen = 0) {
  const pc = new RTCPeerConnection({ iceServers: session.iceServers || [] });
  const peer = {
    userId, pc, gen, polite: S.me.id > userId, makingOffer: false, ignoreOffer: false, tracksAdded: false,
    streams: new Map(), audioEls: new Map(), senders: {}, queue: Promise.resolve(),
    createdAt: Date.now(), badSince: 0, restartedAt: 0, resetAt: 0,
  };
  session.peers.set(userId, peer);
  const send = (data) => signal(userId, { ...data, gen: peer.gen });
  peer.send = send;
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      send({ description: pc.localDescription });
    } catch (e) { console.warn('[negociação]', e); } finally { peer.makingOffer = false; }
  };
  pc.onicecandidate = ({ candidate }) => { if (candidate) send({ candidate: candidate.toJSON() }); };
  pc.ontrack = (e) => onTrack(peer, e);
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed' && Date.now() - peer.restartedAt > 4000) { peer.restartedAt = Date.now(); pc.restartIce(); }
    renderVoicePanel();
    renderStageStatus();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') { peer.badSince = 0; applySenderLimits(peer); }
    renderVoicePanel();
    renderCallStage();
  };
  if (initiator) addLocalTracks(peer);
  return peer;
}

function addLocalTracks(peer) {
  peer.tracksAdded = true;
  const pc = peer.pc;
  const mic = session.mic?.getAudioTracks()[0];
  if (mic) {
    peer.senders.mic = pc.addTrack(mic, session.mic);
    preferOpus(peer);
  } else if (!pc.getTransceivers().some((t) => t.receiver.track?.kind === 'audio')) {
    peer.audioTransceiver = pc.addTransceiver('audio', { direction: 'recvonly' });
  }
  if (session.cam) peer.senders.cam = pc.addTrack(session.cam.getVideoTracks()[0], session.cam);
  if (session.screen) peer.senders.screen = pc.addTrack(session.screen.getVideoTracks()[0], session.screen);
}
function preferOpus(peer) {
  if (session.audioLimits?.codec !== 'opus') return;
  try {
    const transceiver = peer.pc.getTransceivers().find((t) => t.sender === peer.senders.mic);
    const codecs = RTCRtpSender.getCapabilities('audio')?.codecs || [];
    const opus = codecs.filter((c) => c.mimeType?.toLowerCase() === 'audio/opus');
    if (opus.length && transceiver?.setCodecPreferences) transceiver.setCodecPreferences([...opus, ...codecs.filter((c) => !opus.includes(c))]);
  } catch { /* codec preferencial indisponível neste navegador */ }
}

function closePeer(peer) {
  try { peer.pc.close(); } catch { /* ignora */ }
  for (const a of peer.audioEls.values()) { a.srcObject = null; a.remove(); }
  const l = levels.get(peer.userId);
  if (l) { try { l.src.disconnect(); } catch { /* ignora */ } levels.delete(peer.userId); }
  speaking.delete(peer.userId);
}

/** Recria a conexão com uma pessoa (só o lado "impolite" recria; o outro descarta a antiga ao receber o reset). */
function resetPeer(peer) {
  if (!session || session.peers.get(peer.userId) !== peer) return;
  const gen = peer.gen + 1;
  closePeer(peer);
  session.peers.delete(peer.userId);
  signal(peer.userId, { reset: true, gen });
  const fresh = createPeer(peer.userId, true, gen);
  fresh.resetAt = Date.now();
  renderAll();
}

/** "Tentar de novo" na chamada: recria as conexões que falharam. */
export function retryConnections() {
  if (!session) return;
  for (const p of [...session.peers.values()]) {
    if (!['failed', 'disconnected'].includes(p.pc.connectionState) && p.pc.iceConnectionState !== 'failed') continue;
    if (!p.polite) resetPeer(p);
    else { signal(p.userId, { reset: true, request: true, gen: p.gen }); p.restartedAt = Date.now(); try { p.pc.restartIce(); } catch { /* ignora */ } }
  }
  renderAll();
}

export function onSignal({ from, channelId, data }) {
  if (!session || session.channelId !== channelId) return;
  const gen = Number.isSafeInteger(data.gen) ? data.gen : 0;
  let peer = session.peers.get(from);
  if (data.reset) {
    if (data.request) {
      // A outra pessoa pediu para recriar: quem recria é sempre o lado "impolite".
      if (peer && !peer.polite && Date.now() - peer.resetAt > 5000) resetPeer(peer);
      return;
    }
    if (peer && gen <= peer.gen && peer.pc.connectionState === 'connected') return; // reset atrasado: ignora
    if (peer) { closePeer(peer); session.peers.delete(from); }
    session.pendingGen.set(from, gen);
    renderAll();
    return;
  }
  if (peer && gen < peer.gen) return; // sinal de uma conexão antiga
  if (peer && gen > peer.gen) { closePeer(peer); session.peers.delete(from); peer = null; }
  if (!peer) {
    // Só uma OFERTA cria conexão nova; candidatos soltos de uma conexão que já fechamos são descartados.
    if (!data.description || data.description.type !== 'offer') return;
    peer = createPeer(from, false, Math.max(gen, session.pendingGen.get(from) || 0));
    session.pendingGen.delete(from);
  }
  const p = peer;
  p.queue = p.queue.then(() => handleSignal(p, data)).catch((e) => console.warn('[sinal recebido]', e));
}

async function handleSignal(peer, { description, candidate }) {
  const pc = peer.pc;
  if (pc.signalingState === 'closed') return;
  if (description) {
    const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) return;
    if (description.type === 'answer' && pc.signalingState !== 'have-local-offer') return; // resposta fora de hora
    await pc.setRemoteDescription(description);
    if (description.type === 'offer') {
      if (!peer.tracksAdded) addLocalTracks(peer);
      await pc.setLocalDescription();
      peer.send({ description: pc.localDescription });
    } else {
      applySenderLimits(peer);
    }
  } else if (candidate) {
    try { await pc.addIceCandidate(candidate); } catch (e) { if (!peer.ignoreOffer) console.warn('[ICE]', e); }
  }
}

export function onPeerLeft({ userId, channelId }) {
  if (!session || session.channelId !== channelId) return;
  const p = session.peers.get(userId);
  if (p) { closePeer(p); session.peers.delete(userId); }
  session.pendingGen.delete(userId);
  renderAll();
}

function onTrack(peer, e) {
  const stream = e.streams[0] || new MediaStream([e.track]);
  peer.streams.set(stream.id, stream);
  if (e.track.kind === 'audio' && !peer.audioEls.has(stream.id)) {
    const a = new Audio();
    a.autoplay = true;
    a.srcObject = stream;
    if (prefs.outputId && a.setSinkId) a.setSinkId(prefs.outputId).catch(() => {});
    a.play().catch(() => {});
    peer.audioEls.set(stream.id, a);
    applyPeerAudio(peer); // volume e "silenciar para mim" desta pessoa
    watchLevel(peer.userId, stream);
  }
  const rerender = () => renderCallStage();
  e.track.addEventListener('unmute', rerender);
  e.track.addEventListener('mute', rerender);
  e.track.addEventListener('ended', rerender);
  stream.addEventListener('removetrack', rerender);
  renderCallStage();
}

/** Limites de qualidade: tela Grátis 720p/30, Plus 1080p/60; câmera 720p/30. */
function applySenderLimits(peer) {
  const L = session?.screenLimits || { width: 1280, height: 720, fps: 30 };
  const set = async (sender, maxBitrate, maxFramerate) => {
    if (!sender?.track) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = maxBitrate;
      if (Number.isFinite(maxFramerate)) {
        params.encodings[0].maxFramerate = maxFramerate;
        params.degradationPreference = maxFramerate > 30 ? 'maintain-framerate' : 'maintain-resolution';
      }
      await sender.setParameters(params);
    } catch { /* ainda negociando: aplicado depois */ }
  };
  set(peer.senders.screen, L.bitrate || (L.fps > 30 ? 6_000_000 : 2_500_000), L.fps);
  set(peer.senders.cam, 1_200_000, 30);
  set(peer.senders.mic, session?.audioLimits?.bitrate || 64000, null);
}

// Saúde das conexões: "disconnected" por alguns segundos → ICE restart; falha que não volta → recria a conexão.
setInterval(() => {
  if (!session || session.joining) return;
  const now = Date.now();
  for (const p of [...session.peers.values()]) {
    const st = p.pc.connectionState;
    const bad = st === 'disconnected' || st === 'failed' || (st !== 'connected' && now - p.createdAt > 15000);
    if (!bad) { p.badSince = 0; continue; }
    if (!p.badSince) p.badSince = now;
    if (now - p.badSince > 4000 && now - p.restartedAt > 8000 && st !== 'new') { p.restartedAt = now; try { p.pc.restartIce(); } catch { /* ignora */ } }
    if (!p.polite && now - p.badSince > 14000 && now - p.resetAt > 15000) resetPeer(p);
  }
}, 2000);

// ===================================================================== controles
export async function toggleMute() {
  if (session && !session.mic && prefs.muted === false) prefs.muted = true; // estava "mudo" por falta de microfone
  if (session && !session.mic && prefs.muted) {
    // Entrou só ouvindo (sem permissão/aparelho): tenta pegar o microfone agora.
    try {
      const mic = await getMic(session.channelId);
      if (!session) { mic.getTracks().forEach((t) => t.stop()); return; }
      session.mic = mic;
      const track = mic.getAudioTracks()[0];
      for (const p of session.peers.values()) {
        const tr = p.audioTransceiver || p.pc.getTransceivers().find((t) => t.receiver.track?.kind === 'audio' && !t.sender.track);
        if (tr) { tr.direction = 'sendrecv'; await tr.sender.replaceTrack(track); p.senders.mic = tr.sender; } else p.senders.mic = p.pc.addTrack(track, mic);
      }
      watchLevel(S.me.id, mic);
    } catch (e) {
      toast(`Não foi possível usar o microfone (${mediaError(e)}).`, 'error');
      return;
    }
  }
  if (prefs.deafened && prefs.muted) { prefs.deafened = false; }
  prefs.muted = !prefs.muted;
  if (!prefs.muted && prefs.deafened) prefs.deafened = false;
  savePrefs();
  applyMicEnabled();
  applyDeafen();
  if (session && soundOn()) (prefs.muted ? sounds.mute : sounds.unmute)();
  pushState();
  renderAll();
}

export function toggleDeafen() {
  prefs.deafened = !prefs.deafened;
  savePrefs();
  applyMicEnabled();
  applyDeafen();
  if (session && soundOn()) (prefs.deafened ? sounds.mute : sounds.unmute)();
  pushState();
  renderAll();
}

let camBusy = false;
export async function toggleCamera() {
  if (!session || camBusy) return;
  camBusy = true;
  try {
    if (session.cam) {
      for (const p of session.peers.values()) { if (p.senders.cam) { try { p.pc.removeTrack(p.senders.cam); } catch { /* ignora */ } p.senders.cam = null; } }
      session.cam.getTracks().forEach((t) => t.stop());
      session.cam = null;
    } else {
      try {
        await POST('/api/voice/state', { video: true });
        const cam = await getCam();
        if (!session) { cam.getTracks().forEach((t) => t.stop()); return; }
        session.cam = cam;
        const track = cam.getVideoTracks()[0];
        track.contentHint = 'motion';
        track.addEventListener('ended', () => { if (session?.cam === cam) toggleCamera(); }); // câmera desconectada
        for (const p of session.peers.values()) p.senders.cam = p.pc.addTrack(track, cam);
      } catch (e) {
        POST('/api/voice/state', { video: false }).catch(() => {});
        toast(`Não foi possível ligar a câmera (${mediaError(e)}).`, 'error');
        return;
      }
    }
    pushState();
    renderAll();
  } finally { camBusy = false; }
}

let screenBusy = false;
export async function toggleScreen() {
  if (!session || screenBusy) return;
  if (session.screen) return stopScreen();
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('Seu navegador não permite compartilhar a tela.', 'error'); return; }
  const L = session.screenLimits || { width: 1280, height: 720, fps: 30 };
  let stream;
  screenBusy = true;
  try {
    await POST('/api/voice/state', { screen: true });
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: L.width, max: L.width }, height: { ideal: L.height, max: L.height }, frameRate: { ideal: L.fps, max: L.fps } },
      audio: false,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
  } catch (e) {
    POST('/api/voice/state', { screen: false }).catch(() => {});
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Não foi possível compartilhar a tela: ' + (e.message || e.name), 'error');
    return;
  } finally { screenBusy = false; }
  if (!session) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0];
  track.contentHint = L.fps > 30 ? 'motion' : 'detail';
  try { await track.applyConstraints({ width: { max: L.width }, height: { max: L.height }, frameRate: { max: L.fps } }); } catch { /* ignora */ }
  track.addEventListener('ended', () => stopScreen()); // "Parar de compartilhar" do sistema ou janela fechada
  session.screen = stream;
  // Tela inteira: a própria prévia, vista na mesma tela, vira um "espelho infinito" (a captura mostra a prévia, que mostra
  // a captura…). Nesse caso a prévia começa escondida; janela/aba aparecem normalmente.
  session.screenSurface = screenSurface(track);
  ownPreview = session.screenSurface !== 'monitor';
  for (const p of session.peers.values()) p.senders.screen = p.pc.addTrack(track, stream);
  for (const p of session.peers.values()) setTimeout(() => applySenderLimits(p), 1500);
  pushState();
  renderAll();
  toast(`Compartilhando a tela em até ${L.height}p a ${L.fps} qps${S.me.plus ? ' (Papo Plus)' : ''}.`);
}

/** Tipo do que está sendo compartilhado: 'monitor' (tela inteira), 'window', 'browser' ou '' (desconhecido).
 * O app do Windows (Electron) nem sempre preenche displaySurface; lá o rótulo da faixa é o id da fonte ("screen:…"). */
export function screenSurface(track) {
  const s = track?.getSettings?.().displaySurface;
  if (s) return s;
  const label = String(track?.label || '');
  if (/^screen:/i.test(label)) return 'monitor';
  if (/^window:/i.test(label)) return 'window';
  return '';
}

function stopScreen() {
  if (!session?.screen) return;
  for (const p of session.peers.values()) { if (p.senders.screen) { try { p.pc.removeTrack(p.senders.screen); } catch { /* ignora */ } p.senders.screen = null; } }
  session.screen.getTracks().forEach((t) => t.stop());
  session.screen = null;
  session.screenSurface = '';
  pushState();
  renderAll();
}

export async function setPref(key, value) {
  prefs[key] = value;
  savePrefs();
  if (!session) return;
  if (['inputId', 'noiseSuppression', 'echoCancellation', 'autoGainControl'].includes(key) && session.mic) {
    try {
      const mic = await getMic(session.channelId);
      const track = mic.getAudioTracks()[0];
      for (const p of session.peers.values()) await p.senders.mic?.replaceTrack(track);
      session.mic.getTracks().forEach((t) => t.stop());
      session.mic = mic;
      applyMicEnabled();
      watchLevel(S.me.id, mic);
    } catch (e) { toast(`Não foi possível trocar o microfone (${mediaError(e)}).`, 'error'); }
  }
  if (key === 'outputId') {
    for (const p of session.peers.values()) for (const a of p.audioEls.values()) a.setSinkId?.(value || '').catch(() => {});
  }
  if (key === 'cameraId' && session.cam) {
    try {
      const cam = await getCam();
      const track = cam.getVideoTracks()[0];
      for (const p of session.peers.values()) await p.senders.cam?.replaceTrack(track);
      session.cam.getTracks().forEach((t) => t.stop());
      session.cam = cam;
      renderCallStage();
    } catch (e) { toast(`Não foi possível trocar a câmera (${mediaError(e)}).`, 'error'); }
  }
}

// Aparelho conectado/desconectado no meio da chamada (fone Bluetooth, webcam USB…).
navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
  if (!session) return;
  const devs = await enumerate();
  if (prefs.inputId && !devs.some((d) => d.kind === 'audioinput' && d.deviceId === prefs.inputId)) {
    toast('O microfone escolhido foi desconectado. Usando o padrão do sistema.');
    await setPref('inputId', '');
  }
  if (prefs.outputId && !devs.some((d) => d.kind === 'audiooutput' && d.deviceId === prefs.outputId)) {
    toast('A saída de áudio escolhida foi desconectada. Usando o padrão do sistema.');
    await setPref('outputId', '');
  }
});

// Atalhos (valem durante a chamada, em qualquer tela): Ctrl+Shift+M microfone, Ctrl+Shift+D ensurdecer.
document.addEventListener('keydown', (e) => {
  if (!session || !(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'm') { e.preventDefault(); toggleMute(); }
  else if (k === 'd') { e.preventDefault(); toggleDeafen(); }
});

// ===================================================================== quem está falando
const levels = new Map(); // userId -> { analyser, data, src, loudAt }
function ac() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}
function watchLevel(userId, stream) {
  if (!stream || !stream.getAudioTracks().length) return;
  try {
    const a = ac();
    const old = levels.get(userId);
    if (old) { try { old.src.disconnect(); } catch { /* ignora */ } }
    const src = a.createMediaStreamSource(stream);
    const analyser = a.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    levels.set(userId, { analyser, src, data: new Uint8Array(analyser.fftSize), loudAt: 0 });
  } catch { /* sem Web Audio */ }
}
setInterval(() => {
  if (!session) return;
  const now = Date.now();
  for (const [uid, l] of levels) {
    l.analyser.getByteTimeDomainData(l.data);
    let sum = 0;
    for (const v of l.data) { const x = (v - 128) / 128; sum += x * x; }
    const rms = Math.sqrt(sum / l.data.length);
    const st = S.voice.get(session.channelId)?.get(uid);
    const isMe = uid === S.me.id;
    const silent = isMe ? prefs.muted || prefs.deafened || !session.mic : st?.muted;
    if (rms > 0.02 && !silent) l.loudAt = now;
    const on = !silent && now - l.loudAt < 350; // pequena "memória" evita o anel piscando entre sílabas
    if (on !== speaking.has(uid)) {
      if (on) speaking.add(uid); else speaking.delete(uid);
      document.querySelectorAll(`[data-voice-uid="${uid}"]`).forEach((el) => el.classList.toggle('speaking', on));
    }
  }
}, 100);
export const isSpeaking = (uid) => speaking.has(uid);

// ===================================================================== qualidade da conexão (ping real)
const pingClass = (ms) => (ms == null ? '' : ms < 150 ? 'good' : ms < 300 ? 'ok' : 'bad');
function paintPing() {
  const ms = session?.rtt ?? null;
  for (const el of document.querySelectorAll('[data-ping]')) {
    el.textContent = ms == null ? '' : ms < 1 ? '< 1 ms' : `${ms} ms`;
    el.dataset.q = pingClass(ms);
    el.closest('[data-ping-tip]')?.setAttribute('data-tip', ms == null ? 'Medindo a conexão…' : `Ping médio: ${ms} ms`);
  }
}
setInterval(async () => {
  if (!session) return;
  const s = session;
  let sum = 0;
  let n = 0;
  for (const p of s.peers.values()) {
    try {
      const stats = await p.pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && typeof r.currentRoundTripTime === 'number') { sum += r.currentRoundTripTime; n++; }
      });
    } catch { /* conexão fechando */ }
  }
  if (session !== s) return;
  s.rtt = n ? Math.round((sum / n) * 1000) : null;
  paintPing();
}, 3000);

// ===================================================================== estado da conexão
/** { kind: 'connecting'|'reconnecting'|'failed'|'ok', text } */
function connectionStatus() {
  if (!session) return null;
  if (session.joining) return { kind: 'connecting', text: 'Conectando…' };
  if (document.body.classList.contains('offline')) return { kind: 'reconnecting', text: 'Reconectando ao servidor…' };
  const peers = [...session.peers.values()];
  if (peers.some((p) => p.pc.connectionState === 'failed')) return { kind: 'failed', text: 'Falha na conexão' };
  if (peers.some((p) => p.pc.connectionState === 'disconnected')) return { kind: 'reconnecting', text: 'Reconectando…' };
  if (peers.some((p) => ['new', 'connecting'].includes(p.pc.connectionState))) return { kind: 'connecting', text: 'Conectando…' };
  return { kind: 'ok', text: 'Voz conectada' };
}
const peerState = (uid) => session?.peers.get(uid)?.pc.connectionState || null;

// ===================================================================== painel "Voz conectada" (barra lateral)
export function renderVoicePanel(slot) {
  if (slot) panelEl = slot;
  if (!panelEl) return;
  clear(panelEl);
  if (!session) return;
  const f = findChannel(session.channelId);
  const st = connectionStatus();
  const where = f ? (f.server ? `${f.channel.name} / ${f.server.name}` : `Chamada com ${f.channel.name}`) : 'Canal de voz';
  panelEl.append(h('div', { class: 'voice-panel', attrs: { 'data-testid': 'voice-panel' } },
    h('div', { class: 'vp-top' },
      h('div', { class: ['vp-status', st.kind !== 'ok' && st.kind], attrs: { 'data-ping-tip': '', 'data-testid': 'voice-status', 'data-state': st.kind } },
        icon('signal', 16),
        h('span', { text: st.text }),
        h('span', { class: 'vp-ping', dataset: { ping: '' } })),
      st.kind === 'failed' ? iconBtn('refresh', 'Tentar conectar de novo', () => retryConnections(), { size: 16 }) : null,
      iconBtn('phoneOff', 'Desconectar', () => leave(), { size: 18, cls: 'vp-leave', danger: true })),
    h('button', {
      class: 'vp-where', type: 'button', text: where, attrs: { 'data-tip': 'Mostrar a chamada' },
      on: { click: () => import('./nav.js').then(({ go }) => {
        if (!session) return;
        if (f?.server) { go(f.server.id, S.current.serverId === f.server.id ? S.current.channelId : null); setStageMode('full'); } else go(null, session.channelId);
      }) },
    }),
    h('div', { class: 'vp-tools' },
      h('button', { class: ['btn', 'small', session.cam ? 'active-tool' : 'secondary'], type: 'button', attrs: { 'data-testid': 'toggle-camera', 'aria-pressed': String(!!session.cam) }, on: { click: toggleCamera } }, icon(session.cam ? 'video' : 'videoOff', 16), ' Câmera'),
      h('button', { class: ['btn', 'small', session.screen ? 'active-tool' : 'secondary'], type: 'button', attrs: { 'data-testid': 'toggle-screen', 'aria-pressed': String(!!session.screen) }, on: { click: toggleScreen } }, icon(session.screen ? 'screenOff' : 'screen', 16), session.screen ? ' Parar' : ' Tela'))));
  paintPing();
}

// ===================================================================== palco da chamada (persistente)
function streamFor(uid, streamId) {
  if (!streamId || !session) return null;
  const s = session.peers.get(uid)?.streams.get(streamId);
  return s && s.getVideoTracks().some((t) => t.readyState === 'live' && !t.muted) ? s : null;
}

function videoFor(key, stream, mirror) {
  let v = videoEls.get(key);
  if (!v) {
    v = h('video', { autoplay: true, playsInline: true, muted: true, attrs: { playsinline: true, muted: true } });
    v.muted = true;
    // A proporção real só é conhecida quando chegam os primeiros quadros (e muda se a janela compartilhada mudar).
    v.addEventListener('loadedmetadata', () => scheduleLayout());
    v.addEventListener('resize', () => scheduleLayout());
    videoEls.set(key, v);
  }
  if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  v.classList.toggle('mirror', !!mirror);
  return v;
}

// Destaque: o bloco que a pessoa fixou; sem isso, a tela compartilhada mais recente (a menos que escolha "grade").
let pinned = null;
let gridOnly = false;
let ownPreview = true; // mostrar a prévia da própria tela compartilhada (escondida por padrão quando é a tela inteira)
function togglePin(key) { pinned = pinned === key ? null : key; if (pinned) gridOnly = false; renderCallStage(); }
function setOwnPreview(on) { ownPreview = on; renderCallStage(); }
/**
 * Tela cheia de um bloco ou da chamada inteira.
 * Com a chamada já em tela cheia, o bloco entra POR CIMA dela (tela cheia aninhada), ainda dentro do clique: sair do
 * bloco volta para a chamada em tela cheia. Antes saía da tela cheia e pedia de novo depois — no app do Windows o
 * segundo pedido chegava sem o clique e era recusado, deixando a janela em tela cheia com a chamada em tamanho normal.
 */
export function toggleFullscreen(el) {
  const cur = document.fullscreenElement;
  if (cur === el) { document.exitFullscreen().catch(() => {}); return; }
  if (cur && !cur.contains(el)) {
    // Outro elemento que não contém este (não acontece pela interface, que fica coberta): sai e tenta entrar.
    document.exitFullscreen().then(() => el.requestFullscreen?.()).catch(() => {});
    return;
  }
  el.requestFullscreen?.().catch((e) => toast('Não foi possível entrar em tela cheia: ' + e.message, 'error'));
}
/** O botão de tela cheia de cada bloco mostra "Sair da tela cheia" quando é ele que está em tela cheia. */
function syncTileFsButtons() {
  for (const b of stageEl?.querySelectorAll('.tile-tool.fs-tool') || []) {
    const on = b.closest('.tile') === document.fullscreenElement;
    const label = on ? 'Sair da tela cheia' : 'Tela cheia';
    b.setAttribute('aria-label', label); b.dataset.tip = label;
    b.classList.toggle('on', on);
  }
}

/** Blocos da chamada: câmera (ou avatar) de cada pessoa + uma tela por quem compartilha. */
function computeTiles() {
  const f = findChannel(session.channelId);
  const states = [...(S.voice.get(session.channelId)?.values() || [])].sort((a, b) => a.joinedAt - b.joinedAt);
  if (!states.some((s) => s.userId === S.me.id)) states.unshift({ userId: S.me.id, muted: prefs.muted, deafened: prefs.deafened, video: !!session.cam, screen: !!session.screen, joinedAt: 0 });
  const tiles = [];
  for (const st of states) {
    const isMe = st.userId === S.me.id;
    const live = isMe ? { ...st, muted: prefs.muted || !session.mic, deafened: prefs.deafened } : st;
    const screen = isMe ? session.screen : st.screen ? streamFor(st.userId, st.screenStream) : null;
    const cam = isMe ? session.cam : st.video ? streamFor(st.userId, st.camStream) : null;
    if (screen || (!isMe && st.screen)) tiles.push({ key: st.userId + ':screen', st: live, stream: screen, kind: 'screen', waiting: !screen, hidden: isMe && !!screen && !ownPreview });
    tiles.push({ key: st.userId + ':cam', st: live, stream: cam, kind: 'cam', mirror: isMe });
  }
  if (f?.dm?.recipient && !states.some((s) => s.userId === f.dm.recipient.id)) {
    tiles.push({ key: 'ringing', st: { userId: f.dm.recipient.id }, placeholder: 'Chamando…', kind: 'cam' });
  }
  return { f, states, tiles };
}

let stageDirty = false;
let stageParts = null; // { top, body, controls, handle }
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleLayout()) : null;

export function setStage(el) {
  stageEl = el;
  stageParts = {
    top: h('div', { class: 'stage-top' }),
    body: h('div', { class: 'stage-body' }),
    controls: h('div', { class: 'stage-controls' }),
    handle: h('div', { class: 'stage-resize', attrs: { role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Ajustar a altura da chamada', tabindex: '0' } }),
  };
  el.append(stageParts.top, stageParts.body, stageParts.controls, stageParts.handle);
  ro?.observe(stageParts.body);
  setupDockResize(stageParts.handle);
  renderCallStage();
}

/** Element.append nativo escreve "null"/"false" como texto: aqui os itens condicionais vazios são ignorados. */
function appendKids(el, ...kids) { el.append(...kids.filter((k) => k != null && k !== false && k !== '')); }

export function renderCallStage() {
  if (!stageEl || !stageParts) return;
  const main = stageEl.parentElement;
  const fsEl = document.fullscreenElement;
  // Um BLOCO em tela cheia: recriar o palco o tiraria da tela cheia. Só redesenha quando ele sair — a não ser que o
  // próprio bloco tenha acabado (ex.: a pessoa parou de compartilhar), aí sai da tela cheia na hora.
  if (session && fsEl && fsEl !== stageEl && stageEl.contains(fsEl)) {
    const keys = new Set(computeTiles().tiles.filter((t) => t.stream).map((t) => t.key));
    if (!keys.has(fsEl.dataset.key)) document.exitFullscreen().catch(() => {});
    stageDirty = true;
    return;
  }
  stageDirty = false;
  for (const p of Object.values(stageParts)) if (p !== stageParts.handle) clear(p);
  stageEl.classList.toggle('hidden', !session);
  main?.classList.toggle('call-full', !!session && viewMode === 'full');
  if (!session) { stageEl.classList.remove('focus', 'mode-full', 'mode-docked', 'mode-mini'); return; }
  for (const m of ['full', 'docked', 'mini']) stageEl.classList.toggle('mode-' + m, viewMode === m);
  stageEl.classList.toggle('minimized', viewMode === 'mini');
  const mini = viewMode === 'mini';
  const { f, states, tiles } = computeTiles();
  if (pinned && !tiles.some((t) => t.key === pinned)) pinned = null;
  const screens = tiles.filter((t) => t.kind === 'screen');
  // Destaque automático: a tela mais recente de OUTRA pessoa (ou a sua, se a prévia estiver visível).
  const shown = screens.filter((t) => !t.hidden);
  const focusKey = pinned || (!gridOnly && shown.length ? shown[shown.length - 1].key : null);
  const focus = !mini && tiles.length > 1 && focusKey ? tiles.find((t) => t.key === focusKey) : null;
  stageEl.classList.toggle('focus', !!focus);

  const used = new Set();
  const fsTool = (tile) => {
    const b = h('button', { class: 'icon-btn tile-tool fs-tool', type: 'button', attrs: { 'aria-label': 'Tela cheia', 'data-tip': 'Tela cheia' }, on: { click: (e) => { e.stopPropagation(); toggleFullscreen(tile); } } },
      icon('expand', 16, 'fs-enter'), icon('shrink', 16, 'fs-exit'));
    return b;
  };
  const tileEl = (t, big = false) => {
    const uid = t.st.userId;
    const isMe = uid === S.me.id;
    const u = isMe ? S.me : S.users.get(uid);
    const name = nameOf(uid);
    const remote = !isMe && !t.placeholder;
    const isPinned = pinned === t.key;
    const ps = remote ? peerState(uid) : null;
    const linking = remote && ps && ps !== 'connected';
    const label = (t.kind === 'screen' ? 'Tela de ' : '') + name + (isMe && t.kind !== 'screen' ? ' (você)' : '');
    const tile = h('div', {
      class: ['tile', t.stream ? 'has-video' : 'no-video', t.kind === 'screen' && 'screen', speaking.has(uid) && t.kind !== 'screen' && 'speaking',
        t.placeholder && 'placeholder', isPinned && 'pinned', big && 'big', remote && t.kind === 'cam' && userMutedLocally(uid) && 'local-muted', linking && 'linking'],
      dataset: t.kind === 'screen' || t.placeholder ? { key: t.key } : { voiceUid: uid, key: t.key },
      style: u?.accentColor && !t.stream ? { '--tile-accent': u.accentColor } : null,
      attrs: { tabindex: '0', role: 'button', 'aria-pressed': String(isPinned), 'data-testid': 'tile-' + t.key, 'aria-label': label + (isPinned ? ' (em destaque; Enter para tirar)' : ' (Enter para destacar)') },
    });
    if (t.hidden) {
      tile.classList.add('preview-off');
      tile.append(h('div', { class: 'tile-center' },
        icon('screen', mini ? 22 : 36, 'tile-screen-icon'),
        mini ? null : h('span', { class: 'tile-calling', text: 'Você está compartilhando a tela inteira' }),
        mini || !big ? null : h('span', { class: 'tile-note', text: 'A prévia fica escondida para não virar um espelho infinito da sua própria tela. Quem assiste vê normalmente.' }),
        mini ? null : h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'show-own-preview' }, on: { click: (e) => { e.stopPropagation(); setOwnPreview(true); } } }, icon('eye', 16), ' Mostrar prévia')));
    } else if (t.stream) { tile.append(videoFor(t.key, t.stream, t.mirror)); used.add(t.key); }
    else {
      tile.append(h('div', { class: 'tile-center' },
        t.kind === 'screen' ? icon('screen', mini ? 22 : 36, 'tile-screen-icon') : avatarEl(u, mini ? 36 : big ? 112 : 80, { cls: 'tile-avatar' }),
        t.placeholder ? h('span', { class: 'tile-calling', text: t.placeholder })
          : t.waiting ? h('span', { class: 'tile-calling', text: 'Carregando a transmissão…' })
            : linking && !mini ? h('span', { class: 'tile-calling', text: ps === 'failed' ? 'Sem conexão' : 'Conectando…' }) : null));
    }
    const status = t.kind === 'screen' ? null
      : t.st.deafened ? icon('headphonesOff', 14, 'red')
        : t.st.muted ? icon('micOff', 14, 'red') : null;
    tile.append(h('div', { class: 'tile-label' },
      t.kind === 'screen' ? h('span', { class: 'live-badge', text: 'AO VIVO' }) : null,
      h('span', { class: 'ellipsis', text: label, style: { color: t.kind === 'screen' ? null : userColor(uid) } }),
      status,
      remote && t.kind === 'cam' && userMutedLocally(uid) ? h('span', { attrs: { 'data-tip': 'Silenciado só para você' } }, icon('eyeOff', 14)) : null));
    if (!t.placeholder && !mini) {
      tile.append(h('div', { class: 'tile-tools' },
        iconBtn('pin', isPinned ? 'Tirar do destaque' : 'Destacar', (e) => { e.stopPropagation(); togglePin(t.key); }, { size: 16, active: isPinned, cls: 'tile-tool' }),
        t.stream && !t.hidden ? fsTool(tile) : null,
        isMe && t.kind === 'screen' && t.stream && !t.hidden && session.screenSurface === 'monitor' ? iconBtn('eyeOff', 'Esconder a prévia', (e) => { e.stopPropagation(); setOwnPreview(false); }, { size: 16, cls: 'tile-tool' }) : null,
        remote && t.kind === 'cam' ? iconBtn('headphones', 'Volume de ' + name, (e) => { e.stopPropagation(); openVolumeMenu(uid, e.currentTarget); }, { size: 16, cls: 'tile-tool' }) : null));
    }
    if (!t.placeholder) {
      tile.addEventListener('click', (e) => { if (!e.target.closest('.tile-tools')) { if (mini) setStageMode(lastBigMode); else togglePin(t.key); } });
      tile.addEventListener('dblclick', () => { if (t.stream && !t.hidden) toggleFullscreen(tile); });
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePin(t.key); }
        if ((e.key === 'f' || e.key === 'F') && t.stream && !t.hidden) toggleFullscreen(tile);
      });
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [
          { label: isPinned ? 'Tirar do destaque' : 'Destacar', icon: 'pin', onClick: () => togglePin(t.key) },
          t.stream && !t.hidden && { label: 'Tela cheia', icon: 'expand', onClick: () => toggleFullscreen(tile) },
          isMe && t.kind === 'screen' && t.stream && { label: t.hidden ? 'Mostrar a prévia' : 'Esconder a prévia', icon: t.hidden ? 'eye' : 'eyeOff', onClick: () => setOwnPreview(!!t.hidden) },
          remote && t.kind === 'cam' && 'sep',
          remote && t.kind === 'cam' && { label: 'Volume…', icon: 'headphones', onClick: () => openVolumeMenu(uid, { x: e.clientX, y: e.clientY }) },
          remote && t.kind === 'cam' && { label: userMutedLocally(uid) ? 'Reativar som para mim' : 'Silenciar para mim', checked: userMutedLocally(uid), onClick: () => setUserMutedLocally(uid, !userMutedLocally(uid)) },
          !isMe && 'sep',
          !isMe && { label: 'Ver perfil', onClick: () => import('./profile.js').then((p) => p.openProfileCard(uid, tile, f?.server?.id ?? null)) },
        ]);
      });
    }
    return tile;
  };

  if (focus) {
    const rest = tiles.filter((t) => t !== focus);
    stageParts.body.append(h('div', { class: 'stage-focus' },
      h('div', { class: 'stage-spotlight' }, tileEl(focus, true)),
      rest.length ? h('div', { class: 'stage-strip', attrs: { 'aria-label': 'Outros participantes' } }, rest.map((t) => tileEl(t))) : null));
  } else {
    stageParts.body.append(h('div', { class: ['stage-grid', 'n' + Math.min(tiles.length, 9)] }, tiles.map((t) => tileEl(t))));
  }
  for (const k of [...videoEls.keys()]) if (!used.has(k)) { videoEls.get(k).srcObject = null; videoEls.delete(k); }

  // ---- barra de cima
  const title = f ? (f.server ? f.channel.name : `Chamada com ${f.channel.name}`) : 'Chamada';
  const peopleCount = states.length;
  const live = screens.length;
  const st = connectionStatus();
  const stageFs = document.fullscreenElement === stageEl;
  appendKids(stageParts.top,
    h('span', { class: 'stage-icon' }, icon(f?.server ? 'speaker' : 'phone', 16)),
    h('span', { class: 'stage-title ellipsis', text: title }),
    h('span', { class: 'stage-meta', text: `${peopleCount} ${peopleCount === 1 ? 'pessoa' : 'pessoas'}${live ? ` · ${live} ${live === 1 ? 'tela' : 'telas'} ao vivo` : ''}` }),
    h('span', { class: ['stage-conn', st.kind], attrs: { 'data-testid': 'stage-status', 'data-state': st.kind } },
      st.kind === 'ok' ? null : h('span', { class: 'stage-conn-dot' }), st.kind === 'ok' ? null : h('span', { text: st.text }),
      st.kind === 'failed' ? h('button', { class: 'btn link small', type: 'button', text: 'Tentar de novo', on: { click: () => retryConnections() } }) : null),
    h('span', { class: 'stage-ping', attrs: { 'data-ping-tip': '' } }, icon('signal', 14), h('span', { dataset: { ping: '' } })),
    session.screen ? h('span', { class: 'stage-sharing' }, h('span', { class: 'live-dot' }), h('span', { text: 'Você está compartilhando' }),
      h('button', { class: 'btn danger small', type: 'button', text: 'Parar', attrs: { 'data-testid': 'stop-screen' }, on: { click: stopScreen } })) : null,
    h('span', { class: 'spacer' }),
    !mini && tiles.length > 1 && (shown.length || pinned) ? iconBtn(focus ? 'users' : 'pin', focus ? 'Ver todos em grade' : 'Voltar ao destaque', () => { if (focus) { pinned = null; gridOnly = true; } else gridOnly = false; renderCallStage(); }, { size: 16, cls: 'stage-layout-btn' }) : null,
    !mini && f?.server && !stageFs ? iconBtn(viewMode === 'full' ? 'message' : 'speaker', viewMode === 'full' ? 'Mostrar a conversa' : 'Chamada em destaque', () => setStageMode(viewMode === 'full' ? 'docked' : 'full'), { size: 16, cls: 'stage-mode-btn' }) : null,
    !mini ? iconBtn(stageFs ? 'shrink' : 'expand', stageFs ? 'Sair da tela cheia' : 'Chamada em tela cheia', () => toggleFullscreen(stageEl), { size: 16, cls: 'stage-fs-btn' }) : null,
    !stageFs ? iconBtn(mini ? 'expand' : 'minimize', mini ? 'Expandir chamada' : 'Minimizar chamada', () => setStageMode(mini ? lastBigMode : 'mini'), { size: 16, cls: 'stage-min-btn' }) : null,
  );

  // ---- controles
  const split = (main, caret) => h('div', { class: 'ctl-split' }, main, caret);
  const noMic = !session.mic;
  appendKids(stageParts.controls,
    split(
      iconBtn(prefs.muted || noMic ? 'micOff' : 'mic', noMic ? 'Sem microfone — clique para tentar de novo' : prefs.muted ? 'Ativar microfone' : 'Silenciar microfone', toggleMute, { cls: ['round', (prefs.muted || noMic) && 'off'].filter(Boolean).join(' ') }),
      iconBtn('chevronDown', 'Dispositivos de áudio', (e) => { const r = e.currentTarget.getBoundingClientRect(); openAudioMenu(r.left, r.top - 8).catch(toastError); }, { size: 14, cls: 'ctl-caret' })),
    iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio' : 'Ensurdecer', toggleDeafen, { cls: ['round', prefs.deafened && 'off'].filter(Boolean).join(' ') }),
    split(
      iconBtn(session.cam ? 'video' : 'videoOff', session.cam ? 'Desligar câmera' : 'Ligar câmera', toggleCamera, { cls: ['round', session.cam && 'on'].filter(Boolean).join(' ') }),
      iconBtn('chevronDown', 'Escolher câmera', (e) => { const r = e.currentTarget.getBoundingClientRect(); openCameraMenu(r.left, r.top - 8).catch(toastError); }, { size: 14, cls: 'ctl-caret' })),
    iconBtn(session.screen ? 'screenOff' : 'screen', session.screen ? 'Parar de compartilhar' : 'Compartilhar tela', toggleScreen, { cls: ['round', session.screen && 'on'].filter(Boolean).join(' ') }),
    !mini ? iconBtn('gear', 'Configurações de voz e vídeo', () => import('./profile.js').then((p) => p.openUserSettings('voz')), { cls: 'round subtle' }) : null,
    iconBtn('phoneOff', 'Desconectar', () => leave(), { cls: 'round hangup' }));
  paintPing();
  applyDockHeight();
  scheduleLayout();
}
document.addEventListener('fullscreenchange', () => { if (session || stageDirty) renderCallStage(); syncTileFsButtons(); scheduleLayout(); });

/** Só a linha de estado (evita recriar o palco inteiro a cada mudança de ICE). */
function renderStageStatus() {
  if (!stageEl || !session) return;
  const st = connectionStatus();
  const el = stageEl.querySelector('.stage-conn');
  if (el && el.dataset.state !== st.kind) renderCallStage();
}

// ---- grade sob medida: maior bloco possível em 16:9 para N pessoas na área disponível
export function fitGrid(n, W, H, gap = 10, ratio = 16 / 9) {
  if (n <= 0 || W <= 0 || H <= 0) return { cols: 1, rows: 1, w: 0, h: 0 };
  let best = { cols: 1, rows: n, w: 0, h: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const maxW = (W - gap * (cols - 1)) / cols;
    const maxH = (H - gap * (rows - 1)) / rows;
    const w = Math.max(0, Math.min(maxW, maxH * ratio));
    if (w > best.w) best = { cols, rows, w, h: w / ratio };
  }
  best.w = Math.floor(best.w);
  best.h = Math.floor(best.h);
  return best;
}

let layoutRaf = 0;
function scheduleLayout() {
  if (layoutRaf) return;
  layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; layout(); });
}
function layout() {
  if (!stageEl || !session || !stageParts) return;
  const body = stageParts.body;
  const mini = viewMode === 'mini';
  const grid = body.querySelector('.stage-grid');
  if (grid) {
    const cs = getComputedStyle(grid);
    const W = grid.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const H = grid.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const n = grid.children.length;
    const fit = mini ? { w: 128, h: 72 } : fitGrid(n, W, H, 10);
    // Em telas muito baixas, um mínimo legível (a grade rola em vez de virar selos minúsculos).
    const w = Math.max(fit.w, mini ? 0 : Math.min(200, W));
    grid.style.setProperty('--tile-w', w + 'px');
    grid.style.setProperty('--tile-h', Math.round(mini ? fit.h : w * 9 / 16) + 'px');
  }
  // Pouca altura e largura sobrando (chamada acoplada, janela baixa): os outros participantes vão para uma coluna ao
  // lado e o destaque fica com a altura toda (embaixo, a faixa deixava a tela compartilhada minúscula).
  const focusEl = body.querySelector('.stage-focus');
  if (focusEl) focusEl.classList.toggle('side', !mini && !!focusEl.querySelector('.stage-strip') && body.clientHeight < 420 && body.clientWidth > 640);
  const spot = body.querySelector('.stage-spotlight');
  if (spot) {
    const tile = spot.firstElementChild;
    const v = tile?.querySelector('video');
    const ratio = v?.videoWidth && v?.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
    const fit = fitGrid(1, spot.clientWidth, spot.clientHeight, 0, Math.min(3, Math.max(0.5, ratio)));
    spot.style.setProperty('--spot-w', fit.w + 'px');
    spot.style.setProperty('--spot-h', fit.h + 'px');
  }
  // Um <video> movido de lugar no DOM pode pausar: garante que continua tocando.
  for (const v of body.querySelectorAll('video')) if (v.paused && v.srcObject) v.play().catch(() => {});
}
window.addEventListener('resize', () => scheduleLayout());

// ---- altura do palco acoplado (arrastar a borda de baixo)
function dockHeight() {
  const v = Number(localStorage.getItem(DOCK_KEY));
  return Number.isFinite(v) && v >= 160 ? v : null;
}
function applyDockHeight() {
  if (!stageEl) return;
  const v = viewMode === 'docked' ? dockHeight() : null;
  if (v) stageEl.style.setProperty('--dock-h', v + 'px'); else stageEl.style.removeProperty('--dock-h');
}
function setupDockResize(handle) {
  let startY = 0;
  let startH = 0;
  const move = (e) => {
    const max = Math.max(200, (stageEl.parentElement?.clientHeight || window.innerHeight) - 160);
    const next = Math.round(Math.min(max, Math.max(160, startH + (e.clientY - startY))));
    stageEl.style.setProperty('--dock-h', next + 'px');
    scheduleLayout();
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.body.classList.remove('resizing-stage');
    const hNow = parseInt(stageEl.style.getPropertyValue('--dock-h'), 10);
    if (hNow) try { localStorage.setItem(DOCK_KEY, String(hNow)); } catch { /* ignora */ }
  };
  handle.addEventListener('pointerdown', (e) => {
    if (viewMode !== 'docked') return;
    e.preventDefault();
    startY = e.clientY;
    startH = stageEl.getBoundingClientRect().height;
    document.body.classList.add('resizing-stage');
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  handle.addEventListener('keydown', (e) => {
    if (viewMode !== 'docked' || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const cur = stageEl.getBoundingClientRect().height;
    const next = Math.max(160, cur + (e.key === 'ArrowDown' ? 40 : -40));
    stageEl.style.setProperty('--dock-h', next + 'px');
    try { localStorage.setItem(DOCK_KEY, String(Math.round(next))); } catch { /* ignora */ }
    scheduleLayout();
  });
}

function renderAll() {
  renderVoicePanel();
  renderCallStage();
  emit('voice');
}

// ===================================================================== chamadas em DM (toque)
let ringModal = null;
function closeRingModal() { ringModal?.close(); ringModal = null; }

export function onCallRing({ channelId, from }) {
  if (session?.channelId === channelId) return;
  closeRingModal();
  const dnd = S.me.presenceSetting === 'dnd';
  if (!dnd) startRinging();
  ringModal = modal({
    title: 'Chamada recebida',
    cls: 'ring-modal',
    dismissable: false,
    body: h('div', { class: 'ring-body' }, avatarEl(from, 96, { cls: 'ringing' }), h('h3', { text: from.displayName }), h('p', { class: 'muted', text: session ? 'está te ligando… (atender encerra a chamada atual)' : 'está te ligando…' })),
    actions: [
      { label: 'Recusar', kind: 'danger', onClick: () => { stopRinging(); ringModal = null; POST('/api/voice/decline', { channelId }).catch(() => {}); } },
      { label: 'Atender', kind: 'success', onClick: () => { stopRinging(); ringModal = null; import('./nav.js').then(({ go }) => go(null, channelId)); joinChannel(channelId); } },
    ],
    onClose: () => stopRinging(),
  });
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && !dnd) {
    try { new Notification('Papo — chamada recebida', { body: `${from.displayName} está te ligando`, tag: 'call-' + channelId }); } catch { /* ignora */ }
  }
}
export function onCallCancel({ channelId }) {
  stopRinging();
  if (ringModal) closeRingModal();
  if (session?.channelId === channelId) renderCallStage();
}
export function onCallDeclined({ channelId, userId }) {
  if (session?.channelId === channelId && userId !== S.me.id) toast(`${nameOf(userId, null)} recusou a chamada.`);
  if (userId === S.me.id) { stopRinging(); closeRingModal(); }
}

/** Atualização de estado de voz vinda do servidor. */
export function onVoiceState({ channelId, userId, state }) {
  if (!S.voice.has(channelId)) S.voice.set(channelId, new Map());
  const room = S.voice.get(channelId);
  const had = room.has(userId);
  if (state) room.set(userId, state); else room.delete(userId);
  if (!room.size) S.voice.delete(channelId);
  if (session && session.channelId === channelId && userId !== S.me.id) {
    if (!had && state && soundOn()) sounds.join();
    if (had && !state) {
      if (soundOn()) sounds.leave();
      const p = session.peers.get(userId);
      if (p) { closePeer(p); session.peers.delete(userId); }
    }
  }
  renderCallStage();
  renderVoicePanel();
}

export function onVoiceKicked({ channelId, reason }) {
  if (session?.channelId === channelId) {
    teardown();
    renderAll();
    toast(reason === 'elsewhere' ? 'Você entrou em uma chamada em outra janela ou aparelho.' : 'Você foi desconectado da voz.', reason === 'elsewhere' ? 'info' : 'error');
  }
}

// ===================================================================== testes de dispositivo (configurações)
let testStream = null;
let testTimer = null;
const enumerate = async () => { try { return await navigator.mediaDevices.enumerateDevices(); } catch { return []; } };

/**
 * Lista TODOS os dispositivos de mídia com o nome verdadeiro.
 * Sem permissão de microfone o navegador só devolve um item genérico sem nome por tipo ("Microfone 1",
 * "Alto-falante 1"). Por isso, se faltarem nomes, pedimos o microfone por um instante só para liberar a lista.
 */
export async function listDevices({ askPermission = true } = {}) {
  let devs = await enumerate();
  const unnamed = (kinds) => devs.some((d) => kinds.includes(d.kind) && !d.label);
  if (askPermission && navigator.mediaDevices?.getUserMedia && (unnamed(['audioinput', 'audiooutput']) || !devs.length)) {
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop());
    } catch { /* sem permissão: mostramos o que o navegador deixar */ }
    devs = await enumerate();
  }
  return devs;
}

/** "Padrão - Fone X" / "Communications - ..." viram o nome simples; "default" e "communications" são atalhos repetidos. */
const VIRTUAL_IDS = new Set(['default', 'communications']);
const cleanLabel = (l) => String(l || '').replace(/^(Padr[aã]o|Default|Communications|Comunica[cç][oõ]es)\s*[-–:]\s*/i, '').trim();

/** Dispositivos de um tipo, sem repetições, prontos para exibir: [{ id, name }] + nome do padrão do sistema. */
export function devicesOfKind(devs, kind) {
  const fallbackName = kind === 'audioinput' ? 'Microfone' : kind === 'audiooutput' ? 'Alto-falante' : 'Câmera';
  const list = devs.filter((d) => d.kind === kind);
  const def = list.find((d) => d.deviceId === 'default');
  const real = list.filter((d) => !VIRTUAL_IDS.has(d.deviceId));
  return {
    defaultName: def ? cleanLabel(def.label) : '',
    items: real.map((d, i) => ({ id: d.deviceId, name: d.label ? cleanLabel(d.label) : `${fallbackName} ${i + 1}` })),
  };
}

/** Menu de clique direito nos botões de microfone e fone: entrada, saída e supressão de ruído. */
export async function openAudioMenu(x, y) {
  const devs = await listDevices();
  const inp = devicesOfKind(devs, 'audioinput');
  const out = devicesOfKind(devs, 'audiooutput');
  const canSink = 'setSinkId' in HTMLMediaElement.prototype;
  const known = (list, id) => !id || list.items.some((d) => d.id === id);
  const curIn = known(inp, prefs.inputId) ? prefs.inputId : '';
  const curOut = known(out, prefs.outputId) ? prefs.outputId : '';
  const defLabel = (l) => 'Padrão do sistema' + (l.defaultName ? ` (${l.defaultName})` : '');
  contextMenu(x, y, [
    { header: 'Dispositivo de entrada' },
    { label: defLabel(inp), checked: curIn === '', onClick: () => setPref('inputId', '') },
    ...inp.items.map((d) => ({ label: d.name, checked: curIn === d.id, onClick: () => setPref('inputId', d.id) })),
    'sep',
    { header: 'Dispositivo de saída' },
    ...(canSink ? [
      { label: defLabel(out), checked: curOut === '', onClick: () => setPref('outputId', '') },
      ...out.items.map((d) => ({ label: d.name, checked: curOut === d.id, onClick: () => setPref('outputId', d.id) })),
    ] : [{ label: 'Este navegador não permite escolher a saída', disabled: true }]),
    'sep',
    { header: 'Qualidade do microfone' },
    { label: 'Supressão de ruído', checked: prefs.noiseSuppression !== false, onClick: () => toggleAudioPref('noiseSuppression') },
    { label: 'Cancelamento de eco', checked: prefs.echoCancellation !== false, onClick: () => toggleAudioPref('echoCancellation') },
    { label: 'Controle automático de volume', checked: prefs.autoGainControl !== false, onClick: () => toggleAudioPref('autoGainControl') },
  ], { cls: 'audio-menu' });
}

/** Seta ao lado da câmera: escolher qual câmera usar. */
async function openCameraMenu(x, y) {
  const cams = devicesOfKind(await listDevices({ askPermission: false }), 'videoinput');
  const cur = cams.items.some((d) => d.id === prefs.cameraId) ? prefs.cameraId : '';
  contextMenu(x, y, [
    { header: 'Câmera' },
    { label: 'Padrão do sistema', checked: cur === '', onClick: () => setPref('cameraId', '') },
    ...cams.items.map((d) => ({ label: d.name, checked: cur === d.id, onClick: () => setPref('cameraId', d.id) })),
    ...(cams.items.length ? [] : [{ label: 'Nenhuma câmera encontrada', disabled: true }]),
  ], { cls: 'audio-menu' });
}

async function toggleAudioPref(key) {
  await setPref(key, prefs[key] === false);
  emit('voice-prefs');
}

export async function startMicTest(onLevel) {
  stopDeviceTest();
  testStream = await getMic();
  const a = ac();
  const analyser = a.createAnalyser();
  analyser.fftSize = 512;
  a.createMediaStreamSource(testStream).connect(analyser);
  const data = new Uint8Array(512);
  testTimer = setInterval(() => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
    onLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
  }, 80);
}
export async function startCamTest() {
  stopDeviceTest();
  testStream = await getCam();
  const v = h('video', { autoplay: true, playsInline: true, muted: true, class: 'mirror' });
  v.muted = true;
  v.srcObject = testStream;
  v.play().catch(() => {});
  return v;
}
export function stopDeviceTest() {
  clearInterval(testTimer);
  testStream?.getTracks().forEach((t) => t.stop());
  testStream = null;
}

// Informações para diagnóstico/testes automatizados.
export function debugInfo() {
  if (!session) return null;
  return {
    channelId: session.channelId,
    mode: viewMode,
    mic: !!session.mic, cam: !!session.cam, screen: !!session.screen,
    status: connectionStatus()?.kind,
    peers: [...session.peers.values()].map((p) => ({
      userId: p.userId, state: p.pc.connectionState, ice: p.pc.iceConnectionState, gen: p.gen,
      streams: [...p.streams.values()].map((s) => ({ id: s.id, audio: s.getAudioTracks().length, video: s.getVideoTracks().filter((t) => t.readyState === 'live').length })),
      audio: [...p.audioEls.values()].map((a) => ({ volume: a.volume, muted: a.muted })), // volume local desta pessoa
    })),
    rtt: session.rtt ?? null,
  };
}
export async function debugStats() {
  if (!session) return null;
  const out = [];
  for (const p of session.peers.values()) {
    const stats = await p.pc.getStats();
    let audioIn = 0; let videoIn = 0; let videoFrames = 0; let frameW = 0; let frameH = 0; let fps = 0;
    stats.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') audioIn += r.bytesReceived || 0;
      if (r.type === 'inbound-rtp' && r.kind === 'video') { videoIn += r.bytesReceived || 0; videoFrames += r.framesDecoded || 0; frameW = Math.max(frameW, r.frameWidth || 0); frameH = Math.max(frameH, r.frameHeight || 0); fps = Math.max(fps, r.framesPerSecond || 0); }
    });
    out.push({ userId: p.userId, audioIn, videoIn, videoFrames, frameW, frameH, fps });
  }
  return out;
}
export { myVoiceChannel };
