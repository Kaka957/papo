// Etapa 5 — servidores, canais e conversas em navegador real (Chrome), com quatro contas: o dono, Bia (moderadora),
// Caio (membro liberado no canal privado) e Duda (membro SEM acesso ao canal privado). Cobre:
//  - cadeado do canal privado: aparece para quem vê o canal; quem não foi liberado nem recebe o canal;
//  - menus do canal, da categoria e da mensagem só com as ações que cada conta pode usar (membro × moderação × dono),
//    sem "mover para cima" no primeiro nem "mover para baixo" no último;
//  - fluxos reais pela interface: criar e renomear categoria, mover canal para outra categoria, excluir canal e
//    categoria (com confirmação), e o servidor continuando a recusar quem não pode (a interface não é a barreira);
//  - categoria recolhida mostra o total de menções; "Marcar como lida" limpa;
//  - mensagens: teclado (↑ ↓ Enter Esc), responder sem notificar, menção, fixar (selo "fixada"), emoji grande,
//    resposta como botão que leva à mensagem original;
//  - campo de mensagem: moldura única com limite ≥ 3:1 nos três temas e anel azul no foco; sem permissão, cadeado
//    e nenhum botão ativo;
//  - imagem em tela cheia: fechar pelo botão e pelo Esc, foco volta para a imagem;
//  - cabeçalho da conversa direta (nome + status) e boas-vindas com "Ver perfil";
//  - abas de Amigos no cabeçalho, navegáveis pelas setas;
//  - celular (toque de verdade, 390 e 360): menu vira folha no pé da tela, dentro da tela, itens ≥ 44 px, reações
//    rápidas; campo de mensagem à vista; nenhum erro de JavaScript.
//   npm run test:e2e -- conversas.e2e.mjs
import { launch, reporter, BASE } from './browser.mjs';
import { PNG_1X1 } from '../helpers.js';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch({ fakeMedia: true });
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const jsErrors = [];
const MODAL = '.modal-backdrop:not(.out) .modal';
const THEMES = [['escuro', ''], ['meia-noite', 'darker'], ['claro', 'light']];

// Contraste (WCAG) de uma cor sobre o fundo opaco atrás de um elemento.
const TOOLS = () => {
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map(parseFloat); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255 }; };
  const over = (c, bg) => ({ r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) });
  window.__ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  window.__frame = () => {
    const f = document.querySelector('[data-testid="composer-frame"]');
    if (!f) return null;
    const cs = getComputedStyle(f);
    const behind = bgOf(f.parentElement);
    return { width: parseFloat(cs.borderTopWidth), ratio: window.__ratio(over(parse(cs.borderTopColor), behind), behind), shadow: cs.boxShadow, border: cs.borderTopColor };
  };
};

