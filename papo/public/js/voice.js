// Voz, câmera e tela com WebRTC em malha (cada participante conecta direto com os outros; até 6).
// O servidor só repassa a sinalização (ofertas, respostas e candidatos ICE).
// Usa o padrão "negociação perfeita" para lidar com ofertas simultâneas.
import { h, icon, iconBtn, clear } from './dom.js';
import { S, emit, nameOf, findChannel, userColor, myVoiceChannel } from './state.js';
import { POST, getConnId } from './api.js';
import { toast, toastError, avatarEl, modal } from './ui.js';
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
function micConstraints() {
  return {
    audio: {
      deviceId: prefs.inputId ? { exact: prefs.inputId } : undefined,
      echoCancellation: prefs.echoCancellation !== false,
      noiseSuppression: prefs.noiseSuppression !== false,
      autoGainControl: prefs.autoGainControl !== false,
    },
    video: false,
  };
}
async function getMic() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite usar o microfone (é preciso HTTPS ou localhost).');
  return navigator.mediaDevices.getUserMedia(micConstraints());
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
  for (const p of session.peers.values()) for (const a of p.audioEls.values()) a.muted = prefs.deafened;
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
  try { mic = await getMic(); } catch (e) {
    toast(`Sem acesso ao microfone (${e.name === 'NotAllowedError' ? 'permissão negada' : e.message}). Você entrou só para ouvir.`, 'error', 6000);
  }
  session = { channelId, peers: new Map(), mic, cam: null, screen: null, iceServers: S.iceServers, screenLimits: S.limits.screen, sendQueue: Promise.resolve(), joining: true };
  applyMicEnabled();
  watchLevel(S.me.id, mic);
  renderAll();
  try {
    const res = await POST('/api/voice/join', { channelId, muted: prefs.muted || !mic, deafened: prefs.deafened });
    if (!session || session.channelId !== channelId) return;
    session.joining = false;
    session.iceServers = res.iceServers || [];
    session.screenLimits = res.screen || session.screenLimits;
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
  if (mic) peer.senders.mic = pc.addTrack(mic, session.mic);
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
    a.muted = prefs.deafened;
    if (prefs.outputId && a.setSinkId) a.setSinkId(prefs.outputId).catch(() => {});
    a.play().catch(() => {});
    peer.audioEls.set(stream.id, a);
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
      params.encodings[0].maxFramerate = maxFramerate;
      params.degradationPreference = maxFramerate > 30 ? 'maintain-framerate' : 'balanced';
      await sender.setParameters(params);
    } catch { /* ainda negociando: aplicado depois */ }
  };
  set(peer.senders.screen, L.fps > 30 ? 6_000_000 : 2_500_000, L.fps);
  set(peer.senders.cam, 1_200_000, 30);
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
      const cam = await getCam();
      if (!session) { cam.getTracks().forEach((t) => t.stop()); return; }
      session.cam = cam;
      const track = cam.getVideoTracks()[0];
      track.contentHint = 'motion';
      for (const p of session.peers.values()) p.senders.cam = p.pc.addTrack(track, cam);
    } catch (e) {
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
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: L.width, max: L.width }, height: { ideal: L.height, max: L.height }, frameRate: { ideal: L.fps, max: L.fps } },
      audio: false,
    });
  } catch (e) {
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
      h('div', { class: ['vp-status', connecting && 'connecting', failed && 'failed'] },
        icon('signal', 16),
        h('span', { text: failed ? 'Falha na conexão' : connecting ? 'Conectando…' : 'Voz conectada' })),
      iconBtn('phoneOff', 'Desconectar', () => leave(), { size: 18, cls: 'vp-leave', danger: true })),
    h('button', {
      class: 'vp-where', type: 'button', text: where,
      on: { click: () => import('./nav.js').then(({ go }) => (f?.server ? go(f.server.id, null) : go(null, session.channelId))) },
    }),
    h('div', { class: 'vp-tools' },
      h('button', { class: ['btn', 'small', session.cam ? 'active-tool' : 'secondary'], type: 'button', attrs: { 'data-testid': 'toggle-camera' }, on: { click: toggleCamera } }, icon(session.cam ? 'video' : 'videoOff', 16), ' Câmera'),
      h('button', { class: ['btn', 'small', session.screen ? 'active-tool' : 'secondary'], type: 'button', attrs: { 'data-testid': 'toggle-screen' }, on: { click: toggleScreen } }, icon('screen', 16), ' Tela'))));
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

