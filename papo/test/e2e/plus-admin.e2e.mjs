// Papo Plus e painel de administração em navegador real:
//  - conta comum: vê a página do Plus (estado, benefícios, limites, como conseguir), NÃO vê a aba de administração,
//    e as rotas /api/admin/* respondem 404 mesmo com a sessão e o token CSRF dela;
//  - a conta vira administradora pela linha de comando do servidor (npm run admin -- tornar-admin), como o dono faria;
//  - a administradora busca a conta, concede, estende, define a data, torna permanente e remove o Plus;
//    a outra pessoa vê cada mudança na hora, sem recarregar, e o histórico registra quem fez e o motivo.
//   npm run test:e2e -- plus-admin.e2e.mjs   (precisa do banco do Papo de teste: o executor passa DATABASE_URL)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const SHOTS = process.env.SHOTS || ''; // pasta para salvar capturas de tela (opcional)
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };

async function person(username) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const raw = (method, url, data) => ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
  return { ctx, raw, me: me.user };
}
const openSettings = async (page, tab) => {
  await page.locator('.me-tools .icon-btn').last().click();
  await page.waitForSelector('.settings-overlay');
  if (tab) await page.click(`.settings-tab[data-tab="${tab}"]`);
};
const text = (page, sel) => page.locator(sel).first().innerText();

