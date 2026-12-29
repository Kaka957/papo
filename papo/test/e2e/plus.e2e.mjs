// Papo Plus (Etapa 8) em navegador real, com um Papo PRÓPRIO deste roteiro (o provedor de pagamento DE TESTE é
// registrado aqui, no mesmo processo do servidor): nenhum dinheiro, nenhuma rede, nenhuma credencial.
//  - sem assinatura disponível: página completa (apresentação, prévia com o próprio perfil, benefícios, comparação,
//    "como conseguir" com o ID), atalhos para o Perfil, teclado e movimento reduzido;
//  - concessão da equipe: a página muda na hora, sem recarregar;
//  - manipulação pelo cliente: resposta da API alterada no navegador e estado mexido no console não liberam nada;
//  - com assinatura disponível: planos vindos do servidor, abrir o pagamento (página do provedor interceptada),
//    voltar (?plus=retorno) sem ativar nada, aviso do provedor → ativação ao vivo, pagamentos e histórico;
//  - assinatura recorrente: próxima cobrança informada pelo provedor, cancelar com falha do provedor (nada muda)
//    e com sucesso (o período pago continua);
//  - administração: origem (equipe × pagamento), pagamentos só leitura, sem "remover" um Plus pago;
//  - 1920, 1440, 1366, 1024, 820, 390 e 360 px e os temas Escuro, Meia-noite e Claro: nada vazando, contraste AA.
//   npm run test:e2e -- plus.e2e.mjs        (SHOTS=pasta salva capturas)
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter } from './browser.mjs';
import { startApp } from '../helpers.js';
import { createTestProvider } from '../billing-provedor-teste.js';

const { check, ok } = reporter();
const DAY = 86400_000;
const sfx = Date.now().toString(36).slice(-5);
const app = await startApp({ ADMIN_USER_IDS: '1', BILLING_PROVIDER: 'teste', PLUS_PLANS: 'mensal:30:1490,anual:365:14900:recorrente' }, { mail: false });
const BASE = app.base;
const billing = await import('../../server/billing.js');
const tp = createTestProvider();
billing.unregisterProvider('teste'); // começa SEM assinatura (como a produção hoje)

