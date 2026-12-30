// Comportamento do site: menu do celular, links para o app, animações de rolagem e do mockup,
// download (GitHub Releases) e contato de suporte.
(() => {
  'use strict';
  const cfg = window.PAPO_SITE || {};
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '';
  const appUrl = (cfg.appUrl || (local ? 'http://localhost:3000' : 'https://app.' + host.replace(/^www\./, ''))).replace(/\/+$/, '');

  for (const a of document.querySelectorAll('[data-app]')) a.href = appUrl + (a.getAttribute('data-app') || '');
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids.filter((k) => k != null && k !== false));
    return e;
  };

  // Avisos para leitores de tela ("Copiado", troca de imagem no visualizador): uma única região educada.
  let liveRegion = null;
  const announce = (text) => {
    if (!liveRegion) {
      liveRegion = el('p', { className: 'sr-only' });
      liveRegion.setAttribute('aria-live', 'polite');
      document.body.append(liveRegion);
    }
    liveRegion.textContent = '';
    setTimeout(() => { liveRegion.textContent = text; }, 60); // texto novo, mesmo se repetido
  };

  // ---- copiar (SHA-256 e comandos do PowerShell)
  async function copy(text, btn, done) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* sem permissão: o texto continua selecionável */ }
    clearTimeout(btn._t);
    btn.textContent = ok ? 'Copiado' : 'Selecione e copie';
    btn.classList.toggle('ok', ok);
    announce(ok ? done : 'Não foi possível copiar. Selecione o texto e copie.');
    btn._t = setTimeout(() => { btn.textContent = 'Copiar'; btn.classList.remove('ok'); }, 2000);
  }
  function copyButton(text, label, done) {
    const btn = el('button', { className: 'copy-btn', type: 'button', textContent: 'Copiar' });
    btn.setAttribute('aria-label', label);
    btn.addEventListener('click', () => copy(text, btn, done));
    return btn;
  }
  function copyRow(cls, text, label, done) {
    const code = el('code', { className: cls, textContent: text, translate: false });
    return el('div', { className: cls === 'hash' ? 'hash-row' : 'cmd-row' }, code, copyButton(text, label, done));
  }
  // Comandos escritos no HTML (página de suporte): ganham um botão de copiar ao lado.
  for (const pre of document.querySelectorAll('pre.cmd[data-copy]')) {
    const row = el('div', { className: 'cmd-row' });
    pre.replaceWith(row);
    row.append(pre, copyButton(pre.textContent.trim(), pre.dataset.copy, 'Comando copiado'));
  }

  // ---- menu do celular
  const top = document.querySelector('.top');
  const menuBtn = document.querySelector('.menu-btn');
  const menu = document.getElementById('menu');
  if (top && menuBtn && menu) {
    const setOpen = (open, { focusButton = false } = {}) => {
      top.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
      if (!open && focusButton) menuBtn.focus();
    };
    const isOpen = () => menuBtn.getAttribute('aria-expanded') === 'true';
    menuBtn.addEventListener('click', () => {
      const open = !isOpen();
      setOpen(open);
      if (open) menu.querySelector('a')?.focus();
    });
    // Escolher um link fecha o menu (a página rola até a seção ou abre o app).
    menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) setOpen(false, { focusButton: true });
    });
    document.addEventListener('click', (e) => {
      if (isOpen() && !top.contains(e.target)) setOpen(false);
    });
    // Tab para fora do menu também fecha.
    top.addEventListener('focusout', (e) => {
      if (isOpen() && e.relatedTarget && !top.contains(e.relatedTarget)) setOpen(false);
    });
    // Voltou para a largura de computador: o menu deixa de ser um painel.
    matchMedia('(min-width: 881px)').addEventListener('change', (e) => { if (e.matches) setOpen(false); });
  }

  // ---- aparência: cabeçalho, revelação na rolagem, profundidade do mockup e luz dos cartões
  const root = document.documentElement;
  root.classList.add('js-ok'); // o js/boot.js só mantém as animações de rolagem se este script rodou
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (top) {
    const onScroll = () => top.classList.toggle('scrolled', window.scrollY > 8);
    onScroll();
    addEventListener('scroll', onScroll, { passive: true });
  }

  const reveals = document.querySelectorAll('.reveal');
  const show = (el) => el.classList.add('in');
  if (reduceMotion || !('IntersectionObserver' in window)) {
    reveals.forEach(show);
  } else if (reveals.length) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { show(e.target); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach((el) => io.observe(el));
    // Quem navega pelo teclado nunca cai num elemento ainda invisível.
    document.addEventListener('focusin', (e) => {
      const r = e.target.closest && e.target.closest('.reveal');
      if (r) { show(r); io.unobserve(r); }
    });
    // Link interno (#windows, #android…) para um bloco que ainda não apareceu: ele já vai para a posição final
    // antes da rolagem, senão o deslocamento da entrada faz o bloco parar embaixo do cabeçalho fixo.
    const jumpTo = (id) => {
      const t = id && document.getElementById(id);
      const r = t && t.closest('.reveal');
      if (r && !r.classList.contains('in')) { r.classList.add('jump'); show(r); io.unobserve(r); return true; }
      return false;
    };
    document.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (a) jumpTo(decodeURIComponent(a.getAttribute('href').slice(1)));
    }, true);
    const initial = decodeURIComponent(location.hash.slice(1));
    if (jumpTo(initial)) requestAnimationFrame(() => document.getElementById(initial).scrollIntoView());
  }

  // Mockup do hero: a inclinação se desfaz com a rolagem e acompanha o ponteiro de leve.
  const stage = document.querySelector('[data-stage]');
  if (stage && !reduceMotion) {
    let queued = false;
    let visible = true;
    let px = 0; let py = 0; let tx = 0; let ty = 0;
    const frame = () => {
      queued = false;
      const r = stage.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const s = Math.min(1, Math.max(0, 1 - (r.top - vh * 0.15) / (vh * 0.85)));
      px += (tx - px) * 0.08;
      py += (ty - py) * 0.08;
      stage.style.setProperty('--s', s.toFixed(3));
      stage.style.setProperty('--px', px.toFixed(3));
      stage.style.setProperty('--py', py.toFixed(3));
      if (Math.abs(tx - px) > 0.002 || Math.abs(ty - py) > 0.002) request();
    };
    const request = () => {
      if (!queued && visible) { queued = true; requestAnimationFrame(frame); }
    };
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; request(); }).observe(stage);
    addEventListener('scroll', request, { passive: true });
    addEventListener('resize', request);
    const hero = stage.closest('.hero');
    if (hero && matchMedia('(hover: hover) and (pointer: fine)').matches) {
      hero.addEventListener('pointermove', (e) => {
        tx = (e.clientX / window.innerWidth) * 2 - 1;
        ty = (e.clientY / window.innerHeight) * 2 - 1;
        request();
      });
      hero.addEventListener('pointerleave', () => { tx = 0; ty = 0; request(); });
    }
    request();
  }

  // Luz que acompanha o ponteiro nos cartões de recursos.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    for (const tile of document.querySelectorAll('.tile')) {
      tile.addEventListener('pointermove', (e) => {
        const r = tile.getBoundingClientRect();
        tile.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
        tile.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
      });
    }
  }

  // ---- visualizador das capturas: sem JavaScript, cada link abre a própria imagem
  const zooms = [...document.querySelectorAll('a.zoom[data-gallery]')];
  if (zooms.length && typeof HTMLDialogElement === 'function') {
    const NS = 'http://www.w3.org/2000/svg';
    const icon = (d) => {
      const s = document.createElementNS(NS, 'svg');
      s.setAttribute('viewBox', '0 0 24 24');
      s.setAttribute('aria-hidden', 'true');
      s.setAttribute('focusable', 'false');
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      s.append(p);
      return s;
    };
    const button = (cls, label, d) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lb-btn ' + cls;
      b.setAttribute('aria-label', label);
      b.append(icon(d));
      return b;
    };
    const dlg = document.createElement('dialog');
    dlg.className = 'lightbox';
    dlg.setAttribute('aria-label', 'Imagem ampliada');
    const bar = document.createElement('div');
    bar.className = 'lb-bar';
    const count = document.createElement('span');
    count.className = 'lb-count';
    const close = button('lb-close', 'Fechar', 'M6 6l12 12M18 6L6 18');
    bar.append(count, close);
    const stageEl = document.createElement('div');
    stageEl.className = 'lb-stage';
    const prev = button('lb-prev', 'Imagem anterior', 'M15 5l-7 7 7 7');
    const next = button('lb-next', 'Próxima imagem', 'M9 5l7 7-7 7');
    const img = document.createElement('img');
    img.decoding = 'async';
    img.alt = '';
    stageEl.append(prev, img, next);
    const cap = document.createElement('p');
    cap.className = 'lb-cap';
    cap.id = 'lb-cap';
    img.setAttribute('aria-describedby', 'lb-cap');
    dlg.append(bar, stageEl, cap);
    document.body.append(dlg);

    let group = [];
    let index = 0;
    let opener = null;
    const safeSrc = (a) => (/^img\/app\/[\w-]+\.webp$/.test(a.getAttribute('href') || '') ? a.getAttribute('href') : null);
    const showAt = (i) => {
      index = (i + group.length) % group.length;
      const a = group[index];
      const thumb = a.querySelector('img');
      img.removeAttribute('src');
      img.width = Number(a.dataset.w) || 0;
      img.height = Number(a.dataset.h) || 0;
      img.alt = thumb ? thumb.alt : '';
      img.src = safeSrc(a);
      // Recomeça a animação de entrada a cada troca.
      img.style.animation = 'none';
      void img.offsetWidth;
      img.style.removeProperty('animation');
      cap.textContent = a.dataset.caption || '';
      count.textContent = group.length > 1 ? `${index + 1} de ${group.length}` : '';
      dlg.classList.toggle('single', group.length < 2);
    };
    const open = (a) => {
      group = zooms.filter((z) => z.dataset.gallery === a.dataset.gallery && safeSrc(z));
      opener = a;
      showAt(group.indexOf(a));
      root.classList.add('lb-open');
      dlg.showModal();
      close.focus();
    };
    for (const a of zooms) {
      if (!safeSrc(a)) continue;
      a.setAttribute('aria-haspopup', 'dialog');
      a.addEventListener('click', (e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // nova aba continua funcionando
        e.preventDefault();
        open(a);
      });
    }
    close.addEventListener('click', () => dlg.close());
    // Trocar de imagem avisa o leitor de tela qual imagem entrou (o foco continua no botão).
    const step = (d) => { showAt(index + d); announce(`${count.textContent}: ${cap.textContent}`); };
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    dlg.addEventListener('close', () => {
      root.classList.remove('lb-open');
      img.removeAttribute('src');
      if (opener) opener.focus();
    });
    dlg.addEventListener('keydown', (e) => {
      if (group.length < 2) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    });
    // Clique fora da imagem fecha; deslizar o dedo troca de imagem.
    let swiped = false;
    dlg.addEventListener('click', (e) => {
      if (swiped) { swiped = false; return; }
      if (e.target === dlg || e.target === stageEl || e.target === bar || e.target === cap) dlg.close();
    });
    let startX = null;
    stageEl.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') startX = e.clientX; });
    stageEl.addEventListener('pointerup', (e) => {
      if (startX === null || group.length < 2) return;
      const dx = e.clientX - startX;
      startX = null;
      if (Math.abs(dx) > 50) { swiped = true; setTimeout(() => { swiped = false; }, 400); step(dx < 0 ? 1 : -1); }
    });
  }

  // ---- contato de suporte
  const mail = document.getElementById('support-mail');
  if (mail) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.supportEmail || '')) {
      const a = document.createElement('a');
      a.href = 'mailto:' + cfg.supportEmail;
      a.textContent = cfg.supportEmail;
      mail.replaceChildren(a);
    } else {
      mail.textContent = 'O e-mail de suporte ainda não foi configurado neste site.';
    }
  }

  // ---- central de downloads
  // Endereço oficial do app escrito por extenso (o mesmo dos links "Entrar").
  try {
    const appHost = new URL(appUrl).host;
    for (const e of document.querySelectorAll('[data-app-host]')) e.textContent = appHost;
  } catch { /* endereço inválido: fica o texto do HTML */ }
  // No celular o aplicativo para Windows não serve: o aviso aponta para o navegador.
  const hint = document.querySelector('[data-mobile-hint]');
  const ua = navigator.userAgent || '';
  if (hint && (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))) hint.hidden = false;
  // iPhone/iPad fora do Safari (Chrome, Firefox, Edge ou o navegador de dentro de um app): os passos do cartão do
  // iPhone são os do Safari, então o cartão avisa para abrir o site no Safari (não finge que o caminho é o mesmo).
  const iosOther = document.querySelector('[data-ios-other]');
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (iosOther && isIos && (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|Twitter/i.test(ua) || !/Safari\//.test(ua))) iosOther.hidden = false;

  const box = document.querySelector('[data-download]');
  if (!box) return;

  const REPO = 'Kaka957/papo';
  const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
  const API = `https://api.github.com/repos/${REPO}/releases/latest`;
  // Nomes dos arquivos publicados no GitHub Releases (os mesmos que o aplicativo usa para se atualizar).
  const SETUP_RE = /^Papo-Setup-.*\.exe$/i;
  const PORTABLE_RE = /^Papo-portatil-.*\.exe$/i;
  const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`;
  const CACHE_KEY = 'papo-release-v1';
  const CACHE_MS = 10 * 60_000; // a API do GitHub sem login aceita só 60 consultas por hora por IP

  const fmtSize = (n) =>
    n >= 1048576
      ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB'
      : Math.max(1, Math.round(n / 1024)) + ' KB';

  /** Só o que o site usa, já conferido: nomes, tamanhos, endereços do GitHub e SHA-256 no formato certo. */
  function pick(release) {
    const asset = (re) => {
      const a = (release.assets || []).find((x) => re.test(x.name || ''));
      if (!a || typeof a.browser_download_url !== 'string' || !a.browser_download_url.startsWith(DOWNLOAD_PREFIX)) return null;
      const m = /^sha256:([a-f0-9]{64})$/i.exec(a.digest || '');
      return { name: a.name, size: Number(a.size) || 0, url: a.browser_download_url, sha256: m ? m[1].toLowerCase() : null };
    };
    return {
      tag: String(release.tag_name || ''),
      publishedAt: release.published_at || null,
      setup: asset(SETUP_RE),
      portable: asset(PORTABLE_RE),
    };
  }

  function readCache() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (c && Date.now() - c.t < CACHE_MS && c.data && c.data.setup) return c.data;
    } catch { /* armazenamento indisponível ou inválido */ }
    return null;
  }
  function writeCache(data) {
    try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), data })); } catch { /* sem armazenamento */ }
  }

  const opts = {
    setup: box.querySelector('[data-file="setup"]'),
    portable: box.querySelector('[data-file="portable"]'),
  };
  const LABEL = { setup: 'do instalador', portable: 'da versão portátil' };
  const state = box.querySelector('[data-state]');
  const cmds = document.querySelector('[data-cmds]');

  function fillOption(key, file) {
    const card = opts[key];
    if (!card) return;
    if (!file) { card.hidden = true; return; } // versão sem este arquivo: nada de botão quebrado
    card.hidden = false;
    card.querySelector('[data-dl]').href = file.url;
    card.querySelector('[data-info]').replaceChildren(
      el('span', { className: 'fname', textContent: file.name }), ` · ${fmtSize(file.size)}`);
    const hash = card.querySelector('[data-hash]');
    hash.replaceChildren(...(file.sha256
      ? [el('span', { className: 'hash-label', textContent: `SHA-256 ${LABEL[key]}` }), copyRow('hash', file.sha256, `Copiar o SHA-256 ${LABEL[key]}`, 'SHA-256 copiado')]
      : []));
  }

  function render(d) {
    const version = d.tag.replace(/^v/i, '');
    const published = d.publishedAt ? new Date(d.publishedAt) : null;
    const ver = box.querySelector('[data-ver]');
    if (ver && version) { ver.textContent = 'versão ' + version; ver.hidden = false; }
    const meta = box.querySelector('[data-meta]');
    if (meta) meta.textContent = 'Windows 10 ou 11, 64 bits' + (published && !isNaN(published) ? ' · publicada em ' + published.toLocaleDateString('pt-BR') : '');
    fillOption('setup', d.setup);
    fillOption('portable', d.portable);
    box.classList.toggle('one', !d.portable);
    if (state) { state.textContent = ''; state.hidden = true; }
    // Comando de conferência com o nome real de cada arquivo.
    if (cmds) {
      const files = [['setup', d.setup], ['portable', d.portable]].filter(([, f]) => f && f.sha256);
      if (files.length) {
        cmds.replaceChildren(...files.map(([key, f]) => el('div', {},
          el('span', { className: 'cmd-label', textContent: key === 'setup' ? 'Instalador' : 'Versão portátil' }),
          copyRow('cmd', `Get-FileHash "$env:USERPROFILE\\Downloads\\${f.name}" -Algorithm SHA256`, `Copiar o comando ${LABEL[key]}`, 'Comando copiado'))));
      }
    }
  }

  function showUnavailable() {
    if (state) {
      state.hidden = false;
      state.replaceChildren(
        'Não foi possível consultar a versão mais recente agora. Os botões abaixo abrem a página oficial de versões no GitHub, com os mesmos arquivos. Se preferir, ',
        el('a', { href: appUrl + '/entrar', textContent: 'use o PAPO no navegador' }), '.');
    }
    for (const key of ['setup', 'portable']) {
      const card = opts[key];
      if (!card) continue;
      card.hidden = false;
      card.querySelector('[data-dl]').href = RELEASES_PAGE;
      card.querySelector('[data-hash]').replaceChildren();
    }
  }

  // Clique em baixar: o arquivo vem do GitHub e pode levar alguns segundos para começar. Uma linha confirma o
  // pedido e oferece a página de versões se nada acontecer (sem fingir que sabe se o download terminou).
  for (const card of Object.values(opts)) {
    const link = card && card.querySelector('[data-dl]');
    if (!link) continue;
    link.addEventListener('click', (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (!link.href.startsWith(DOWNLOAD_PREFIX)) return; // página oficial de versões: abre normalmente
      let note = card.querySelector('.dc-started');
      if (!note) { note = el('p', { className: 'dc-started' }); card.querySelector('[data-info]').after(note); }
      note.replaceChildren('Download pedido ao GitHub. Se não começar em alguns segundos, ',
        el('a', { href: RELEASES_PAGE, textContent: 'abra a página oficial de versões' }), '.');
      announce('Download pedido ao GitHub. Ele deve começar em alguns segundos.');
    });
  }

  const cached = readCache();
  if (cached) { render(cached); return; }

  fetch(API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-cache' })
    .then((r) => {
      if (!r.ok) throw new Error('GitHub respondeu ' + r.status);
      return r.json();
    })
    .then((release) => {
      const d = pick(release);
      if (!d.setup) throw new Error('Instalador não encontrado na versão mais recente');
      writeCache(d);
      render(d);
    })
    .catch((error) => {
      console.error('Erro ao carregar o download do PAPO:', error);
      showUnavailable();
    });
})();