try {
  const ana = await person('adm_' + sfx);
  const joao = await person('joao_' + sfx);

  // ---- conta comum: sem acesso de administração
  for (const [m, u] of [['GET', '/api/admin/overview'], ['GET', '/api/admin/users?q=a'], ['POST', `/api/admin/users/${joao.me.id}/plus`]]) {
    const r = await joao.raw(m, u, m === 'POST' ? { action: 'grant', days: 30 } : undefined);
    check(`conta comum: ${m} ${u.split('?')[0]} responde 404`, r.status() === 404, String(r.status()));
  }
  const j = await joao.ctx.newPage();
  await j.goto(BASE + '/app');
  await j.waitForSelector('.me-tools');
  await openSettings(j, 'plus');
  await j.waitForSelector('[data-testid="plus-status"]');
  await shot(j, 'plus-sem');
  check('conta comum: não aparece a aba de administração', (await j.locator('.settings-tab[data-tab="admin"]').count()) === 0);
  check('página do Plus: mostra que não está ativo', (await j.getAttribute('[data-testid="plus-status"]', 'data-active')) === 'false');
  const perks = await j.locator('[data-testid="plus-perks"] li').count();
  const page = await text(j, '[data-testid="plus-page"]');
  check('página do Plus: lista os benefícios reais (8, com as molduras) e os limites atuais', perks === 8 && page.includes('2.000 caracteres') && page.includes('720p'), `${perks} benefícios`);
  check('página do Plus: explica como conseguir, sem pagamento inventado e com o ID da conta', page.includes('ainda não está disponível') && page.includes(String(joao.me.id)));

  // ---- a Ana vira administradora pela linha de comando (como o dono do servidor faria)
  const cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../../scripts/admin.js', import.meta.url)), 'tornar-admin', ana.me.username], { encoding: 'utf8', env: process.env });
  check('linha de comando: "tornar-admin" funciona', cli.status === 0, (cli.stdout + cli.stderr).trim().split('\n').pop());

  const a = await ana.ctx.newPage();
  await a.goto(BASE + '/app');
  await a.waitForSelector('.me-tools');
  await openSettings(a, 'admin');
  await a.waitForSelector('[data-testid="admin-stats"] .admin-stat');
  await shot(a, 'admin-lista');
  check('administradora: aba de administração com o resumo', (await text(a, '[data-testid="admin-stats"]')).includes('Plus ativos'));

  // busca e abre a conta do João
  await a.click('[data-testid="admin-tab-users"]'); // seção "Usuários" do painel
  await a.fill('[data-testid="admin-search"]', 'joao_' + sfx);
  await a.waitForSelector(`[data-testid="admin-user-${joao.me.id}"]`);
  check('busca encontra a conta e mostra "Sem Plus"', (await text(a, `[data-testid="admin-user-${joao.me.id}"]`)).includes('Sem Plus'));
  await a.fill('[data-testid="admin-search"]', String(joao.me.id));
  const byId = await a.waitForFunction((id) => document.querySelector('.admin-row')?.dataset.testid === `admin-user-${id}`, joao.me.id, { timeout: 8000 }).then(() => true, () => false);
  check('busca pelo ID da conta: a conta com esse ID vem primeiro', byId);
  await a.click(`[data-testid="admin-user-${joao.me.id}"]`);
  await a.waitForSelector('[data-testid="admin-status"]');

  // valida a entrada antes de enviar
  await a.fill('[data-testid="admin-days"]', '0');
  await a.click('[data-testid="admin-grant"]');
  check('dias inválidos: mostra o erro e não envia', (await text(a, '[data-testid="admin-plus-section"] .form-error')).includes('de 1 a 36500'));

  // conceder 30 dias com motivo
  await a.fill('[data-testid="admin-days"]', '30');
  await a.fill('[data-testid="admin-note"]', 'Ganhou o sorteio da comunidade');
  await a.click('[data-testid="admin-grant"]');
  await a.waitForFunction(() => document.querySelector('[data-testid="admin-status"]')?.innerText.includes('30 dias'));
  await shot(a, 'admin-detalhe');
  const hist = await text(a, '[data-testid="admin-history"]');
  check('conceder 30 dias: estado atualizado e histórico com quem fez e o motivo', hist.includes('Concedido') && hist.includes('@' + ana.me.username) && hist.includes('Ganhou o sorteio'));

  // o João vê na hora, com a página do Plus aberta
  const live = await j.waitForFunction(() => document.querySelector('[data-testid="plus-status"]')?.dataset.active === 'true', null, { timeout: 8000 }).then(() => true, () => false);
  check('quem recebeu vê o Plus ativo na hora, sem recarregar', live);
  await shot(j, 'plus-ativo');
  const jpage = await text(j, '[data-testid="plus-page"]');
  check('página do Plus mostra os dias restantes e os limites novos', jpage.includes('faltam 30 dias') && jpage.includes('4.000 caracteres') && jpage.includes('1080p'), jpage.replace(/\s+/g, ' ').slice(0, 900));

  // estender (+7), definir data, permanente
  await a.click('.admin-presets button >> text=7 dias');
  await a.click('[data-testid="admin-grant"]');
  await a.waitForFunction(() => document.querySelector('[data-testid="admin-status"]')?.innerText.includes('37 dias'));
  check('estender soma ao prazo atual (30 + 7 = 37 dias)', (await text(a, '[data-testid="admin-history"]')).includes('Estendido'));
  const d = new Date(Date.now() + 10 * 86400_000);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await a.fill('[data-testid="admin-date"]', iso);
  await a.click('[data-testid="admin-set"]');
  const setOk = await a.waitForFunction(() => /1[01] dias/.test(document.querySelector('[data-testid="admin-status"]')?.innerText || ''), null, { timeout: 5000 }).then(() => true, () => false);
  check('definir a data de término', setOk, await text(a, '[data-testid="admin-status"]'));
  await a.click('[data-testid="admin-permanent"]');
  await a.click('.modal-foot .btn.primary');
  await a.waitForFunction(() => document.querySelector('[data-testid="admin-status"]')?.innerText.includes('permanente'));
  check('tornar permanente (com confirmação)', (await a.locator('[data-testid="admin-grant"]').isDisabled()));
  const jperm = await j.waitForFunction(() => document.querySelector('[data-testid="plus-page"]')?.innerText.includes('permanente'), null, { timeout: 8000 }).then(() => true, () => false);
  check('quem recebeu vê "permanente"', jperm);

  // filtro "Com Plus ativo" na lista
  await a.click('.admin-back');
  await a.selectOption('[data-testid="admin-filter"]', 'plus');
  await a.fill('[data-testid="admin-search"]', '');
  await a.waitForSelector(`[data-testid="admin-user-${joao.me.id}"]`);
  check('filtro "Com Plus ativo" mostra a conta', (await text(a, `[data-testid="admin-user-${joao.me.id}"]`)).includes('permanente'));

  // remover (com confirmação)
  await a.click(`[data-testid="admin-user-${joao.me.id}"]`);
  await a.click('[data-testid="admin-revoke"]');
  await a.click('.modal-foot .btn.danger');
  await a.waitForFunction(() => /vencido|Sem Plus/.test(document.querySelector('[data-testid="admin-status"]')?.innerText || ''));
  check('remover o Plus (com confirmação) e registrar no histórico', (await text(a, '[data-testid="admin-history"]')).includes('Removido'));
  const off = await j.waitForFunction(() => document.querySelector('[data-testid="plus-status"]')?.dataset.active === 'false', null, { timeout: 8000 }).then(() => true, () => false);
  check('quem perdeu o Plus vê na hora', off);

  // a conta comum continua sem acesso, mesmo depois disso tudo
  const again = await joao.raw('POST', `/api/admin/users/${joao.me.id}/plus`, { action: 'grant', permanent: true });
  const me = await (await joao.ctx.request.get(BASE + '/api/me', { headers: H })).json();
  check('conta comum não consegue se dar Plus', again.status() === 404 && me.user.plus === false);

  // nenhum segredo no aplicativo: os scripts não carregam chave de administração
  const js = await (await ana.ctx.request.get(BASE + '/js/admin.js')).text();
  check('o código do painel não contém senha, token ou chave', !/ADMIN_USER_IDS|ADMIN_KEY|password\s*[:=]|secret/i.test(js));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
