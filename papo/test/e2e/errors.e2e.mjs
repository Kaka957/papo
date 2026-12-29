// Erros inesperados do app em navegador real (Chrome):
//  - nenhum passa em silêncio: exceção solta, promessa rejeitada e parte da tela que falha ao se atualizar geram aviso;
//  - o aviso é compreensível e sem detalhes internos (pilha, nome de função, token, e-mail);
//  - o mesmo erro repetido não vira uma fila de avisos nem de relatos;
//  - o diagnóstico vai para o servidor só com dados técnicos (onde = caminho:linha, sem domínio); erro da API
//    (que o servidor já conhece) não é relatado de novo e mostra a mensagem do servidor;
//  - situações esperadas (pedido cancelado) não viram aviso; sem internet, o aviso diz isso;
//  - falha que impede o app de abrir mostra uma tela com "Tentar de novo" em vez de travar em "Carregando…".
//   npm run test:e2e -- errors.e2e.mjs
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const FRIENDLY = 'Algo deu errado nesta tela. Tente de novo; se continuar, recarregue a página.';
const TOAST = '.toasts .toast.error:not(.out)';

const reports = [];   // corpo de cada POST /api/client-errors
const answers = [];   // status das respostas a esses POSTs
const consoleErr = []; // linhas "[papo] erro inesperado" no console do aparelho

