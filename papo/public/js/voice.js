// Voz, câmera e tela com WebRTC em malha (cada participante conecta direto com os outros; até 6).
// O servidor só repassa a sinalização (ofertas, respostas e candidatos ICE).
// Usa o padrão "negociação perfeita" para lidar com ofertas simultâneas.
import { h, icon, iconBtn, clear } from './dom.js';
import { S, emit, nameOf, findChannel, userColor, myVoiceChannel } from './state.js';
import { POST, getConnId } from './api.js';
import { toast, toastError, avatarEl, modal, contextMenu, popout } from './ui.js';
import { sounds, startRinging, stopRinging } from './sounds.js';

const PREF_KEY = 'papo.voice';
export const prefs = Object.assign({
  muted: false, deafened: false, inputId: '', outputId: '', cameraId: '',
  noiseSuppression: true, echoCancellation: true, autoGainControl: true,
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })());
const savePrefs = () => localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
const soundOn = () => localStorage.getItem('papo.sounds') !== '0' && S.me?.presenceSetting !== 'dnd';

let session = null;
let stageEl = null;
let panelEl = null;
let minimized = false;
const videoEls = new Map();
const speaking = new Set();
let audioCtx = null;

export const inCall = () => !!session;
export const currentRoom = () => session?.channelId ?? null;

export function setStage(el) { stageEl = el; renderCallStage(); }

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
  return navigator.mediaDevices.getUserMedia(micConstraints(channelId));
}
async function getCam() {
  return navigator.mediaDevices.getUserMedia({
    video: { deviceId: prefs.cameraId ? { exact: prefs.cameraId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
    audio: false,
  });
}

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
// Lembrado entre chamadas (por pessoa). Vai de 0% a 100% (o navegador não permite passar de 100% sem trocar o
// caminho do áudio, o que atrapalharia a escolha do dispositivo de saída).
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
    return;
  }
  if (!getConnId()) { toast('Conectando ao servidor… tente de novo em instantes.', 'error'); return; }
  if (session) await leave(true);
  stopRinging();
  closeRingModal();
  let mic = null;
  try { mic = await getMic(channelId); } catch (e) {
    toast(`Sem acesso ao microfone (${e.name === 'NotAllowedError' ? 'permissão negada' : e.message}). Você entrou só para ouvir.`, 'error', 6000);
  }
  session = { channelId, peers: new Map(), mic, cam: null, screen: null, iceServers: S.iceServers, screenLimits: S.limits.screen, audioLimits: { bitrate: findChannel(channelId)?.channel?.audioBitrate || 64000 }, sendQueue: Promise.resolve(), joining: true };
  applyMicEnabled();
  watchLevel(S.me.id, mic);
  renderAll();
  try {
    const res = await POST('/api/voice/join', { channelId, muted: prefs.muted || !mic, deafened: prefs.deafened });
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
  levels.clear();
  speaking.clear();
}

/** Reentra após reconexão do tempo real (nova conexão SSE). */
export async function rejoinAfterReconnect() {
  if (!session || session.joining) return;
  try {
    const res = await POST('/api/voice/join', { channelId: session.channelId, muted: prefs.muted || !session.mic, deafened: prefs.deafened });
    setRoomStates(session.channelId, res.participants);
    pushState();
    for (const p of res.participants) if (p.userId !== S.me.id && !session.peers.has(p.userId)) createPeer(p.userId, true);
  } catch (e) {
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

function createPeer(userId, initiator) {
  const pc = new RTCPeerConnection({ iceServers: session.iceServers || [] });
  const peer = {
    userId, pc, polite: S.me.id > userId, makingOffer: false, ignoreOffer: false, tracksAdded: false,
    streams: new Map(), audioEls: new Map(), senders: {}, queue: Promise.resolve(),
  };
  session.peers.set(userId, peer);
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      signal(userId, { description: pc.localDescription });
    } catch (e) { console.warn('[negociação]', e); } finally { peer.makingOffer = false; }
  };
  pc.onicecandidate = ({ candidate }) => { if (candidate) signal(userId, { candidate: candidate.toJSON() }); };
  pc.ontrack = (e) => onTrack(peer, e);
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') pc.restartIce();
    renderVoicePanel();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') applySenderLimits(peer);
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
    if (session.audioLimits?.codec === 'opus') {
      try {
        const transceiver = pc.getTransceivers().find((t) => t.sender === peer.senders.mic);
        const codecs = RTCRtpSender.getCapabilities('audio')?.codecs || [];
        const opus = codecs.filter((c) => c.mimeType?.toLowerCase() === 'audio/opus');
        if (opus.length && transceiver?.setCodecPreferences) transceiver.setCodecPreferences([...opus, ...codecs.filter((c) => !opus.includes(c))]);
      } catch { /* codec preferencial indisponível neste navegador */ }
    }
  }
  else if (!pc.getTransceivers().some((t) => t.receiver.track?.kind === 'audio')) pc.addTransceiver('audio', { direction: 'recvonly' });
  if (session.cam) peer.senders.cam = pc.addTrack(session.cam.getVideoTracks()[0], session.cam);
  if (session.screen) peer.senders.screen = pc.addTrack(session.screen.getVideoTracks()[0], session.screen);
}

