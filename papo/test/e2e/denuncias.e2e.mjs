// Central de denúncias em navegador real (Etapa 9):
//  - denunciar pelo menu da mensagem; denunciar de novo avisa que já foi (sem duplicar);
//  - conta comum não vê a central (nem pela API); moderador do Papo vê só a central (sem o painel administrativo);
//  - contador de pendentes na engrenagem e no menu das configurações, atualizado em tempo real;
//  - lista com filtros, detalhe com a cópia da mensagem, quem denunciou e o histórico do caso;
//  - assumir a análise trava para os outros moderadores; decidir exige motivo; apagar a mensagem pede confirmação e
//    some na hora para quem está na conversa; o caso fica no histórico; reabrir pede motivo;
//  - quem denunciou acompanha em Privacidade e segurança (só a situação);
//  - administrador nomeia moderador pelo painel e a pessoa vê a central na hora; histórico do painel leva ao caso;
//  - erro de rede com "Tentar de novo"; teclado; telas de 360 a 1920 px sem rolagem lateral; três temas.
//   npm run test:e2e -- denuncias.e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const cliPath = fileURLToPath(new URL('../../scripts/admin.js', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cliPath, ...args], { encoding: 'utf8', env: process.env });
const jsErrors = [];

async function person(username, viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const api = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    const t = await x.text();
    let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; }
    return { status: x.status(), body };
  };
  return { ctx, api, me: me.user, username };
}
const watch = (page, label) => {
  page.on('pageerror', (e) => jsErrors.push(`[${label}] ${e.message}`));
  return page;
};
const openApp = async (p, url = '/app', label = p.username) => {
  const page = watch(await p.ctx.newPage(), label);
  await page.goto(BASE + url);
  await page.waitForSelector('.me-tools');
  return page;
};
const openSettings = async (page, tab) => {
  await page.click('.me-tools .icon-btn:last-child');
  await page.waitForSelector('.settings-overlay .settings-tab[data-tab]');
  if (tab) await page.click(`.settings-overlay .settings-tab[data-tab="${tab}"]`);
};
const closeSettings = async (page) => { for (let i = 0; i < 3 && await page.locator('.settings-overlay').count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); } };
const text = (page, sel) => page.locator(sel).first().innerText();
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const setTheme = (pg, attr) => pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);

