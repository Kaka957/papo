// Comportamento do site: menu do celular, links para o app, download (GitHub Releases) e contato de suporte.
(() => {
  'use strict';
  const cfg = window.PAPO_SITE || {};
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '';
  const appUrl = (cfg.appUrl || (local ? 'http://localhost:3000' : 'https://app.' + host.replace(/^www\./, ''))).replace(/\/+$/, '');

  for (const a of document.querySelectorAll('[data-app]')) a.href = appUrl + (a.getAttribute('data-app') || '');
  const year = document.getElementById('year');
  if (year) year.textContent = String(new Date().getFullYear());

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

  // ---- download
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

  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids.filter((k) => k != null && k !== false));
    return e;
  };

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

  async function copy(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { /* sem permissão: o código continua selecionável */ }
    btn.textContent = ok ? 'Copiado' : 'Selecione e copie';
    setTimeout(() => { btn.textContent = 'Copiar'; }, 2000);
  }

  function hashBlock(file, label) {
    if (!file.sha256) return null;
    const code = el('code', { className: 'hash', textContent: file.sha256, translate: false });
    const btn = el('button', { className: 'copy-btn', type: 'button', textContent: 'Copiar' });
    btn.setAttribute('aria-label', `Copiar o SHA-256 ${label}`);
    btn.addEventListener('click', () => copy(file.sha256, btn));
    return el('div', {},
      el('span', { className: 'hash-label', textContent: `SHA-256 ${label}` }),
      el('div', { className: 'hash-row' }, code, btn));
  }

  function render(d) {
    const version = d.tag.replace(/^v/i, '');
    const published = d.publishedAt ? new Date(d.publishedAt) : null;
    const kids = [
      el('h3', { textContent: `PAPO para Windows${version ? ' · versão ' + version : ''}` }),
      el('p', {
        className: 'note',
        textContent: 'Windows 10 ou 11, 64 bits' + (published && !isNaN(published) ? ' · publicado em ' + published.toLocaleDateString('pt-BR') : ''),
      }),
      el('div', { className: 'dl-file' },
        el('div', { className: 'actions' },
          el('a', { className: 'btn', href: d.setup.url, textContent: 'Baixar o instalador' })),
        el('p', { className: 'note', textContent: `${d.setup.name} · ${fmtSize(d.setup.size)}` }),
        hashBlock(d.setup, 'do instalador')),
    ];
    if (d.portable) {
      kids.push(el('div', { className: 'dl-file' },
        el('p', { className: 'note' },
          'Prefere sem instalar? ',
          el('a', { href: d.portable.url, textContent: 'Baixar a versão portátil' }),
          ` · ${d.portable.name} · ${fmtSize(d.portable.size)}`),
        hashBlock(d.portable, 'da versão portátil')));
    }
    if (d.setup.sha256 || d.portable?.sha256) {
      kids.push(el('details', {},
        el('summary', { textContent: 'Como conferir o SHA-256' }),
        el('p', { textContent: 'Depois de baixar, abra o PowerShell na pasta do arquivo e rode:' }),
        el('code', { className: 'cmd', textContent: `Get-FileHash .\\${d.setup.name} -Algorithm SHA256` }),
        el('p', { textContent: 'O código mostrado precisa ser igual ao desta página (maiúsculas ou minúsculas não fazem diferença).' })));
    }
    kids.push(el('p', { className: 'note' }, 'Todas as versões: ', el('a', { href: RELEASES_PAGE, textContent: 'página oficial no GitHub' }), '.'));
    box.replaceChildren(...kids);
  }

  function showUnavailable() {
    box.replaceChildren(
      el('h3', { textContent: 'PAPO para Windows' }),
      el('p', { className: 'note', textContent: 'Não foi possível consultar a versão mais recente agora. Você pode baixar direto da página oficial de versões no GitHub.' }),
      el('div', { className: 'actions' },
        el('a', { className: 'btn', href: RELEASES_PAGE, textContent: 'Ver versões no GitHub' }),
        el('a', { className: 'btn secondary', href: appUrl, textContent: 'Usar no navegador' })));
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
