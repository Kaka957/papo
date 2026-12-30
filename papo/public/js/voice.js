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
//
// Friend-PC (Etapa 10), na MESMA malha de conexões (nenhuma infraestrutura nova):
//  - som do computador junto com a tela (app do Windows: sem as vozes da chamada; navegador: o que ele permitir);
//  - ponteiros e marcações por canais de dados de cada conexão (friendpc.js) — só uma camada sobre o vídeo;
//  - quem compartilha vê o que está enviando, quem está vendo, escolhe a qualidade e pode trocar ou parar na hora;
//  - o vídeo da tela fica pausado para quem não está olhando (economiza internet e processador de quem envia).
import { h, icon, iconBtn, clear } from './dom.js';
import { S, emit, on, nameOf, findChannel, userColor, myVoiceChannel, CHANNEL_PERM, canInChannel } from './state.js';
import { POST, getConnId, beacon } from './api.js';
import { toast, toastError, avatarEl, modal, contextMenu, popout, confirmDialog } from './ui.js';
import { sounds, startRinging, stopRinging } from './sounds.js';
import * as fpc from './friendpc.js';

const PREF_KEY = 'papo.voice';
export const prefs = Object.assign({
  muted: false, deafened: false, inputId: '', outputId: '', cameraId: '',
  noiseSuppression: true, echoCancellation: true, autoGainControl: true,
  screenQuality: 'auto', // qualidade da tela compartilhada: auto | text | motion | saver
}, (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })());
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* armazenamento indisponível */ } };
// Sons de voz e chamadas (entrar/sair, microfone): chave própria desde a Etapa 7; quem só tinha desligado os sons
// em geral (papo.sounds) continua sem eles.
const soundOn = () => (localStorage.getItem('papo.voiceSounds') ?? localStorage.getItem('papo.sounds')) !== '0' && S.me?.presenceSetting !== 'dnd';
// Toque de chamada recebida (Configurações > Notificações > Sons).
const ringOn = () => localStorage.getItem('papo.ringtone') !== '0';
// Qualidade da câmera (Configurações > Voz e vídeo): 'hd' = 720p (padrão) | 'sd' = 360p, economiza internet.
const camSize = () => (prefs.camQuality === 'sd' ? { width: 640, height: 360 } : { width: 1280, height: 720 });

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
/** O canal desligou o cancelamento de ruído? (aceita false ou 0: versões antigas do servidor mandavam o número) */
const channelNoiseOff = (ch) => ch?.noiseCancellation === false || ch?.noiseCancellation === 0;
function micConstraints(channelId = null) {
  const ch = channelId ? findChannel(channelId)?.channel : null;
  return {
    audio: {
      deviceId: prefs.inputId ? { exact: prefs.inputId } : undefined,
      echoCancellation: prefs.echoCancellation !== false,
      // Canal com cancelamento desligado vale para todos nele; ligado, vale a preferência de cada pessoa.
      noiseSuppression: channelNoiseOff(ch) ? false : prefs.noiseSuppression !== false,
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
    video: { deviceId: id ? { exact: id } : undefined, width: { ideal: camSize().width }, height: { ideal: camSize().height }, frameRate: { ideal: 30, max: 30 } },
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
  const enabled = !prefs.muted && !prefs.deafened && !speakBlocked();
  session?.mic?.getAudioTracks().forEach((t) => { t.enabled = enabled; });
}
/** Na chamada atual, as regras do canal não deixam esta pessoa falar (o servidor também a mantém muda). */
export const speakBlocked = () => !!session && session.canSpeak === false;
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
// O som da TELA de cada pessoa tem volume próprio (sv/sm): baixar o jogo do amigo não abaixa a voz dele.
export function screenVolume(uid) { const v = Number(volumes[uid]?.sv); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; }
export const screenMutedLocally = (uid) => !!volumes[uid]?.sm;
function applyPeerAudio(peer) {
  for (const a of peer.audioEls.values()) {
    const scr = a.dataset.kind === 'screen';
    a.volume = scr ? screenVolume(peer.userId) : userVolume(peer.userId);
    a.muted = prefs.deafened || (scr ? screenMutedLocally(peer.userId) : userMutedLocally(peer.userId));
  }
}
function storeVolume(uid, patch) {
  const next = { ...volumes[uid], ...patch };
  const plain = (next.v == null || next.v === 1) && !next.m && (next.sv == null || next.sv === 1) && !next.sm;
  if (plain) delete volumes[uid]; else volumes[uid] = next;
  saveVolumes();
  const p = session?.peers.get(uid);
  if (p) applyPeerAudio(p);
}
export function setUserVolume(uid, v) { storeVolume(uid, { v: Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 100) / 100 }); }
export function setUserMutedLocally(uid, m) { storeVolume(uid, { m: !!m }); renderCallStage(); emit('voice'); }
export function setScreenVolume(uid, v) { storeVolume(uid, { sv: Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 100) / 100 }); }
export function setScreenMutedLocally(uid, m) { storeVolume(uid, { sm: !!m }); renderCallStage(); }