try {
  const adm = await person('adm9_' + sfx);
  const mod = await person('mod9_' + sfx);
  const mod2 = await person('modb9_' + sfx);
  const maria = await person('maria9_' + sfx);
  const pedro = await person('pedro9_' + sfx);
  const joao = await person('joao9_' + sfx);
  const r1 = cli('tornar-admin', adm.username);
  const r2 = cli('tornar-moderador', mod.username);
  const r3 = cli('tornar-moderador', mod2.username);
  check('linha de comando: "tornar-admin" e "tornar-moderador"', r1.status === 0 && r2.status === 0 && r3.status === 0, (r1.stderr + r2.stderr + r3.stderr).trim().slice(0, 200));

  // servidor do pedro com maria e joão
  const { server } = (await pedro.api('POST', '/api/servers', { name: 'Turma ' + sfx })).body;
  const geral = server.channels.find((c) => c.type === 'text');
  const { invite } = (await pedro.api('POST', `/api/servers/${server.id}/invites`, {})).body;
  await maria.api('POST', `/api/invites/${invite.code}`, {});
  await joao.api('POST', `/api/invites/${invite.code}`, {});
  const bad = (await pedro.api('POST', `/api/channels/${geral.id}/messages`, { content: 'mensagem ofensiva de teste ' + sfx })).body.message;
  const other = (await pedro.api('POST', `/api/channels/${geral.id}/messages`, { content: 'outra mensagem para rejeitar ' + sfx })).body.message;

  // ---- moderador com o Papo aberto antes da denúncia: o contador chega em tempo real
  const pm = await openApp(mod, '/app', 'moderador');
  check('moderador: sem denúncias, a engrenagem não mostra contador', (await pm.locator('[data-testid="dn-gear-badge"]').count()) === 0);

  // ---- maria denuncia pelo menu da mensagem
  const pmaria = await openApp(maria, `/app/${server.id}/${geral.id}`, 'maria');
  const pp = await openApp(pedro, `/app/${server.id}/${geral.id}`, 'pedro');
  const msgSel = `[data-testid="msg"][data-id="${bad.id}"]`;
  await pmaria.waitForSelector(msgSel);
  await pmaria.click(msgSel, { button: 'right' });
  await pmaria.click('.menu .menu-item:has-text("Denunciar mensagem")');
  await pmaria.waitForSelector('.modal-backdrop:not(.out) .modal input');
  check('janela de denúncia explica para onde vai e onde acompanhar', (await text(pmaria, '.modal-backdrop:not(.out) .modal')).includes('Privacidade e segurança'));
  await pmaria.fill('.modal-backdrop:not(.out) .modal input', 'Ofensa a outra pessoa da turma');
  await pmaria.click('.modal-backdrop:not(.out) .modal .btn.primary');
  await pmaria.waitForSelector('.toast:has-text("Denúncia enviada")');
  check('denúncia enviada pela interface', true);
  const badge = await pm.waitForSelector('[data-testid="dn-gear-badge"]', { timeout: 8000 }).then((e) => e.innerText(), () => null);
  check('moderador: contador "1" aparece na engrenagem na hora (tempo real)', badge === '1', String(badge));
  await pmaria.click(msgSel, { button: 'right' });
  await pmaria.click('.menu .menu-item:has-text("Denunciar mensagem")');
  await pmaria.fill('.modal-backdrop:not(.out) .modal input', 'De novo');
  await pmaria.click('.modal-backdrop:not(.out) .modal .btn.primary');
  check('denunciar de novo a mesma mensagem: aviso "já denunciou" (sem duplicar)', await pmaria.waitForSelector('.toast:has-text("já denunciou")', { timeout: 5000 }).then(() => true, () => false));
  await joao.api('POST', `/api/messages/${other.id}/report`, { reason: 'achei estranho' });

  // ---- conta comum: sem central (interface e API)
  const pj = await openApp(joao, '/app', 'joao');
  await openSettings(pj);
  check('conta comum: sem "Denúncias" e sem "Painel administrativo" nas configurações', (await pj.locator('.settings-tab[data-tab="denuncias"], .settings-tab[data-tab="admin"]').count()) === 0);
  const deny = await joao.api('GET', '/api/mod/reports');
  check('API: conta comum recebe 404 na central', deny.status === 404, String(deny.status));
  await closeSettings(pj);

  // ---- moderador: só a central
  await openSettings(pm);
  check('moderador: seção "Moderação" com "Denúncias" e sem o painel administrativo',
    (await pm.locator('.settings-tab[data-tab="denuncias"]').count()) === 1 && (await pm.locator('.settings-tab[data-tab="admin"]').count()) === 0);
  check('moderador: contador ao lado de "Denúncias" no menu', (await text(pm, '[data-testid="dn-nav-count"]')) === '2');
  const admApi = await mod.api('GET', '/api/admin/overview');
  check('API: moderador não acessa rotas da administração (404)', admApi.status === 404, String(admApi.status));
  await pm.click('.settings-tab[data-tab="denuncias"]');
  await pm.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)');
  check('moderador: aviso do que o cargo permite', (await text(pm, '.dn-role')).includes('Moderador do Papo'));
  const items = await pm.locator('[data-testid="dn-list"] .dn-item').allInnerTexts();
  check('lista: as duas denúncias, com o trecho e o lugar', items.length === 2 && items.some((t) => t.includes('mensagem ofensiva de teste') && t.includes('#')), items.join(' | ').slice(0, 200));
  await shot(pm, 'denuncias-lista');

  // teclado: Tab até o primeiro caso e Enter abre
  await pm.locator('[data-testid="dn-list"] .dn-item').first().focus();
  await pm.keyboard.press('Enter');
  await pm.waitForSelector('[data-testid="dn-detail"] [data-testid="dn-snapshot"]');
  check('teclado: Enter num caso abre o detalhe e o foco vai para o título', await pm.evaluate(() => document.activeElement?.tagName === 'H3'));
  await pm.click('[data-testid="dn-back"]');
  await pm.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)');

  // detalhe do caso da mensagem ofensiva
  await pm.click('[data-testid="dn-list"] .dn-item:has-text("mensagem ofensiva")');
  await pm.waitForSelector('[data-testid="dn-snapshot"]');
  const det = await text(pm, '[data-testid="dn-detail"]');
  check('detalhe: cópia da mensagem, autor, quem denunciou e o motivo', det.includes('mensagem ofensiva de teste') && det.includes(pedro.username) && det.includes('@' + maria.username) && det.includes('Ofensa a outra pessoa'));
  check('detalhe: moderador não vê "Abrir a conta no painel"', (await pm.locator('[data-testid="dn-open-account"]').count()) === 0);
  await pm.click('[data-testid="dn-claim"]');
  await pm.waitForSelector('[data-testid="dn-release"]');
  check('assumir a análise: situação "Em análise"', (await text(pm, '.dn-head')).includes('Em análise'));

  // outro moderador vê travado
  const pm2 = await openApp(mod2, '/app', 'moderador2');
  await openSettings(pm2, 'denuncias');
  await pm2.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)');
  await pm2.click('[data-testid="dn-list"] .dn-item:has-text("mensagem ofensiva")');
  await pm2.waitForSelector('[data-testid="dn-snapshot"]');
  check('outro moderador: caso em análise por outra pessoa não mostra o formulário de decisão',
    (await pm2.locator('[data-testid="dn-cannot"]').count()) === 1 && (await pm2.locator('[data-testid="dn-resolve"]').count()) === 0);
  await pm2.close();

  // decidir: motivo obrigatório, apagar a mensagem com confirmação
  await pm.click('[data-testid="dn-resolve"]');
  check('resolver sem motivo: pede o motivo', (await text(pm, '.dn-decide .form-error')).includes('pelo menos 3'));
  await pm.fill('[data-testid="dn-decision"]', 'Ofensa confirmada; mensagem apagada.');
  check('contador de caracteres do motivo', (await text(pm, '.dn-counter')) === '36/500');
  await pm.check('[data-testid="dn-remove"]');
  await pm.click('[data-testid="dn-resolve"]');
  await pm.waitForSelector('.modal-backdrop:not(.out) .modal .btn.danger');
  check('apagar a mensagem pede confirmação', (await text(pm, '.modal-backdrop:not(.out) .modal')).includes('Não dá para desfazer'));
  await pm.click('.modal-backdrop:not(.out) .modal .btn.danger');
  await pm.waitForSelector('[data-testid="dn-closed"]');
  check('resolvida: resumo com a decisão e "A mensagem foi apagada"', (await text(pm, '[data-testid="dn-closed"]')).includes('A mensagem foi apagada'));
  check('quem está na conversa vê a mensagem sumir na hora', await pp.waitForSelector(msgSel, { state: 'detached', timeout: 8000 }).then(() => true, () => false));
  check('histórico do caso: assumiu e resolveu', /Assumiu a análise[\s\S]*Resolveu/.test(await text(pm, '[data-testid="dn-detail"]')));
  await shot(pm, 'denuncias-resolvida');

  // reabrir pede motivo
  await pm.click('[data-testid="dn-reopen"]');
  await pm.waitForSelector('[data-testid="dn-reopen-reason"]');
  await pm.click('.modal-backdrop:not(.out) .modal .btn.primary');
  check('reabrir sem motivo: pede o motivo na própria janela', (await text(pm, '.modal-backdrop:not(.out) .modal .form-error')).includes('pelo menos 3'));
  await pm.keyboard.press('Escape');

  // rejeitar a outra
  await pm.click('[data-testid="dn-back"]');
  await pm.waitForSelector('[data-testid="dn-list"] .dn-item:has-text("outra mensagem")');
  await pm.click('[data-testid="dn-list"] .dn-item:has-text("outra mensagem")');
  await pm.fill('[data-testid="dn-decision"]', 'Não viola as regras.');
  await pm.click('[data-testid="dn-reject"]');
  await pm.waitForSelector('[data-testid="dn-closed"]');
  await pm.click('[data-testid="dn-back"]');
  check('sem pendências: estado vazio explica', await pm.waitForSelector('[data-testid="dn-empty"]', { timeout: 5000 }).then(async (e) => (await e.innerText()).includes('Nenhuma denúncia'), () => false));
  check('sem pendências: o contador some da engrenagem', await pm.waitForSelector('[data-testid="dn-gear-badge"]', { state: 'detached', timeout: 5000 }).then(() => true, () => false));
  await pm.click('[data-testid="dn-filter-resolvida"]');
  await pm.waitForSelector('[data-testid="dn-list"] .dn-item.dn-resolvida');
  check('filtro "Resolvidas" mostra a decidida', (await pm.locator('[data-testid="dn-list"] .dn-item').count()) === 1);
  await pm.click('[data-testid="dn-history-open"]');
  await pm.waitForSelector('[data-testid="dn-history"]');
  check('histórico de moderação: resolveu e rejeitou', /Rejeitou[\s\S]*Resolveu/.test(await text(pm, '[data-testid="dn-history"]')));
  await pm.click('[data-testid="dn-back"]');

  // erro de rede: aviso com "Tentar de novo"
  await pm.route('**/api/mod/reports?*', (route) => route.abort('connectionrefused'));
  await pm.click('[data-testid="dn-filter-todas"]');
  const errShown = await pm.waitForSelector('[data-testid="dn-list"] [role="alert"] button', { timeout: 5000 }).then(() => true, () => false);
  await pm.unroute('**/api/mod/reports?*');
  if (errShown) await pm.click('[data-testid="dn-list"] [role="alert"] button');
  check('sem conexão: a lista mostra o erro e "Tentar de novo" carrega de novo', errShown && await pm.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)', { timeout: 5000 }).then(() => true, () => false));

  // telas e temas
  for (const [w, hgt] of [[360, 760], [390, 844], [768, 1000], [1280, 860], [1920, 1080]]) {
    await pm.setViewportSize({ width: w, height: hgt });
    await pm.waitForTimeout(150);
    const listOk = await noSideScroll(pm);
    await pm.locator('[data-testid="dn-list"] .dn-item').first().click().catch(() => {});
    await pm.waitForSelector('[data-testid="dn-snapshot"]').catch(() => {});
    const detOk = await noSideScroll(pm);
    if (w === 390 || w === 1920) await shot(pm, `denuncias-detalhe-${w}`);
    await pm.click('[data-testid="dn-back"]').catch(() => {});
    await pm.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)').catch(() => {});
    check(`central em ${w}x${hgt}: lista e detalhe sem rolagem lateral`, listOk && detOk);
  }
  await pm.setViewportSize({ width: 1280, height: 860 });
  for (const [nome, attr] of [['meia-noite', 'darker'], ['claro', 'light'], ['escuro', null]]) {
    await setTheme(pm, attr);
    await pm.waitForTimeout(200);
    await shot(pm, `denuncias-tema-${nome}`);
  }
  check('três temas aplicados na central (capturas para revisão)', true);
  await closeSettings(pm);

  // ---- quem denunciou acompanha em Privacidade e segurança
  await openSettings(pmaria, 'privacidade');
  await pmaria.waitForSelector('[data-testid="my-reports"] .dn-mine');
  const mine = await text(pmaria, '[data-testid="my-reports"]');
  check('Suas denúncias: situação "Analisada" e "A mensagem foi removida", sem o texto da decisão nem quem decidiu',
    mine.includes('Analisada') && mine.includes('mensagem foi removida') && !mine.includes('Ofensa confirmada') && !mine.includes(mod.username), mine.slice(0, 200));
  await shot(pmaria, 'suas-denuncias');
  await closeSettings(pmaria);

  // ---- administrador: atalho no painel, nomear moderador e histórico até o caso
  const pa = await openApp(adm, '/app', 'admin');
  await openSettings(pa, 'admin');
  await pa.waitForSelector('[data-testid="admin-stats"] .admin-stat');
  check('painel: "Denúncias pendentes" na visão geral', (await text(pa, '[data-testid="admin-stats"]')).includes('Denúncias pendentes'));
  check('administrador: "Denúncias" também no menu', (await pa.locator('.settings-tab[data-tab="denuncias"]').count()) === 1);
  await pa.click('[data-testid="admin-tab-users"]');
  await pa.fill('[data-testid="admin-search"]', joao.username);
  await pa.click(`[data-testid="admin-user-${joao.me.id}"]`);
  await pa.waitForSelector('[data-testid="admin-moderator-toggle"]');
  check('administrador comum: controla moderador, mas não o cargo de administrador', (await pa.locator('[data-testid="admin-role"]').count()) === 0);
  await pa.click('[data-testid="admin-moderator-toggle"]');
  await pa.click('.modal-backdrop:not(.out) .modal .btn.primary');
  await pa.waitForFunction(() => document.querySelector('[data-testid="admin-profile"]')?.innerText.includes('Moderador do Papo'));
  check('administrador torna a conta moderadora', true);
  check('a pessoa nomeada vê o aviso na hora', await pj.waitForSelector('.toast:has-text("moderador do Papo")', { timeout: 8000 }).then(() => true, () => false));
  await openSettings(pj);
  check('a pessoa nomeada passa a ver "Denúncias" nas configurações', (await pj.locator('.settings-tab[data-tab="denuncias"]').count()) === 1);
  await closeSettings(pj);
  await pa.click('[data-testid="admin-moderator-toggle"]');
  await pa.click('.modal-backdrop:not(.out) .modal .btn.danger');
  await pa.waitForFunction(() => !document.querySelector('[data-testid="admin-profile"]')?.innerText.includes('Moderador do Papo'));
  check('administrador tira o cargo de moderador', true);
  await pa.click('.admin-back');
  await pa.click('[data-testid="admin-tab-history"]');
  await pa.selectOption('[data-testid="admin-log-filter"]', 'denuncia');
  await pa.waitForFunction(() => { const li = [...document.querySelectorAll('.admin-body [data-testid="admin-log"] li')]; return li.length && li.every((x) => x.innerText.includes('Denúncia')); }, null, { timeout: 8000 });
  const logTxt = await text(pa, '.admin-body [data-testid="admin-log"]');
  check('histórico do painel: ações de denúncia com rótulos legíveis', logTxt.includes('Denúncia resolvida') && logTxt.includes('Denúncia rejeitada') && !logTxt.includes('moderador do Papo'), logTxt.slice(0, 160));
  await pa.click('.admin-body [data-testid="admin-log"] button:has-text("denúncia #")');
  check('do histórico do painel, "denúncia #N" abre o caso na central', await pa.waitForSelector('[data-testid="dn-snapshot"]', { timeout: 5000 }).then(() => true, () => false));
  check('administrador vê "Abrir a conta no painel" no caso', (await pa.locator('[data-testid="dn-open-account"]').count()) === 1);
  await pa.click('[data-testid="dn-open-account"]');
  check('"Abrir a conta no painel" abre a conta do autor', await pa.waitForFunction((u) => document.querySelector('[data-testid="admin-profile"]')?.innerText.includes(u), pedro.username, { timeout: 5000 }).then(() => true, () => false));

  check('nenhum erro de JavaScript nas telas', !jsErrors.length, jsErrors.slice(0, 4).join(' | '));
} catch (e) {
  check('execução do roteiro', false, String(e.message).split('\n')[0].slice(0, 300));
}
await browser.close();
process.exit(ok() ? 0 : 1);