function closePeer(peer) {
  try { peer.pc.close(); } catch { /* ignora */ }
  for (const a of peer.audioEls.values()) { a.srcObject = null; a.remove(); }
  levels.delete(peer.userId);
}

export function onSignal({ from, channelId, data }) {
  if (!session || session.channelId !== channelId) return;
  const peer = session.peers.get(from) || createPeer(from, false);
  peer.queue = peer.queue.then(() => handleSignal(peer, data)).catch((e) => console.warn('[sinal recebido]', e));
}

async function handleSignal(peer, { description, candidate }) {
  const pc = peer.pc;
  if (pc.signalingState === 'closed') return;
  if (description) {
    const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) return;
    await pc.setRemoteDescription(description);
    if (description.type === 'offer') {
      if (!peer.tracksAdded) addLocalTracks(peer);
      await pc.setLocalDescription();
      signal(peer.userId, { description: pc.localDescription });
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
  e.track.addEventListener('unmute', () => renderCallStage());
  e.track.addEventListener('ended', () => renderCallStage());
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
        params.degradationPreference = maxFramerate > 30 ? 'maintain-framerate' : 'balanced';
      }
      await sender.setParameters(params);
    } catch { /* ainda negociando: aplicado depois */ }
  };
  set(peer.senders.screen, L.bitrate || (L.fps > 30 ? 6_000_000 : 2_500_000), L.fps);
  set(peer.senders.cam, 1_200_000, 30);
  set(peer.senders.mic, session?.audioLimits?.bitrate || 64000, null);
}

// ===================================================================== controles
export function toggleMute() {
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

export async function toggleCamera() {
  if (!session) return;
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
      for (const p of session.peers.values()) p.senders.cam = p.pc.addTrack(track, cam);
    } catch (e) {
      POST('/api/voice/state', { video: false }).catch(() => {});
      toast(`Não foi possível ligar a câmera (${e.name === 'NotAllowedError' ? 'permissão negada' : e.message}).`, 'error');
      return;
    }
  }
  pushState();
  renderAll();
}