/** Volume do som da tela que `uid` compartilha (só neste aparelho). */
export function openScreenVolumeMenu(uid, anchor) {
  const name = nameOf(uid);
  const value = h('span', { class: 'vol-value' });
  const range = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(screenVolume(uid) * 100), class: 'vol-range', attrs: { 'aria-label': 'Volume do som da tela de ' + name, 'data-testid': 'screen-volume' } });
  const mute = h('input', { type: 'checkbox', checked: screenMutedLocally(uid), attrs: { 'data-testid': 'screen-local-mute' } });
  const paint = () => { value.textContent = range.value + '%'; range.style.setProperty('--fill', range.value + '%'); };
  range.addEventListener('input', () => { setScreenVolume(uid, range.value / 100); paint(); });
  mute.addEventListener('change', () => setScreenMutedLocally(uid, mute.checked));
  paint();
  popout(anchor, h('div', { class: 'vol-menu' },
    h('div', { class: 'vol-head' }, h('span', { class: 'vol-icon' }, icon('screen', 20)), h('div', { class: 'vol-who' }, h('strong', { class: 'ellipsis', text: 'Som da tela de ' + name }), h('span', { class: 'muted small', text: 'Separado da voz. Só muda o que você ouve.' }))),
    h('div', { class: 'vol-row' }, h('span', { class: 'label', text: 'Volume' }), value),
    range,
    h('label', { class: 'check' }, mute, h('span', { text: 'Silenciar o som da tela para mim' }))),
  { placement: 'bottom', cls: 'vol-pop' });
}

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
  const joinCh = findChannel(channelId)?.channel;
  session = {
    channelId, peers: new Map(), mic, cam: null, screen: null, iceServers: S.iceServers || [], screenLimits: S.limits?.screen,
    audioLimits: { bitrate: joinCh?.audioBitrate || 64000 }, sendQueue: Promise.resolve(), joining: true,
    startedAt: Date.now(), pendingGen: new Map(),
    // Friend-PC: som do computador, interação e quem está vendo a minha tela
    screenAudio: null, screenAudioStatus: '', screenAudioReason: '', screenAudioMuted: false,
    screenInteract: false, screenBlocked: new Set(), watchers: new Map(), fpcRequests: new Set(),
    screenOut: null, screenIn: new Map(),
    canSpeak: canInChannel(joinCh, CHANNEL_PERM.SPEAK), // até a resposta do servidor, vale o que a estrutura do servidor diz
    micNoise: mic ? micConstraints(channelId).audio.noiseSuppression : null,
  };
  applyMicEnabled();
  watchLevel(S.me.id, mic);
  renderAll();
  try {
    const res = await POST('/api/voice/join', { channelId, muted: prefs.muted || !mic || !session.canSpeak, deafened: prefs.deafened, rtcSession: RTC_SESSION });
    if (!session || session.channelId !== channelId) return;
    session.joining = false;
    session.iceServers = res.iceServers || [];
    session.screenLimits = res.screen || session.screenLimits;
    session.audioLimits = res.audio || session.audioLimits;
    if (Number.isInteger(res.myPerms)) session.canSpeak = (res.myPerms & CHANNEL_PERM.SPEAK) !== 0;
    applyMicEnabled();
    if (!session.canSpeak) toast('Você entrou sem permissão para falar neste canal: seu microfone fica desligado.', 'info', 6000);
    // O servidor é quem manda na configuração do canal: se ela mudou desde que a tela foi montada, o microfone se ajusta.
    await applyChannelAudio();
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
  for (const w of session.watchers.values()) clearTimeout(w.timer);
  for (const p of session.peers.values()) closePeer(p);
  for (const s of [session.mic, session.cam, session.screen]) s?.getTracks().forEach((t) => t.stop());
  session.screenAudio?.stop();
  session = null;
  fpc.reset(); // marcações e ponteiros não ficam na memória depois da chamada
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
    const res = await POST('/api/voice/join', { channelId: s.channelId, muted: prefs.muted || !s.mic || speakBlocked(), deafened: prefs.deafened, rtcSession: RTC_SESSION });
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
    muted: prefs.muted || !session.mic || speakBlocked(), deafened: prefs.deafened,
    video: !!session.cam, screen: !!session.screen,
    camStream: session.cam?.id || null, screenStream: session.screen?.id || null,
    // Friend-PC: o servidor guarda e repassa; só vale para a minha própria transmissão.
    screenAudio: screenAudioLive(), screenInteract: !!session.screen && session.screenInteract,
    screenBlocked: session.screen ? [...session.screenBlocked] : [], screenSurface: session.screen ? SCREEN_SURFACES_SENT.has(session.screenSurface) ? session.screenSurface : '' : '',
  }).catch(() => {});
}
const SCREEN_SURFACES_SENT = new Set(['monitor', 'window', 'browser']);
/** Estou mandando o som do computador agora? (faixa viva e não pausada) */
const screenAudioLive = () => !!session?.screen && !!session.screenAudio && session.screenAudio.readyState === 'live' && !session.screenAudioMuted;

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
  // Friend-PC: dois canais de dados combinados (os dois lados criam com o mesmo id; nada a mais na sinalização).
  // 7 = confiável e em ordem (traços, destaques, limpar, "estou vendo"); 8 = rápido, sem reenvio (ponteiro).
  try {
    peer.dc = pc.createDataChannel('papo-fpc', { negotiated: true, id: 7, ordered: true });
    peer.dcLive = pc.createDataChannel('papo-fpc-live', { negotiated: true, id: 8, ordered: false, maxRetransmits: 0 });
    for (const ch of [peer.dc, peer.dcLive]) ch.onmessage = (e) => { if (session?.peers.get(userId) === peer) fpc.receive(userId, e.data); };
    peer.dc.onopen = () => { if (session?.peers.get(userId) === peer) fpc.peerOpen(userId); };
  } catch { /* sem canais de dados: a chamada funciona, só sem a interação */ }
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
  if (session.screen) {
    peer.senders.screen = pc.addTrack(session.screen.getVideoTracks()[0], session.screen);
    // O som do computador vai na MESMA transmissão da tela: quem recebe sabe que não é a voz.
    if (session.screenAudio?.readyState === 'live') peer.senders.screenAudio = pc.addTrack(session.screenAudio, session.screen);
  }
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
  for (const ch of [peer.dc, peer.dcLive]) { try { ch?.close(); } catch { /* ignora */ } }
  try { peer.pc.close(); } catch { /* ignora */ }
  for (const a of peer.audioEls.values()) { a.srcObject = null; a.remove(); }
  peer.audioEls.clear();
  const l = levels.get(peer.userId);
  if (l) { try { l.src.disconnect(); } catch { /* ignora */ } levels.delete(peer.userId); }
  speaking.delete(peer.userId);
  session?.screenIn.delete(peer.userId);
  // Conexão fechada = nada mais dessa pessoa na tela (ponteiro, marcações, pedido) e nada da tela dela aqui.
  fpc.forgetUser(peer.userId);
  if (session) {
    const w = session.watchers.get(peer.userId);
    if (w) { clearTimeout(w.timer); session.watchers.delete(peer.userId); }
    session.fpcRequests.delete(peer.userId);
  }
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

/** O som desta transmissão é o da TELA (e não a voz)? Vem junto com o vídeo da tela ou é a transmissão que a
 * pessoa anunciou como tela. */
function isScreenStream(uid, stream) {
  if (stream.getVideoTracks().length) return true;
  const st = session && S.voice.get(session.channelId)?.get(uid);
  return !!st?.screenStream && st.screenStream === stream.id;
}
/** Tira os players do som da tela que acabou (sem isso o elemento ficava preso na memória e podia duplicar). */
function cleanupScreenAudio(peer, onlyStreamId = null) {
  for (const [sid, a] of [...peer.audioEls]) {
    if (a.dataset.kind !== 'screen' || (onlyStreamId && sid !== onlyStreamId)) continue;
    if (onlyStreamId && peer.streams.get(sid)?.getAudioTracks().length) continue;
    a.srcObject = null;
    a.remove();
    peer.audioEls.delete(sid);
  }
}

function onTrack(peer, e) {
  const stream = e.streams[0] || new MediaStream([e.track]);
  peer.streams.set(stream.id, stream);
  if (e.track.kind === 'audio' && !peer.audioEls.has(stream.id)) {
    const kind = isScreenStream(peer.userId, stream) ? 'screen' : 'mic';
    const a = new Audio();
    a.autoplay = true;
    a.dataset.kind = kind;
    a.srcObject = stream;
    if (prefs.outputId && a.setSinkId) a.setSinkId(prefs.outputId).catch(() => {});
    a.play().catch(() => {});
    peer.audioEls.set(stream.id, a);
    applyPeerAudio(peer); // volume e "silenciar para mim" desta pessoa (a tela tem volume próprio)
    // Só a VOZ acende o anel de "falando": som de jogo ou vídeo não pode parecer que a pessoa está falando.
    if (kind === 'mic') watchLevel(peer.userId, stream);
    else stream.addEventListener('removetrack', () => cleanupScreenAudio(peer, stream.id));
  }
  const rerender = () => renderCallStage();
  e.track.addEventListener('unmute', rerender);
  e.track.addEventListener('mute', rerender);
  e.track.addEventListener('ended', rerender);
  stream.addEventListener('removetrack', rerender);
  renderCallStage();
}

