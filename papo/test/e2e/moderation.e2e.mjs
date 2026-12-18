// Moderação em navegador real (painel administrativo + tela de suspensão):
//  - a conta proprietária (definida pela linha de comando, "tornar-dono") é reconhecida no painel e protegida:
//    outro administrador não consegue banir nem excluir essa conta (nem pelo painel, nem chamando a API);
//  - banimento pelo painel: motivo obrigatório, durações (7 dias, personalizado, permanente) e resumo antes de confirmar;
//  - a pessoa banida, com o Papo aberto, é desconectada na hora e vê "Sua conta foi suspensa" com motivo, data,
//    duração e liberação; ao tentar entrar de novo vê a mesma tela (não um erro genérico);
//  - retirar o banimento devolve o acesso; banimento permanente mostra "Permanente" e "sem data de liberação";
//  - exclusão definitiva com duas confirmações (motivo + digitar o nome de usuário); a pessoa é desconectada
//    e não consegue mais entrar;
//  - o histórico administrativo mostra tudo, inclusive a tentativa negada;
//  - telas em tamanho de celular sem rolagem lateral.
//   npm run test:e2e -- moderation.e2e.mjs   (precisa do banco do Papo de teste: o executor passa DATABASE_URL)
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

async function person(username, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const raw = (method, url, data) => ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
  return { ctx, raw, me: me.user, username };
}
const openApp = async (p) => {
  const page = await p.ctx.newPage();
  await page.goto(BASE + '/app');
  await page.waitForSelector('.me-tools');
  return page;
};
const openAdmin = async (page) => {
  await page.locator('.me-tools .icon-btn').last().click();
  await page.waitForSelector('.settings-overlay');
  await page.click('.settings-tab[data-tab="admin"]');
  await page.waitForSelector('[data-testid="admin-stats"] .admin-stat');
};
const openUser = async (page, user) => {
  await page.click('[data-testid="admin-tab-users"]');
  await page.fill('[data-testid="admin-search"]', user.username);
  await page.click(`[data-testid="admin-user-${user.me.id}"]`);
  await page.waitForSelector('[data-testid="admin-profile"]');
};
const text = (page, sel) => page.locator(sel).first().innerText();
const login = async (page, username) => {
  await page.goto(BASE + '/entrar');
  await page.fill('input[name="username"]', username);
  await page.fill('input[name="password"]', PW);
  await page.click('button[type="submit"]');
};
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