const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false }); };
const errors = [];
const watch = (page, who) => {
  page.on('pageerror', (e) => errors.push(`[${who}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|status of 4\d\d/.test(m.text())) errors.push(`[${who}] ${m.text()}`); });
  return page;
};

async function person(username, viewport = { width: 1366, height: 860 }, extra = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR', ...extra });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const raw = (method, url, data) => ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
  return { ctx, raw, me: me.user, get: async (url) => (await ctx.request.get(BASE + url, { headers: H })).json() };
}
async function openApp(p, who, url = '/app') {
  const pg = watch(await p.ctx.newPage(), who);
  await pg.goto(BASE + url);
  await pg.waitForSelector('.me-tools');
  return pg;
}
const openPlus = async (pg) => {
  await pg.evaluate(async () => { const m = await import('/js/profile.js'); m.openUserSettings('plus'); });
  await pg.waitForSelector('[data-testid="plus-page"][aria-busy="false"] [data-testid="plus-status"]');
};
const text = async (pg, sel) => (await pg.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const confirm = async (pg, label) => {
  await pg.waitForSelector('.modal-backdrop');
  await pg.locator('.modal-backdrop button', { hasText: label }).last().click();
  await pg.waitForSelector('.modal-backdrop', { state: 'detached' });
};
const active = (pg, want, timeout = 8000) => pg.waitForFunction((w) => document.querySelector('[data-testid="plus-status"]')?.dataset.active === String(w), want, { timeout }).then(() => true, () => false);
/** Nada vaza da tela: página sem rolagem lateral e nenhum bloco do Plus além da borda. */
const layout = (pg) => pg.evaluate(() => {
  const main = document.querySelector('.settings-main');
  const vw = document.documentElement.clientWidth;
  const sel = '.pl-hero, .pl-preview, .pl-perk, .pl-compare, .pl-plan, .pl .set-card, .pl-history-item, .pl-perk-preview';
  const out = [...document.querySelectorAll(sel)].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > vw + 1 || b.left < -1); }).map((e) => e.className);
  const td = document.querySelector('.pl-compare td');
  return { h: document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth + 1, out, td: td && getComputedStyle(td).display };
});
/** Contraste medido no que está na tela (canvas resolve qualquer formato de cor). */
const contrast = (pg) => pg.evaluate(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const tok = (name) => { const d = document.createElement('i'); d.style.setProperty('color', `var(${name})`); document.querySelector('.pl').append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
  const col = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).color : null; };
  const bgOf = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
  const pairs = [
    ['título no painel', col('.pl-title'), tok('--plus-bg')], ['título no painel (fim)', col('.pl-title'), tok('--plus-bg-2')],
    ['texto no painel', col('.pl-lead'), tok('--plus-bg')], ['texto no painel (fim)', col('.pl-lead'), tok('--plus-bg-2')],
    ['selo do topo', col('.pl-eyebrow'), tok('--plus-solid-1')], ['selo do topo (fim)', col('.pl-eyebrow'), tok('--plus-solid-2')],
    ['legenda da vitrine', col('.pl-caption'), tok('--plus-stage-bg')], ['@usuário na vitrine', col('.pl-stage-user'), tok('--graphite-800')],
    ['texto do benefício', col('.pl-perk-text'), bgOf('.pl-perk')], ['"Grátis" no benefício', col('.pl-perk-cmp dt'), bgOf('.pl-perk-cmp > div')],
    ['"Plus" no benefício', col('.pl-perk-cmp > .plus dt'), bgOf('.pl-perk-cmp > .plus')],
    ['cabeçalho "Plus" da comparação', col('.pl-compare thead th:last-child'), bgOf('.pl-compare thead th:last-child')],
    ['linha da comparação', col('.pl-compare td'), bgOf('.pl-compare')],
  ].filter(([, f]) => f);
  return pairs.map(([n, f, b]) => [n, Math.round(ratio(f, b) * 100) / 100]);
});

try {
  const adm = await person('adm_' + sfx);
  check('a primeira conta é a administradora deste Papo de teste', adm.me.id === 1, String(adm.me.id));

  // ================================================================ 1) sem assinatura disponível
  const gi = await person('gi_' + sfx);
  const g = await openApp(gi, 'gi');
  await openPlus(g);
  await shot(g, 'plus-gratis-1366');
  const page = await text(g, '[data-testid="plus-page"]');
  check('sem Plus: estado "não ativo" e convite sem pressão', (await g.getAttribute('[data-testid="plus-status"]', 'data-active')) === 'false' && page.includes('O Papo continua completo e gratuito'));
  check('sem assinatura: nenhum botão de comprar e o aviso honesto, com o ID da conta',
    (await g.locator('[data-testid^="plus-buy-"]').count()) === 0 && page.includes('A assinatura pelo aplicativo ainda não está disponível') && (await text(g, '[data-testid="plus-account-id"]')) === String(gi.me.id));
  check('benefícios reais (8) com prévia, grátis × Plus e limites do servidor', (await g.locator('[data-testid="plus-perks"] > li').count()) === 8
    && (await g.locator('.pl-perk-preview').count()) === 8 && page.includes('2.000 caracteres') && page.includes('4.000 caracteres') && page.includes('720p'));
  const rows = await g.locator('[data-testid="plus-compare"] tbody tr').count();
  check('comparação lado a lado: o que muda e o que é igual para todo mundo', rows === 12 && page.includes('Nada do gratuito foi tirado'), `${rows} linhas`);
  check('histórico vazio explica o que vai aparecer', (await text(g, '[data-testid="plus-history"]')).includes('Nada por aqui ainda.'));
  check('nada inventado: sem preço, sem número de assinantes, sem depoimentos', !/R\$|assinantes|depoimento|avalia/i.test(page));
  // prévia com o próprio perfil
  check('prévia: o seu avatar com as 5 molduras exclusivas (componente de verdade)', (await g.locator('[data-testid^="pl-pick-"]').count()) === 5
    && (await g.locator('.pl-stage .avatar').count()) === 1);
  await g.click('[data-testid="pl-pick-fenix"]');
  const fen = await g.evaluate(() => ({ on: document.querySelector('[data-testid="pl-pick-fenix"]').getAttribute('aria-pressed'), stage: !!document.querySelector('.pl-stage .pf-fenix'), cap: document.querySelector('.pl-caption').textContent }));
  check('prévia: trocar de moldura atualiza o palco, o estado do botão e a legenda (anunciada)', fen.on === 'true' && fen.stage && /Fênix/i.test(fen.cap), JSON.stringify(fen));
  // "Como conseguir" rola até a seção; atalhos levam ao grupo certo do Perfil
  await g.click('[data-testid="plus-see-how"]');
  const inView = await g.waitForFunction(() => { const r = document.querySelector('[data-anchor="planos"]').getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight - 120; }, null, { timeout: 4000 }).then(() => true, () => false);
  check('"Como conseguir o Plus" leva à seção certa', inView);
  await g.click('[data-testid="plus-go-frames"]');
  const anchor = await g.waitForFunction(() => { const e = document.querySelector('.settings-tab[data-tab="perfil"].active') && document.querySelector('[data-anchor="pe-moldura"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight; }, null, { timeout: 5000 }).then(() => true, () => false);
  check('atalho "Ver no perfil" (molduras) abre o Perfil já no grupo Moldura', anchor);
  await openPlus(g);
  await g.click('[data-testid="plus-go-nameColor"]');
  const colors = await g.waitForFunction(() => { const e = document.querySelector('[data-anchor="pe-cores"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.top >= -2 && r.top < innerHeight; }, null, { timeout: 5000 }).then(() => true, () => false);
  check('atalho da cor do nome abre o Perfil no grupo Cores', colors);

  // teclado: chega às molduras da prévia, foco visível, Enter escolhe
  await openPlus(g);
  await g.focus('[data-testid="plus-see-how"]');
  let reached = false;
  for (let i = 0; i < 8 && !reached; i++) { await g.keyboard.press('Tab'); reached = await g.evaluate(() => document.activeElement?.classList.contains('pl-pick')); }
  await g.keyboard.press('Tab');
  const kb = await g.evaluate(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { pick: e.classList.contains('pl-pick'), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2, id: e.dataset.frame }; });
  await g.keyboard.press('Enter');
  const kbOn = await g.evaluate((id) => document.querySelector(`.pl-pick[data-frame="${id}"]`).getAttribute('aria-pressed'), kb.id);
  check('teclado: Tab chega às molduras da prévia, com anel de foco, e Enter escolhe', reached && kb.pick && kb.ring && kbOn === 'true', JSON.stringify(kb));

  // ================================================================ 2) manipulação pelo cliente
  const fake = watch(await gi.ctx.newPage(), 'gi-falso');
  await fake.route('**/api/me/plus', async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    j.status = { ...j.status, active: true, expired: false, until: Date.now() + 30 * DAY, daysLeft: 30 };
    await route.fulfill({ response: res, json: j });
  });
  await fake.goto(BASE + '/app');
  await fake.waitForSelector('.me-tools');
  await openPlus(fake);
  const shown = (await fake.getAttribute('[data-testid="plus-status"]', 'data-active')) === 'true';
  const tries = await fake.evaluate(async () => {
    const { S } = await import('/js/state.js');
    const { PATCH } = await import('/js/api.js');
    S.me.plus = true; // "ativar" pelo console
    const out = {};
    for (const [k, body] of [['moldura', { avatarFrame: 'neon' }], ['cor', { nameColor: '#ffa94d' }]]) {
      try { await PATCH('/api/me', body); out[k] = 200; } catch (e) { out[k] = e.status; }
    }
    return out;
  });
  const me1 = await gi.get('/api/me');
  check('resposta da API alterada no navegador e Plus "ligado" no console: o servidor recusa (403) e nada muda',
    shown && tries.moldura === 403 && tries.cor === 403 && me1.user.plus === false && !me1.user.avatarFrame, JSON.stringify(tries));
  await fake.close();

  // ================================================================ 3) concessão da equipe, ao vivo
  await openPlus(g);
  const grant = await adm.raw('POST', `/api/admin/users/${gi.me.id}/plus`, { action: 'grant', days: 30, note: 'teste de navegador' });
  check('administradora concede 30 dias', grant.ok(), String(grant.status()));
  check('quem recebeu vê o Plus ativo na hora, sem recarregar', await active(g, true));
  const on = await text(g, '[data-testid="plus-page"]');
  check('ativo pela equipe: validade, origem, histórico e "Personalizar meu perfil"', on.includes('faltam 30 dias') && on.includes('Concedido pela equipe do Papo')
    && (await text(g, '[data-testid="plus-history"]')).includes('Concedido pela equipe') && await g.isVisible('[data-testid="plus-customize"]'));
  check('com Plus: os benefícios aparecem como ativos', (await g.locator('.pl-perk.on').count()) === 8);
  await shot(g, 'plus-equipe-1366');

  // movimento reduzido: transições zeradas na página
  const rm = await person('rm_' + sfx, { width: 1366, height: 860 }, { reducedMotion: 'reduce' });
  const r = await openApp(rm, 'rm');
  await openPlus(r);
  const dur = await r.evaluate(() => getComputedStyle(document.querySelector('.pl-pick')).transitionDuration);
  check('movimento reduzido: sem transições na página do Plus (no máximo 1 ms)', dur.split(',').every((d) => parseFloat(d) <= 0.001), dur);

  // ================================================================ 4) com assinatura disponível (provedor de teste)
  billing.registerProvider(tp.provider);
  const pay = await person('pay_' + sfx);
  const p = await openApp(pay, 'pay');
  await p.route('https://pagamento.teste/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Pagamento de teste</title><h1>Página do provedor (teste)</h1>' }));
  await openPlus(p);
  const plans = await text(p, '[data-testid="plus-plans"]');
  check('planos vêm do servidor, com preço e prazo: único (não renova) e recorrente (renova)', (await p.locator('[data-testid^="plus-buy-"]').count()) === 2
    && plans.includes('R$ 14,90') && plans.includes('R$ 149,00') && plans.includes('Pagamento único: não renova sozinho') && plans.includes('Renova sozinho'), plans.slice(0, 300));
  check('com assinatura: o aviso "ainda não está disponível" some', !(await text(p, '[data-testid="plus-page"]')).includes('ainda não está disponível'));
  await shot(p, 'plus-planos-1366');
  await p.click('[data-testid="plus-buy-mensal"]');
  await p.waitForURL(/^https:\/\/pagamento\.teste\/pagar\/[A-Za-z0-9_-]{24}$/, { timeout: 8000 });
  const coId = p.url().split('/').pop();
  check('comprar abre a página do provedor com o endereço que o servidor devolveu', tp.checkouts.at(-1)?.checkoutId === coId);
  check('abrir o pagamento não dá Plus', (await pay.get('/api/me')).user.plus === false);
  // volta da página de pagamento SEM o provedor ter confirmado
  await p.goto(BASE + '/app?plus=retorno');
  await p.waitForSelector('[data-testid="plus-return"]', { timeout: 10000 });
  const back = { url: new URL(p.url()).search, on: await p.getAttribute('[data-testid="plus-status"]', 'data-active') };
  check('voltar do pagamento: abre o Plus com o aviso, limpa o endereço e NÃO ativa nada sozinho', back.url === '' && back.on === 'false', JSON.stringify(back));
  // o provedor confirma (aviso assinado + consulta à "API" do provedor)
  tp.setPayment('pay_e2e_1', { status: 'approved', amountCents: 1490, checkoutRef: coId, approvedAt: Date.now() });
  const n1 = await tp.notify(BASE, { type: 'payment', ref: 'pay_e2e_1' });
  check('aviso do provedor aceito', n1.status === 200, JSON.stringify(n1.data));
  check('pagamento confirmado: o Plus ativa na hora, na página aberta', await active(p, true));
  await p.waitForSelector('[data-testid="plus-payments"]');
  const pays = await text(p, '[data-testid="plus-payments"]');
  check('pagamentos: valor, situação e período informados pelo servidor', pays.includes('R$ 14,90') && pays.includes('Aprovado') && /vale de .* até /.test(pays), pays.slice(0, 200));
  check('histórico e origem: "Pagamento aprovado" e "Pago por você"', (await text(p, '[data-testid="plus-history"]')).includes('Pagamento aprovado') && (await text(p, '[data-testid="plus-status"]')).includes('Pago por você'));
  check('único: "Estender" no lugar de "Comprar" e sem "Cancelar renovação"', (await text(p, '[data-testid="plus-buy-mensal"]')) === 'Estender' && (await p.locator('[data-testid="plus-cancel"]').count()) === 0);
  await shot(p, 'plus-pago-1366');
  // aviso forjado (sem assinatura válida) não muda nada
  const forged = await tp.notify(BASE, { type: 'payment', ref: 'pay_e2e_1' }, { signature: 't=1,v1=00' });
  check('aviso forjado: recusado (401)', forged.status === 401);

  // ================================================================ 5) assinatura recorrente e cancelamento
  const rec = await person('rec_' + sfx);
  const q = await openApp(rec, 'rec');
  await q.route('https://pagamento.teste/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Pagamento de teste</title><h1>Página do provedor (teste)</h1>' }));
  await openPlus(q);
  await q.click('[data-testid="plus-buy-anual"]');
  await q.waitForURL(/pagamento\.teste\/pagar\//, { timeout: 8000 });
  const recId = q.url().split('/').pop();
  await q.goto(BASE + '/app?plus=retorno');
  await q.waitForSelector('[data-testid="plus-return"]');
  tp.setSubscription('sub_e2e', { status: 'active', checkoutRef: recId, nextChargeAt: Date.now() + 365 * DAY });
  await tp.notify(BASE, { type: 'subscription', ref: 'sub_e2e' });
  tp.setPayment('pay_e2e_2', { status: 'approved', amountCents: 14900, checkoutRef: recId, subscriptionRef: 'sub_e2e', approvedAt: Date.now() });
  await tp.notify(BASE, { type: 'payment', ref: 'pay_e2e_2' });
  check('assinatura confirmada: Plus ativo ao vivo', await active(q, true));
  await q.waitForSelector('[data-testid="plus-next-charge"]', { timeout: 8000 });
  check('próxima cobrança aparece só porque o provedor informou; "Assinar" bloqueado enquanto houver assinatura',
    (await text(q, '[data-testid="plus-next-charge"]')).includes('informada pelo provedor') && await q.locator('[data-testid="plus-buy-anual"]').isDisabled());
  await shot(q, 'plus-assinatura-1366');
  // cancelar com o provedor fora do ar: nada muda
  tp.down.cancel = true;
  await q.click('[data-testid="plus-cancel"]');
  await confirm(q, 'Cancelar renovação');
  const failMsg = await q.waitForFunction(() => /Nada mudou/.test(document.querySelector('.toasts')?.innerText || ''), null, { timeout: 6000 }).then(() => true, () => false);
  check('cancelar com o provedor fora do ar: aviso claro e a assinatura continua', failMsg && await q.isVisible('[data-testid="plus-cancel"]') && !tp.canceled.includes('sub_e2e'));
  tp.down.cancel = false;
  await q.click('[data-testid="plus-cancel"]');
  await confirm(q, 'Cancelar renovação');
  await q.waitForSelector('[data-testid="plus-canceled"]', { timeout: 8000 });
  check('cancelar: o provedor é chamado, a renovação para e o período pago continua', tp.canceled.includes('sub_e2e')
    && (await text(q, '[data-testid="plus-canceled"]')).includes('Não haverá novas cobranças') && (await q.getAttribute('[data-testid="plus-status"]', 'data-active')) === 'true'
    && (await q.locator('[data-testid="plus-next-charge"]').count()) === 0);

  // ================================================================ 6) responsivo e temas (página mais completa: assinatura, pagamentos, histórico)
  for (const width of [1920, 1440, 1366, 1024, 820, 390, 360]) {
    await q.setViewportSize({ width, height: width < 500 ? 800 : 900 });
    await openPlus(q);
    await q.waitForTimeout(150);
    const l = await layout(q);
    const tableOk = width < 500 ? l.td === 'flex' : l.td === 'table-cell';
    check(`${width} px: sem rolagem lateral, nenhum bloco vazando, comparação ${width < 500 ? 'em cartões' : 'em tabela'}`, l.h && !l.out.length && tableOk, JSON.stringify(l));
    if ([1920, 1024, 390, 360].includes(width)) await shot(q, `plus-assinatura-${width}`);
  }
  await q.setViewportSize({ width: 1366, height: 900 });
  await openPlus(q);
  for (const [theme, nome] of [['dark', 'Escuro'], ['darker', 'Meia-noite'], ['light', 'Claro']]) {
    await q.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await q.waitForTimeout(100);
    const c = await contrast(q);
    const low = c.filter(([n, v]) => v < 4.5);
    check(`tema ${nome}: contraste AA do painel, da vitrine, dos benefícios e da comparação (${c.length} pares)`, c.length >= 12 && !low.length, JSON.stringify(low.length ? low : c.slice(0, 3)));
    await shot(q, `plus-tema-${theme}`);
  }
  await q.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  // celular sem Plus e sem assinatura também
  await g.setViewportSize({ width: 360, height: 780 });
  await adm.raw('POST', `/api/admin/users/${gi.me.id}/plus`, { action: 'revoke' });
  await openPlus(g);
  const lg = await layout(g);
  check('360 px, sem Plus: sem rolagem lateral e nada vazando', lg.h && !lg.out.length, JSON.stringify(lg));
  await shot(g, 'plus-gratis-360');

  // ================================================================ 7) administração: origem e pagamentos (só leitura)
  const a = await openApp(adm, 'adm');
  await a.evaluate(async () => { const m = await import('/js/profile.js'); m.openUserSettings('admin'); });
  await a.waitForSelector('[data-testid="admin-stats"] .admin-stat');
  await a.click('[data-testid="admin-tab-users"]');
  await a.fill('[data-testid="admin-search"]', 'pay_' + sfx);
  await a.waitForSelector(`[data-testid="admin-user-${pay.me.id}"]`);
  await a.click(`[data-testid="admin-user-${pay.me.id}"]`);
  await a.waitForSelector('[data-testid="admin-billing"]');
  const origin = await text(a, '[data-testid="admin-plus-origin"]');
  const apays = await text(a, '[data-testid="admin-payments"]');
  check('administração: origem separada (equipe × período pago)', /concessão da equipe nenhuma ativa/.test(origin.toLowerCase()) && /período pago até /.test(origin.toLowerCase()), origin);
  check('administração: pagamentos só leitura, com a referência do provedor', apays.includes('aprovado') && apays.includes('pay_e2e_1') && apays.includes('R$ 14,90') && (await a.locator('[data-testid="admin-billing"] button').count()) === 0, apays);
  check('administração: Plus só pago não tem "Remover" (termina pelo provedor)', (await a.locator('[data-testid="admin-revoke"]').count()) === 0 && await a.isVisible('[data-testid="admin-paid-note"]'));
  await shot(a, 'plus-admin-pago');

  check('nenhum erro de script nas páginas', !errors.length, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
await app.stop();
process.exit(ok() ? 0 : 1);
