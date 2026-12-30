// App instalável (PWA) em navegador real (Chrome ou Edge, CHROME_PATH), contra o PAPO de teste local:
//  - critérios de instalação do próprio Chrome (Page.getInstallabilityErrors), manifesto, id e ícones carregando;
//  - service worker ativo; a API nunca vem dele; o cache só tem a tela "Sem conexão";
//  - sem internet: tela "Sem conexão" sem dado nenhum; com a internet de volta, recarrega sozinha;
//  - logout: nada da conta anterior aparece (nem sem internet, nem voltando no histórico) e a próxima pessoa só vê o dela;
//  - sessão encerrada em outro aparelho: volta para "Entrar" mesmo com o service worker;
//  - versão nova: aviso discreto com "Atualizar" e "Depois"; atualização do próprio service worker apaga o cache antigo;
//  - /instalar no Android, no iPhone (Safari e outro navegador) e no computador. A identificação do aparelho é
//    SIMULADA (userAgent); o motor continua sendo o Chrome/Edge do computador. O convite de instalação do Android é
//    SIMULADO (evento beforeinstallprompt sintético), porque o navegador de teste não o dispara sozinho;
//  - larguras 360, 390, 430, 768, 1024, 1366, 1440 e 1920 sem rolagem lateral.
// SHOTS=pasta salva capturas.
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { launch, reporter, BASE, chromePath } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const errors = [];
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const watch = (pg, label, { allow = [] } = {}) => {
  pg.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  pg.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // sem internet de propósito e 401 esperado depois de sair: o navegador registra a falha de rede no console
    if (/Permissions-Policy|ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(t) || allow.some((r) => r.test(t))) return;
    errors.push(`[${label}] ${t}`);
  });
  return pg;
};
const step = async (name, fn) => { try { await fn(); } catch (e) { check(`${name}: sem erro inesperado`, false, String(e?.stack || e).slice(0, 400)); } };
const noSideScroll = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1',
  iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0',
};
const phone = (ua) => ({ userAgent: ua, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

// Cada pessoa (e o "outro aparelho") tem o próprio IP, como aparelhos diferentes: o servidor de teste confia em
// X-Forwarded-For (TRUST_PROXY=1, como os testes do servidor). A regressão completa leva uns 13 minutos e todos os arquivos
// dividem o mesmo servidor: pelo 127.0.0.1, os logins dos arquivos anteriores somados aos deste passavam de 10 em 15 minutos,
// e o limite contra força bruta recusava (429) o login do "outro aparelho" (medido em 2026-12-29). O limite em si é
// testado nos testes do servidor.
const fakeIp = (() => { let n = 10 + Math.floor(Math.random() * 200); return () => '203.0.113.' + ((n++ % 254) + 1); })();

async function person(username, displayName, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR', extraHTTPHeaders: { 'X-Forwarded-For': fakeIp() }, ...opts });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data, c = ctx, csrf = me.csrf) => {
    const x = await c.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, call, me: me.user, username };
}
const cacheDump = (pg) => pg.evaluate(async () => {
  const out = {};
  for (const k of await caches.keys()) { const c = await caches.open(k); out[k] = (await c.keys()).map((r) => new URL(r.url).pathname); }
  return out;
});
const OFFLINE_ASSETS = ['/offline.html', '/css/tokens.css', '/css/offline.css', '/js/offline.js', '/img/logo.svg', '/fonts/inter-latin-wght-normal.woff2'];
const onlyOfflineAssets = (dump) => JSON.stringify(Object.keys(dump)) === '["papo-offline-v1"]' && [...dump['papo-offline-v1']].sort().join() === [...OFFLINE_ASSETS].sort().join();
const swReady = (pg) => pg.evaluate(async () => { const r = await navigator.serviceWorker.ready; return { scope: r.scope, active: r.active?.state, script: r.active?.scriptURL }; });

try {
  const ana = await person('pwa_ana_' + sfx, 'Ana PWA');
  const bia = await person('pwa_bia_' + sfx, 'Bia PWA');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Servidor da Ana ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const SECRET = 'Segredo da Ana ' + sfx;
  await ana.call('POST', `/api/channels/${text.id}/messages`, { content: SECRET });
  const pg = watch(await ana.ctx.newPage(), 'ana', { allow: [/401/] });
  const apiFromSw = [];
  pg.on('response', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) apiFromSw.push([new URL(r.url()).pathname, r.fromServiceWorker()]); });

  // ------------------------------------------------------------------ instalável, service worker, ícones
  await step('instalável', async () => {
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
    await pg.waitForSelector(`.msg:has-text("${SECRET}")`, { timeout: 15000 });
    const reg = await swReady(pg);
    check('service worker ativo, com escopo "/" e o arquivo /sw.js', reg.scope === BASE + '/' && reg.active === 'activated' && reg.script === BASE + '/sw.js', JSON.stringify(reg));
    await pg.reload(); // agora a página já nasce controlada pelo service worker
    await pg.waitForSelector(`.msg:has-text("${SECRET}")`, { timeout: 15000 });
    check('página controlada pelo service worker', await pg.evaluate(() => !!navigator.serviceWorker.controller));
    const cdp = await ana.ctx.newCDPSession(pg);
    const man = await cdp.send('Page.getAppManifest');
    check('Chrome lê o manifesto sem erros', man.errors.length === 0 && man.url === BASE + '/manifest.webmanifest', JSON.stringify(man.errors));
    // Janela anônima (como as do Playwright) nunca instala app: o critério de verdade é conferido num perfil normal
    // temporário (pasta própria em %TEMP%, apagada no fim), sem login, na página /instalar e no app (/entrar).
    const anon = await cdp.send('Page.getInstallabilityErrors');
    check('janela anônima: o único impedimento é ser anônima', anon.installabilityErrors.every((e) => e.errorId === 'in-incognito'), JSON.stringify(anon.installabilityErrors));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-pwa-perfil-'));
    try {
      const real = await chromium.launchPersistentContext(dir, { executablePath: chromePath(), viewport: { width: 1366, height: 860 } });
      try {
        for (const url of ['/instalar', '/entrar']) {
          const rp = real.pages()[0] || await real.newPage();
          await rp.goto(BASE + url);
          await rp.evaluate(() => navigator.serviceWorker.ready);
          const rc = await real.newCDPSession(rp);
          const inst = await rc.send('Page.getInstallabilityErrors');
          check(`Chrome (perfil normal): o PAPO cumpre os critérios de instalação em ${url} (nenhum erro)`, inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
        }
      } finally { await real.close(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const id = await cdp.send('Page.getAppId').catch((e) => ({ error: String(e.message || e) }));
    check('id do app instalado = /app', id.appId === BASE + '/app', JSON.stringify(id));
    const icons = await pg.evaluate(async () => {
      const m = await (await fetch('/manifest.webmanifest')).json();
      const load = (i) => new Promise((res) => { const img = new Image(); img.onload = () => res([i.src, img.naturalWidth, i.sizes]); img.onerror = () => res([i.src, 0, i.sizes]); img.src = i.src; });
      return { name: m.name, short: m.short_name, icons: await Promise.all(m.icons.map(load)), apple: await load({ src: '/img/apple-touch-icon.png', sizes: '180x180' }) };
    });
    check('manifesto: nome e nome curto "PAPO"', icons.name === 'PAPO' && icons.short === 'PAPO');
    check('todos os ícones carregam no tamanho declarado (e o do iPhone, 180 px)', [...icons.icons, icons.apple].every(([, w, s]) => `${w}x${w}` === s), JSON.stringify(icons));
    const dump = await cacheDump(pg);
    check('cache do aparelho: só a tela "Sem conexão" e o que ela usa (nenhuma página, API ou arquivo)', onlyOfflineAssets(dump), JSON.stringify(dump));
    check('nenhuma resposta da API veio do service worker', apiFromSw.length > 3 && apiFromSw.every(([, sw]) => !sw), JSON.stringify(apiFromSw.filter(([, sw]) => sw)));
  });

  // ------------------------------------------------------------------ sem internet e reconexão
  await step('sem internet', async () => {
    await ana.ctx.setOffline(true);
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`).catch(() => {});
    await pg.waitForSelector('h1:has-text("Sem conexão com a internet")', { timeout: 10000 });
    check('sem internet: abre a tela "Sem conexão" do PAPO (não o erro do navegador)', (await pg.title()) === 'Sem conexão — PAPO');
    const body = await pg.locator('body').innerText();
    check('a tela "Sem conexão" não mostra mensagem, nome nem servidor de ninguém', !body.includes(SECRET) && !body.includes('Ana PWA') && !body.includes('Servidor da Ana'));
    check('tela "Sem conexão" com estilo e símbolo (vindos do cache)', await pg.evaluate(() => getComputedStyle(document.querySelector('.card')).borderRadius !== '0px' && document.querySelector('img').naturalWidth > 0));
    await pg.click('[data-retry]');
    await pg.waitForSelector('[data-state]:has-text("Ainda sem conexão")', { timeout: 5000 });
    check('"Tentar de novo" sem internet: explica e continua na tela', (await pg.title()) === 'Sem conexão — PAPO' && await pg.isVisible('[data-retry]'));
    await shot(pg, 'offline-1366');
    const t0 = Date.now();
    await ana.ctx.setOffline(false);
    await pg.waitForSelector(`.msg:has-text("${SECRET}")`, { timeout: 25000 });
    const secs = Math.round((Date.now() - t0) / 100) / 10;
    check('internet de volta: a tela recarrega sozinha e mostra as conversas (em até 25 s)', pg.url() === `${BASE}/app/${server.id}/${text.id}`, `${secs} s`);
  });

  // ------------------------------------------------------------------ logout e outra pessoa no mesmo navegador
  await step('logout', async () => {
    await pg.click('.me-tools .icon-btn:last-child');
    await pg.click('[data-testid="logout"]');
    await pg.click('.modal-backdrop:not(.out) .modal .btn.danger');
    await pg.waitForURL(/\/entrar/);
    await pg.waitForSelector('input[name="username"]');
    await pg.goBack().catch(() => {});
    await pg.waitForTimeout(1500);
    const back = await pg.locator('body').innerText();
    check('depois de sair, voltar no histórico não mostra nada da conta', !back.includes(SECRET) && !back.includes('Servidor da Ana'), pg.url());
    await ana.ctx.setOffline(true);
    await pg.goto(BASE + '/app').catch(() => {});
    await pg.waitForSelector('h1:has-text("Sem conexão com a internet")', { timeout: 10000 });
    const off = await pg.locator('body').innerText();
    check('depois de sair e sem internet: só a tela "Sem conexão", nada da conta', !off.includes(SECRET) && !off.includes('Ana PWA'));
    const dump = await cacheDump(pg);
    const ls = await pg.evaluate(() => Object.keys(localStorage));
    check('depois de sair: cache só com a tela "Sem conexão"; sem fila nem rascunhos da conta', onlyOfflineAssets(dump) && !ls.some((k) => k.includes(String(ana.me.id)) && /outbox|drafts/.test(k)), JSON.stringify({ dump, ls }));
    await ana.ctx.setOffline(false);
    await pg.goto(BASE + '/entrar');
    await pg.fill('input[name="username"]', bia.username);
    await pg.fill('input[name="password"]', PW);
    await pg.click('button[type="submit"]');
    await pg.waitForURL(/\/app/);
    await pg.waitForSelector('.rail', { timeout: 15000 });
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
    await pg.waitForTimeout(1500);
    const now = await pg.locator('body').innerText();
    check('outra pessoa entra no mesmo navegador e não vê nada da conta anterior', !now.includes(SECRET) && !now.includes('Servidor da Ana'), pg.url());
  });

  // ------------------------------------------------------------------ sessão encerrada em outro aparelho
  await step('sessão encerrada', async () => {
    const other = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': fakeIp() } }); // outro aparelho, outro IP
    const lr = await other.request.post(BASE + '/api/auth/login', { headers: H, data: { username: bia.username, password: PW } });
    const meOther = await (await other.request.get(BASE + '/api/me', { headers: H })).json();
    const { sessions } = await (await other.request.get(BASE + '/api/me/sessions', { headers: H })).json();
    check('a sessão do navegador aparece em "Dispositivos e sessões" do outro aparelho', lr.ok() && sessions.filter((x) => !x.current).length >= 1, JSON.stringify({ login: lr.status(), erro: lr.ok() ? undefined : (await lr.text()).slice(0, 200), atuais: sessions?.map((x) => x.current) }));
    // "Sair dos outros aparelhos" (encerra também a sessão aberta pelo cadastro da Bia neste teste)
    const del = await other.request.fetch(BASE + '/api/me/sessions/revoke-others', { method: 'POST', headers: { ...H, 'X-CSRF-Token': meOther.csrf } });
    check('outro aparelho encerra as outras sessões', del.ok(), String(del.status()));
    await pg.waitForURL(/\/entrar/, { timeout: 20000 }).catch(() => {});
    if (!/\/entrar/.test(pg.url())) await pg.reload();
    await pg.waitForURL(/\/entrar/, { timeout: 15000 });
    await pg.waitForSelector('input[name="username"]');
    check('sessão encerrada: volta para "Entrar" (o service worker não segura página antiga)', /\/entrar/.test(pg.url()));
    const st = await pg.evaluate(async () => (await fetch('/api/me')).status);
    check('a sessão encerrada não vale mais (API responde 401)', st === 401, String(st));
    await other.close();
  });

  // ------------------------------------------------------------------ versão nova
  await step('versão nova', async () => {
    const carol = await person('pwa_carol_' + sfx, 'Carol PWA');
    const pc = watch(await carol.ctx.newPage(), 'carol');
    await pc.clock.install();
    await pc.goto(BASE + '/app');
    await pc.waitForSelector('.rail', { timeout: 15000 });
    await pc.waitForTimeout(800); // primeira conferência: a versão desta página
    let build = 'versao-nova-1';
    await pc.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify({ ok: true, service: 'papo', build }) }));
    await pc.evaluate(() => { window.__mesmaPagina = 1; });
    const nudge = async () => { await pc.clock.fastForward(61_000); await pc.evaluate(() => window.dispatchEvent(new Event('focus'))); };
    await nudge();
    await pc.waitForSelector('[data-testid="update-notice"]', { timeout: 8000 });
    check('versão nova no servidor: aviso "Uma versão nova do PAPO está disponível."', (await pc.locator('[data-testid="update-notice"]').innerText()).includes('Uma versão nova do PAPO está disponível.'));
    check('o aviso não recarrega sozinho', await pc.evaluate(() => window.__mesmaPagina === 1) && pc.url().includes('/app'));
    await shot(pc, 'aviso-versao-nova-1366');
    for (const w of [360, 390]) {
      await pc.setViewportSize({ width: w, height: 800 });
      await pc.waitForTimeout(150);
      const box = await pc.locator('[data-testid="update-notice"]').boundingBox();
      check(`aviso de versão nova cabe na tela em ${w} px`, box && box.x >= 0 && box.x + box.width <= w + 1 && await noSideScroll(pc), JSON.stringify(box));
      await shot(pc, `aviso-versao-nova-${w}`);
    }
    await pc.setViewportSize({ width: 1366, height: 860 });
    await pc.click('[data-testid="update-later"]');
    check('"Depois" fecha o aviso', (await pc.locator('[data-testid="update-notice"]').count()) === 0);
    await nudge();
    await pc.waitForTimeout(500);
    check('depois de "Depois", não insiste na mesma página', (await pc.locator('[data-testid="update-notice"]').count()) === 0);
    await pc.reload();
    await pc.waitForSelector('.rail', { timeout: 15000 });
    await pc.waitForTimeout(800);
    build = 'versao-nova-2';
    await nudge();
    await pc.waitForSelector('[data-testid="update-now"]', { timeout: 8000 });
    await Promise.all([pc.waitForEvent('load'), pc.click('[data-testid="update-now"]')]);
    await pc.waitForSelector('.rail', { timeout: 15000 });
    await pc.waitForTimeout(800);
    check('"Atualizar" recarrega o PAPO e o aviso some (a versão nova é a da página)', (await pc.locator('[data-testid="update-notice"]').count()) === 0 && pc.url().includes('/app'));
    await pc.unroute('**/api/health');

    await carol.ctx.close();
  });

  // ------------------------------------------------------------------ versão nova do próprio service worker
  // Um intermediário local (outra porta = outra origem) repassa tudo ao PAPO de teste e entrega o sw.js com
  // VERSION trocada quando pedimos: é o que acontece num deploy que muda a tela "Sem conexão".
  await step('service worker novo', async () => {
    let version = '1';
    const up = new URL(BASE);
    const proxy = http.createServer(async (req, res) => {
      if (req.url === '/sw.js') {
        const body = (await (await fetch(BASE + '/sw.js')).text()).replace("const VERSION = '1';", `const VERSION = '${version}';`);
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(body);
      }
      const fwd = http.request({ host: up.hostname, port: up.port, path: req.url, method: req.method, headers: { ...req.headers, host: up.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      fwd.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(fwd);
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const P = `http://127.0.0.1:${proxy.address().port}`;
    const ctx = await browser.newContext();
    try {
      const p = watch(await ctx.newPage(), 'sw-novo');
      await p.goto(P + '/instalar');
      await p.evaluate(() => navigator.serviceWorker.ready);
      const keys = async () => p.evaluate(() => caches.keys());
      let k = [];
      for (let i = 0; i < 30 && JSON.stringify(k) !== '["papo-offline-v1"]'; i++) { k = await keys(); if (JSON.stringify(k) !== '["papo-offline-v1"]') await p.waitForTimeout(200); }
      check('versão 1 do service worker: cache papo-offline-v1', JSON.stringify(k) === '["papo-offline-v1"]', JSON.stringify(k));
      version = '2';
      await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
      let swapped = false;
      for (let i = 0; i < 50 && !swapped; i++) { k = await keys(); swapped = JSON.stringify(k) === '["papo-offline-v2"]'; if (!swapped) await p.waitForTimeout(300); }
      check('versão 2 publicada: instala sozinha e apaga o cache da versão anterior', swapped, JSON.stringify(k));
      await p.reload();
      check('a página continua abrindo normalmente com a versão nova', await p.isVisible('h1:has-text("Instale o PAPO")'));
    } finally { await ctx.close(); proxy.close(); }
  });

  // ------------------------------------------------------------------ /instalar: Android (simulado)
  await step('instalar android', async () => {
    const ctx = await browser.newContext({ ...phone(UA.android), viewport: { width: 412, height: 915 } });
    const p = watch(await ctx.newPage(), 'android');
    await p.goto(BASE + '/instalar');
    check('Android: abre na aba Android', (await p.getAttribute('[data-tab="android"]', 'aria-pressed')) === 'true' && await p.isVisible('#android') && !(await p.isVisible('#iphone')));
    check('Android: sem convite do navegador, NÃO há botão "Instalar" (só os passos do menu)', !(await p.isVisible('[data-install]')) && await p.isVisible('#android .steps'));
    await shot(p, 'instalar-android-sem-convite');
    await p.evaluate(() => {
      window.__prompted = 0;
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = async () => { window.__prompted++; };
      e.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(e);
      window.__defaultPrevented = e.defaultPrevented;
    });
    check('Android (convite simulado): o botão "Instalar o PAPO" aparece', await p.isVisible('#android [data-install]'));
    check('o convite automático do navegador não aparece por cima do botão (preventDefault)', await p.evaluate(() => window.__defaultPrevented === true));
    await shot(p, 'instalar-android-com-convite');
    await p.click('#android [data-install]');
    await p.waitForFunction(() => window.__prompted === 1);
    await p.waitForSelector('[data-detected]:has-text("Instalando o PAPO")');
    check('tocar em "Instalar" abre a confirmação do navegador uma vez e explica o que acontece', !(await p.isVisible('#android [data-install]')));
    await p.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await p.waitForSelector('[data-detected] a[href="/app"]');
    check('depois de instalado: "Pronto!" e "Abrir o PAPO"', (await p.locator('[data-detected]').innerText()).includes('Pronto! O PAPO foi instalado.'));
    // tela de entrada no celular: o caminho para instalar
    await p.goto(BASE + '/entrar');
    await p.waitForSelector('[data-testid="auth-install"]');
    check('tela de entrada no celular: "Veja como instalar" leva a /instalar', (await p.getAttribute('[data-testid="auth-install"]', 'href')) === '/instalar');
    await ctx.close();
  });

  // ------------------------------------------------------------------ /instalar: iPhone (identificação simulada)
  await step('instalar iphone', async () => {
    const ctx = await browser.newContext(phone(UA.iphone));
    const p = watch(await ctx.newPage(), 'iphone');
    await p.goto(BASE + '/instalar');
    check('iPhone (Safari): abre na aba iPhone, com os 4 passos do Safari', (await p.getAttribute('[data-tab="iphone"]', 'aria-pressed')) === 'true' && (await p.locator('#iphone .steps li').count()) === 4);
    const steps = await p.locator('#iphone .steps').innerText();
    check('passos: Safari, Compartilhar, Adicionar à Tela de Início, nome PAPO e Adicionar', ['Safari', 'Compartilhar', 'Adicionar à Tela de Início', 'PAPO', 'Adicionar'].every((s) => steps.includes(s)));
    check('iPhone no Safari: sem aviso de "outro navegador" e sem botão de instalar (o Safari não permite)', !(await p.isVisible('[data-ios-other]')) && !(await p.isVisible('#iphone [data-install]')));
    await shot(p, 'instalar-iphone-safari');
    await p.goto(BASE + '/entrar');
    await p.waitForSelector('[data-testid="auth-install"]');
    check('tela de entrada no iPhone: "Veja como instalar" leva a /instalar', (await p.getAttribute('[data-testid="auth-install"]', 'href')) === '/instalar');
    await ctx.close();
    for (const [nome, ua] of [['Chrome', UA.iphoneChrome], ['Instagram', UA.iphoneInstagram]]) {
      const c2 = await browser.newContext(phone(ua));
      const p2 = watch(await c2.newPage(), 'iphone-' + nome);
      await p2.goto(BASE + '/instalar');
      check(`iPhone no ${nome}: aviso para abrir no Safari, com o endereço para copiar`, await p2.isVisible('[data-ios-other]') && (await p2.inputValue('[data-copy-value]')) === BASE + '/instalar');
      check(`iPhone no ${nome}: não mostra passos do Chrome como se fossem do Safari`, (await p2.locator('[data-detected]').innerText()).includes('pelo Safari') && !(await p2.isVisible('#android')));
      if (nome === 'Chrome') await shot(p2, 'instalar-iphone-chrome');
      await c2.close();
    }
  });

  // ------------------------------------------------------------------ /instalar: computador e app já instalado
  await step('instalar computador', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const p = watch(await ctx.newPage(), 'pc');
    await p.goto(BASE + '/instalar');
    check('computador: abre na aba Computador', (await p.getAttribute('[data-tab="computador"]', 'aria-pressed')) === 'true');
    check('Windows: link para a página oficial de versões no GitHub', (await p.getAttribute('#computador a.btn.primary', 'href')) === 'https://github.com/Kaka957/papo/releases/latest');
    check('computador sem convite: sem botão de instalar quebrado, com a explicação do menu', !(await p.isVisible('#computador [data-install]')) && await p.isVisible('[data-pc-manual]'));
    for (const t of ['android', 'iphone', 'computador']) {
      await p.click(`[data-tab="${t}"]`);
      check(`aba ${t}: mostra só o painel dela`, await p.isVisible('#' + t) && (await p.locator('.panel.on').count()) === 1);
    }
    await shot(p, 'instalar-computador');
    // botões da central de downloads do site: ?aparelho= abre a aba pedida, mesmo num computador
    for (const t of ['iphone', 'android']) {
      await p.goto(BASE + '/instalar?aparelho=' + t);
      check(`/instalar?aparelho=${t} no computador: abre na aba ${t}`, (await p.getAttribute(`[data-tab="${t}"]`, 'aria-pressed')) === 'true' && await p.isVisible('#' + t));
    }
    await p.goto(BASE + '/instalar?aparelho=qualquer-coisa');
    check('/instalar com aparelho desconhecido: volta para a aba do aparelho detectado', (await p.getAttribute('[data-tab="computador"]', 'aria-pressed')) === 'true');
    // tela de entrada no computador, num servidor sem instalador próprio (como o oficial, que publica no GitHub)
    await p.goto(BASE + '/entrar');
    await p.waitForSelector('[data-testid="auth-install-pc"]');
    check('tela de entrada no computador: "Prefere o aplicativo? Veja como instalar" leva a /instalar?aparelho=computador', (await p.getAttribute('[data-testid="auth-install-pc"]', 'href')) === '/instalar?aparelho=computador' && (await p.locator('.auth-download').innerText()).startsWith('Prefere o aplicativo?'));
    await p.goto(BASE + '/instalar');
    const cdp = await ctx.newCDPSession(p);
    const emu = await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }).then(() => true).catch(() => false);
    if (emu && await p.evaluate(() => matchMedia('(display-mode: standalone)').matches)) {
      await p.reload();
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] });
      await p.reload();
      check('app já instalado (modo janela própria emulado): "já está instalado" e "Abrir o PAPO"', (await p.locator('[data-detected]').innerText()).includes('já está instalado') && await p.isVisible('[data-detected] a[href="/app"]'));
    } else {
      console.log('AVISO  o navegador não emula display-mode: standalone; o estado "já instalado" fica sem verificação aqui');
    }
    await ctx.close();
  });

  // ------------------------------------------------------------------ Configurações > Aplicativo e sistema
  await step('configurações', async () => {
    const dani = await person('pwa_dani_' + sfx, 'Dani PWA');
    const p = watch(await dani.ctx.newPage(), 'dani');
    await p.goto(BASE + '/app');
    await p.waitForSelector('.rail', { timeout: 15000 });
    await p.evaluate(async () => { const m = await import('/js/profile.js'); m.openUserSettings('sistema'); });
    await p.waitForSelector('[data-testid="pwa-group"]');
    check('Configurações: "Instalar o PAPO" com "Como instalar" (sem convite, sem botão "Instalar")', await p.isVisible('[data-testid="pwa-howto"]') && !(await p.isVisible('[data-testid="pwa-install"]')));
    check('"Como instalar" leva a /instalar', (await p.getAttribute('[data-testid="pwa-howto"]', 'href')) === '/instalar');
    await p.waitForSelector('[data-testid="download-desktop-releases"]');
    const rel = await p.evaluate(() => { const a = document.querySelector('[data-testid="download-desktop-releases"]'); return { href: a.getAttribute('href'), target: a.target, rel: a.rel }; });
    check('App para Windows (servidor sem instalador próprio): "Baixar para Windows" abre a página oficial de versões em outra aba (sem "Ainda não há instalador")', rel.href === 'https://github.com/Kaka957/papo/releases/latest' && rel.target === '_blank' && rel.rel === 'noopener' && !(await p.locator('body').innerText()).includes('Ainda não há instalador'), JSON.stringify(rel));
    await p.evaluate(() => {
      window.__prompted = 0;
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = async () => { window.__prompted++; };
      e.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
      window.dispatchEvent(e);
      window.__defaultPrevented = e.defaultPrevented;
    });
    await p.waitForSelector('[data-testid="pwa-install"]');
    check('com o convite do navegador (simulado): botão "Instalar" aparece; o convite do navegador não é bloqueado no app', await p.evaluate(() => window.__defaultPrevented === false));
    await p.click('[data-testid="pwa-install"]');
    await p.waitForFunction(() => window.__prompted === 1);
    await p.waitForSelector('[data-testid="pwa-howto"]');
    check('depois de usar o convite, o botão volta a ser "Como instalar" (o convite vale uma vez)', !(await p.isVisible('[data-testid="pwa-install"]')));
    await dani.ctx.close();
  });

  // ------------------------------------------------------------------ larguras
  await step('larguras', async () => {
    const ctx = await browser.newContext();
    const p = watch(await ctx.newPage(), 'larguras');
    for (const w of [360, 390, 430, 768, 1024, 1366, 1440, 1920]) {
      await p.setViewportSize({ width: w, height: w < 768 ? 860 : 900 });
      await p.goto(BASE + '/instalar');
      for (const t of ['android', 'iphone', 'computador']) {
        await p.click(`[data-tab="${t}"]`);
        const fits = await noSideScroll(p);
        if (!fits) check(`/instalar ${w} px (${t}): sem rolagem lateral`, false);
      }
      check(`/instalar em ${w} px: sem rolagem lateral nas três abas`, await noSideScroll(p));
      if ([360, 768, 1366].includes(w)) await shot(p, `instalar-${w}`);
      await p.goto(BASE + '/offline.html');
      check(`tela "Sem conexão" em ${w} px: sem rolagem lateral`, await noSideScroll(p));
      if ([360, 1920].includes(w)) await shot(p, `offline-${w}`);
    }
    await ctx.close();
  });

  check('nenhum erro de JavaScript nas páginas', errors.length === 0, errors.slice(0, 6).join(' | '));
} finally {
  await browser.close();
}
process.exit(ok() ? 0 : 1);