/** Limites de qualidade: tela Grátis 720p/30, Plus 1080p/60 (ou menos, pela qualidade escolhida); câmera 720p/30. */
function applySenderLimits(peer) {
  const P = screenProfile(session?.screenLimits);
  const set = async (sender, maxBitrate, maxFramerate, pref = null, active = null) => {
    if (!sender?.track) return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = maxBitrate;
      if (Number.isFinite(maxFramerate)) {
        params.encodings[0].maxFramerate = maxFramerate;
        params.degradationPreference = pref || (maxFramerate > 30 ? 'maintain-framerate' : 'maintain-resolution');
      }
      if (active != null) params.encodings[0].active = active;
      await sender.setParameters(params);
      if (active != null) peer.screenPaused = !active;
    } catch { /* ainda negociando: aplicado depois */ }
  };
  set(peer.senders.screen, session?.debugCap ? Math.min(P.bitrate, session.debugCap) : P.bitrate, P.fps, P.pref, screenWanted(peer.userId));
  set(peer.senders.screenAudio, SCREEN_AUDIO_BITRATE, null);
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
  if (speakBlocked()) { toast('Você não tem permissão para falar neste canal.', 'error'); return; }
  if (session && !session.mic && prefs.muted === false) prefs.muted = true; // estava "mudo" por falta de microfone
  if (session && !session.mic && prefs.muted) {
    // Entrou só ouvindo (sem permissão/aparelho): tenta pegar o microfone agora.
    try {
      const mic = await getMic(session.channelId);
      if (!session) { mic.getTracks().forEach((t) => t.stop()); return; }
      session.mic = mic;
      session.micNoise = micConstraints(session.channelId).audio.noiseSuppression;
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

// ===================================================================== compartilhar a tela (Friend-PC)
const DEFAULT_SCREEN = { width: 1280, height: 720, fps: 30 };
const SCREEN_AUDIO_BITRATE = 128_000; // som do computador (música, jogo): mais que a voz
const PAUSE_AFTER_MS = 3000;          // quem não está olhando a tela há 3 s deixa de receber o vídeo dela
// Som do computador SEM o tratamento feito para voz (cancelamento de eco, supressão de ruído e volume automático
// estragam música e jogo) e pedindo para o navegador deixar de fora o som desta própria página (as vozes da chamada).
const SYSTEM_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, restrictOwnAudio: true, suppressLocalAudioPlayback: false };

/** Qualidades da tela: nunca passam do limite do plano (o servidor informa ao entrar) nem prometem mais que isso. */
export const SCREEN_QUALITY = {
  auto: { label: 'Automática', hint: 'O Papo escolhe pelo que você compartilha' },
  text: { label: 'Nitidez', hint: 'Textos, código e planilhas: prioriza a resolução' },
  motion: { label: 'Fluidez', hint: 'Jogos e vídeos: prioriza os quadros por segundo' },
  saver: { label: 'Economia', hint: 'Internet fraca: até 720p a 15 qps' },
};
export function screenProfile(limits, q = prefs.screenQuality) {
  const L = limits || DEFAULT_SCREEN;
  const base = { width: L.width, height: L.height, fps: L.fps, bitrate: L.bitrate || (L.fps > 30 ? 6_000_000 : 2_500_000) };
  if (q === 'text') return { ...base, fps: Math.min(base.fps, 30), hint: 'detail', pref: 'maintain-resolution' };
  if (q === 'motion') return { ...base, hint: 'motion', pref: 'maintain-framerate' };
  if (q === 'saver') return { width: Math.min(base.width, 1280), height: Math.min(base.height, 720), fps: Math.min(base.fps, 15), bitrate: Math.min(base.bitrate, 1_000_000), hint: 'detail', pref: 'maintain-resolution' };
  return { ...base, hint: base.fps > 30 ? 'motion' : 'detail', pref: base.fps > 30 ? 'maintain-framerate' : 'maintain-resolution' };
}

let capsPromise = null;
/**
 * O que este aparelho consegue mandar junto com a tela:
 *  - 'exclude-self': app do Windows atualizado — som do computador SEM o som do próprio app (as vozes da chamada);
 *  - 'browser': Chrome/Edge — o som que o navegador oferecer no seletor (aba; tela inteira só no Windows/ChromeOS);
 *  - 'update-app': app do Windows antigo (mandaria as vozes de volta: não pedimos o som);
 *  - 'unsupported': navegador ou sistema que não envia som com a tela.
 */
export function screenCaps() {
  capsPromise ||= (async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) return { video: false, systemAudio: 'unsupported', reason: 'Este navegador não permite compartilhar a tela.' };
    const native = window.papoNative;
    if (native) {
      if (typeof native.screen?.caps !== 'function') return { video: true, systemAudio: 'update-app', reason: 'Atualize o app do Papo para Windows para enviar o som do computador junto com a tela.' };
      try {
        const c = await native.screen.caps();
        return { video: true, systemAudio: c?.systemAudio === 'exclude-self' ? 'exclude-self' : 'unsupported', reason: String(c?.reason || 'Este computador não permite enviar o som junto com a tela.') };
      } catch {
        capsPromise = null;
        return { video: true, systemAudio: 'unsupported', reason: 'Não foi possível verificar o som do computador neste app.' };
      }
    }
    const chromium = !!navigator.userAgentData?.brands?.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand)) || /\b(Chrome|Edg)\//.test(navigator.userAgent);
    if (!chromium) return { video: true, systemAudio: 'unsupported', reason: 'Este navegador não envia o som junto com a tela. Use o Chrome, o Edge ou o app do Papo para Windows.' };
    return { video: true, systemAudio: 'browser', reason: '' };
  })();
  return capsPromise;
}

async function captureScreen(L, caps) {
  const wantAudio = caps.systemAudio === 'exclude-self' || caps.systemAudio === 'browser';
  const req = (audio) => ({
    video: { width: { ideal: L.width, max: L.width }, height: { ideal: L.height, max: L.height }, frameRate: { ideal: L.fps, max: L.fps } },
    audio: audio ? SYSTEM_AUDIO : false,
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
    ...(audio ? { systemAudio: 'include' } : {}),
  });
  try { return await navigator.mediaDevices.getDisplayMedia(req(wantAudio)); } catch (e) {
    // Navegador que não aceita o pedido de som: tenta só a tela (cancelar ou negar não chegam aqui).
    if (wantAudio && ['TypeError', 'NotSupportedError', 'OverconstrainedError'].includes(e?.name)) return navigator.mediaDevices.getDisplayMedia(req(false));
    throw e;
  }
}

/** O som capturado é seguro de mandar? 'on' | 'echo-risk' (pode levar as vozes da chamada) | 'none' | 'update-app' | 'unsupported'. */
function classifyScreenAudio(track, caps) {
  if (!track) return caps.systemAudio === 'update-app' || caps.systemAudio === 'unsupported' ? caps.systemAudio : 'none';
  if (caps.systemAudio === 'exclude-self') return 'on'; // o seletor do app captura sem o som do próprio app
  const st = track.getSettings?.() || {};
  if (String(st.deviceId || '').startsWith('web-contents-media-stream:')) return 'on'; // uma aba: só o som dela
  if (st.restrictOwnAudio === true) return 'on'; // o navegador confirmou que deixou esta página de fora
  return 'echo-risk';
}
function screenAudioReason(status, caps) {
  if (status === 'none') {
    return window.papoNative ? 'Você deixou "Incluir o som do computador" desligado. Use "Trocar" para escolher de novo.'
      : 'O som não foi incluído. No Chrome e no Edge, ligue a opção de compartilhar o áudio ao escolher a aba ou a tela (use "Trocar" para escolher de novo).';
  }
  if (status === 'update-app' || status === 'unsupported') return caps.reason;
  if (status === 'echo-risk') return 'O navegador não separa as vozes da chamada do som do computador: enviando, os outros ouviriam a própria voz de volta, com atraso. Para mandar só o som de um vídeo ou jogo, compartilhe uma aba ou use o app do Papo para Windows.';
  if (status === 'ended') return 'O som do computador parou de ser capturado (a saída de som mudou ou foi desconectada). Use "Trocar" para capturar de novo.';
  return '';
}

function screenError(e) {
  if (e?.name === 'AbortError') return; // fechou o seletor
  if (e?.name === 'NotAllowedError') {
    // Cancelar o seletor também chega como "não permitido": só avisa quando foi o sistema que bloqueou.
    if (/system/i.test(e.message || '')) toast('O sistema bloqueou a captura da tela. Libere o navegador nas configurações de privacidade do computador e tente de novo.', 'error', 8000);
    return;
  }
  const why = e?.name === 'NotReadableError' ? 'o sistema não deixou capturar (outro programa pode estar usando a captura)'
    : e?.name === 'NotFoundError' ? 'nenhuma tela ou janela disponível' : (e?.message || e?.name || 'erro desconhecido');
  toast('Não foi possível compartilhar a tela: ' + why, 'error', 7000);
}