try {
  const dono = await person('dono_' + sfx);
  const adm = await person('adm_' + sfx);
  const maria = await person('maria_' + sfx);
  const pedro = await person('pedro_' + sfx);
  const r1 = cli('tornar-dono', dono.username);
  const r2 = cli('tornar-admin', adm.username);
  check('linha de comando: "tornar-dono" e "tornar-admin"', r1.status === 0 && r2.status === 0, (r1.stderr + r2.stderr).trim());

  // ---- proprietário reconhecido
  const d = await openApp(dono);
  await openAdmin(d);
  check('painel: a conta proprietária aparece como "Proprietário"', (await text(d, '.admin-title')).includes('Proprietário'));
  check('painel: com o proprietário definido, não há aviso de configuração', (await d.locator('[data-testid="admin-owner-warning"]').count()) === 0);
  const tabs = await d.locator('.admin-tab').allInnerTexts();
  check('painel: seções Visão geral, Usuários, Papo Plus, Banimentos, Exclusão, Histórico e Segurança',
    ['Visão geral', 'Usuários', 'Papo Plus', 'Banimentos', 'Exclusão de contas', 'Histórico', 'Segurança'].every((t) => tabs.includes(t)), tabs.join(', '));
  await shot(d, 'mod-visao-geral');

  // ---- o proprietário é protegido contra outro administrador
  const a = await openApp(adm);
  await openAdmin(a);
  check('administrador comum aparece como "Administrador"', (await text(a, '.admin-title')).includes('Administrador'));
  await openUser(a, dono);
  check('administrador comum: a conta proprietária não mostra o formulário de banimento',
    (await a.locator('[data-testid="admin-ban-form"]').count()) === 0 && (await text(a, '[data-testid="admin-ban-section"]')).includes('protegida'));
  check('administrador comum: nem o botão de excluir', (await a.locator('[data-testid="admin-delete"]').count()) === 0);
  const tryBan = await adm.raw('POST', `/api/admin/users/${dono.me.id}/ban`, { days: 7, reason: 'tentativa direta pela API' });
  const tryDel = await adm.raw('POST', `/api/admin/users/${dono.me.id}/delete`, { confirm: dono.username, reason: 'tentativa direta pela API' });
  check('API: administrador comum não bane nem exclui a conta proprietária (403)', tryBan.status() === 403 && tryDel.status() === 403, `${tryBan.status()} ${tryDel.status()}`);
  const plain = await maria.raw('GET', '/api/admin/overview');
  check('API: conta comum não vê o painel (404)', plain.status() === 404);

  // ---- banimento temporário pelo painel, com a pessoa usando o Papo
  const m = await openApp(maria);
  await openUser(d, maria);
  await d.click('[data-testid="admin-ban-review"]');
  check('banir sem motivo: o painel pede o motivo', (await text(d, '[data-testid="admin-ban-form"] .form-error')).includes('motivo'));
  await d.click('[data-testid="admin-ban-opt-custom"]');
  await d.fill('[data-testid="admin-ban-days"]', '0');
  await d.fill('[data-testid="admin-ban-reason"]', 'Ofensas repetidas no servidor geral');
  await d.click('[data-testid="admin-ban-review"]');
  check('duração personalizada inválida é recusada', (await text(d, '[data-testid="admin-ban-form"] .form-error')).includes('1 a 36500'));
  await d.click('[data-testid="admin-ban-opt-7"]');
  await d.click('[data-testid="admin-ban-review"]');
  await d.waitForSelector('[data-testid="admin-ban-summary"]');
  const summary = await text(d, '[data-testid="admin-ban-summary"]');
  await shot(d, 'mod-resumo-banimento');
  check('resumo antes de confirmar: conta, duração, liberação e motivo',
    summary.includes(maria.username) && summary.includes('7 dias') && /liberação/i.test(summary) && summary.includes('Ofensas repetidas'), summary.replace(/\s+/g, ' '));
  await d.click('.modal-foot .btn.danger');
  await d.waitForSelector('[data-testid="admin-ban-status"]');
  check('painel mostra a conta banida, com o motivo', (await text(d, '[data-testid="admin-ban-status"]')).includes('Ofensas repetidas'));

  const live = await m.waitForSelector('[data-testid="suspended"]', { timeout: 10000 }).then(() => true, () => false);
  check('a pessoa banida vê "Sua conta foi suspensa" na hora, sem recarregar', live && (await text(m, '[data-testid="suspended"] h1')) === 'Sua conta foi suspensa');
  if (live) {
    await shot(m, 'mod-suspensa');
    check('tela de suspensão: motivo, duração e data de liberação',
      (await text(m, '[data-testid="suspended-reason"]')) === 'Ofensas repetidas no servidor geral'
      && (await text(m, '[data-testid="suspended-duration"]')) === '7 dias'
      && /\d/.test(await text(m, '[data-testid="suspended-until"]'))
      && (await text(m, '[data-testid="suspended"]')).includes('Faltam'));
  }
  const me401 = await maria.raw('GET', '/api/me');
  check('a sessão antiga da pessoa banida foi revogada (401)', me401.status() === 401);

  // tentar entrar de novo: a mesma tela, não um erro genérico
  const m2 = await (await browser.newContext({ viewport: { width: 390, height: 800 }, locale: 'pt-BR', isMobile: true })).newPage();
  await login(m2, maria.username);
  const again = await m2.waitForSelector('[data-testid="suspended"]', { timeout: 8000 }).then(() => true, () => false);
  check('login de conta banida mostra a tela de suspensão', again && (await text(m2, '[data-testid="suspended-reason"]')).includes('Ofensas'));
  check('tela de suspensão no celular sem rolagem lateral', await noSideScroll(m2));
  await shot(m2, 'mod-suspensa-celular');
  await m2.click('[data-testid="suspended-back"]');
  check('"Entrar com outra conta" volta para o login', await m2.waitForSelector('input[name="username"]', { timeout: 5000 }).then(() => true, () => false));

  // ---- retirar o banimento
  await d.fill('[data-testid="admin-unban-reason"]', 'Recurso aceito');
  await d.click('[data-testid="admin-unban"]');
  await d.click('.modal-foot .btn.primary');
  await d.waitForSelector('[data-testid="admin-ban-form"]');
  check('painel: banimento retirado, histórico marca "Retirado"', (await text(d, '[data-testid="admin-ban-history"]')).includes('Retirado'));
  await login(m2, maria.username);
  check('depois de retirar o banimento a pessoa entra normalmente', await m2.waitForSelector('.me-tools', { timeout: 10000 }).then(() => true, () => false));

  // ---- banimento permanente
  await d.click('[data-testid="admin-ban-opt-permanent"]');
  await d.fill('[data-testid="admin-ban-reason"]', 'Golpe contra outros usuários');
  await d.click('[data-testid="admin-ban-review"]');
  check('resumo do permanente avisa que não há data de liberação', (await text(d, '[data-testid="admin-ban-summary"]')).includes('Não há data de liberação'));
  await d.click('.modal-foot .btn.danger');
  await d.waitForSelector('[data-testid="admin-ban-status"]');
  const livePerm = await m2.waitForSelector('[data-testid="suspended"]', { timeout: 10000 }).then(() => true, () => false);
  check('permanente: a pessoa vê a tela na hora, com "Permanente" e sem data de liberação',
    livePerm && (await text(m2, '[data-testid="suspended-duration"]')) === 'Permanente' && (await text(m2, '[data-testid="suspended-until"]')).includes('permanente'));
  await d.click('[data-testid="admin-unban"]');
  await d.click('.modal-foot .btn.primary');
  await d.waitForSelector('[data-testid="admin-ban-form"]');

  // ---- cargo de administrador: só o proprietário vê e usa
  check('administrador comum não vê o controle de cargo', (await a.locator('[data-testid="admin-role"]').count()) === 0);
  await d.click('[data-testid="admin-role-toggle"]');
  await d.click('.modal-foot .btn.primary');
  await d.waitForFunction(() => document.querySelector('[data-testid="admin-profile"]')?.innerText.includes('Administrador'));
  await d.click('[data-testid="admin-role-toggle"]');
  await d.click('.modal-foot .btn.danger');
  const removed = await d.waitForFunction(() => !document.querySelector('[data-testid="admin-profile"] .admin-chips')?.innerText.includes('Administrador')).then(() => true, () => false);
  check('proprietário dá e tira o cargo de administrador', removed);

  // ---- exclusão definitiva, com duas confirmações
  const p = await openApp(pedro);
  await d.click('.admin-back');
  await d.click('[data-testid="admin-tab-delete"]');
  await d.fill('[data-testid="admin-search"]', pedro.username);
  await d.click(`[data-testid="admin-user-${pedro.me.id}"]`);
  await d.waitForSelector('[data-testid="admin-profile"]');
  check('exclusão: os dados da conta aparecem antes de confirmar', (await text(d, '[data-testid="admin-profile"]')).includes(pedro.username));
  await d.click('[data-testid="admin-delete"]');
  await d.click('.modal-foot .btn.danger');
  check('1ª confirmação exige o motivo', (await text(d, '.modal .form-error')).includes('motivo'));
  await d.fill('[data-testid="admin-delete-reason"]', 'Pedido da própria pessoa');
  await d.click('.modal-foot .btn.danger');
  await d.waitForSelector('[data-testid="admin-delete-confirm"]');
  await d.fill('[data-testid="admin-delete-confirm"]', 'outro_nome');
  await d.click('.modal-foot .btn.danger');
  check('2ª confirmação: nome errado não exclui', (await text(d, '.modal .form-error')).includes('não confere'));
  await d.fill('[data-testid="admin-delete-confirm"]', pedro.username);
  await d.click('.modal-foot .btn.danger');
  const gone = await p.waitForURL(/\/entrar/, { timeout: 10000 }).then(() => true, () => false);
  check('a pessoa excluída é desconectada na hora', gone);
  const p2 = await (await browser.newContext({ locale: 'pt-BR' })).newPage();
  await login(p2, pedro.username);
  await p2.waitForSelector('.form-error:not(:empty)', { timeout: 8000 }).catch(() => {});
  check('a conta excluída não consegue mais entrar', (await p2.locator('.me-tools').count()) === 0 && (await p2.locator('[data-testid="suspended"]').count()) === 0);

  // ---- histórico administrativo
  await d.click('[data-testid="admin-tab-history"]');
  await d.waitForSelector('[data-testid="admin-log"]');
  const log = await text(d, '[data-testid="admin-log"]');
  check('histórico: banimento, retirada, exclusão e a tentativa negada',
    log.includes('Banimento') && log.includes('Banimento retirado') && log.includes('Conta excluída') && log.includes('negada') && log.includes(`conta excluída #${pedro.me.id}`));
  check('histórico: sem o nome da conta excluída', !log.includes(pedro.username));
  await shot(d, 'mod-historico');

  // ---- painel em janela estreita (celular) e larga
  for (const [w, hgt] of [[390, 800], [768, 900], [1920, 1080]]) {
    await d.setViewportSize({ width: w, height: hgt });
    await d.click('[data-testid="admin-tab-users"]').catch(() => {});
    await d.waitForSelector('[data-testid="admin-list"] .admin-row', { state: 'attached' }).catch(() => {});
    check(`painel administrativo em ${w}x${hgt} sem rolagem lateral`, await noSideScroll(d));
  }
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
