// Página /instalar: escolhe as instruções do aparelho e oferece o botão "Instalar" SÓ quando o navegador oferece a
// instalação de verdade (evento beforeinstallprompt, do Chrome, Edge e outros navegadores com o mesmo motor).
// iPhone/iPad: não há botão possível (o Safari não deixa um site pedir a instalação); ficam os passos do Safari.
(() => {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  // No iPhone, Chrome, Firefox, Edge, Opera e os navegadores de dentro de apps (Instagram, Facebook, WhatsApp...)
  // não têm o mesmo caminho do Safari. O navegador embutido dos apps costuma nem ter "Safari/" na identificação.
  const iosOther = isIos && (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\/|Snapchat|TikTok|musical_ly|Twitter/i.test(ua) || !/Safari\//.test(ua));
  const isAndroid = !isIos && /Android/i.test(ua);
  const isWindows = /Windows NT/i.test(ua);
  const isDesktopApp = /Electron\//.test(ua);
  const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  document.documentElement.classList.add('js');

  // ---- abas (Android, iPhone, Computador): sem JavaScript, as três aparecem uma embaixo da outra
  const tabs = $('[data-tabs]');
  const show = (name) => {
    for (const b of $$('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
    for (const p of $$('[data-panel]')) p.classList.toggle('on', p.dataset.panel === name);
  };
  tabs.hidden = false;
  for (const b of $$('[data-tab]')) b.addEventListener('click', () => show(b.dataset.tab));
  // ?aparelho=android|iphone|computador (botões da central de downloads do site) abre direto a aba pedida;
  // sem isso, a aba é a do aparelho detectado.
  const pedido = new URLSearchParams(location.search).get('aparelho');
  show(['android', 'iphone', 'computador'].includes(pedido) ? pedido : isIos ? 'iphone' : isAndroid ? 'android' : 'computador');

  // ---- o que foi detectado neste aparelho
  const box = $('[data-detected]');
  const text = $('[data-detected-text]');
  const actions = $('[data-detected-actions]');
  const say = (msg, { ok = false, open = false } = {}) => {
    box.hidden = false;
    box.classList.toggle('ok', ok);
    text.textContent = msg;
    actions.replaceChildren(...(open ? [el('a', { className: 'btn primary', href: '/app', textContent: 'Abrir o PAPO' })] : []));
  };

  if (isDesktopApp) say('Você já está no aplicativo do PAPO para Windows.', { ok: true, open: true });
  else if (standalone()) say('O PAPO já está instalado neste aparelho e aberto como aplicativo.', { ok: true, open: true });
  else if (isIos && iosOther) say('No iPhone e no iPad, o PAPO é instalado pelo Safari. Abra esta página no Safari para seguir os passos.');
  else if (isIos) say('Siga os 4 passos abaixo, aqui mesmo no Safari.');
  else if (isAndroid) say('Siga os passos abaixo no navegador. Quando o navegador oferecer a instalação, o botão “Instalar o PAPO” aparece aqui.');
  else if (isWindows) say('No Windows, o recomendado é o aplicativo do PAPO para Windows. Também dá para instalar pelo navegador.');

  // ---- iPhone fora do Safari: endereço para copiar e colar no Safari
  if (iosOther) {
    $('[data-ios-other]').hidden = false;
    const input = $('[data-copy-value]');
    input.value = location.origin + '/instalar';
    const copy = $('[data-copy]');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); copy.textContent = 'Endereço copiado'; } catch {
        input.focus(); input.select(); copy.textContent = 'Selecionado: copie pelo menu';
      }
    });
  }

  // ---- instalação pelo navegador (Android, Chrome/Edge no computador)
  let deferred = null;
  const installBoxes = $$('[data-install-box]');
  const pcManual = $('[data-pc-manual]');
  const setAvailable = (on) => {
    for (const b of installBoxes) b.hidden = !on;
    if (pcManual) pcManual.hidden = on;
    const title = $('[data-steps-title]');
    if (title) title.textContent = on ? 'Ou, pelo menu do Chrome' : 'Pelo menu do Chrome';
  };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // nesta página o convite é o botão abaixo (sem a barra automática do navegador por cima)
    deferred = e;
    setAvailable(true);
    if (isAndroid) say('Este navegador permite instalar o PAPO. Toque em “Instalar o PAPO”.');
  });
  for (const b of $$('[data-install]')) {
    b.addEventListener('click', async () => {
      const ev = deferred;
      if (!ev) { setAvailable(false); return; }
      deferred = null;
      b.setAttribute('aria-busy', 'true');
      try {
        await ev.prompt();
        const choice = await ev.userChoice;
        if (choice && choice.outcome === 'accepted') say('Instalando o PAPO… O ícone aparece na tela inicial em instantes.', { ok: true });
        else say('Instalação cancelada. Quando quiser, use o menu do navegador ou volte a esta página.');
      } catch {
        say('O navegador não abriu a instalação agora. Use o menu do navegador, como nos passos abaixo.');
      } finally {
        b.removeAttribute('aria-busy');
        setAvailable(false); // o mesmo convite não pode ser usado duas vezes
      }
    });
  }
  window.addEventListener('appinstalled', () => {
    deferred = null;
    setAvailable(false);
    say('Pronto! O PAPO foi instalado. Abra pelo ícone na tela inicial ou na lista de aplicativos.', { ok: true, open: true });
  });

  // O service worker faz parte dos requisitos de instalação e guarda a tela "Sem conexão" (não guarda dados).
  if ('serviceWorker' in navigator && !isDesktopApp) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
