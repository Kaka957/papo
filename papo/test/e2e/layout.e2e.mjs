// Estrutura da tela em navegador real: computador, tablet e celular (com gestos de toque de verdade).
// Confere navegação, gavetas, troca rápida (Ctrl+K), configurações no celular, ausência de rolagem
// horizontal e de erros de JavaScript. Rode com:  PAPO_URL=http://127.0.0.1:3000 node test/e2e/layout.e2e.mjs
// SHOTS_DIR=/pasta  salva capturas de tela de cada etapa (útil para revisão visual).
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const errors = [];
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };

async function person(username, displayName) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, call, me: me.user };
}
const watch = (pg, label) => {
  pg.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) errors.push(`[${label}] ${m.text()}`); });
  return pg;
};

try {
  const ana = await person('lay_ana_' + sfx, 'Ana Layout');
  const bia = await person('lay_bia_' + sfx, 'Bia Layout');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Layout ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { channel: extra } = await ana.call('POST', `/api/servers/${server.id}/channels`, { name: 'projetos-' + sfx, type: 'text', categoryId: null });
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  for (let i = 0; i < 6; i++) await (i % 2 ? bia : ana).call('POST', `/api/channels/${text.id}/messages`, { content: `Mensagem de teste ${i + 1}` });
  const { dm } = await bia.call('POST', '/api/dms', { userId: ana.me.id });
  await bia.call('POST', `/api/channels/${dm.id}/messages`, { content: 'Oi! Mensagem direta não lida.' });

  // ------------------------------------------------------------ computador
  const pg = watch(await ana.ctx.newPage(), 'computador');
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="msg"]');
  await pg.waitForSelector(`[data-testid="member-${bia.me.id}"]`);
  check('computador: canal, mensagens e lista de membros aparecem', true);
  check('computador: conversa direta não lida aparece na barra de servidores', await pg.isVisible(`[data-testid="rail-dm-${dm.id}"]`));
  await shot(pg, 'computador-canal');
  await pg.keyboard.press('Control+k');
  await pg.waitForSelector('[data-testid="switcher-input"]');
  await pg.keyboard.type('projetos-' + sfx);
  await shot(pg, 'computador-ctrlk');
  await pg.keyboard.press('Enter');
  await pg.waitForFunction((p) => location.pathname === p, `/app/${server.id}/${extra.id}`, { timeout: 8000 });
  check('Ctrl+K encontra o canal pelo nome e abre', true);
  check('Ctrl+K fecha depois de escolher', await pg.waitForSelector('[data-testid="switcher-input"]', { state: 'detached', timeout: 2000 }).then(() => true, () => false));
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="msg"]');
  await pg.click('[data-testid="msg"] >> nth=1', { button: 'right' });
  await pg.waitForSelector('.menu-pop .menu-item');
  await pg.keyboard.press('ArrowDown');
  const focused = await pg.evaluate(() => document.activeElement?.classList.contains('menu-item'));
  check('menu de contexto: setas do teclado percorrem os itens', focused);
  await pg.keyboard.press('Escape');
  await pg.click('[data-testid="add-server"]');
  await pg.waitForSelector('.modal');
  check('janela sem botões não mostra um "0" solto', !(await pg.evaluate(() => [...document.querySelector('.modal').childNodes].some((n) => n.nodeType === 3 && n.textContent === '0'))));
  await pg.keyboard.press('Escape');
  await pg.click('[data-testid="home"]');
  await pg.waitForSelector('[data-testid="nav-friends"]');
  check('início mostra o item "Amigos" na lateral', await pg.isVisible('[data-testid="nav-friends"].active'));
  await pg.close();

  // ------------------------------------------------------------ tablet
  const tab = watch(await ana.ctx.newPage(), 'tablet');
  await tab.setViewportSize({ width: 900, height: 1100 });
  await tab.goto(`${BASE}/app/${server.id}/${text.id}`);
  await tab.waitForSelector('[data-testid="msg"]');
  check('tablet: membros começam escondidos (gaveta fechada)', !(await tab.evaluate(() => document.body.classList.contains('members-open'))));
  await tab.click('.header-tools .icon-btn[aria-label*="membros"]');
  await tab.waitForTimeout(400);
  check('tablet: botão de membros abre a gaveta', await tab.evaluate(() => document.body.classList.contains('members-open')));
  await shot(tab, 'tablet-gaveta');
  await tab.click('.drawer-scrim', { position: { x: 60, y: 500 } });
  await tab.waitForTimeout(400);
  check('tablet: tocar fora fecha a gaveta', !(await tab.evaluate(() => document.body.classList.contains('members-open'))));
  await tab.close();

  // ------------------------------------------------------------ celular (toque real)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR', hasTouch: true, isMobile: true });
  await ctx.addCookies(await ana.ctx.cookies());
  const m = watch(await ctx.newPage(), 'celular');
  await m.goto(`${BASE}/app/${server.id}/${text.id}`);
  await m.waitForSelector('[data-testid="msg"]');
  check('celular: sem rolagem horizontal na página', (await m.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await shot(m, 'celular-canal');
  const isOpen = () => m.evaluate(() => document.body.classList.contains('nav-open'));
  await m.tap('.mobile-nav-btn');
  await m.waitForTimeout(400);
  check('celular: botão de menu abre a navegação', await isOpen());
  await shot(m, 'celular-navegacao');
  await m.tap(`[data-testid="channel-${extra.id}"]`);
  await m.waitForFunction((p) => location.pathname === p, `/app/${server.id}/${extra.id}`, { timeout: 8000 });
  await m.waitForTimeout(400);
  check('celular: escolher um canal abre a conversa e fecha a navegação', !(await isOpen()));

  const cdp = await ctx.newCDPSession(m);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (x0, x1, y) => {
    await touch('touchStart', x0, y);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', x0 + ((x1 - x0) * i) / 10, y + i); await m.waitForTimeout(16); }
    await touch('touchEnd');
    await m.waitForTimeout(450);
  };
  await m.goto(`${BASE}/app/${server.id}/${text.id}`);
  await m.waitForSelector('[data-testid="msg"]');
  await swipe(30, 300, 500);
  check('celular: deslizar para a direita abre a navegação (sem voltar a página)', (await isOpen()) && m.url().includes(`/app/${server.id}/${text.id}`));
  await swipe(360, 60, 500);
  check('celular: deslizar para a esquerda fecha a navegação', !(await isOpen()));
  await swipe(300, 40, 500);
  check('celular: deslizar para a esquerda abre a lista de membros', await m.evaluate(() => document.body.classList.contains('members-open')));
  await shot(m, 'celular-membros');
  await m.tap('.drawer-scrim', { position: { x: 20, y: 400 } });
  await m.waitForTimeout(400);
  const box = await m.locator('[data-testid="msg"]').nth(2).boundingBox();
  await touch('touchStart', box.x + 200, box.y + 20);
  await m.waitForTimeout(800);
  await touch('touchEnd');
  await m.waitForTimeout(400);
  check('celular: toque longo numa mensagem abre o menu dela', await m.evaluate(() => !!document.querySelector('.menu-pop .menu-item')));
  await shot(m, 'celular-toque-longo');
  await m.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

  await m.tap('.mobile-nav-btn');
  await m.waitForTimeout(300);
  await m.locator('.me-tools .icon-btn').last().tap();
  await m.waitForSelector('.settings-overlay');
  check('celular: configurações começam pela lista de seções', !(await m.evaluate(() => document.querySelector('.settings-overlay').classList.contains('show-content'))));
  await m.tap('.settings-tab[data-tab="perfil"]');
  await m.waitForTimeout(400);
  check('celular: tocar numa seção abre o conteúdo', await m.evaluate(() => document.querySelector('.settings-overlay').classList.contains('show-content')));
  await shot(m, 'celular-config');
  await m.tap('.settings-back');
  await m.waitForTimeout(400);
  check('celular: "voltar" retorna à lista de seções', !(await m.evaluate(() => document.querySelector('.settings-overlay').classList.contains('show-content'))));
  await ctx.close();

  check('sem erros de JavaScript nas páginas', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