let screenBusy = false;
export async function toggleScreen() {
  if (!session || screenBusy) return;
  if (session.screen) return stopScreen();
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('Seu navegador não permite compartilhar a tela.', 'error'); return; }
  const s = session;
  const L = s.screenLimits || DEFAULT_SCREEN;
  let stream;
  let caps;
  screenBusy = true;
  try {
    caps = await screenCaps();
    await POST('/api/voice/state', { screen: true });
    stream = await captureScreen(L, caps);
  } catch (e) {
    POST('/api/voice/state', { screen: false }).catch(() => {});
    screenError(e);
    return;
  } finally { screenBusy = false; }
  if (session !== s) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0];
  watchScreenTrack(track);
  session.screen = stream;
  // Tela inteira: a própria prévia, vista na mesma tela, vira um "espelho infinito" (a captura mostra a prévia, que mostra
  // a captura…). Nesse caso a prévia começa escondida; janela/aba aparecem normalmente.
  session.screenSurface = screenSurface(track);
  ownPreview = session.screenSurface !== 'monitor';
  setupScreenAudio(stream.getAudioTracks()[0] || null, caps);
  await applyScreenQuality(false);
  for (const p of session.peers.values()) {
    p.senders.screen = p.pc.addTrack(track, stream);
    if (session.screenAudio) p.senders.screenAudio = p.pc.addTrack(session.screenAudio, stream);
  }
  for (const p of session.peers.values()) setTimeout(() => applySenderLimits(p), 1500);
  pushState();
  renderAll();
  const P = screenProfile(L);
  const st = session.screenAudioStatus;
  toast(`Compartilhando a tela em até ${P.height}p a ${P.fps} qps${S.me.plus ? ' (Papo Plus)' : ''}${st === 'on' ? ', com o som do computador' : ''}.`);
  if (st === 'echo-risk') toast('O som do computador ficou pausado: o navegador o mandaria junto com as vozes da chamada. Veja as opções na barra da transmissão.', 'info', 8000);
}

/** A captura acabou sem a pessoa clicar em Parar (janela fechada, "Parar" do sistema, captura perdida). */
function watchScreenTrack(track) {
  track.addEventListener('ended', () => {
    if (session?.screen?.getVideoTracks()[0] !== track) return; // já trocada ou parada
    stopScreen();
    toast('O compartilhamento terminou: a janela compartilhada foi fechada ou a captura foi interrompida.', 'info', 6000);
  });
}

function setupScreenAudio(track, caps) {
  const s = session;
  s.screenAudio = track;
  s.screenAudioStatus = classifyScreenAudio(track, caps);
  s.screenAudioReason = screenAudioReason(s.screenAudioStatus, caps);
  // Com risco de eco, o som começa PAUSADO (a faixa manda silêncio); só vai se a pessoa escolher.
  s.screenAudioMuted = s.screenAudioStatus !== 'on';
  if (!track) return;
  try { track.contentHint = 'music'; } catch { /* ignora */ }
  track.enabled = !s.screenAudioMuted;
  track.addEventListener('ended', () => {
    const cur = session;
    if (!cur?.screen || cur.screenAudio !== track) return;
    for (const p of cur.peers.values()) if (p.senders.screenAudio) { try { p.pc.removeTrack(p.senders.screenAudio); } catch { /* ignora */ } p.senders.screenAudio = null; }
    try { cur.screen.removeTrack(track); } catch { /* ignora */ }
    cur.screenAudio = null;
    cur.screenAudioStatus = 'ended';
    cur.screenAudioReason = screenAudioReason('ended', {});
    pushState();
    renderAll();
    toast('O som do computador parou de ser capturado. A tela continua sendo compartilhada.', 'info', 6000);
  });
}

/** Pausa ou volta a mandar o som do computador (a tela continua). */
export function setScreenAudioMuted(m) {
  const s = session;
  if (!s?.screenAudio) return;
  s.screenAudioMuted = !!m;
  s.screenAudio.enabled = !s.screenAudioMuted;
  pushState();
  renderAll();
}
async function onScreenAudioClick() {
  const s = session;
  if (!s?.screen) return;
  if (!s.screenAudio) { toast(s.screenAudioReason || 'Sem o som do computador nesta transmissão.', 'info', 8000); return; }
  if (s.screenAudioStatus === 'echo-risk' && s.screenAudioMuted) {
    const go = await confirmDialog({ title: 'Enviar o som do computador?', message: s.screenAudioReason, confirmLabel: 'Enviar mesmo assim' });
    if (!go || session !== s) return;
  }
  setScreenAudioMuted(!s.screenAudioMuted);
}

/** Aplica a qualidade escolhida na captura (resolução e quadros) e nos envios. */
async function applyScreenQuality(senders = true) {
  const s = session;
  const track = s?.screen?.getVideoTracks()[0];
  if (!track) return;
  const P = screenProfile(s.screenLimits);
  try { track.contentHint = P.hint; } catch { /* ignora */ }
  try { await track.applyConstraints({ width: { max: P.width }, height: { max: P.height }, frameRate: { max: P.fps } }); } catch { /* ignora */ }
  if (senders && session === s) for (const p of s.peers.values()) applySenderLimits(p);
}
export async function setScreenQuality(q) {
  if (!SCREEN_QUALITY[q]) return;
  prefs.screenQuality = q;
  savePrefs();
  await applyScreenQuality();
  if (session?.screen) toast(`Qualidade da transmissão: ${SCREEN_QUALITY[q].label}.`);
  renderShareBar();
}

/** Troca o que está sendo compartilhado sem parar a transmissão (quem assiste não perde a conexão). */
export async function switchScreen() {
  const s = session;
  if (!s?.screen || screenBusy) return;
  const L = s.screenLimits || DEFAULT_SCREEN;
  let fresh;
  let caps;
  screenBusy = true;
  try {
    caps = await screenCaps();
    fresh = await captureScreen(L, caps);
  } catch (e) { screenError(e); return; } finally { screenBusy = false; }
  if (session !== s || !s.screen) { fresh.getTracks().forEach((t) => t.stop()); return; }
  const box = s.screen; // a mesma transmissão (mesmo id): só as faixas mudam
  const oldV = box.getVideoTracks()[0];
  const newV = fresh.getVideoTracks()[0];
  const oldA = s.screenAudio;
  const newA = fresh.getAudioTracks()[0] || null;
  box.removeTrack(oldV);
  box.addTrack(newV);
  watchScreenTrack(newV);
  for (const p of s.peers.values()) { try { await p.senders.screen?.replaceTrack(newV); } catch { /* conexão fechando */ } }
  oldV.stop();
  // Som: com som antes e depois, troca a faixa no mesmo envio (sem renegociar); senão tira ou acrescenta.
  if (oldA) {
    try { box.removeTrack(oldA); } catch { /* ignora */ }
    s.screenAudio = null; // antes de parar: o aviso de "som parou" não vale para a troca
    for (const p of s.peers.values()) {
      if (!p.senders.screenAudio) continue;
      if (newA) { try { await p.senders.screenAudio.replaceTrack(newA); } catch { /* conexão fechando */ } }
      else { try { p.pc.removeTrack(p.senders.screenAudio); } catch { /* ignora */ } p.senders.screenAudio = null; }
    }
    oldA.stop();
  }
  if (newA) box.addTrack(newA);
  setupScreenAudio(newA, caps);
  if (s.screenAudio) for (const p of s.peers.values()) if (!p.senders.screenAudio) p.senders.screenAudio = p.pc.addTrack(s.screenAudio, box);
  s.screenSurface = screenSurface(newV);
  ownPreview = s.screenSurface !== 'monitor';
  const v = videoEls.get(S.me.id + ':screen');
  if (v) { v.srcObject = null; v.srcObject = box; v.play().catch(() => {}); }
  await applyScreenQuality();
  fpc.clearAll(S.me.id); // o conteúdo mudou: as marcações antigas não apontam mais para nada
  pushState();
  renderAll();
  toast('Transmissão trocada.', 'success');
}

/** Liga ou desliga a interação (ponteiros e marcações) na minha tela. */
export function setScreenInteract(on) {
  const s = session;
  if (!s?.screen) return;
  s.screenInteract = !!on;
  pushState();
  fpc.applyPermissions(S.me.id);
  renderAll();
}
/** Tira (ou devolve) a interação de uma pessoa na minha tela. */
export function setScreenBlocked(uid, blocked) {
  const s = session;
  if (!s?.screen || uid === S.me.id) return;
  if (blocked) { if (s.screenBlocked.size >= 10) return; s.screenBlocked.add(uid); } else s.screenBlocked.delete(uid);
  s.fpcRequests.delete(uid);
  pushState();
  fpc.applyPermissions(S.me.id);
  renderShareBar();
}
function onInteractRequest(uid) {
  const s = session;
  if (!s?.screen) return;
  s.fpcRequests.add(uid);
  toast(`${nameOf(uid)} pediu para interagir com a sua tela.`, 'info', 6000);
  renderShareBar();
}
function answerRequest(uid, allow) {
  const s = session;
  if (!s?.screen) return;
  s.fpcRequests.delete(uid);
  if (allow) {
    s.screenBlocked.delete(uid);
    if (!s.screenInteract) { setScreenInteract(true); return; }
    pushState();
    fpc.applyPermissions(S.me.id);
  }
  renderShareBar();
}

