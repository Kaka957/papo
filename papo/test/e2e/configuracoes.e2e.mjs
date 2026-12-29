// Configurações (Etapa 7) em navegador real:
//  - navegação: seções na ordem certa, cabeçalho de cada página, busca, atalho antigo ("atalhos"), teclado,
//    nenhuma página com "null"/"undefined" na tela; Administração só para quem administra;
//  - Minha conta: e-mail mascarado até a pessoa pedir para ver; contagem de sessões;
//  - Dispositivos e sessões: este aparelho e os outros (navegador e sistema), sem código interno na página;
//    encerrar uma sessão e "todas as outras" desconecta o outro aparelho NA HORA (vai para /entrar com aviso)
//    e o cookie dele deixa de valer no servidor; erro ao carregar mostra "Tentar de novo";
//  - Privacidade: a escolha é gravada no servidor e vale de verdade (pedido de amizade e conversa nova recusados);
//    se o servidor recusar, a escolha volta; desbloquear pela lista;
//  - Notificações: nível por servidor e tipos de aviso gravados na conta; sons guardados no aparelho;
//  - Acessibilidade: contraste alto e links sublinhados mudam o CSS de verdade e ficam salvos;
//  - celular (360 px): lista de seções com descrição, abrir e voltar, sem rolagem horizontal em nenhuma seção.
//   npm run test:e2e -- configuracoes.e2e.mjs
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  firefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};
const SECTIONS = ['conta', 'perfil', 'privacidade', 'sessoes', 'atividade', 'plus', 'aparencia', 'acessibilidade', 'notificacoes', 'voz', 'sistema'];
const errors = [];

async function person(username, { viewport = { width: 1280, height: 800 }, userAgent } = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR', userAgent });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  return withApi(ctx, username);
}
async function login(username, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', ...opts });
  const r = await ctx.request.post(BASE + '/api/auth/login', { headers: H, data: { username, password: 'senha-forte-123' } });
  if (!r.ok()) throw new Error('login falhou: ' + (await r.text()));
  return withApi(ctx, username);
}
async function withApi(ctx, username) {
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const raw = (method, url, data) => ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
  const call = async (method, url, data) => {
    const x = await raw(method, url, data);
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, raw, call, me: me.user, username };
}
async function page(p, path = '/app') {
  const pg = await p.ctx.newPage();
  pg.on('pageerror', (e) => errors.push(`[${p.username}] ${e.message}`));
  await pg.goto(BASE + path);
  await pg.waitForSelector('.me-tools');
  return pg;
}
const openSettings = async (pg, tab) => {
  await pg.evaluate(async (t) => { const m = await import('/js/profile.js'); m.openUserSettings(t); }, tab || null);
  await pg.waitForSelector('.settings-overlay .settings-tab[data-tab]');
  if (tab) await pg.waitForSelector(`.settings-tab[data-tab="${tab === "atalhos" ? "acessibilidade" : tab}"].active`);
};
const confirm = async (pg, label) => {
  await pg.waitForSelector('.modal-backdrop');
  await pg.locator('.modal-backdrop button', { hasText: label }).last().click();
  await pg.waitForSelector('.modal-backdrop', { state: 'detached' });
};
const contentText = (pg) => pg.locator('.settings-content').innerText();
/** O nome do cartão da conta começa abaixo do banner (antes, em duas linhas, subia para trás dele). */
const nameClear = (pg) => pg.evaluate(() => {
  const banner = document.querySelector('.account-card .pc-banner').getBoundingClientRect();
  const name = document.querySelector('.account-names strong').getBoundingClientRect();
  return { ok: name.top >= banner.bottom - 1, nameTop: Math.round(name.top), bannerBottom: Math.round(banner.bottom), lines: Math.round(document.querySelector('.account-names').getBoundingClientRect().height) };
});
/** Clica e espera a gravação na conta (PATCH /api/me) terminar. */
const saving = async (pg, sel) => {
  const res = pg.waitForResponse((r) => r.url().endsWith('/api/me') && r.request().method() === 'PATCH', { timeout: 8000 });
  await pg.click(sel);
  return (await res).ok();
};
const step = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, e.message.split('\n')[0]); } };

