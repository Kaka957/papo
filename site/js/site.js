// Comportamento do site: links para o app, botão de download (lê /downloads/latest.json) e contato de suporte.
(() => {
  'use strict';
  const cfg = window.PAPO_SITE || {};
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '';
  const appUrl = (cfg.appUrl || (local ? 'http://localhost:3000' : 'https://app.' + host.replace(/^www\./, ''))).replace(/\/+$/, '');

  for (const a of document.querySelectorAll('[data-app]')) a.href = appUrl + (a.getAttribute('data-app') || '');
  document.getElementById('year')?.append(String(new Date().getFullYear()));

  // ---- contato de suporte
  const mail = document.getElementById('support-mail');
  if (mail) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.supportEmail || '')) {
      const a = document.createElement('a');
      a.href = 'mailto:' + cfg.supportEmail;
      a.textContent = cfg.supportEmail;
      mail.replaceChildren(a);
    } else {
      mail.textContent = 'O e-mail de suporte ainda não foi configurado neste site (arquivo config.js).';
    }
  }

  // ---- download
  const box = document.querySelector('[data-download]');
  if (!box) return;
  const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const SAFE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}$/;
  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };

  const showUnavailable = () => {
    box.replaceChildren(
      el('h3', { textContent: 'Papo para Windows' }),
      el('p', { className: 'note', textContent: 'O instalador ainda não foi publicado neste endereço. Enquanto isso, você já pode usar o Papo direto no navegador.' }),
      el('a', { className: 'btn', href: appUrl, textContent: 'Usar no navegador' }),
    );
  };

  fetch('/downloads/latest.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('sem instalador'))))
    .then((d) => {
      if (!d || !SAFE.test(d.file || '')) throw new Error('arquivo inválido');
      const kids = [
        el('h3', { textContent: `Papo para Windows${d.version ? ' · versão ' + d.version : ''}` }),
        el('p', { className: 'note', textContent: `Windows 10 ou 11, 64 bits${d.size ? ' · ' + fmtSize(d.size) : ''}${d.publishedAt ? ' · publicado em ' + new Date(d.publishedAt).toLocaleDateString('pt-BR') : ''}` }),
        el('div', { className: 'actions' }, el('a', { className: 'btn', href: '/downloads/' + encodeURIComponent(d.file), textContent: 'Baixar o instalador' })),
      ];
      if (d.sha256 && /^[a-f0-9]{64}$/i.test(d.sha256)) {
        kids.push(el('p', { className: 'note', textContent: 'SHA-256 do instalador (confira depois de baixar):' }), el('code', { className: 'hash', textContent: d.sha256 }));
      }
      const p = d.portable;
      if (p && SAFE.test(p.file || '')) {
        kids.push(el('p', { className: 'note' }, 'Prefere sem instalar? ', el('a', { href: '/downloads/' + encodeURIComponent(p.file), textContent: 'Baixar a versão portátil' }), p.size ? ` (${fmtSize(p.size)})` : ''));
      }
      box.replaceChildren(...kids);
    })
    .catch(showUnavailable);
})();