export async function toggleScreen() {
  if (!session) return;
  if (session.screen) return stopScreen();
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('Seu navegador não permite compartilhar a tela.', 'error'); return; }
  const L = session.screenLimits || { width: 1280, height: 720, fps: 30 };
  let stream;
  try {
    await POST('/api/voice/state', { screen: true });
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: L.width, max: L.width }, height: { ideal: L.height, max: L.height }, frameRate: { ideal: L.fps, max: L.fps } },
      audio: false,
    });
  } catch (e) {
    POST('/api/voice/state', { screen: false }).catch(() => {});
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Não foi possível compartilhar a tela: ' + e.message, 'error');
    return;
  }
  if (!session) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0];
  track.contentHint = L.fps > 30 ? 'motion' : 'detail';
  try { await track.applyConstraints({ width: { max: L.width }, height: { max: L.height }, frameRate: { max: L.fps } }); } catch { /* ignora */ }
  track.addEventListener('ended', () => stopScreen());
  session.screen = stream;
  for (const p of session.peers.values()) p.senders.screen = p.pc.addTrack(track, stream);
  for (const p of session.peers.values()) setTimeout(() => applySenderLimits(p), 1500);
  pushState();
  renderAll();
  toast(`Compartilhando a tela em até ${L.height}p a ${L.fps} qps${S.me.plus ? ' (Papo Plus)' : ''}.`);
}

function stopScreen() {
  if (!session?.screen) return;
  for (const p of session.peers.values()) { if (p.senders.screen) { try { p.pc.removeTrack(p.senders.screen); } catch { /* ignora */ } p.senders.screen = null; } }
  session.screen.getTracks().forEach((t) => t.stop());
  session.screen = null;
  pushState();
  renderAll();
}

export async function setPref(key, value) {
  prefs[key] = value;
  savePrefs();
  if (!session) return;
  if (['inputId', 'noiseSuppression', 'echoCancellation', 'autoGainControl'].includes(key) && session.mic) {
    try {
      const mic = await getMic();
      const track = mic.getAudioTracks()[0];
      for (const p of session.peers.values()) await p.senders.mic?.replaceTrack(track);
      session.mic.getTracks().forEach((t) => t.stop());
      session.mic = mic;
      applyMicEnabled();
      watchLevel(S.me.id, mic);
    } catch (e) { toastError(e); }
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
    } catch (e) { toastError(e); }
  }
}

// ===================================================================== quem está falando
const levels = new Map(); // userId -> { analyser, data }
function ac() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}
function watchLevel(userId, stream) {
  if (!stream || !stream.getAudioTracks().length) return;
  try {
    const a = ac();
    const src = a.createMediaStreamSource(stream);
    const analyser = a.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    levels.set(userId, { analyser, data: new Uint8Array(analyser.fftSize) });
  } catch { /* sem Web Audio */ }
}
setInterval(() => {
  if (!session) return;
  for (const [uid, l] of levels) {
    l.analyser.getByteTimeDomainData(l.data);
    let sum = 0;
    for (const v of l.data) { const x = (v - 128) / 128; sum += x * x; }
    const rms = Math.sqrt(sum / l.data.length);
    const st = S.voice.get(session.channelId)?.get(uid);
    const isMe = uid === S.me.id;
    const silent = isMe ? prefs.muted || prefs.deafened : st?.muted;
    const now = rms > 0.025 && !silent;
    if (now !== speaking.has(uid)) {
      if (now) speaking.add(uid); else speaking.delete(uid);
      document.querySelectorAll(`[data-voice-uid="${uid}"]`).forEach((el) => el.classList.toggle('speaking', now));
    }
  }
}, 120);
export const isSpeaking = (uid) => speaking.has(uid);

// ===================================================================== qualidade da conexão (ping real)
// Média do tempo de ida e volta (RTT) das conexões com os participantes, lida das estatísticas do WebRTC.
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