// ---- quem está vendo: o vídeo da tela é pausado para quem não está olhando (o som continua)
function screenWanted(uid) {
  const w = session?.watchers.get(uid);
  return !w || w.on !== false || Date.now() - w.at < PAUSE_AFTER_MS;
}
function onWatch(uid, on) {
  const s = session;
  if (!s?.screen) return;
  const w = s.watchers.get(uid) || { on: true, at: 0, timer: 0 };
  clearTimeout(w.timer);
  w.on = on;
  w.at = Date.now();
  s.watchers.set(uid, w);
  if (on) applyScreenActive(uid);
  else w.timer = setTimeout(() => applyScreenActive(uid), PAUSE_AFTER_MS + 50);
}
async function applyScreenActive(uid) {
  const s = session;
  const p = s?.peers.get(uid);
  const snd = p?.senders.screen;
  if (!snd?.track) return;
  const want = screenWanted(uid);
  try {
    const params = snd.getParameters();
    if (!params.encodings?.length) return;
    if (params.encodings[0].active !== want) { params.encodings[0].active = want; await snd.setParameters(params); }
    p.screenPaused = !want;
  } catch { /* ainda negociando: os limites aplicam depois */ }
  if (session === s) renderShareBar();
}

fpc.attach({
  /** Manda pelos canais de dados abertos (todos, ou só `to`). O canal rápido descarta o ponteiro se estiver cheio. */
  send(text, { live = false, to = null } = {}) {
    if (!session) return 0;
    let n = 0;
    for (const p of session.peers.values()) {
      if (to != null && p.userId !== to) continue;
      const ch = live ? p.dcLive : p.dc;
      if (ch?.readyState !== 'open' || (live && ch.bufferedAmount > 65536)) continue;
      try { ch.send(text); n++; } catch { /* canal fechando */ }
    }
    return n;
  },
  room: () => (session ? S.voice.get(session.channelId) || new Map() : null),
  mySharing: () => (session?.screen ? { interact: session.screenInteract, blocked: session.screenBlocked } : null),
  onWatch,
  onRequest: onInteractRequest,
  setInteract: (on) => setScreenInteract(on),
  previewHidden: () => !!session?.screen && !ownPreview,
});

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
  const s = session;
  if (!s?.screen) return;
  for (const p of s.peers.values()) {
    for (const k of ['screen', 'screenAudio']) if (p.senders[k]) { try { p.pc.removeTrack(p.senders[k]); } catch { /* ignora */ } p.senders[k] = null; }
    p.screenPaused = false;
  }
  // Nenhuma faixa de vídeo ou de som fica ligada depois que a transmissão termina.
  s.screen.getTracks().forEach((t) => t.stop());
  s.screenAudio?.stop();
  s.screen = null;
  s.screenSurface = '';
  s.screenAudio = null;
  s.screenAudioStatus = '';
  s.screenAudioReason = '';
  s.screenAudioMuted = false;
  s.screenInteract = false;
  s.screenBlocked.clear();
  for (const w of s.watchers.values()) clearTimeout(w.timer);
  s.watchers.clear();
  s.fpcRequests.clear();
  s.screenOut = null;
  fpc.endShare(S.me.id);
  pushState();
  renderAll();
}

/** Pega o microfone de novo com as opções atuais (aparelho, supressão de ruído…) e troca nas conexões, sem renegociar. */
async function reacquireMic() {
  if (!session?.mic) return;
  const s = session;
  try {
    const mic = await getMic(s.channelId);
    if (session !== s) { mic.getTracks().forEach((t) => t.stop()); return; }
    const track = mic.getAudioTracks()[0];
    for (const p of s.peers.values()) await p.senders.mic?.replaceTrack(track);
    s.mic.getTracks().forEach((t) => t.stop());
    s.mic = mic;
    s.micNoise = micConstraints(s.channelId).audio.noiseSuppression;
    applyMicEnabled();
    watchLevel(S.me.id, mic);
  } catch (e) { toast(`Não foi possível trocar o microfone (${mediaError(e)}).`, 'error'); }
}

/**
 * Aplica na chamada em andamento a configuração ATUAL do canal: cancelamento de ruído (pega o microfone de novo se
 * mudou) e qualidade do áudio (limite de envio das conexões). Antes valia só o que estava configurado ao entrar.
 */
async function applyChannelAudio() {
  if (!session) return;
  const ch = findChannel(session.channelId)?.channel;
  if (!ch) return;
  const wantedBitrate = ch.audioBitrate || session.audioLimits?.bitrate || 64000;
  if (ch.type === 'voice' && session.audioLimits?.bitrate !== wantedBitrate) {
    session.audioLimits = { ...session.audioLimits, bitrate: wantedBitrate };
    for (const p of session.peers.values()) applySenderLimits(p);
  }
  if (session.mic && session.micNoise !== micConstraints(session.channelId).audio.noiseSuppression) await reacquireMic();
}

/** As permissões ou a configuração do canal da chamada mudaram (estrutura do servidor atualizada). */
async function onChannelChanged() {
  const s = session;
  if (!s || s.joining) return;
  const f = findChannel(s.channelId);
  if (!f?.server) return; // conversa direta não tem regras por canal
  const ch = f.channel;
  const canSpeak = canInChannel(ch, CHANNEL_PERM.SPEAK);
  if (canSpeak !== s.canSpeak) {
    s.canSpeak = canSpeak;
    if (canSpeak) {
      // Liberado no meio da chamada: continua mudo até a pessoa ativar o microfone (nada de ficar "no ar" de surpresa).
      prefs.muted = true;
      savePrefs();
      toast('Agora você pode falar neste canal. Ative o microfone quando quiser.', 'info', 6000);
    } else {
      toast('Você não tem mais permissão para falar neste canal: seu microfone foi desligado.', 'error', 6000);
    }
    applyMicEnabled();
    pushState();
  }
  if (s.cam && !canInChannel(ch, CHANNEL_PERM.VIDEO)) {
    await toggleCamera();
    toast('Você não tem mais permissão para usar a câmera neste canal.', 'error');
  }
  if (s.screen && !canInChannel(ch, CHANNEL_PERM.STREAM)) {
    stopScreen();
    toast('Você não tem mais permissão para compartilhar a tela neste canal.', 'error');
  }
  await applyChannelAudio();
  renderAll();
}
on('server-structure', (sid) => {
  if (session && findChannel(session.channelId)?.server?.id === sid) onChannelChanged().catch((e) => console.error('[voz]', e));
});