try {
  const ana = await person('ana_' + sfx);
  const bia = await person('bia_' + sfx);
  const caio = await person('caio_' + sfx);
  const { server } = await ana.call('POST', '/api/servers', { name: 'Estúdio Aurora' });
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  for (const p of [bia, caio]) await p.call('POST', `/api/invites/${invite.code}`, {});
  await ana.call('PUT', `/api/blocks/${caio.me.id}`);
  // a Ana também está conectada num iPhone e num Firefox (Linux), com o Papo aberto nos dois
  const phone = await login(ana.username, { userAgent: UA.iphone });
  const fox = await login(ana.username, { userAgent: UA.firefox });
  const ph = await page(phone);
  const fx = await page(fox);
  const a = await page(ana);

  // ------------------------------------------------------------------ navegação
  await step('navegação', async () => {
    await openSettings(a);
    const tabs = await a.$$eval('.settings-tab[data-tab]', (bs) => bs.map((b) => b.dataset.tab));
    check('seções na ordem combinada (Conta e Aplicativo), sem Administração para conta comum', JSON.stringify(tabs) === JSON.stringify(SECTIONS), tabs.join(','));
    const groups = await a.$$eval('.settings-nav h4', (hs) => hs.map((x) => x.textContent));
    check('grupos da navegação: Conta e Aplicativo', groups.join('|') === 'Conta|Aplicativo', groups.join('|'));
    for (const t of SECTIONS) {
      await a.click(`.settings-tab[data-tab="${t}"]`);
      await a.waitForFunction(() => !document.querySelector('.settings-content [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => {});
      await a.waitForTimeout(150);
      const info = await a.evaluate((key) => {
        const tab = document.querySelector(`.settings-tab[data-tab="${key}"]`);
        const h2 = document.querySelector('.settings-content h2');
        const text = document.querySelector('.settings-content').innerText;
        return { name: tab.querySelector('.st-name').textContent, h2: h2?.textContent || '', current: tab.getAttribute('aria-current'), bad: /\bnull\b|\bundefined\b|\bNaN\b|\[object Object\]/.test(text) };
      }, t);
      check(`${t}: título da página igual ao da seção, marcada como atual e sem "null"/"undefined" na tela`, info.h2.startsWith(info.name) && info.current === 'page' && !info.bad, JSON.stringify(info));
    }
    // busca por palavra relacionada
    await a.fill('[data-testid="settings-search"]', 'zoom');
    const vis = await a.$$eval('.settings-tab[data-tab]:not(.hidden)', (bs) => bs.map((b) => b.dataset.tab));
    check('busca "zoom" mostra só Acessibilidade', vis.join() === 'acessibilidade', vis.join());
    await a.fill('[data-testid="settings-search"]', 'sessões');
    await a.keyboard.press('Enter');
    check('Enter na busca abre a primeira seção encontrada', await a.locator('.settings-tab[data-tab="sessoes"].active').count() === 1);
    await a.fill('[data-testid="settings-search"]', 'qwertyuiop');
    check('busca sem resultado avisa "Nenhuma seção encontrada."', await a.locator('.settings-search-empty:not(.hidden)').isVisible());
    await a.press('[data-testid="settings-search"]', 'Escape');
    check('Esc na busca limpa o texto e mantém as configurações abertas', (await a.inputValue('[data-testid="settings-search"]')) === '' && await a.locator('.settings-overlay').count() === 1 && (await a.locator('.settings-tab[data-tab]:not(.hidden)').count()) === SECTIONS.length);
    // teclado: Tab sai da busca para a primeira seção, com contorno de foco visível
    await a.focus('[data-testid="settings-search"]');
    await a.keyboard.press('Tab');
    const focus = await a.evaluate(() => { const el = document.activeElement; const cs = getComputedStyle(el); return { tab: el.dataset?.tab, outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 || cs.boxShadow !== 'none' }; });
    check('Tab leva da busca para "Minha conta", com foco visível', focus.tab === 'conta' && focus.outline, JSON.stringify(focus));
    // seção antiga "atalhos" virou parte de Acessibilidade
    await openSettings(a, 'atalhos');
    check('o endereço antigo "atalhos" abre Acessibilidade, na parte de teclado', await a.locator('.settings-tab[data-tab="acessibilidade"].active').count() === 1 && await a.locator('[data-anchor="teclado"]').count() === 1);
    await a.keyboard.press('Escape');
    await a.waitForSelector('.settings-overlay', { state: 'detached' });
  });

  // ------------------------------------------------------------------ Minha conta
  await step('Minha conta', async () => {
    await a.evaluate(async () => { const { S } = await import('/js/state.js'); S.me.email = 'ana.souza@exemplo.com'; S.me.emailVerified = true; });
    await openSettings(a, 'conta');
    const masked = await a.textContent('[data-testid="account-email"]');
    check('e-mail aparece mascarado', /^an•+@exemplo\.com$/.test(masked) && !masked.includes('ana.souza'), masked);
    await a.click('[data-testid="email-reveal"]');
    check('"Mostrar" revela o e-mail (aria-pressed)', (await a.textContent('[data-testid="account-email"]')) === 'ana.souza@exemplo.com' && (await a.getAttribute('[data-testid="email-reveal"]', 'aria-pressed')) === 'true');
    await a.click('[data-testid="email-reveal"]');
    check('"Ocultar" volta a mascarar', /^an•+@/.test(await a.textContent('[data-testid="account-email"]')));
    await a.waitForFunction(() => /sessões ativas/.test(document.querySelector('.settings-content')?.innerText || ''), null, { timeout: 5000 });
    check('conta mostra quantas sessões estão ativas (3)', (await contentText(a)).includes('3 sessões ativas: este aparelho e mais 2.'));
    // nome no limite do servidor (32 letras, quebra em várias linhas) numa coluna estreita (820 px) e em tela larga: continua inteiro abaixo do banner
    const realName = await a.evaluate(async () => { const { S } = await import('/js/state.js'); const n = S.me.displayName; S.me.displayName = 'Ana Beatriz Souza de Albuquerque'; return n; });
    for (const width of [820, 1440]) {
      await a.setViewportSize({ width, height: 900 });
      await a.click('.settings-tab[data-tab="privacidade"]');
      await a.click('.settings-tab[data-tab="conta"]');
      await a.waitForSelector('.account-names strong');
      const r = await nameClear(a);
      check(`conta (${width} px, nome longo): o nome fica inteiro abaixo do banner`, r.ok, JSON.stringify(r));
    }
    await a.evaluate(async (n) => { const { S } = await import('/js/state.js'); S.me.displayName = n; }, realName);
    await a.setViewportSize({ width: 1280, height: 800 });
    await a.click('.settings-tab[data-tab="privacidade"]');
    await a.click('.settings-tab[data-tab="conta"]');
    await a.waitForFunction(() => /3 sessões ativas/.test(document.querySelector('.settings-content')?.innerText || ''), null, { timeout: 5000 });
    await a.click('[data-testid="manage-sessions"]');
    check('"Gerenciar" leva para Dispositivos e sessões', await a.locator('.settings-tab[data-tab="sessoes"].active').count() === 1);
  });

  // ------------------------------------------------------------------ Dispositivos e sessões
  await step('sessões', async () => {
    await a.waitForSelector('[data-testid="session-current"]');
    const cur = await a.textContent('[data-testid="session-current"]');
    const others = await a.$$eval('[data-testid="session-other"]', (rs) => rs.map((r) => r.innerText));
    check('este aparelho aparece primeiro, identificado', cur.includes('Este aparelho') && cur.includes('Ativa agora'), cur);
    check('as outras sessões mostram navegador e sistema (Safari · iPhone, Firefox · Linux)', others.length === 2 && others.some((t) => t.includes('Safari · iPhone')) && others.some((t) => t.includes('Firefox · Linux')), others.join(' | '));
    const ids = (await (await ana.raw('GET', '/api/me/sessions')).json()).sessions.map((s) => s.id);
    const html = await a.evaluate(() => document.querySelector('.settings-overlay').outerHTML);
    check('a página não contém o código interno de nenhuma sessão', ids.length === 3 && ids.every((id) => !html.includes(id)));
    // encerrar o iPhone: ele sai da conta na hora, com aviso
    await a.locator('[data-testid="session-other"]', { hasText: 'iPhone' }).locator('[data-testid="revoke-session"]').click();
    await confirm(a, 'Encerrar sessão');
    await ph.waitForURL(/\/entrar\?sessao=encerrada/, { timeout: 8000 });
    check('o iPhone foi para a tela de entrar na hora', ph.url().includes('/entrar?sessao=encerrada'));
    check('o iPhone vê o aviso de sessão encerrada', await ph.waitForSelector('.toast', { timeout: 5000 }).then(async (t) => (await t.innerText()).includes('encerrada em outro aparelho'), () => false));
    check('o cookie do iPhone deixou de valer no servidor (401)', (await phone.ctx.request.get(BASE + '/api/me', { headers: H })).status() === 401);
    await a.waitForFunction(() => document.querySelectorAll('[data-testid="session-other"]').length === 1);
    check('a lista atualiza: sobra uma outra sessão', true);
    // encerrar todas as outras
    await a.click('[data-testid="revoke-others"]');
    await confirm(a, 'Encerrar todas');
    await fx.waitForURL(/\/entrar\?sessao=encerrada/, { timeout: 8000 });
    check('"Encerrar todas as outras" desconecta o Firefox na hora', fx.url().includes('/entrar?sessao=encerrada'));
    await a.waitForSelector('.set-empty:has-text("Nenhuma outra sessão ativa.")');
    check('este aparelho continua conectado', (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).status() === 200 && await a.locator('[data-testid="session-current"]').count() === 1);
    // erro ao carregar: mensagem e "Tentar de novo"
    await a.route('**/api/me/sessions', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha de teste.' }) }));
    await openSettings(a, 'sessoes');
    await a.waitForSelector('[data-testid="sessions-retry"]');
    check('erro ao carregar as sessões: aviso com "Tentar de novo"', (await a.locator('.set-error[role="alert"]').innerText()).includes('Não foi possível carregar as sessões'));
    await a.unroute('**/api/me/sessions');
    await a.click('[data-testid="sessions-retry"]');
    check('"Tentar de novo" carrega a lista', await a.waitForSelector('[data-testid="session-current"]', { timeout: 5000 }).then(() => true, () => false));
  });

  // ------------------------------------------------------------------ Privacidade e segurança
  await step('privacidade', async () => {
    await openSettings(a, 'privacidade');
    check('"Ninguém" é gravado', await saving(a, '[data-testid="pedidos-none"]'));
    const r1 = await bia.raw('POST', '/api/friends/request', { username: ana.username });
    check('"Ninguém" vale no servidor: o pedido de amizade é recusado', r1.status() === 403 && (await r1.text()).includes('não está recebendo pedidos'), String(r1.status()));
    const me1 = await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json();
    check('a escolha fica gravada na conta', me1.user.settings?.privacy?.friendRequests === 'none');
    // o servidor recusa: a escolha volta e o erro aparece
    await a.route('**/api/me', (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha de teste.' }) }) : r.continue()));
    await a.click('[data-testid="pedidos-everyone"]');
    await a.waitForSelector('.set-status.error');
    check('falha ao salvar: a escolha volta para a anterior', (await a.getAttribute('[data-testid="pedidos-none"]', 'aria-checked')) === 'true' && (await a.getAttribute('[data-testid="pedidos-everyone"]', 'aria-checked')) === 'false');
    await a.unroute('**/api/me');
    check('de volta a "Qualquer pessoa"', await saving(a, '[data-testid="pedidos-everyone"]'));
    // conversas novas só de amigos
    await saving(a, '[data-testid="conversas-friends"]');
    const r2 = await bia.raw('POST', '/api/dms', { userId: ana.me.id });
    check('"Só amigos" vale no servidor: conversa nova recusada', r2.status() === 403 && (await r2.text()).includes('só aceita conversas novas de amigos'), String(r2.status()));
    await saving(a, '[data-testid="conversas-servers"]');
    check('de volta ao padrão, a conversa abre', (await bia.raw('POST', '/api/dms', { userId: ana.me.id })).ok());
    // bloqueados
    await a.waitForSelector(`[data-testid="blocked-${caio.me.id}"]`);
    check('Caio aparece na lista de bloqueados', true);
    check('bloqueado não consegue abrir conversa', (await caio.raw('POST', '/api/dms', { userId: ana.me.id })).status() === 403);
    await a.click(`[data-testid="unblock-${caio.me.id}"]`);
    await confirm(a, 'Desbloquear');
    await a.waitForSelector(`[data-testid="blocked-${caio.me.id}"]`, { state: 'detached' });
    check('depois de desbloquear, a lista fica vazia e a conversa abre', (await a.locator('[data-testid="blocked-list"]').innerText()).includes('Você não bloqueou ninguém.') && (await caio.raw('POST', '/api/dms', { userId: ana.me.id })).ok());
  });

  // ------------------------------------------------------------------ Notificações
  await step('notificações', async () => {
    await openSettings(a, 'notificacoes');
    const sel = `[data-testid="notif-server-${server.id}"]`;
    await a.waitForSelector(sel);
    const put = a.waitForResponse((r) => r.url().endsWith(`/api/servers/${server.id}/notifications`) && r.request().method() === 'PUT');
    await a.selectOption(sel, 'none');
    check('nível por servidor gravado no servidor', (await put).ok());
    const boot = await (await ana.ctx.request.get(BASE + '/api/bootstrap', { headers: H })).json();
    check('o servidor devolve o nível "Nenhuma" para esse servidor', boot.notifyPrefs?.[server.id] === 'none', JSON.stringify(boot.notifyPrefs));
    await a.reload();
    await a.waitForSelector('.me-tools');
    await openSettings(a, 'notificacoes');
    check('depois de recarregar, a escolha continua', (await a.inputValue(sel)) === 'none');
    const put2 = a.waitForResponse((r) => r.url().endsWith(`/api/servers/${server.id}/notifications`));
    await a.selectOption(sel, '');
    await put2;
    check('"Seguir o aparelho" apaga a preferência do servidor', !(server.id in ((await (await ana.ctx.request.get(BASE + '/api/bootstrap', { headers: H })).json()).notifyPrefs || {})));
    await saving(a, '.toggle-row:has([data-testid="notif-dms"])');
    const me2 = await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json();
    check('desligar avisos de mensagens diretas grava na conta', me2.user.settings?.notifications?.dms === false);
    await saving(a, '.toggle-row:has([data-testid="notif-dms"])');
    await a.click('.toggle-row:has([data-testid="sound-ring"])');
    check('toque de chamada fica guardado só neste aparelho', (await a.evaluate(() => localStorage.getItem('papo.ringtone'))) === '0');
    await a.click('.toggle-row:has([data-testid="sound-ring"])');
  });

  // ------------------------------------------------------------------ Acessibilidade
  await step('acessibilidade', async () => {
    await openSettings(a, 'acessibilidade');
    const before = await a.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--muted').trim());
    const savedHc = await saving(a, '[data-testid="contraste-high"]');
    await a.waitForFunction(() => document.documentElement.dataset.contrast === 'high');
    const hc = await a.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { muted: cs.getPropertyValue('--muted').trim(), text: cs.getPropertyValue('--text').trim(), focus: cs.getPropertyValue('--focus-width').trim() }; });
    check('contraste alto: textos secundários ficam com a cor do texto e o foco mais grosso', hc.muted === hc.text && hc.muted !== before && hc.focus === '3px', JSON.stringify(hc));
    const me3 = await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json();
    check('contraste alto fica salvo na conta', savedHc && me3.user.settings?.appearance?.contrast === 'high');
    await a.click('.toggle-row:has([data-testid="a11y-underline"])');
    await a.waitForFunction(() => document.documentElement.dataset.links === 'underline');
    const deco = await a.evaluate(() => getComputedStyle(document.querySelector('.settings-version a')).textDecorationLine);
    check('"Sempre sublinhar links" sublinha os links de verdade', deco.includes('underline'), deco);
    // "Restaurar padrões" (Aparência) pede confirmação: cancelar não muda nada; confirmar volta tudo ao padrão
    await a.click('.settings-tab[data-tab="aparencia"]');
    await a.click('[data-testid="appearance-reset"]');
    await a.waitForSelector('.modal-backdrop');
    await a.locator('.modal-backdrop button', { hasText: 'Cancelar' }).click();
    await a.waitForSelector('.modal-backdrop', { state: 'detached' });
    check('"Restaurar padrões" pede confirmação; cancelar mantém os ajustes', (await a.evaluate(() => document.documentElement.dataset.contrast)) === 'high');
    await a.click('[data-testid="appearance-reset"]');
    await confirm(a, 'Restaurar');
    await a.waitForFunction(() => !document.documentElement.dataset.contrast && !document.documentElement.dataset.links);
    check('confirmar volta contraste e links ao padrão', true);
    await a.keyboard.press('Escape');
  });

  // ------------------------------------------------------------------ celular (360 px)
  await step('celular', async () => {
    const m = await bia.ctx.newPage();
    m.on('pageerror', (e) => errors.push('[bia celular] ' + e.message));
    await m.setViewportSize({ width: 360, height: 780 });
    await m.goto(BASE + '/app');
    await m.waitForSelector('.me-tools');
    await openSettings(m);
    const list = await m.evaluate(() => {
      const tabs = [...document.querySelectorAll('.settings-tab[data-tab]')];
      return { desc: tabs.every((t) => getComputedStyle(t.querySelector('.st-desc')).display !== 'none'), minH: Math.min(...tabs.map((t) => t.getBoundingClientRect().height)), showContent: document.querySelector('.settings-overlay').classList.contains('show-content') };
    });
    check('celular: lista de seções com descrição e itens altos (≥ 44 px)', list.desc && list.minH >= 44 && !list.showContent, JSON.stringify(list));
    for (const t of SECTIONS) {
      await m.click(`.settings-tab[data-tab="${t}"]`);
      await m.waitForTimeout(350);
      const r = await m.evaluate(() => {
        const main = document.querySelector('.settings-main');
        const small = [...document.querySelectorAll('.settings-content button:not(.link), .settings-content select')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 30).length;
        return { h: document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth + 1, small, back: !!document.querySelector('.settings-back') && getComputedStyle(document.querySelector('.settings-back')).display !== 'none' };
      });
      check(`celular › ${t}: sem rolagem horizontal, botões de bom tamanho e botão voltar`, r.h && r.small === 0 && r.back, JSON.stringify(r));
      if (t === 'conta') { const n = await nameClear(m); check('celular › conta: o nome fica inteiro abaixo do banner', n.ok, JSON.stringify(n)); }
      await m.click('.settings-back');
    }
    check('celular: Administração não aparece para conta comum', await m.locator('.settings-tab[data-tab="admin"]').count() === 0);
    // na lista: o "X" aparece (antes ficava preso ao painel escondido), nada cortado, conteúdo fechado fora do Tab
    await m.waitForTimeout(500);
    const lst = await m.evaluate(() => {
      const b = document.querySelector('.settings-close button');
      const r = b.getBoundingClientRect();
      const cut = [...document.querySelectorAll('.settings-tab .st-name, .settings-tab .st-desc')].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
      return { closeInView: r.width >= 36 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(b).visibility === 'visible', cut, mainHidden: getComputedStyle(document.querySelector('.settings-main')).visibility === 'hidden', hscroll: document.documentElement.scrollWidth > innerWidth };
    });
    check('celular: o "X" de fechar aparece na lista de seções', lst.closeInView, JSON.stringify(lst));
    check('celular: nomes e descrições das seções sem corte, sem rolagem lateral', lst.cut === 0 && !lst.hscroll, JSON.stringify(lst));
    check('celular: o conteúdo fechado fica fora do Tab e do leitor de tela', lst.mainHidden);
    await m.click('.settings-close button');
    check('celular: o "X" fecha as configurações', await m.waitForSelector('.settings-overlay', { state: 'detached', timeout: 5000 }).then(() => true, () => false));
    const adm = await bia.raw('GET', '/api/admin/overview');
    check('conta comum: a rota de administração responde 404', adm.status() === 404);
  });

  // ------------------------------------------------------------------ Administração (só para quem administra)
  await step('administração', async () => {
    const cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../../scripts/admin.js', import.meta.url)), 'tornar-admin', ana.username], { encoding: 'utf8', env: process.env });
    check('linha de comando: "tornar-admin"', cli.status === 0, (cli.stdout + cli.stderr).trim().split('\n').pop());
    await a.reload();
    await a.waitForSelector('.me-tools');
    await openSettings(a);
    const groups = await a.$$eval('.settings-nav h4', (hs) => hs.map((x) => x.textContent));
    check('administradora: grupo "Administração" com o painel, por último', groups.at(-1) === 'Administração' && await a.locator('.settings-tab[data-tab="admin"]').count() === 1, groups.join('|'));
    await a.click('.settings-tab[data-tab="admin"]');
    check('o painel abre', await a.waitForSelector('[data-testid="admin-stats"]', { timeout: 8000 }).then(() => true, () => false));
  });
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
check('nenhum erro de JavaScript nas páginas', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(ok() ? 0 : 1);