// ===================================================================== painel "Voz conectada"
export function renderVoicePanel(slot) {
  if (slot) panelEl = slot;
  if (!panelEl) return;
  clear(panelEl);
  if (!session) return;
  const f = findChannel(session.channelId);
  const peers = [...session.peers.values()];
  const connecting = session.joining || peers.some((p) => ['new', 'connecting'].includes(p.pc.connectionState));
  const failed = peers.some((p) => p.pc.connectionState === 'failed');
  const where = f ? (f.server ? `${f.channel.name} / ${f.server.name}` : `Chamada com ${f.channel.name}`) : 'Canal de voz';
  panelEl.append(h('div', { class: 'voice-panel', attrs: { 'data-testid': 'voice-panel' } },
    h('div', { class: 'vp-top' },
      h('div', { class: ['vp-status', connecting && 'connecting', failed && 'failed'], attrs: { 'data-ping-tip': '' } },
        icon('signal', 16),
        h('span', { text: failed ? 'Falha na conexão' : connecting ? 'Conectando…' : 'Voz conectada' }),
        h('span', { class: 'vp-ping', dataset: { ping: '' } })),
      iconBtn('phoneOff', 'Desconectar', () => leave(), { size: 18, cls: 'vp-leave', danger: true })),
    h('button', {
      class: 'vp-where', type: 'button', text: where,
      on: { click: () => import('./nav.js').then(({ go }) => (f?.server ? go(f.server.id, null) : go(null, session.channelId))) },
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
  return s && s.getVideoTracks().some((t) => t.readyState === 'live') ? s : null;
}

function videoFor(key, stream, mirror) {
  let v = videoEls.get(key);
  if (!v) {
    v = h('video', { autoplay: true, playsInline: true, muted: true, attrs: { playsinline: true, muted: true } });
    v.muted = true;
    videoEls.set(key, v);
  }
  if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  v.classList.toggle('mirror', !!mirror);
  return v;
}

// Destaque: o bloco que a pessoa fixou; sem isso, a tela compartilhada mais recente (a menos que escolha "grade").
let pinned = null;
let gridOnly = false;
function togglePin(key) { pinned = pinned === key ? null : key; if (pinned) gridOnly = false; renderCallStage(); }
function tileFullscreen(tile) {
  if (document.fullscreenElement === tile) document.exitFullscreen().catch(() => {});
  else tile.requestFullscreen?.().catch(() => {});
}

let stageDirty = false;
export function renderCallStage() {
  if (!stageEl) return;
  // Um bloco em tela cheia: recriar o palco o tiraria da tela cheia. Redesenha quando a pessoa sair dela.
  const fsEl = document.fullscreenElement;
  if (session && fsEl && fsEl !== stageEl && stageEl.contains(fsEl)) { stageDirty = true; return; }
  stageDirty = false;
  clear(stageEl);
  stageEl.classList.toggle('hidden', !session);
  if (!session) { pinned = null; gridOnly = false; return; }
  stageEl.classList.toggle('minimized', minimized);
  const f = findChannel(session.channelId);
  const states = [...(S.voice.get(session.channelId)?.values() || [])].sort((a, b) => a.joinedAt - b.joinedAt);
  if (!states.some((s) => s.userId === S.me.id)) states.unshift({ userId: S.me.id, muted: prefs.muted, deafened: prefs.deafened, video: !!session.cam, screen: !!session.screen });
  const tiles = [];
  for (const st of states) {
    const isMe = st.userId === S.me.id;
    const screen = isMe ? session.screen : st.screen ? streamFor(st.userId, st.screenStream) : null;
    const cam = isMe ? session.cam : st.video ? streamFor(st.userId, st.camStream) : null;
    if (screen) tiles.push({ key: st.userId + ':screen', st, stream: screen, kind: 'screen' });
    tiles.push({ key: st.userId + ':cam', st, stream: cam, kind: 'cam', mirror: isMe });
  }
  if (f?.dm?.recipient && !states.some((s) => s.userId === f.dm.recipient.id)) {
    tiles.push({ key: 'ringing', st: { userId: f.dm.recipient.id }, placeholder: 'Chamando…' });
  }
  if (pinned && !tiles.some((t) => t.key === pinned)) pinned = null;
  const screens = tiles.filter((t) => t.kind === 'screen');
  const focusKey = pinned || (!gridOnly && screens.length ? screens[screens.length - 1].key : null);
  const focus = !minimized && tiles.length > 1 && focusKey ? tiles.find((t) => t.key === focusKey) : null;
  stageEl.classList.toggle('focus', !!focus);

  const used = new Set();
  const tileEl = (t, big = false) => {
    const uid = t.st.userId;
    const isMe = uid === S.me.id;
    const u = isMe ? S.me : S.users.get(uid);
    const name = nameOf(uid);
    const remote = !isMe && !t.placeholder;
    const isPinned = pinned === t.key;
    const label = (t.kind === 'screen' ? 'Tela de ' : '') + name + (isMe && t.kind !== 'screen' ? ' (você)' : '');
    const tile = h('div', {
      class: ['tile', t.stream ? 'has-video' : 'no-video', t.kind === 'screen' && 'screen', speaking.has(uid) && t.kind !== 'screen' && 'speaking', t.placeholder && 'placeholder', isPinned && 'pinned', big && 'big', remote && t.kind === 'cam' && userMutedLocally(uid) && 'local-muted'],
      dataset: t.kind === 'screen' || t.placeholder ? {} : { voiceUid: uid },
      attrs: { tabindex: '0', role: 'button', 'aria-pressed': String(isPinned), 'data-testid': 'tile-' + t.key, 'aria-label': label + (isPinned ? ' (em destaque; Enter para tirar)' : ' (Enter para destacar)') },
    });
    if (t.stream) { tile.append(videoFor(t.key, t.stream, t.mirror)); used.add(t.key); }
    else tile.append(h('div', { class: 'tile-center' }, avatarEl(u, minimized ? 40 : big ? 112 : 72, { cls: 'tile-avatar' }), t.placeholder ? h('span', { class: 'tile-calling', text: t.placeholder }) : null));
    const status = t.kind === 'screen' ? null
      : t.st.deafened ? icon('headphonesOff', 14, 'red')
        : t.st.muted ? icon('micOff', 14, 'red') : null;
    tile.append(h('div', { class: 'tile-label' },
      t.kind === 'screen' ? h('span', { class: 'live-badge', text: 'AO VIVO' }) : null,
      h('span', { class: 'ellipsis', text: label, style: { color: t.kind === 'screen' ? null : userColor(uid) } }),
      status,
      remote && t.kind === 'cam' && userMutedLocally(uid) ? h('span', { attrs: { 'data-tip': 'Silenciado só para você' } }, icon('eyeOff', 14)) : null));
    if (!t.placeholder && !minimized) {
      const tools = h('div', { class: 'tile-tools' },
        iconBtn('pin', isPinned ? 'Tirar do destaque' : 'Destacar', (e) => { e.stopPropagation(); togglePin(t.key); }, { size: 16, active: isPinned, cls: 'tile-tool' }),
        t.stream ? iconBtn('expand', 'Tela cheia', (e) => { e.stopPropagation(); tileFullscreen(tile); }, { size: 16, cls: 'tile-tool' }) : null,
        remote && t.kind === 'cam' ? iconBtn('headphones', 'Volume de ' + name, (e) => { e.stopPropagation(); openVolumeMenu(uid, e.currentTarget); }, { size: 16, cls: 'tile-tool' }) : null);
      tile.append(tools);
    }
    if (!t.placeholder) {
      tile.addEventListener('click', (e) => { if (!e.target.closest('.tile-tools')) togglePin(t.key); });
      tile.addEventListener('dblclick', () => { if (t.stream) tileFullscreen(tile); });
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePin(t.key); }
        if ((e.key === 'f' || e.key === 'F') && t.stream) tileFullscreen(tile);
      });
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [
          { label: isPinned ? 'Tirar do destaque' : 'Destacar', icon: 'pin', onClick: () => togglePin(t.key) },
          t.stream && { label: 'Tela cheia', icon: 'expand', onClick: () => tileFullscreen(tile) },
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

  let body;
  if (focus) {
    const rest = tiles.filter((t) => t !== focus);
    body = h('div', { class: 'stage-focus' },
      h('div', { class: 'stage-spotlight' }, tileEl(focus, true)),
      h('div', { class: 'stage-strip', attrs: { 'aria-label': 'Outros participantes' } }, rest.map((t) => tileEl(t))));
  } else {
    const n = tiles.length;
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
    body = h('div', { class: ['stage-grid', 'n' + Math.min(n, 6)], style: { '--cols': String(cols) } }, tiles.map((t) => tileEl(t)));
  }
  for (const k of [...videoEls.keys()]) if (!used.has(k)) { videoEls.get(k).srcObject = null; videoEls.delete(k); }

  const title = f ? (f.server ? f.channel.name : `Chamada com ${f.channel.name}`) : 'Chamada';
  const peopleCount = states.length;
  const live = screens.length;
  stageEl.append(
    h('div', { class: 'stage-top' },
      h('span', { class: 'stage-icon' }, icon(f?.server ? 'speaker' : 'phone', 16)),
      h('span', { class: 'stage-title ellipsis', text: title }),
      h('span', { class: 'stage-meta', text: `${peopleCount} ${peopleCount === 1 ? 'pessoa' : 'pessoas'}${live ? ` · ${live} ${live === 1 ? 'tela' : 'telas'} ao vivo` : ''}` }),
      h('span', { class: 'stage-ping', attrs: { 'data-ping-tip': '' } }, icon('signal', 14), h('span', { dataset: { ping: '' } })),
      h('span', { class: 'spacer' }),
      !minimized && tiles.length > 1 && (screens.length || pinned) ? iconBtn(focus ? 'users' : 'expand', focus ? 'Ver todos em grade' : 'Voltar ao destaque', () => { if (focus) { pinned = null; gridOnly = true; } else gridOnly = false; renderCallStage(); }, { size: 16, cls: 'stage-layout-btn' }) : null,
      !minimized ? iconBtn('screen', document.fullscreenElement === stageEl ? 'Sair da tela cheia' : 'Chamada em tela cheia', () => tileFullscreen(stageEl), { size: 16 }) : null,
      iconBtn(minimized ? 'expand' : 'minimize', minimized ? 'Expandir chamada' : 'Minimizar chamada', () => { minimized = !minimized; renderCallStage(); }, { size: 16 })),
    body,
    h('div', { class: 'stage-controls' },
      h('div', { class: 'ctl-split' },
        iconBtn(prefs.muted ? 'micOff' : 'mic', prefs.muted ? 'Ativar microfone' : 'Silenciar microfone', toggleMute, { cls: ['round', prefs.muted && 'off'].filter(Boolean).join(' ') }),
        iconBtn('chevronDown', 'Dispositivos de áudio', (e) => { const r = e.currentTarget.getBoundingClientRect(); openAudioMenu(r.left, r.top - 8).catch(toastError); }, { size: 14, cls: 'ctl-caret' })),
      iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio' : 'Ensurdecer', toggleDeafen, { cls: ['round', prefs.deafened && 'off'].filter(Boolean).join(' ') }),
      iconBtn(session.cam ? 'video' : 'videoOff', session.cam ? 'Desligar câmera' : 'Ligar câmera', toggleCamera, { cls: ['round', session.cam && 'on'].filter(Boolean).join(' ') }),
      iconBtn(session.screen ? 'screenOff' : 'screen', session.screen ? 'Parar de compartilhar' : 'Compartilhar tela', toggleScreen, { cls: ['round', session.screen && 'on'].filter(Boolean).join(' ') }),
      iconBtn('phoneOff', 'Desconectar', () => leave(), { cls: 'round hangup' })));
  paintPing();
}
document.addEventListener('fullscreenchange', () => { if (session || stageDirty) renderCallStage(); });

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
    body: h('div', { class: 'ring-body' }, avatarEl(from, 96, { cls: 'ringing' }), h('h3', { text: from.displayName }), h('p', { class: 'muted', text: 'está te ligando…' })),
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

export function onVoiceKicked({ channelId }) {
  if (session?.channelId === channelId) {
    teardown();
    renderAll();
    toast('Você foi desconectado da voz.', 'error');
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
    mic: !!session.mic, cam: !!session.cam, screen: !!session.screen,
    peers: [...session.peers.values()].map((p) => ({
      userId: p.userId, state: p.pc.connectionState, ice: p.pc.iceConnectionState,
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
