// Duas contas em dois navegadores independentes: cadastro, busca, pedido de amizade em tempo real, mensagem direta,
// bloqueio/desbloqueio e telas de recuperação de senha. Rode com:  PAPO_URL=http://127.0.0.1:3000 node test/e2e/friends.e2e.mjs
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const A = { u: 'ana_' + sfx, p: 'senha-forte-123' };
const B = { u: 'bia_' + sfx, p: 'senha-forte-456' };
const browser = await launch();
const consoleErrors = [];

async function newUser() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  return page;
}
async function register(page, u) {
  await page.goto(BASE + '/cadastro');
  await page.fill('input[name=username]', u.u);
  const pw = page.locator('input[type=password]');
  await pw.nth(0).fill(u.p);
  await pw.nth(1).fill(u.p);
  await page.check('input[name=adult]');
  await page.check('input[name=terms]');
  await page.click('button[type=submit]');
  await page.waitForURL('**/app**');
  await page.waitForSelector('[data-testid="tab-add"]', { timeout: 15000 });
}

try {
  const a = await newUser();
  const b = await newUser();
  await register(a, A);
  await register(b, B);
  check('cadastro e entrada de duas contas', true);

  await a.click('[data-testid="tab-add"]');
  await a.fill('[data-testid="friend-username"]', B.u.slice(0, 6));
  await a.waitForSelector(`[data-testid="friend-${B.u}"]`, { timeout: 8000 });
  check('busca de pessoas mostra a outra conta', true);
  await a.fill('[data-testid="friend-username"]', B.u);
  await a.click('[data-testid="friend-send"]');
  await a.waitForSelector('.form-error.ok', { timeout: 8000 });
  check('pedido de amizade enviado', true);

  await b.click('[data-testid="tab-pending"]');
  await b.waitForSelector(`[data-testid="friend-${A.u}"] [data-testid="friend-accept"]`, { timeout: 8000 });
  check('o pedido chega em tempo real para a outra conta', true);
  await b.click(`[data-testid="friend-${A.u}"] [data-testid="friend-accept"]`);

  await a.click('[data-testid="tab-all"]');
  await a.waitForSelector(`[data-testid="friend-${B.u}"] [data-testid="friend-dm"]`, { timeout: 8000 });
  check('a amizade aceita aparece em tempo real para quem pediu', true);

  await a.click(`[data-testid="friend-${B.u}"] [data-testid="friend-dm"]`);
  await a.waitForSelector('[data-testid="composer"]', { timeout: 8000 });
  await a.fill('[data-testid="composer"]', 'oi, tudo bem?');
  await a.keyboard.press('Enter');
  await a.waitForSelector('[data-testid="msg"]', { timeout: 8000 });
  check('mensagem direta enviada pela lista de amigos', true);

  await a.goto(BASE + '/app');
  await a.waitForSelector('[data-testid="tab-all"]', { timeout: 15000 });
  await a.click('[data-testid="tab-all"]');
  // "Bloquear" fica no menu "⋯" da linha do amigo (junto com "Remover amizade")
  await a.click(`[data-testid="friend-${B.u}"] [data-testid="friend-more"]`);
  await a.click('.menu-pop .menu-item:has-text("Bloquear")');
  await a.click('.modal button:has-text("Bloquear")');
  await a.click('[data-testid="tab-blocked"]');
  await a.waitForSelector(`[data-testid="friend-${B.u}"]`, { timeout: 8000 });
  check('bloqueio aparece em "Bloqueados"', true);
  await b.click('[data-testid="tab-all"]');
  await b.waitForTimeout(600);
  check('a amizade some em tempo real para a pessoa bloqueada', (await b.locator(`[data-testid="friend-${A.u}"]`).count()) === 0);
  await a.click(`[data-testid="friend-${B.u}"] button:has-text("Desbloquear")`);
  await a.waitForTimeout(600);
  check('desbloqueio remove da lista', (await a.locator(`[data-testid="friend-${B.u}"]`).count()) === 0);

  // Recuperação de senha: sem SMTP configurado o app deve ser honesto sobre isso
  const c = await newUser();
  await c.goto(BASE + '/esqueci-senha');
  await c.waitForSelector('h1:has-text("Recuperar senha")');
  const features = await (await fetch(BASE + '/api/features')).json();
  if (features.emailRecovery) await c.waitForSelector('[data-testid="forgot-email"]');
  else await c.waitForSelector('text=não está disponível neste servidor', { timeout: 8000 });
  check('esqueci-senha reflete a configuração real do servidor (e-mail ' + (features.emailRecovery ? 'ligado' : 'desligado') + ')', true);
  await c.goto(BASE + '/redefinir-senha?token=invalido');
  await c.waitForSelector('text=não é válido');
  check('redefinir-senha com token inválido', true);
  await c.goto(BASE + '/verificar-email?token=' + 'a'.repeat(43));
  await c.waitForSelector('[data-testid="verify-fail"]', { timeout: 8000 });
  check('verificar-email com token falso mostra erro', true);
  check('sem erros de JavaScript nas páginas', consoleErrors.length === 0, consoleErrors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
