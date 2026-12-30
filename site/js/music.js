// Player de música do site: UMA faixa, servida pelo próprio site (sem streaming nem serviço externo).
// A faixa e os créditos ficam em config.js ("music"). Sem JavaScript, nada é criado e nada toca.
//
// Regras:
// - Tenta começar sozinho uma vez por sessão, em volume baixo. Se o navegador bloquear, fica pausado
//   e o botão de play é destacado: a música só começa quando o visitante apertar play.
// - Quem pausou não ouve a música começar sozinha de novo (nem em outra página, nem em outra visita).
// - Entre páginas, a música continua do ponto onde estava (não volta ao começo).
// - O que aparece na tela vem sempre dos eventos reais do <audio>.
(() => {
  'use strict';
  const cfg = (window.PAPO_SITE || {}).music;
  if (!cfg || typeof cfg.src !== 'string' || !/^\/?audio\/[\w.-]+\.mp3$/.test(cfg.src) || typeof HTMLAudioElement !== 'function') return;

  const store = (name) => { try { const s = window[name]; s.getItem('x'); return s; } catch { return null; } };
  const local = store('localStorage');
  const session = store('sessionStorage');
  const PREF_KEY = 'papo-musica'; // { volume, muted, paused } — entre visitas
  const SESSION_KEY = 'papo-musica-sessao'; // { started, t, playing } — entre páginas
  const read = (s, k) => { try { const v = JSON.parse((s && s.getItem(k)) || 'null'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const write = (s, k, v) => { try { if (s) s.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } };
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  const pref = read(local, PREF_KEY);
  const sess = read(session, SESSION_KEY);
  const DEFAULT_VOLUME = clamp(Number(cfg.volume) || 0.22, 0.05, 1);
  const startVolume = Number.isFinite(pref.volume) ? clamp(pref.volume, 0, 1) : DEFAULT_VOLUME;
  const savePref = (patch) => { Object.assign(pref, patch); write(local, PREF_KEY, pref); };

  // No iPhone o volume só muda pelos botões do aparelho: lá o controle de volume some (o mudo continua).
  const canSetVolume = (() => { const a = document.createElement('audio'); try { a.volume = 0.5; } catch { return false; } return Math.abs(a.volume - 0.5) < 0.01; })();

  // ---------------------------------------------------------------- interface
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (paths, cls = '') => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    if (cls) s.setAttribute('class', cls);
    for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); }
    return s;
  };
  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids.filter(Boolean));
    return e;
  };
  const fmt = (s) => {
    if (!Number.isFinite(s) || s < 0) return '–:––';
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  };

  const ICON = {
    play: ['M8 5.5v13l10.5-6.5z'],
    pause: ['M8 5h3v14H8zM13 5h3v14h-3z'],
    vol: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11'],
    mute: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M16 9.5l5 5M21 9.5l-5 5'],
    up: ['M7 14l5-5 5 5'],
  };

  const root = el('section', { className: 'mp', id: 'musica' });
  root.setAttribute('aria-label', 'Música do site');
  root.dataset.state = 'paused';

  const art = el('span', { className: 'mp-art' }, el('i'), el('i'), el('i'), el('i'));
  art.setAttribute('aria-hidden', 'true');
  const stateText = el('span', { className: 'mp-state', textContent: 'Pausado' });
  const headState = el('span', { className: 'mp-state', textContent: 'Pausado' });
  const toggle = el('button', { type: 'button', className: 'mp-toggle' },
    art,
    el('span', { className: 'mp-meta' },
      el('span', { className: 'sr-only', textContent: 'Controles da música: ' }),
      el('strong', { className: 'mp-title', textContent: cfg.title || 'Música' }), ' ',
      el('span', { className: 'mp-sub' }, el('span', { className: 'mp-artist', textContent: cfg.artist || '' }), el('span', { className: 'mp-dot', textContent: ' · ' }), stateText)),
    svg(ICON.up, 'mp-chev'));
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'mp-panel');

  const playIcon = svg(ICON.play, 'i-play');
  const pauseIcon = svg(ICON.pause, 'i-pause');
  const playBtn = el('button', { type: 'button', className: 'mp-play' }, playIcon, pauseIcon);
  playBtn.setAttribute('aria-label', 'Tocar a música');

  const line = el('span', { className: 'mp-line' }, el('span'));
  line.setAttribute('aria-hidden', 'true');

  const seek = el('input', { type: 'range', className: 'mp-range mp-seek', min: '0', max: '0', step: '1', value: '0', disabled: true });
  seek.setAttribute('aria-label', 'Posição na música');
  const cur = el('span', { className: 'mp-cur', textContent: '0:00' });
  const dur = el('span', { className: 'mp-dur', textContent: '–:––' });
  cur.setAttribute('aria-hidden', 'true');
  dur.setAttribute('aria-hidden', 'true');

  const muteBtn = el('button', { type: 'button', className: 'mp-mute' }, svg(ICON.vol, 'i-vol'), svg(ICON.mute, 'i-mute'));
  const vol = el('input', { type: 'range', className: 'mp-range mp-vol', min: '0', max: '100', step: '1' });
  vol.setAttribute('aria-label', 'Volume');
  const volText = el('span', { className: 'mp-volv' });
  volText.setAttribute('aria-hidden', 'true');

  const msg = el('p', { className: 'mp-msg', hidden: true });
  const credit = cfg.creditUrl && /^https:\/\//.test(cfg.creditUrl)
    ? el('p', { className: 'mp-credit' }, 'Música: ', el('a', { href: cfg.creditUrl, target: '_blank', rel: 'noopener noreferrer' },
      cfg.creditText || cfg.artist || 'créditos', el('span', { className: 'sr-only', textContent: ' (abre em nova aba)' })))
    : null;
  // Até 880 px o player fica no cabeçalho, só com a capa e o play; o nome e o estado aparecem no topo dos controles.
  const head = el('div', { className: 'mp-head' }, el('strong', { className: 'mp-title', textContent: cfg.title || 'Música' }), el('span', { className: 'mp-sub' }, el('span', { textContent: cfg.artist || '' }), ' · ', headState));
  head.setAttribute('aria-hidden', 'true');
  const panel = el('div', { className: 'mp-panel', id: 'mp-panel', hidden: true }, head,
    el('div', { className: 'mp-seekrow' }, seek, el('div', { className: 'mp-times' }, cur, dur)),
    el('div', { className: 'mp-volrow' }, muteBtn, canSetVolume ? vol : null, canSetVolume ? volText : null),
    msg, credit);
  const live = el('p', { className: 'sr-only' });
  live.setAttribute('aria-live', 'polite');

  root.append(el('div', { className: 'mp-box' }, panel, el('div', { className: 'mp-bar' }, toggle, playBtn), line), live);
  if (!document.querySelector('.menu-btn')) root.classList.add('solo'); // página sem botão de menu (404)

  // ---------------------------------------------------------------- áudio
  const audio = document.createElement('audio');
  audio.preload = 'none'; // nada é baixado até a música ir tocar (ou o visitante abrir os controles)
  audio.loop = cfg.loop !== false;
  audio.volume = startVolume;
  audio.muted = !!pref.muted;
  audio.src = cfg.src.startsWith('/') ? cfg.src : '/' + cfg.src;

  let state = '';
  let seeking = false;
  const STATES = { playing: 'Tocando', paused: 'Pausado', loading: 'Carregando…', blocked: 'Aperte o play', error: 'Indisponível' };
  function setState(s, announce = true) {
    if (s === state) return;
    state = s;
    root.dataset.state = s;
    stateText.textContent = headState.textContent = STATES[s];
    const playing = s === 'playing' || s === 'loading';
    playBtn.setAttribute('aria-label', playing ? 'Pausar a música' : 'Tocar a música');
    playBtn.classList.toggle('attn', s === 'blocked');
    if (s === 'error') {
      playBtn.disabled = true;
      seek.disabled = true;
      msg.hidden = false;
      msg.textContent = 'Não foi possível carregar a música agora.';
      if (!audio.paused) audio.pause();
    }
    if (announce && s !== 'loading') live.textContent = s === 'playing' ? `Tocando ${cfg.title}` : s === 'paused' ? 'Música pausada' : s === 'error' ? 'Não foi possível carregar a música' : '';
  }

  // Enquanto o áudio não carregou, a posição que vale é a guardada (senão sair da página apagaria o ponto).
  const position = () => (audio.readyState ? audio.currentTime : resumeAt || audio.currentTime) || 0;
  const remember = () => write(session, SESSION_KEY, { started: true, t: position(), playing: !audio.paused && !audio.ended });

  function start(auto) {
    if (state === 'error') return;
    if (!auto) savePref({ paused: false });
    setState('loading', false);
    let p;
    try { p = audio.play(); } catch { p = Promise.reject(new Error('play')); }
    Promise.resolve(p).catch((e) => {
      if (state === 'error') return;
      if (e && e.name === 'NotAllowedError') setState(auto ? 'blocked' : 'paused');
      else if (e && e.name === 'AbortError') setState(audio.paused ? 'paused' : 'playing', false);
      else setState('error');
    });
  }
  playBtn.addEventListener('click', () => {
    if (audio.paused) start(false);
    else { savePref({ paused: true }); audio.pause(); }
  });

  audio.addEventListener('playing', () => setState('playing'));
  audio.addEventListener('waiting', () => { if (!audio.paused) setState('loading', false); });
  audio.addEventListener('pause', () => { if (state !== 'error' && state !== 'blocked') setState('paused'); remember(); });
  audio.addEventListener('error', () => setState('error'));

  // Tempo e duração
  const paint = (t) => {
    const d = audio.duration;
    const p = Number.isFinite(d) && d > 0 ? clamp(t / d, 0, 1) : 0;
    line.firstChild.style.transform = `scaleX(${p.toFixed(4)})`;
    seek.style.setProperty('--p', (p * 100).toFixed(2) + '%');
    cur.textContent = fmt(t);
    seek.setAttribute('aria-valuetext', `${fmt(t)} de ${fmt(d)}`);
  };
  let resumeAt = Number.isFinite(sess.t) && sess.t > 0 ? sess.t : 0;
  if (resumeAt) cur.textContent = fmt(resumeAt);
  audio.addEventListener('loadedmetadata', () => {
    if (resumeAt && Number.isFinite(audio.duration) && resumeAt < audio.duration) audio.currentTime = resumeAt;
    resumeAt = 0;
  });
  audio.addEventListener('durationchange', () => {
    const d = audio.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    seek.max = String(Math.floor(d));
    seek.disabled = false;
    dur.textContent = fmt(d);
    paint(audio.currentTime);
  });
  let lastSave = 0;
  audio.addEventListener('timeupdate', () => {
    if (!seeking) { seek.value = String(Math.floor(audio.currentTime)); paint(audio.currentTime); }
    const now = Date.now();
    if (now - lastSave > 1000) { lastSave = now; remember(); }
  });
  seek.addEventListener('input', () => { seeking = true; paint(Number(seek.value)); });
  seek.addEventListener('change', () => { seeking = false; audio.currentTime = Number(seek.value); paint(audio.currentTime); remember(); });

  // Volume e mudo
  const paintVolume = () => {
    const v = Math.round(audio.volume * 100);
    const silent = audio.muted || v === 0;
    vol.value = String(audio.muted ? 0 : v);
    vol.style.setProperty('--p', (audio.muted ? 0 : v) + '%');
    vol.setAttribute('aria-valuetext', audio.muted ? 'Sem som' : `${v}%`);
    volText.textContent = audio.muted ? '0%' : `${v}%`;
    muteBtn.classList.toggle('off', silent);
    muteBtn.setAttribute('aria-pressed', String(audio.muted));
    muteBtn.setAttribute('aria-label', audio.muted ? 'Ativar o som' : 'Silenciar');
  };
  vol.addEventListener('input', () => {
    const v = clamp(Number(vol.value) / 100, 0, 1);
    audio.volume = v;
    if (audio.muted && v > 0) audio.muted = false;
    savePref({ volume: v, muted: audio.muted });
    paintVolume();
  });
  muteBtn.addEventListener('click', () => {
    if (audio.muted || audio.volume === 0) {
      audio.muted = false;
      if (audio.volume === 0) audio.volume = DEFAULT_VOLUME;
    } else audio.muted = true;
    savePref({ volume: audio.volume, muted: audio.muted });
    paintVolume();
  });
  audio.addEventListener('volumechange', paintVolume);
  paintVolume();

  // Abrir e fechar os controles
  const setOpen = (open, focusToggle = false) => {
    if (open && audio.preload === 'none' && audio.readyState === 0 && state !== 'error') audio.preload = 'metadata';
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    root.classList.toggle('open', open);
    if (!open && focusToggle) toggle.focus();
  };
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); setOpen(false, true); } });
  document.addEventListener('click', (e) => { if (!panel.hidden && !root.contains(e.target)) setOpen(false); });

  // Sair da página guarda o ponto; voltar pelo histórico (página guardada em memória) sincroniza a tela.
  addEventListener('pagehide', remember);
  addEventListener('pageshow', (e) => { if (e.persisted) setState(audio.paused ? 'paused' : 'playing', false); });

  document.body.append(root);
  document.documentElement.classList.add('mp-on');

  // ---------------------------------------------------------------- começar
  // Primeira página da sessão: tenta tocar sozinho (se o visitante não tinha pausado antes).
  // Páginas seguintes: continua só se estava tocando.
  const auto = sess.started ? !!sess.playing : !pref.paused;
  write(session, SESSION_KEY, { started: true, t: resumeAt, playing: !!sess.playing });
  if (auto) start(true);
  else setState('paused', false);
})();