async function person(username, viewport = { width: 1366, height: 860 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  await ctx.addInitScript(TOOLS);
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const api = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    const txt = await x.text();
    let body = null; try { body = txt ? JSON.parse(txt) : null; } catch { body = txt; }
    return { status: x.status(), body };
  };
  return { ctx, api, me: me.user, username };
}
function watch(page, label) {
  page.on('pageerror', (e) => jsErrors.push(`[${label}] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|Permissions-Policy|favicon/.test(t)) return; // respostas 4xx esperadas nos testes negativos
    jsErrors.push(`[${label}] console: ${t}`);
  });
  return page;
}
async function openApp(p, path, label) {
  const page = watch(await p.ctx.newPage(), label);
  await page.goto(BASE + path);
  await page.waitForSelector('[data-testid="server-menu"], [data-testid="nav-friends"]');
  return page;
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}
const menuItems = (pg) => pg.$$eval('.menu-pop .menu-item', (els) => els.map((e) => e.querySelector('.menu-label')?.textContent || e.textContent));
async function closeMenu(pg) {
  await pg.keyboard.press('Escape');
  await pg.waitForSelector('.menu-pop', { state: 'detached', timeout: 3000 }).catch(() => {});
}
async function rightClick(pg, sel) {
  await pg.click(sel, { button: 'right' });
  await pg.waitForSelector('.menu-pop .menu-item', { timeout: 4000 });
}
const serverView = async (p, sid) => (await p.api('GET', `/api/servers/${sid}`)).body.server;
const setTheme = (pg, attr) => pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);

try {
  const dono = await person('dono_' + sfx);
  const bia = await person('bia_' + sfx);
  const caio = await person('caio_' + sfx);
  const duda = await person('duda_' + sfx);
  const { server } = (await dono.api('POST', '/api/servers', { name: 'Conversas ' + sfx })).body;
  const { invite } = (await dono.api('POST', `/api/servers/${server.id}/invites`, {})).body;
  for (const p of [bia, caio, duda]) await p.api('POST', `/api/invites/${invite.code}`, {});
  await dono.api('PATCH', `/api/servers/${server.id}/members/${bia.me.id}`, { role: 'mod' });
  const geral = server.channels.find((c) => c.type === 'text');
  const [catTexto] = [...server.categories].sort((a, b) => a.position - b.position);
  // Canal privado: fechado para os membros, liberado só para o Caio.
  const cofre = (await dono.api('POST', `/api/servers/${server.id}/channels`, {
    name: 'cofre', type: 'text', categoryId: catTexto.id,
    permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(caio.me.id), allow: 1, deny: 0 }],
  })).body.channel;
  // Canal só de leitura para membros.
  const avisos = (await dono.api('POST', `/api/servers/${server.id}/channels`, {
    name: 'avisos', type: 'text', categoryId: catTexto.id, permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 2 }],
  })).body.channel;
  const m1 = (await dono.api('POST', `/api/channels/${geral.id}/messages`, { content: 'Bom dia! Reunião às 10h.' })).body.message;
  await caio.api('POST', `/api/channels/${geral.id}/messages`, { content: 'Estarei lá.' });

  const pd = await openApp(dono, `/app/${server.id}/${geral.id}`, 'dono');
  const pc = await openApp(caio, `/app/${server.id}/${geral.id}`, 'caio');
  const pu = await openApp(duda, `/app/${server.id}/${geral.id}`, 'duda');

  // ---------------------------------------------------------------- 1) cadeado do canal privado
  await step('cadeado do canal privado', async () => {
    await pd.waitForSelector(`[data-testid="channel-${cofre.id}"]`);
    const lockDono = await pd.locator(`[data-testid="channel-${cofre.id}"] [data-testid="channel-lock"]`).count();
    const lockGeral = await pd.locator(`[data-testid="channel-${geral.id}"] [data-testid="channel-lock"]`).count();
    await pc.waitForSelector(`[data-testid="channel-${cofre.id}"]`);
    const lockCaio = await pc.locator(`[data-testid="channel-${cofre.id}"] [data-testid="channel-lock"]`).count();
    const label = await pc.getAttribute(`[data-testid="channel-${cofre.id}"]`, 'aria-label');
    check('canal privado com cadeado para o dono e para quem foi liberado (e o leitor de tela ouve "privado")', lockDono === 1 && lockCaio === 1 && /privado/.test(label), `${lockDono}/${lockCaio} "${label}"`);
    check('canal aberto (geral) sem cadeado', lockGeral === 0);
    check('quem não foi liberado (Duda) nem recebe o canal privado', await pu.locator(`[data-testid="channel-${cofre.id}"]`).count() === 0);
    const viaApi = (await serverView(duda, server.id)).channels.some((c) => c.id === cofre.id);
    check('e o servidor também não manda o canal para ela', !viaApi);
    await pc.click(`[data-testid="channel-${cofre.id}"]`);
    await pc.waitForSelector('[data-testid="welcome"]');
    check('boas-vindas do canal privado dizem que é privado', (await pc.textContent('[data-testid="welcome"]')).includes('canal privado'));
  });

  // ---------------------------------------------------------------- 2) menus só com o que cada conta pode fazer
  await step('menus por permissão', async () => {
    await rightClick(pc, `[data-testid="channel-${geral.id}"]`);
    let items = await menuItems(pc);
    check('menu do canal (membro): sem editar, mover ou excluir; com copiar ID', !items.some((t) => /Editar|Mover|Excluir/.test(t)) && items.includes('Copiar ID do canal'), items.join(', '));
    await closeMenu(pc);
    await rightClick(pc, `.cat-head[data-cat="${catTexto.id}"]`);
    items = await menuItems(pc);
    check('menu da categoria (membro): recolher, sem criar/editar/mover/excluir', items.includes('Recolher categoria') && !items.some((t) => /Criar|Editar|Mover|Excluir/.test(t)), items.join(', '));
    await closeMenu(pc);

    const pb = await openApp(bia, `/app/${server.id}/${geral.id}`, 'bia');
    await rightClick(pb, `[data-testid="channel-${geral.id}"]`);
    items = await menuItems(pb);
    check('menu do canal (moderadora, gerencia canais): editar, mover e excluir', ['Editar canal', 'Excluir canal'].every((t) => items.includes(t)) && items.some((t) => t.startsWith('Mover')), items.join(', '));
    await closeMenu(pb);
    await pb.close();

    const sv = await serverView(dono, server.id);
    const inCat = sv.channels.filter((c) => c.categoryId === catTexto.id).sort((a, b) => a.position - b.position);
    await rightClick(pd, `[data-testid="channel-${inCat[0].id}"]`);
    const first = await menuItems(pd);
    await closeMenu(pd);
    await rightClick(pd, `[data-testid="channel-${inCat.at(-1).id}"]`);
    const last = await menuItems(pd);
    await closeMenu(pd);
    check('primeiro canal da categoria sem "Mover para cima"; último sem "Mover para baixo"', !first.includes('Mover para cima') && first.includes('Mover para baixo') && !last.includes('Mover para baixo') && last.includes('Mover para cima'), `${first.join(',')} | ${last.join(',')}`);
    await rightClick(pd, `.cat-head[data-cat="${catTexto.id}"]`);
    items = await menuItems(pd);
    check('primeira categoria (dono) sem "Mover para cima"; com criar, editar, mover para baixo e excluir', !items.includes('Mover para cima') && ['Criar canal', 'Editar categoria', 'Mover para baixo', 'Excluir categoria'].every((t) => items.includes(t)), items.join(', '));
    const icons = await pd.$$eval('.menu-pop .menu-item', (els) => els.filter((e) => !e.querySelector('.icon')).map((e) => e.textContent));
    check('itens do menu da categoria com ícone (menos recolher/expandir)', icons.length === 1 && /Recolher/.test(icons[0]), icons.join(', '));
    await closeMenu(pd);
  });

  // ---------------------------------------------------------------- 3) fluxos reais: criar, renomear, mover e excluir
  let arquivo = null;
  await step('categoria: criar e renomear pela interface', async () => {
    await pd.click('[data-testid="server-menu"]');
    await pd.click('.server-menu .menu-item:has-text("Criar categoria")');
    await pd.waitForSelector(`${MODAL} input`);
    await pd.fill(`${MODAL} input`, 'Arquivo');
    await pd.click(`${MODAL} .modal-foot button:has-text("Criar categoria")`);
    await pd.waitForFunction(() => [...document.querySelectorAll('.cat-head .cat-name')].some((e) => e.textContent === 'Arquivo'), null, { timeout: 6000 });
    arquivo = (await serverView(dono, server.id)).categories.find((c) => c.name === 'Arquivo');
    check('categoria criada pela interface (no servidor e na barra)', !!arquivo);
    await rightClick(pd, `.cat-head[data-cat="${arquivo.id}"]`);
    await pd.click('.menu-pop .menu-item:has-text("Editar categoria")');
    await pd.waitForSelector(`${MODAL} input`);
    await pd.fill(`${MODAL} input`, 'Arquivo morto');
    await pd.click(`${MODAL} .modal-foot button:has-text("Salvar")`);
    await pd.waitForFunction(() => [...document.querySelectorAll('.cat-head .cat-name')].some((e) => e.textContent === 'Arquivo morto'), null, { timeout: 6000 });
    check('categoria renomeada pelo menu', (await serverView(dono, server.id)).categories.some((c) => c.id === arquivo.id && c.name === 'Arquivo morto'));
  });

  await step('canal: mover para outra categoria e excluir pelo menu', async () => {
    const tmp = (await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'rascunho', type: 'text', categoryId: catTexto.id })).body.channel;
    await pd.waitForSelector(`[data-testid="channel-${tmp.id}"]`);
    await rightClick(pd, `[data-testid="channel-${tmp.id}"]`);
    await pd.click('.menu-pop .menu-item:has-text("Mover para categoria")');
    await pd.waitForSelector(`${MODAL} [data-testid="move-to-${arquivo.id}"]`);
    const opts = await pd.$$eval(`${MODAL} .move-option`, (els) => els.map((e) => e.dataset.testid));
    check('"Mover para categoria…" lista as outras categorias e "Sem categoria" (não a atual)', opts.includes('move-to-none') && opts.includes(`move-to-${arquivo.id}`) && !opts.includes(`move-to-${catTexto.id}`), opts.join(', '));
    await pd.click(`${MODAL} [data-testid="move-to-${arquivo.id}"]`);
    await pd.waitForFunction(async ([sid, cid, aid]) => {
      const r = await fetch(`/api/servers/${sid}`, { headers: { 'X-Papo': '1' } });
      const { server: s } = await r.json();
      return s.channels.find((c) => c.id === cid)?.categoryId === aid;
    }, [server.id, tmp.id, arquivo.id], { timeout: 8000 });
    check('canal foi para a categoria escolhida (no servidor)', true);
    const under = await pd.evaluate(([cid, aid]) => {
      const nodes = [...document.querySelectorAll('.sb-scroll > *')];
      const head = nodes.findIndex((n) => n.dataset?.cat === String(aid));
      const row = nodes.findIndex((n) => n.dataset?.channel === String(cid));
      return head >= 0 && row > head;
    }, [tmp.id, arquivo.id]);
    check('e aparece embaixo dela na barra', under);
    await pc.waitForSelector(`[data-testid="channel-${tmp.id}"]`);

    // Membro não consegue excluir pelo servidor, mesmo chamando a rota direto.
    const deny = await caio.api('DELETE', `/api/channels/${tmp.id}`);
    const denyLayout = await caio.api('PUT', `/api/servers/${server.id}/layout`, { categories: [], channels: [] });
    check('o servidor recusa excluir canal e reordenar para quem não gerencia (403)', deny.status === 403 && denyLayout.status === 403, `${deny.status}/${denyLayout.status}`);

    await rightClick(pd, `[data-testid="channel-${tmp.id}"]`);
    await pd.click('.menu-pop .menu-item:has-text("Excluir canal")');
    await pd.waitForSelector(`${MODAL} .modal-foot button:has-text("Excluir canal")`);
    await pd.click(`${MODAL} .modal-foot button:has-text("Excluir canal")`);
    await pd.waitForSelector(`[data-testid="channel-${tmp.id}"]`, { state: 'detached', timeout: 6000 });
    await pc.waitForSelector(`[data-testid="channel-${tmp.id}"]`, { state: 'detached', timeout: 6000 });
    check('excluir canal pelo menu (com confirmação): some para o dono e, na hora, para o Caio', !(await serverView(dono, server.id)).channels.some((c) => c.id === tmp.id));

    await rightClick(pd, `.cat-head[data-cat="${arquivo.id}"]`);
    await pd.click('.menu-pop .menu-item:has-text("Excluir categoria")');
    await pd.waitForSelector(`${MODAL} .modal-foot button:has-text("Excluir categoria")`);
    await pd.click(`${MODAL} .modal-foot button:has-text("Excluir categoria")`);
    await pd.waitForSelector(`.cat-head[data-cat="${arquivo.id}"]`, { state: 'detached', timeout: 6000 });
    check('excluir categoria pelo menu (com confirmação)', !(await serverView(dono, server.id)).categories.some((c) => c.id === arquivo.id));
  });

  // ---------------------------------------------------------------- 4) categoria recolhida não esconde menção
  await step('categoria recolhida com menção', async () => {
    // Caio está no #cofre (mesma categoria do #geral); recolhe a categoria e recebe uma menção no #geral.
    await pc.click(`.cat-head[data-cat="${catTexto.id}"] .cat-toggle`);
    await pc.waitForSelector(`.cat-head[data-cat="${catTexto.id}"].collapsed`);
    check('recolhida: o canal aberto continua à vista e os outros somem', await pc.locator(`[data-testid="channel-${cofre.id}"]`).count() === 1 && await pc.locator(`[data-testid="channel-${geral.id}"]`).count() === 0);
    await dono.api('POST', `/api/channels/${geral.id}/messages`, { content: `<@${caio.me.id}> pode revisar a pauta?` });
    await pc.waitForSelector(`.cat-head[data-cat="${catTexto.id}"].unread .badge`, { timeout: 6000 });
    const badge = await pc.textContent(`.cat-head[data-cat="${catTexto.id}"] .badge`);
    const label = await pc.getAttribute(`.cat-head[data-cat="${catTexto.id}"] .cat-toggle`, 'aria-label');
    check('categoria recolhida mostra o total de menções (e o leitor de tela ouve)', badge === '1' && /1 menç/.test(label), `${badge} "${label}"`);
    await rightClick(pc, `.cat-head[data-cat="${catTexto.id}"]`);
    await pc.click('.menu-pop .menu-item:has-text("Marcar como lida")');
    await pc.waitForSelector(`.cat-head[data-cat="${catTexto.id}"] .badge`, { state: 'detached', timeout: 5000 });
    check('"Marcar como lida" no menu da categoria limpa o aviso', true);
    await pc.click(`.cat-head[data-cat="${catTexto.id}"] .cat-toggle`);
    await pc.waitForSelector(`[data-testid="channel-${geral.id}"]`);
  });

  // ---------------------------------------------------------------- 5) mensagens pelo teclado, resposta, menção e fixar
  await step('mensagens: teclado, responder sem notificar', async () => {
    await pc.click(`[data-testid="channel-${geral.id}"]`);
    await pc.waitForSelector('[data-testid="msg"]:has-text("pode revisar a pauta")');
    check('menção ao Caio destacada na conversa dele', await pc.locator('[data-testid="msg"].mentioned:has-text("pode revisar a pauta")').count() === 1);
    await pc.focus('[data-testid="messages"]');
    await pc.keyboard.press('End');
    let focused = await pc.evaluate(() => document.activeElement?.matches('.msg') && document.activeElement.textContent);
    check('na lista de mensagens, End leva à última mensagem', typeof focused === 'string' && focused.includes('pode revisar a pauta'), String(focused).slice(0, 80));
    const actionsShown = await pc.evaluate(() => getComputedStyle(document.activeElement.querySelector('.msg-actions')).visibility === 'visible');
    check('mensagem em foco mostra a barra de ações (alcançável pelo Tab)', actionsShown);
    await pc.keyboard.press('ArrowUp');
    focused = await pc.evaluate(() => document.activeElement?.textContent || '');
    check('↑ volta uma mensagem', focused.includes('Estarei lá') || focused.includes('Bom dia'), focused.slice(0, 60));
    await pc.keyboard.press('ArrowDown');
    await pc.keyboard.press('Enter');
    await pc.waitForSelector('.menu-pop .menu-item', { timeout: 3000 });
    const items = await menuItems(pc);
    const firstFocus = await pc.evaluate(() => document.activeElement?.textContent);
    check('Enter abre as ações da mensagem, com "Responder" primeiro e em foco', items[0] === 'Responder' && /Responder/.test(firstFocus), items.join(', '));
    check('menu da mensagem de outra pessoa (membro): sem editar, fixar ou apagar; com denunciar', !items.some((t) => /Editar|Fixar|Apagar/.test(t)) && items.includes('Denunciar mensagem'), items.join(', '));
    await pc.keyboard.press('Enter');
    await pc.waitForSelector('.reply-bar:not(.hidden) [data-testid="reply-mention"]');
    const pressed = await pc.getAttribute('[data-testid="reply-mention"]', 'aria-pressed');
    await pc.click('[data-testid="reply-mention"]');
    const pressed2 = await pc.getAttribute('[data-testid="reply-mention"]', 'aria-pressed');
    check('"Notificar" da resposta é um botão liga/desliga (aria-pressed true → false)', pressed === 'true' && pressed2 === 'false', `${pressed} → ${pressed2}`);
    const inFrame = await pc.evaluate(() => !!document.querySelector('[data-testid="composer-frame"] .reply-bar:not(.hidden)'));
    check('a barra de resposta fica dentro da moldura do campo', inFrame);
    await pc.fill('[data-testid="composer"]', 'Revisei, está ótima.');
    await pc.keyboard.press('Enter');
    await pd.waitForSelector('[data-testid="msg"]:has-text("Revisei, está ótima.") .msg-reply', { timeout: 6000 });
    const last = (await dono.api('GET', `/api/channels/${geral.id}/messages?limit=5`)).body.messages.at(-1);
    check('resposta enviada sem notificar o autor (o dono não está nas menções)', last.replyTo?.id && !last.mentions.includes(dono.me.id), JSON.stringify({ r: last.replyTo?.id, m: last.mentions }));
    const tag = await pd.evaluate(() => [...document.querySelectorAll('[data-testid="msg"]')].at(-1).querySelector('.msg-reply').tagName);
    check('a referência da resposta é um botão (teclado e leitor de tela)', tag === 'BUTTON', tag);
    await pc.keyboard.press('Escape');
  });

  await step('fixar, emoji grande e menus de quem modera', async () => {
    await rightClick(pd, `[data-testid="msg"][data-id="${m1.id}"] .msg-content`);
    let items = await menuItems(pd);
    check('menu da própria mensagem (dono): editar, fixar e apagar; sem denunciar', ['Editar mensagem', 'Fixar mensagem', 'Apagar mensagem'].every((t) => items.includes(t)) && !items.includes('Denunciar mensagem'), items.join(', '));
    await pd.click('.menu-pop .menu-item:has-text("Fixar mensagem")');
    await pc.waitForSelector(`[data-testid="msg"][data-id="${m1.id}"] [data-testid="msg-pinned"]`, { timeout: 6000 });
    check('mensagem fixada ganha o selo "fixada" (na hora, também para o Caio)', true);
    const own = (await caio.api('GET', `/api/channels/${geral.id}/messages?limit=10`)).body.messages.find((m) => m.content === 'Estarei lá.');
    await rightClick(pc, `[data-testid="msg"][data-id="${own.id}"] .msg-content`);
    items = await menuItems(pc);
    check('menu da própria mensagem (membro): editar e apagar, sem fixar nem denunciar', items.includes('Editar mensagem') && items.includes('Apagar mensagem') && !items.some((t) => /Fixar|Denunciar/.test(t)), items.join(', '));
    await closeMenu(pc);
    await dono.api('POST', `/api/channels/${geral.id}/messages`, { content: '🎉' });
    await pc.waitForSelector('[data-testid="msg"] .msg-content.jumbo');
    const size = await pc.evaluate(() => parseFloat(getComputedStyle([...document.querySelectorAll('.msg-content.jumbo')].at(-1)).fontSize));
    check('mensagem só com emoji aparece grande (≥ 40 px)', size >= 40, String(size));
    await pc.click('[data-testid="msg"]:has-text("Revisei") .msg-reply');
    await pc.waitForSelector('[data-testid="msg"].flash', { timeout: 3000 });
    check('clicar na referência da resposta leva à mensagem original (destaque)', true);
  });

  // ---------------------------------------------------------------- 6) campo de mensagem: moldura e foco nos três temas
  await step('campo de mensagem nos três temas', async () => {
    const out = [];
    for (const [tn, attr] of THEMES) {
      await setTheme(pd, attr);
      await pd.evaluate(() => document.activeElement?.blur());
      await pd.mouse.move(5, 5);
      await pd.waitForTimeout(150);
      const rest = await pd.evaluate(() => window.__frame());
      await pd.focus('[data-testid="composer"]');
      await pd.waitForTimeout(200);
      const focus = await pd.evaluate(() => window.__frame());
      const accent = await pd.evaluate(() => { const p = document.createElement('i'); p.style.setProperty('color', 'var(--accent)'); document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
      out.push({ tn, rest: rest.ratio, w: rest.width, focusBorder: focus.border === accent, halo: focus.shadow !== 'none' });
    }
    await setTheme(pd, '');
    const bad = out.filter((r) => r.rest < 3 || r.w < 1 || !r.focusBorder || !r.halo);
    check('moldura do campo com limite ≥ 3:1 em repouso e borda azul + halo no foco (3 temas)', !bad.length, JSON.stringify(out));

    const pr = await openApp(caio, `/app/${server.id}/${avisos.id}`, 'caio-leitura');
    await pr.waitForSelector('.composer.readonly');
    const ro = await pr.evaluate(() => ({
      ta: document.querySelector('[data-testid="composer"]').disabled,
      placeholder: document.querySelector('[data-testid="composer"]').placeholder,
      lock: !!document.querySelector('[data-testid="composer-lock"]'),
      buttons: document.querySelectorAll('[data-testid="composer-frame"] button:not(:disabled)').length,
    }));
    check('sem permissão de enviar: cadeado, motivo no campo e nenhum botão ativo', ro.ta && ro.lock && ro.buttons === 0 && /não tem permissão/.test(ro.placeholder), JSON.stringify(ro));
    await pr.close();
  });

  // ---------------------------------------------------------------- 7) imagem em tela cheia
  await step('imagem em tela cheia', async () => {
    await pd.locator('.composer-wrap input[type=file]').setInputFiles([{ name: 'ponto.png', mimeType: 'image/png', buffer: PNG_1X1 }]);
    await pd.waitForSelector('[data-testid="att-chip"]:not(.uploading)', { timeout: 8000 });
    await pd.focus('[data-testid="composer"]');
    await pd.keyboard.press('Enter');
    await pd.waitForSelector('[data-testid="msg"] .att-image:not(.loading)', { timeout: 8000 });
    await pd.locator('[data-testid="msg"] .att-image').last().click();
    await pd.waitForSelector('[data-testid="lightbox"]');
    const lb = await pd.evaluate(() => ({ focus: document.activeElement?.dataset.testid, name: document.querySelector('.lightbox-name')?.textContent, modal: document.querySelector('[data-testid="lightbox"]').getAttribute('aria-modal') }));
    check('imagem abre em tela cheia com nome, foco no "Fechar" e aria-modal', lb.focus === 'lightbox-close' && lb.name === 'ponto.png' && lb.modal === 'true', JSON.stringify(lb));
    await pd.keyboard.press('Escape');
    await pd.waitForSelector('[data-testid="lightbox"]', { state: 'detached', timeout: 3000 });
    const back = await pd.evaluate(() => document.activeElement?.classList.contains('att-image'));
    check('Esc fecha e o foco volta para a imagem da conversa', back);
    await pd.locator('[data-testid="msg"] .att-image').last().click();
    await pd.click('[data-testid="lightbox-close"]');
    check('o botão "Fechar" também fecha', await pd.waitForSelector('[data-testid="lightbox"]', { state: 'detached', timeout: 3000 }).then(() => true, () => false));
  });

  // ---------------------------------------------------------------- 8) conversa direta: cabeçalho e boas-vindas
  await step('conversa direta', async () => {
    const dm = (await dono.api('POST', '/api/dms', { userId: caio.me.id })).body.dm;
    await pd.goto(`${BASE}/app/@me/${dm.id}`);
    await pd.waitForSelector('[data-testid="dm-head-name"]');
    const head = await pd.evaluate(() => ({ name: document.querySelector('[data-testid="dm-head-name"]').textContent, status: document.querySelector('[data-testid="dm-head-status"]').textContent }));
    check('cabeçalho da conversa direta: nome e status por extenso', head.name === caio.username && /Online|Ausente|Não perturbe|Offline/.test(head.status), JSON.stringify(head));
    await pd.waitForSelector('[data-testid="welcome"] button:has-text("Ver perfil")');
    await pd.click('[data-testid="welcome"] button:has-text("Ver perfil")');
    check('"Ver perfil" nas boas-vindas abre o cartão da pessoa', await pd.waitForSelector('.profile-card, [data-testid="profile-card"]', { timeout: 4000 }).then(() => true, () => false));
    await pd.keyboard.press('Escape');
  });

  // ---------------------------------------------------------------- 8b) Amigos: abas no cabeçalho, pelo teclado
  await step('abas de Amigos pelo teclado', async () => {
    await pd.goto(`${BASE}/app`);
    await pd.waitForSelector('.chat-header .friends-tabs [data-testid="tab-online"]');
    await pd.focus('[data-testid="tab-online"]');
    await pd.keyboard.press('ArrowRight');
    const next = await pd.evaluate(() => document.activeElement?.dataset.testid);
    await pd.keyboard.press('Enter');
    await pd.waitForSelector('[data-testid="tab-all"][aria-selected="true"]');
    const kept = await pd.evaluate(() => document.activeElement?.dataset.testid);
    const roving = await pd.$$eval('.friends-tabs [role="tab"]', (els) => els.filter((e) => e.tabIndex === 0).map((e) => e.dataset.testid));
    check('abas de Amigos no cabeçalho: → vai para a próxima, Enter abre e o foco fica na aba (só a aberta entra no Tab)', next === 'tab-all' && kept === 'tab-all' && roving.join() === 'tab-all', JSON.stringify({ next, kept, roving }));
  });

  // ---------------------------------------------------------------- 9) celular (toque de verdade): 390 e 360
  for (const [w, hgt] of [[390, 844], [360, 780]]) {
    await step(`celular ${w}px`, async () => {
      const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, locale: 'pt-BR', hasTouch: true, isMobile: true });
      await ctx.addCookies(await caio.ctx.cookies());
      const m = watch(await ctx.newPage(), `celular-${w}`);
      await m.goto(`${BASE}/app/${server.id}/${geral.id}`);
      await m.waitForSelector('[data-testid="msg"]');
      await m.waitForTimeout(400);
      const comp = await m.evaluate(() => { const r = document.querySelector('[data-testid="composer-frame"]').getBoundingClientRect(); return { bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight }; });
      check(`${w}px: campo de mensagem inteiro na tela`, comp.bottom <= comp.vh && comp.left >= 0 && comp.right <= w, JSON.stringify(comp));
      const cdp = await ctx.newCDPSession(m);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const box = await m.locator('[data-testid="msg"]:has-text("Bom dia")').boundingBox();
      await touch('touchStart', box.x + 150, box.y + 20);
      await m.waitForTimeout(800);
      await touch('touchEnd');
      await m.waitForSelector('.popout.sheet .menu-item', { timeout: 4000 });
      await m.waitForTimeout(450);
      const sheet = await m.evaluate(() => {
        const s = document.querySelector('.popout.sheet').getBoundingClientRect();
        const items = [...document.querySelectorAll('.popout.sheet .menu-item')].map((b) => b.getBoundingClientRect().height);
        return {
          inside: s.left >= 0 && s.right <= innerWidth + 0.5 && s.bottom <= innerHeight + 0.5 && s.top >= 0, bottom: Math.round(innerHeight - s.bottom),
          minItem: Math.min(...items), reactions: document.querySelectorAll('.popout.sheet [data-testid="sheet-react"]').length,
          title: document.querySelector('.popout.sheet .sheet-title')?.textContent, scrim: !!document.querySelector('.sheet-scrim'),
        };
      });
      check(`${w}px: toque longo na mensagem abre a folha no pé da tela, inteira na tela, com título e camada escura`, sheet.inside && sheet.bottom <= 1 && sheet.scrim && /Mensagem de/.test(sheet.title || ''), JSON.stringify(sheet));
      check(`${w}px: itens da folha com altura de toque (≥ 44 px) e reações rápidas no topo`, sheet.minItem >= 44 && sheet.reactions >= 1, JSON.stringify(sheet));
      await m.locator('.popout.sheet [data-testid="sheet-react"]').first().tap();
      await m.waitForSelector('[data-testid="msg"]:has-text("Bom dia") .reaction.me', { timeout: 5000 });
      check(`${w}px: reação rápida da folha reage à mensagem e fecha a folha`, await m.locator('.popout.sheet').count() === 0);
      await m.tap('.mobile-nav-btn');
      await m.waitForTimeout(450);
      const cb = await m.locator(`[data-testid="channel-${geral.id}"]`).boundingBox();
      await touch('touchStart', cb.x + 60, cb.y + cb.height / 2);
      await m.waitForTimeout(800);
      await touch('touchEnd');
      await m.waitForSelector('.popout.sheet .menu-item', { timeout: 4000 });
      const ch = await m.evaluate(() => ({ title: document.querySelector('.popout.sheet .sheet-title')?.textContent, items: [...document.querySelectorAll('.popout.sheet .menu-item')].map((b) => b.textContent) }));
      check(`${w}px: toque longo no canal abre a folha do canal (só ações permitidas ao membro)`, ch.title === '#' + geral.name && !ch.items.some((t) => /Editar|Excluir|Mover/.test(t)), JSON.stringify(ch));
      await m.tap('.sheet-scrim', { position: { x: 20, y: 40 } });
      check(`${w}px: tocar fora fecha a folha`, await m.waitForSelector('.popout.sheet', { state: 'detached', timeout: 3000 }).then(() => true, () => false));
      await ctx.close();
    });
  }

  check('nenhum erro de JavaScript nas contas', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