async function until(fn, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); }
  return false;
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
  const username = 'erros_' + sfx;
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const { server } = await (await ctx.request.post(BASE + '/api/servers', { headers: { ...H, 'X-CSRF-Token': me.csrf }, data: { name: 'Erros ' + sfx } })).json();
  const geral = server.channels.find((c) => c.type === 'text');
  const path = `/app/${server.id}/${geral.id}`;

  const page = await ctx.newPage();
  page.on('request', (q) => {
    if (q.method() === 'POST' && new URL(q.url()).pathname === '/api/client-errors') reports.push(JSON.parse(q.postData() || '{}'));
  });
  page.on('response', (s) => { if (new URL(s.url()).pathname === '/api/client-errors') answers.push(s.status()); });
  page.on('console', (m) => { if (m.type() === 'error' && m.text().startsWith('[papo] erro inesperado')) consoleErr.push(m.text()); });
  await page.goto(BASE + path);
  await page.waitForSelector('[data-testid="server-menu"]');
  const toasts = () => page.$$eval(TOAST, (els) => els.map((e) => e.textContent.trim()));
  // Um arquivo .js do próprio site com defeito (a política de segurança do app bloqueia scripts embutidos na página):
  // o navegador informa arquivo e linha, como num erro real do código do app.
  const codeFor = new Map();
  await page.route(/\/js\/__erro-teste\.js\?n=\d+$/, (route) => route.fulfill({
    status: 200, contentType: 'text/javascript; charset=utf-8', body: codeFor.get(new URL(route.request().url()).searchParams.get('n')) || '',
  }));
  const raise = async (code) => { const n = String(codeFor.size + 1); codeFor.set(n, code); await page.addScriptTag({ url: `/js/__erro-teste.js?n=${n}` }); };
  const BUG = 'setTimeout(function calcularTotal(){ throw new Error("falha em calcularTotal(): token abcdefghijklmnopqrstuvwxyz0123456789 de pessoa@exemplo.com"); }, 0);';

  await step('exceção solta', async () => {
    await raise(BUG);
    await page.waitForSelector(TOAST, { timeout: 5000 });
    const t = await toasts();
    check('erro inesperado no código: aparece um aviso (não passa em silêncio)', t.length === 1 && t[0] === FRIENDLY, JSON.stringify(t));
    check('o aviso não mostra detalhes internos (função, token, e-mail, pilha)', !/calcularTotal|abcdefghij|exemplo\.com|Error|\.js|at /.test(t.join(' ')));
    await until(() => answers.length >= 1);
    const rep = reports[0] || {};
    check('o diagnóstico vai para o servidor e é aceito', reports.length === 1 && answers[0] === 200, JSON.stringify(answers));
    check('diagnóstico: tipo, onde (arquivo:linha, sem domínio nem parâmetros) e tela', rep.kind === 'error' && rep.name === 'Error' && /^\/js\/__erro-teste\.js:\d+:\d+$/.test(rep.source || '') && rep.page === path && !`${rep.source} ${rep.page}`.includes(BASE), JSON.stringify({ kind: rep.kind, source: rep.source, page: rep.page }));
    check('o console do aparelho guarda o registro técnico (para suporte)', consoleErr.length === 1);
  });

  await step('mesmo erro repetido', async () => {
    for (let i = 0; i < 3; i++) await raise(BUG);
    await page.waitForTimeout(800);
    check('o mesmo erro repetido não vira fila de avisos nem de relatos', (await toasts()).length === 1 && reports.length === 1 && consoleErr.length === 1, `avisos=${(await toasts()).length} relatos=${reports.length}`);
  });

  await step('promessa rejeitada', async () => {
    const before = reports.length;
    await raise('Promise.reject(new Error("outra falha interna"));');
    await until(() => reports.length > before);
    check('promessa rejeitada sem tratamento também é registrada (sem empilhar o mesmo aviso)', reports.at(-1)?.kind === 'rejection' && reports.length === before + 1 && (await toasts()).length === 1, JSON.stringify({ kind: reports.at(-1)?.kind, avisos: await toasts() }));
    check('promessa rejeitada: "onde" é só arquivo:linha (sem os parâmetros do endereço)', /^\/js\/__erro-teste\.js:\d+:\d+$/.test(reports.at(-1)?.source || ''), JSON.stringify(reports.at(-1)?.source));
  });

  await step('parte da tela que falha', async () => {
    const before = reports.length;
    const after = await page.evaluate(async () => {
      const st = await import('/js/state.js');
      let n = 0;
      st.on('teste-erros-e2e', () => { throw new Error('parte da tela falhou'); });
      st.on('teste-erros-e2e', () => { n++; });
      st.emit('teste-erros-e2e', {});
      return n;
    });
    await until(() => reports.length > before);
    const rep = reports.at(-1) || {};
    check('parte da tela que falha ao se atualizar: as outras continuam e a falha é registrada (com arquivo:linha do app)', after === 1 && rep.kind === 'listener' && /^\/js\/state\.js:\d+:\d+$/.test(rep.source || ''), JSON.stringify({ after, kind: rep.kind, source: rep.source }));
  });

  await step('erro da API', async () => {
    const before = reports.length;
    await page.evaluate(async () => {
      const { ApiError } = await import('/js/api.js');
      setTimeout(() => { throw new ApiError('Você não tem permissão para isso.', 403); }, 0);
    });
    await page.waitForSelector(`${TOAST}[data-msg="Você não tem permissão para isso."]`, { timeout: 5000 });
    await page.waitForTimeout(400);
    check('erro da API sem tratamento: mostra a mensagem do servidor e não é relatado de novo', reports.length === before);
  });

  await step('situação esperada', async () => {
    const [before, logs] = [reports.length, consoleErr.length];
    await raise('Promise.reject(new DOMException("cancelado", "AbortError"));');
    await page.waitForTimeout(800);
    check('pedido cancelado de propósito não vira aviso nem relato', reports.length === before && consoleErr.length === logs);
  });

  await step('sem internet', async () => {
    await page.evaluate(() => document.querySelectorAll('.toasts .toast').forEach((t) => t.remove()));
    await raise('window.__semRede = function(){ setTimeout(function(){ throw new Error("falha sem rede"); }, 0); };'); // carregado antes de desligar a rede
    await ctx.setOffline(true);
    try {
      await page.evaluate(() => window.__semRede());
      const shown = await until(async () => (await toasts()).includes('Sem conexão com a internet. Confira a rede e tente de novo.'));
      check('sem internet: o aviso diz que é a conexão', shown, JSON.stringify(await toasts()));
    } finally { await ctx.setOffline(false); }
  });

  await step('falha ao abrir o app', async () => {
    await page.route('**/api/bootstrap', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Erro interno: SELECT * FROM users falhou em pool.query' }) }));
    await page.reload();
    await page.waitForSelector('.boot button:has-text("Tentar de novo")', { timeout: 10000 });
    const txt = await page.locator('.boot').innerText();
    check('falha ao abrir o app: tela com explicação e "Tentar de novo" (não trava em "Carregando…")', /Não foi possível abrir o Papo agora\./.test(txt));
    check('a tela de falha não mostra detalhes internos', !/SELECT|pool|500|Erro interno/.test(txt), JSON.stringify(txt));
    await page.unroute('**/api/bootstrap');
    await page.click('.boot button:has-text("Tentar de novo")');
    await page.waitForSelector('[data-testid="server-menu"]', { timeout: 10000 });
    check('"Tentar de novo" abre o app quando o servidor volta', true);

    await page.route('**/api/bootstrap', (route) => route.abort('connectionrefused'));
    await page.reload();
    await page.waitForSelector('.boot button:has-text("Tentar de novo")', { timeout: 10000 });
    check('sem conexão ao abrir: a tela diz que não conseguiu conectar', /Não foi possível conectar ao servidor\./.test(await page.locator('.boot').innerText()));
    await page.unroute('**/api/bootstrap');
  });
} catch (e) {
  check('roteiro de erros sem falha inesperada', false, String(e.message).split('\n')[0].slice(0, 240));
} finally {
  await browser.close();
}
process.exit(ok() ? 0 : 1);