export function renderCallStage() {
  if (!stageEl) return;
  clear(stageEl);
  stageEl.classList.toggle('hidden', !session);
  if (!session) return;
  stageEl.classList.toggle('minimized', minimized);
  const f = findChannel(session.channelId);
  const states = [...(S.voice.get(session.channelId)?.values() || [])].sort((a, b) => a.joinedAt - b.joinedAt);
  if (!states.some((s) => s.userId === S.me.id)) states.unshift({ userId: S.me.id, muted: prefs.muted, deafened: prefs.deafened, video: !!session.cam, screen: !!session.screen });
  const tiles = [];
  const used = new Set();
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
  const grid = h('div', { class: ['stage-grid', 'n' + Math.min(tiles.length, 6)] });
  for (const t of tiles) {
    const u = t.st.userId === S.me.id ? S.me : S.users.get(t.st.userId);
    const tile = h('div', {
      class: ['tile', t.stream ? 'has-video' : 'no-video', t.kind === 'screen' && 'screen', speaking.has(t.st.userId) && t.kind !== 'screen' && 'speaking', t.placeholder && 'placeholder'],
      dataset: t.kind === 'screen' || t.placeholder ? {} : { voiceUid: t.st.userId },
      attrs: { tabindex: '0', 'data-testid': 'tile-' + t.key, 'aria-label': (t.kind === 'screen' ? 'Tela de ' : '') + nameOf(t.st.userId) + (t.stream ? ' (clique para tela cheia)' : '') },
    });
    if (t.stream) { tile.append(videoFor(t.key, t.stream, t.mirror)); used.add(t.key); }
    else tile.append(avatarEl(u, minimized ? 40 : 72, { cls: 'tile-avatar' }));
    tile.append(h('div', { class: 'tile-label' },
      t.kind === 'screen' ? h('span', { class: 'live-badge', text: 'AO VIVO' }) : null,
      h('span', { text: (t.kind === 'screen' ? 'Tela de ' : '') + nameOf(t.st.userId), style: { color: t.kind === 'screen' ? null : userColor(t.st.userId) } }),
      t.placeholder ? h('span', { class: 'muted', text: ' — ' + t.placeholder }) : null,
      t.kind !== 'screen' && (t.st.deafened ? icon('headphonesOff', 14, 'red') : t.st.muted ? icon('micOff', 14, 'red') : null)));
    if (t.stream) {
      const fs = () => (document.fullscreenElement === tile ? document.exitFullscreen() : tile.requestFullscreen?.().catch(() => {}));
      tile.addEventListener('click', fs);
      tile.addEventListener('keydown', (e) => { if (e.key === 'Enter') fs(); });
    }
    grid.append(tile);
  }
  for (const k of [...videoEls.keys()]) if (!used.has(k)) { videoEls.get(k).srcObject = null; videoEls.delete(k); }
  const title = f ? (f.server ? f.channel.name : `Chamada com ${f.channel.name}`) : 'Chamada';
  stageEl.append(
    h('div', { class: 'stage-top' },
      icon(f?.server ? 'speaker' : 'phone', 16),
      h('span', { class: 'stage-title', text: title }),
      h('span', { class: 'muted small', text: `${states.length} na chamada` }),
      h('span', { class: 'spacer' }),
      iconBtn(minimized ? 'expand' : 'minimize', minimized ? 'Expandir chamada' : 'Minimizar chamada', () => { minimized = !minimized; renderCallStage(); }, { size: 16 })),
    grid,
    h('div', { class: 'stage-controls' },
      iconBtn(prefs.muted ? 'micOff' : 'mic', prefs.muted ? 'Ativar microfone' : 'Silenciar', toggleMute, { cls: ['round', prefs.muted && 'off'].filter(Boolean).join(' ') }),
      iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio' : 'Ensurdecer', toggleDeafen, { cls: ['round', prefs.deafened && 'off'].filter(Boolean).join(' ') }),
      iconBtn(session.cam ? 'video' : 'videoOff', session.cam ? 'Desligar câmera' : 'Ligar câmera', toggleCamera, { cls: ['round', session.cam && 'on'].filter(Boolean).join(' ') }),
      iconBtn(session.screen ? 'screenOff' : 'screen', session.screen ? 'Parar de compartilhar' : 'Compartilhar tela', toggleScreen, { cls: ['round', session.screen && 'on'].filter(Boolean).join(' ') }),
      iconBtn('phoneOff', 'Desconectar', () => leave(), { cls: 'round hangup' })));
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
export async function listDevices() {
  try { return await navigator.mediaDevices.enumerateDevices(); } catch { return []; }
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
    })),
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
