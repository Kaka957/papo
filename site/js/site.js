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
  
  // ---- download
  const box = document.querySelector('[data-download]');
  if (!box) return;

  const fmtSize = (n) =>
    n >= 1048576
      ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB'
      : Math.max(1, Math.round(n / 1024)) + ' KB';

  const el = (tag, props = {}, ...kids) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };

  const showUnavailable = () => {
    box.replaceChildren(
      el('h3', { textContent: 'Papo para Windows' }),
      el('p', {
        className: 'note',
        textContent: 'Não foi possível localizar o instalador. Tente novamente mais tarde.'
      }),
      el('a', {
        className: 'btn',
        href: 'https://github.com/Kaka957/papo/releases/latest',
        textContent: 'Ver versões no GitHub'
      }),
      el('a', {
        className: 'btn secondary',
        href: appUrl,
        textContent: 'Usar no navegador'
      })
    );
  };

  fetch('https://api.github.com/repos/Kaka957/papo/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-cache'
  })
    .then((r) => {
      if (!r.ok) throw new Error('Não foi possível consultar a versão');
      return r.json();
    })
    .then((release) => {
      const assets = release.assets || [];

      const setup = assets.find((a) =>
        /^Papo-Setup-.*\.exe$/i.test(a.name)
      );

      const portable = assets.find((a) =>
        /^Papo-portatil-.*\.exe$/i.test(a.name)
      );

      if (!setup || !setup.browser_download_url) {
        throw new Error('Instalador não encontrado');
      }

      const kids = [
        el('h3', {
          textContent: `Papo para Windows · versão ${release.tag_name || ''}`
        }),
        el('p', {
          className: 'note',
          textContent:
            `Windows 10 ou 11, 64 bits · ${fmtSize(setup.size)}` +
            (release.published_at
              ? ' · publicado em ' +
                new Date(release.published_at).toLocaleDateString('pt-BR')
              : '')
        }),
        el('div', { className: 'actions' },
          el('a', {
            className: 'btn',
            href: setup.browser_download_url,
            textContent: 'Baixar o instalador'
          })
        )
      ];

      if (portable && portable.browser_download_url) {
        kids.push(
          el('p', { className: 'note' },
            'Prefere sem instalar? ',
            el('a', {
              href: portable.browser_download_url,
              textContent: 'Baixar versão portátil'
            }),
            ` (${fmtSize(portable.size)})`
          )
        );
      }

      box.replaceChildren(...kids);
    })
    .catch((error) => {
      console.error('Erro ao carregar download do PAPO:', error);
      showUnavailable();
    });
})();