export async function setPref(key, value) {
  prefs[key] = value;
  savePrefs();
  if (!session) return;
  if (['inputId', 'noiseSuppression', 'echoCancellation', 'autoGainControl'].includes(key) && session.mic) await reacquireMic();
  if (key === 'outputId') {
    for (const p of session.peers.values()) for (const a of p.audioEls.values()) a.setSinkId?.(value || '').catch(() => {});
  }
  if ((key === 'cameraId' || key === 'camQuality') && session.cam) {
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
    const silent = isMe ? prefs.muted || prefs.deafened || !session.mic || speakBlocked() : st?.muted;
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

// Qualidade REAL da tela (estatísticas do WebRTC), só enquanto há tela compartilhada: o que estou enviando e o que
// chega de cada pessoa. Quando a conexão aperta, o próprio WebRTC baixa a resolução ou os quadros e volta sozinho
// quando melhora; aqui só mostramos o que está acontecendo, sem prometer mais que isso.
setInterval(async () => {
  const s = session;
  if (!s || s.joining) return;
  const room = S.voice.get(s.channelId);
  const remote = [...(room?.values() || [])].some((st) => st.screen && st.userId !== S.me.id);
  if (!s.screen && !remote) return;
  if (s.screen) {
    let out = null;
    for (const p of s.peers.values()) {
      const snd = p.senders.screen;
      if (!snd?.track || p.screenPaused) continue;
      try {
        (await snd.getStats()).forEach((r) => {
          if (r.type !== 'outbound-rtp' || r.kind !== 'video' || !r.frameHeight) return;
          const o = { w: r.frameWidth || 0, h: r.frameHeight || 0, fps: Math.round(r.framesPerSecond || 0), limit: r.qualityLimitationReason || 'none' };
          if (!out || o.h < out.h || (o.h === out.h && o.fps < out.fps)) out = o; // vale o pior envio (a conexão mais fraca)
        });
      } catch { /* conexão fechando */ }
    }
    if (session !== s) return;
    s.screenOut = out;
    paintShareNow();
  }
  for (const p of s.peers.values()) {
    const st = room?.get(p.userId);
    const track = st?.screen ? p.streams.get(st.screenStream)?.getVideoTracks()[0] : null;
    const rcv = track && p.pc.getReceivers().find((r) => r.track === track);
    if (!rcv) { s.screenIn.delete(p.userId); continue; }
    try {
      (await rcv.getStats()).forEach((r) => {
        if (r.type === 'inbound-rtp' && r.kind === 'video') s.screenIn.set(p.userId, { w: r.frameWidth || 0, h: r.frameHeight || 0, fps: Math.round(r.framesPerSecond || 0), lost: r.packetsLost || 0, received: r.packetsReceived || 0 });
      });
    } catch { /* conexão fechando */ }
  }
  if (session === s) paintViewerQuality();
}, 2000);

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
  return { kind: 'ok', text: 'Na chamada' };
}
const peerState = (uid) => session?.peers.get(uid)?.pc.connectionState || null;

// ===================================================================== cartão "Na chamada" (pé da barra lateral)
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
  if (!states.some((s) => s.userId === S.me.id)) states.unshift({ userId: S.me.id, muted: prefs.muted || speakBlocked(), deafened: prefs.deafened, video: !!session.cam, screen: !!session.screen, joinedAt: 0 });
  const tiles = [];
  for (const st of states) {
    const isMe = st.userId === S.me.id;
    const live = isMe ? { ...st, muted: prefs.muted || !session.mic || speakBlocked(), deafened: prefs.deafened } : st;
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
    share: h('div', { class: 'fpc-sharebar-slot' }), // barra de quem está compartilhando (Friend-PC)
    body: h('div', { class: 'stage-body' }),
    controls: h('div', { class: 'stage-controls' }),
    handle: h('div', { class: 'stage-resize', attrs: { role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Ajustar a altura da chamada', tabindex: '0' } }),
  };
  el.append(stageParts.top, stageParts.share, stageParts.body, stageParts.controls, stageParts.handle);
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
    } else if (t.stream) {
      const v = videoFor(t.key, t.stream, t.mirror);
      tile.append(v);
      used.add(t.key);
      // Friend-PC: ponteiros e marcações numa camada por cima da imagem (ferramentas só nos blocos grandes).
      if (t.kind === 'screen' && !mini) fpc.mount(tile, uid, v, { toolbar: big || !focus });
    } else {
      tile.append(h('div', { class: 'tile-center' },
        t.kind === 'screen' ? icon('screen', mini ? 22 : 36, 'tile-screen-icon') : avatarEl(u, mini ? 36 : big ? 112 : 80, { cls: 'tile-avatar' }),
        t.placeholder ? h('span', { class: 'tile-calling', text: t.placeholder })
          : t.waiting ? h('span', { class: 'tile-calling', text: ps === 'failed' ? `Sem conexão com ${name}` : 'Carregando a transmissão…' })
            : linking && !mini ? h('span', { class: 'tile-calling', text: ps === 'failed' ? 'Sem conexão' : 'Conectando…' }) : null));
    }
    const status = t.kind === 'screen' ? null
      : t.st.deafened ? icon('headphonesOff', 14, 'red')
        : t.st.muted ? icon('micOff', 14, 'red') : null;
    // Tela: quem transmite (foto) e se o som do computador vem junto.
    const shareAudio = t.kind === 'screen' && (isMe ? screenAudioLive() : !!t.st.screenAudio);
    const audioText = shareAudio ? 'Com o som do computador' : 'Sem o som do computador';
    tile.append(h('div', { class: 'tile-label' },
      t.kind === 'screen' ? h('span', { class: 'live-badge', text: 'AO VIVO' }) : null,
      t.kind === 'screen' && !mini ? avatarEl(u, 18, { cls: 'fpc-label-avatar' }) : null,
      h('span', { class: 'ellipsis', text: label, style: { color: t.kind === 'screen' ? null : userColor(uid) } }),
      status,
      t.kind === 'screen' && !mini ? h('span', { class: ['fpc-audio-ind', shareAudio && 'on'], attrs: { role: 'img', 'aria-label': audioText, 'data-tip': audioText, 'data-testid': 'screen-audio-state-' + uid, 'data-state': shareAudio ? 'on' : 'off' } }, icon(shareAudio ? 'speaker' : 'speakerOff', 14)) : null,
      remote && t.kind === 'screen' && big && t.stream ? h('span', { class: 'fpc-q', dataset: { fpcQ: String(uid) } }) : null,
      remote && t.kind === 'cam' && userMutedLocally(uid) ? h('span', { attrs: { 'data-tip': 'Silenciado só para você' } }, icon('eyeOff', 14)) : null));
    if (!t.placeholder && !mini) {
      tile.append(h('div', { class: 'tile-tools' },
        iconBtn('pin', isPinned ? 'Tirar do destaque' : 'Destacar', (e) => { e.stopPropagation(); togglePin(t.key); }, { size: 16, active: isPinned, cls: 'tile-tool' }),
        t.stream && !t.hidden ? fsTool(tile) : null,
        isMe && t.kind === 'screen' && t.stream && !t.hidden && session.screenSurface === 'monitor' ? iconBtn('eyeOff', 'Esconder a prévia', (e) => { e.stopPropagation(); setOwnPreview(false); }, { size: 16, cls: 'tile-tool' }) : null,
        remote && t.kind === 'cam' ? iconBtn('headphones', 'Volume de ' + name, (e) => { e.stopPropagation(); openVolumeMenu(uid, e.currentTarget); }, { size: 16, cls: 'tile-tool' }) : null,
        remote && t.kind === 'screen' && t.st.screenAudio ? screenVolumeBtn(uid, name) : null));
    }
    if (!t.placeholder) {
      tile.addEventListener('click', (e) => { if (!e.target.closest('.tile-tools, .fpc-tools')) { if (mini) setStageMode(lastBigMode); else togglePin(t.key); } });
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
          remote && t.kind === 'screen' && t.st.screenAudio && 'sep',
          remote && t.kind === 'screen' && t.st.screenAudio && { label: 'Som da tela…', icon: 'speaker', onClick: () => openScreenVolumeMenu(uid, { x: e.clientX, y: e.clientY }) },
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
  // Friend-PC: avisa quem compartilha se a tela dele está no meu palco (senão ele pausa o vídeo para mim).
  fpc.setVisibleScreens(tiles.filter((t) => t.kind === 'screen' && t.st.userId !== S.me.id).map((t) => t.st.userId));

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
    session.screen && mini ? h('span', { class: 'stage-sharing' }, h('span', { class: 'live-dot' }), h('span', { text: 'Você está compartilhando' }),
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
  const noSpeak = speakBlocked();
  appendKids(stageParts.controls,
    split(
      iconBtn(prefs.muted || noMic || noSpeak ? 'micOff' : 'mic', noSpeak ? 'Sem permissão para falar neste canal' : noMic ? 'Sem microfone — clique para tentar de novo' : prefs.muted ? 'Ativar microfone' : 'Silenciar microfone', toggleMute, { cls: ['round', (prefs.muted || noMic || noSpeak) && 'off'].filter(Boolean).join(' ') }),
      iconBtn('chevronDown', 'Dispositivos de áudio', (e) => { const r = e.currentTarget.getBoundingClientRect(); openAudioMenu(r.left, r.top - 8).catch(toastError); }, { size: 14, cls: 'ctl-caret' })),
    iconBtn(prefs.deafened ? 'headphonesOff' : 'headphones', prefs.deafened ? 'Ativar áudio' : 'Ensurdecer', toggleDeafen, { cls: ['round', prefs.deafened && 'off'].filter(Boolean).join(' ') }),
    split(
      iconBtn(session.cam ? 'video' : 'videoOff', session.cam ? 'Desligar câmera' : 'Ligar câmera', toggleCamera, { cls: ['round', session.cam && 'on'].filter(Boolean).join(' ') }),
      iconBtn('chevronDown', 'Escolher câmera', (e) => { const r = e.currentTarget.getBoundingClientRect(); openCameraMenu(r.left, r.top - 8).catch(toastError); }, { size: 14, cls: 'ctl-caret' })),
    iconBtn(session.screen ? 'screenOff' : 'screen', session.screen ? 'Parar de compartilhar' : 'Compartilhar tela', toggleScreen, { cls: ['round', session.screen && 'on'].filter(Boolean).join(' ') }),
    !mini ? iconBtn('gear', 'Configurações de voz e vídeo', () => import('./profile.js').then((p) => p.openUserSettings('voz')), { cls: 'round subtle' }) : null,
    iconBtn('phoneOff', 'Desconectar', () => leave(), { cls: 'round hangup' }));
  renderShareBar();
  paintViewerQuality();
  paintPing();
  applyDockHeight();
  scheduleLayout();
}
function screenVolumeBtn(uid, name) {
  const b = iconBtn(screenMutedLocally(uid) ? 'speakerOff' : 'speaker', 'Som da tela de ' + name, (e) => { e.stopPropagation(); openScreenVolumeMenu(uid, e.currentTarget); }, { size: 16, cls: 'tile-tool', active: screenMutedLocally(uid) });
  b.setAttribute('data-testid', 'screen-audio-' + uid);
  return b;
}
document.addEventListener('fullscreenchange', () => { if (session || stageDirty) renderCallStage(); syncTileFsButtons(); scheduleLayout(); });

// ===================================================================== Friend-PC: barra de quem compartilha
const SURFACE_LABEL = { monitor: 'a tela inteira', window: 'uma janela', browser: 'uma aba' };
const VIEWER_TEXT = { connecting: 'Conectando…', paused: 'Não está olhando: vídeo pausado para economizar internet', away: 'Saiu da tela agora', watching: 'Vendo agora' };
function shareViewers() {
  const s = session;
  return [...(S.voice.get(s.channelId)?.values() || [])].filter((st) => st.userId !== S.me.id).map((st) => {
    const p = s.peers.get(st.userId);
    const w = s.watchers.get(st.userId);
    const state = p?.pc.connectionState !== 'connected' ? 'connecting' : p.screenPaused ? 'paused' : w?.on === false ? 'away' : 'watching';
    return { uid: st.userId, state, allowed: !s.screenBlocked.has(st.userId) };
  });
}
function shareAudioView() {
  const s = session;
  if (s.screenAudio?.readyState === 'live') {
    const risk = s.screenAudioStatus === 'echo-risk';
    if (s.screenAudioMuted) {
      return { state: risk ? 'echo-risk' : 'muted', icon: 'speakerOff', text: 'Som pausado', cls: risk ? 'warn' : '', pressed: 'false', aria: 'Som do computador: pausado',
        tip: risk ? 'Pausado para não mandar as vozes da chamada de volta. Clique para ver as opções.' : 'O som do computador está pausado. Clique para voltar a enviar.' };
    }
    return { state: 'on', icon: 'speaker', text: 'Com som', cls: 'on', pressed: 'true', aria: 'Som do computador: enviando',
      tip: risk ? 'Enviando o som do computador (as vozes da chamada podem ir junto). Clique para pausar.' : 'Enviando o som do computador; as vozes da chamada não vão junto. Clique para pausar.' };
  }
  const why = s.screenAudioReason || 'Sem o som do computador nesta transmissão.';
  return { state: s.screenAudioStatus || 'none', icon: 'speakerOff', text: 'Sem som', cls: 'na', pressed: null, disabled: true, aria: 'Som do computador indisponível. ' + why, tip: why };
}
function describeOut(o) {
  if (!o?.h) return 'aguardando os primeiros quadros';
  const why = o.limit === 'bandwidth' ? ' · reduzida pela conexão' : o.limit === 'cpu' ? ' · reduzida pelo processador' : '';
  return `${o.h}p · ${o.fps} qps${why}`;
}
/** Atualiza só o texto "enviando agora" (sem redesenhar a barra a cada 2 s). */
function paintShareNow() {
  const el = stageParts?.share.querySelector('[data-fpc-now]');
  if (!el || !session?.screen) return;
  const o = session.screenOut;
  el.textContent = o ? describeOut(o) : '';
  el.dataset.limit = o?.limit && o.limit !== 'none' ? o.limit : '';
}
/** Resolução e quadros que chegam de cada tela (no bloco em destaque). */
function paintViewerQuality() {
  if (!stageEl || !session) return;
  for (const el of stageEl.querySelectorAll('[data-fpc-q]')) {
    const q = session.screenIn.get(Number(el.dataset.fpcQ));
    const lossy = q && q.received > 50 && q.lost / (q.lost + q.received) > 0.05;
    el.textContent = q?.h ? `${q.h}p · ${q.fps} qps${lossy ? ' · conexão instável' : ''}` : '';
    el.dataset.state = lossy ? 'bad' : '';
  }
}

function renderShareBar() {
  const slot = stageParts?.share;
  if (!slot) return;
  clear(slot);
  const s = session;
  if (!s?.screen || viewMode === 'mini') return;
  const viewers = shareViewers();
  const watching = viewers.filter((v) => v.state === 'watching').length;
  const audio = shareAudioView();
  const q = SCREEN_QUALITY[prefs.screenQuality] ? prefs.screenQuality : 'auto';
  const lbl = (text) => h('span', { class: 'fpc-lbl', text });
  const btn = (cls, attrs, on, ...kids) => h('button', { class: ['btn', 'small', 'fpc-btn', ...cls], type: 'button', attrs, on: { click: on } }, ...kids);
  slot.append(h('div', { class: 'fpc-sharebar', attrs: { role: 'region', 'aria-label': 'Sua transmissão', 'data-testid': 'fpc-sharebar' } },
    h('span', { class: 'fpc-live' }, h('span', { class: 'live-dot' }), h('strong', { text: 'Ao vivo' }),
      h('span', { class: 'fpc-what', attrs: { 'data-testid': 'fpc-what' }, text: 'Compartilhando ' + (SURFACE_LABEL[s.screenSurface] || 'a sua tela') })),
    btn(['fpc-audio', audio.cls], { 'data-testid': 'fpc-audio', 'data-state': audio.state, 'aria-pressed': audio.pressed, 'aria-disabled': audio.disabled ? 'true' : null, 'data-tip': audio.tip, 'aria-label': audio.aria },
      onScreenAudioClick, icon(audio.icon, 16), lbl(audio.text)),
    btn(['fpc-interact', s.screenInteract && 'on'], {
      role: 'switch', 'aria-checked': String(s.screenInteract), 'data-testid': 'fpc-interact', 'aria-label': 'Interação na sua tela (ponteiros e marcações)',
      'data-tip': s.screenInteract ? 'Ponteiros e marcações liberados. Clique para desligar.' : 'Deixe os amigos apontarem e marcarem a sua tela. É só uma camada sobre o vídeo: ninguém controla o seu computador.',
    }, () => setScreenInteract(!s.screenInteract), icon('hand', 16), lbl(s.screenInteract ? 'Interação ligada' : 'Interação desligada'), h('span', { class: 'fpc-switch', attrs: { 'aria-hidden': 'true' } })),
    btn(['fpc-viewers-btn'], { 'data-testid': 'fpc-viewers', 'aria-haspopup': 'dialog', 'data-tip': 'Quem está na sua transmissão', 'aria-label': `${watching} de ${viewers.length} vendo agora` },
      (e) => openShareViewers(e.currentTarget), icon('eye', 16), h('span', { class: 'fpc-count', text: String(watching) }), lbl('vendo')),
    btn(['fpc-quality'], { 'data-testid': 'fpc-quality', 'aria-haspopup': 'menu', 'data-tip': 'Qualidade da transmissão', 'aria-label': 'Qualidade da transmissão: ' + SCREEN_QUALITY[q].label },
      (e) => openShareQuality(e.currentTarget), icon('sparkle', 16), lbl(SCREEN_QUALITY[q].label), h('span', { class: 'fpc-now', attrs: { 'data-testid': 'fpc-now' }, dataset: { fpcNow: '' } })),
    btn([], { 'data-testid': 'fpc-switch', 'data-tip': 'Escolher outra tela ou janela sem parar a transmissão', 'aria-label': 'Trocar o que está sendo compartilhado' }, () => switchScreen(), icon('refresh', 16), lbl('Trocar')),
    s.screenInteract ? btn([], { 'data-testid': 'fpc-clear-all-bar', 'data-tip': 'Apagar as marcações de todos na sua tela', 'aria-label': 'Limpar as marcações' }, () => fpc.clearAll(S.me.id), icon('trash', 16), lbl('Limpar')) : null,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn danger small fpc-stop', type: 'button', attrs: { 'data-testid': 'stop-screen', 'aria-label': 'Parar de compartilhar' }, on: { click: stopScreen } }, icon('screenOff', 16), h('span', { text: 'Parar' }))));
  for (const uid of s.fpcRequests) {
    slot.append(h('div', { class: 'fpc-request', attrs: { role: 'alert', 'data-testid': 'fpc-request-' + uid } },
      icon('hand', 16), h('span', { class: 'fpc-request-text', text: `${nameOf(uid)} pediu para interagir com a sua tela` }),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small secondary', type: 'button', text: 'Agora não', on: { click: () => answerRequest(uid, false) } }),
      h('button', { class: 'btn small primary', type: 'button', text: 'Permitir', attrs: { 'data-testid': 'fpc-request-allow' }, on: { click: () => answerRequest(uid, true) } })));
  }
  paintShareNow();
}

function openShareViewers(anchor) {
  const s = session;
  if (!s?.screen) return;
  const rows = shareViewers().map((v) => {
    const cb = h('input', { type: 'checkbox', checked: v.allowed, disabled: !s.screenInteract, attrs: { 'data-testid': 'fpc-allow-' + v.uid, 'aria-label': 'Deixar ' + nameOf(v.uid) + ' interagir' } });
    cb.addEventListener('change', () => setScreenBlocked(v.uid, !cb.checked));
    return h('div', { class: 'fpc-viewer', dataset: { state: v.state } },
      avatarEl(S.users.get(v.uid), 32),
      h('div', { class: 'fpc-viewer-who' }, h('strong', { class: 'ellipsis', text: nameOf(v.uid) }), h('span', { class: 'fpc-viewer-state', text: VIEWER_TEXT[v.state] })),
      h('label', { class: 'check fpc-allow' }, cb, h('span', { text: 'Pode interagir' })));
  });
  popout(anchor, h('div', { class: 'fpc-viewers', attrs: { 'data-testid': 'fpc-viewers-list' } },
    h('div', { class: 'fpc-viewers-head' }, h('strong', { text: 'Na sua transmissão' }),
      h('span', { class: 'muted small', text: s.screenInteract ? 'Desmarque para tirar a interação de alguém.' : 'Ligue a interação para escolher quem pode apontar e marcar.' })),
    rows.length ? rows : h('p', { class: 'muted small', text: 'Ninguém mais na chamada ainda.' })),
  { placement: 'bottom', cls: 'fpc-pop' });
}
function openShareQuality(anchor) {
  const s = session;
  if (!s?.screen) return;
  const r = anchor.getBoundingClientRect();
  const L = s.screenLimits || DEFAULT_SCREEN;
  const cur = SCREEN_QUALITY[prefs.screenQuality] ? prefs.screenQuality : 'auto';
  contextMenu(r.left, r.bottom + 6, [
    { header: 'Qualidade da transmissão' },
    ...Object.entries(SCREEN_QUALITY).map(([k, q]) => ({ label: `${q.label} — ${q.hint}`, checked: cur === k, onClick: () => setScreenQuality(k) })),
    'sep',
    { label: `Limite do seu plano: ${L.height}p a ${L.fps} qps`, disabled: true },
    { label: 'Enviando agora: ' + (s.screenOut ? describeOut(s.screenOut) : 'ninguém recebendo ainda'), disabled: true },
  ], { cls: 'audio-menu fpc-quality-menu', title: 'Qualidade da transmissão' });
}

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
  if (!dnd && ringOn()) startRinging();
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
    // Friend-PC: a tela dessa pessoa acabou (some o som dela) ou as regras de interação mudaram.
    const peer = session.peers.get(userId);
    if (peer && !state?.screen) cleanupScreenAudio(peer);
    fpc.onState(userId, state);
  }
  renderCallStage();
  renderVoicePanel();
}

export function onVoiceKicked({ channelId, reason }) {
  if (session?.channelId === channelId) {
    teardown();
    renderAll();
    toast(reason === 'elsewhere' ? 'Você entrou em uma chamada em outra janela ou aparelho.'
      : reason === 'perms' ? 'Você não tem mais acesso a este canal de voz.' : 'Você foi desconectado da voz.', reason === 'elsewhere' ? 'info' : 'error');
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
      audio: [...p.audioEls].map(([stream, a]) => ({ stream, kind: a.dataset.kind, volume: a.volume, muted: a.muted })), // volume local desta pessoa
      dc: p.dc?.readyState || null, dcLive: p.dcLive?.readyState || null, dcBuffered: [p.dc?.bufferedAmount ?? null, p.dcLive?.bufferedAmount ?? null],
      senders: { screen: !!p.senders.screen?.track, screenAudio: !!p.senders.screenAudio?.track }, screenPaused: !!p.screenPaused,
    })),
    rtt: session.rtt ?? null,
    // Friend-PC
    screenSurface: session.screenSurface || '',
    screenAudio: session.screen ? { status: session.screenAudioStatus, muted: session.screenAudioMuted, live: session.screenAudio?.readyState === 'live', enabled: !!session.screenAudio?.enabled, sending: screenAudioLive() } : null,
    screenInteract: session.screenInteract, screenBlocked: [...session.screenBlocked], requests: [...session.fpcRequests],
    watchers: Object.fromEntries([...session.watchers].map(([u, w]) => [u, w.on])),
    quality: prefs.screenQuality, screenOut: session.screenOut, screenIn: Object.fromEntries(session.screenIn),
  };
}
/** A transmissão recebida de uma pessoa ('screen' ou 'cam'), para os testes analisarem o som e a imagem. */
export function debugRemoteStream(uid, kind = 'screen') {
  if (kind === 'mic') { // a voz recebida de `uid` (para medir o som nos testes)
    const peer = session?.peers.get(uid);
    for (const [sid, a] of peer?.audioEls || []) if (a.dataset.kind === 'mic') return peer.streams.get(sid) || a.srcObject || null;
    return null;
  }
  const st = session && S.voice.get(session.channelId)?.get(uid);
  const id = kind === 'screen' ? st?.screenStream : st?.camStream;
  return (id && session.peers.get(uid)?.streams.get(id)) || null;
}
/** Simula uma conexão apertada para quem compartilha (limita o envio da tela em `bps`; null volta ao normal). */
export function debugCapScreenBitrate(bps) {
  if (!session) return false;
  session.debugCap = Number.isFinite(bps) && bps > 0 ? bps : null;
  for (const p of session.peers.values()) applySenderLimits(p);
  return true;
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
