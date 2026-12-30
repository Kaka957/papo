// Molduras de perfil e painel do perfil (canto inferior esquerdo) em navegador real:
//  - painel: abre e fecha com animação, Status/Áudio/atalhos funcionam, balão de status sobre o avatar, cabe na tela
//    (computador e celular);
//  - Molduras na edição de perfil: as 8 aparecem e todas têm prévia; conta gratuita equipa as gratuitas, as do Plus
//    abrem a apresentação do Plus e o servidor recusa (403) mesmo pela API;
//  - outra pessoa vê a moldura na hora (lista de membros), a escolha continua depois de sair e entrar;
//  - conta Plus equipa e remove; quando o Plus é retirado a moldura exclusiva some para todos e volta ao renovar;
//  - desempenho: quadros por segundo e tarefas longas com muitos avatares animados.
//   npm run test:e2e -- frames.e2e.mjs   (SHOTS=pasta salva capturas)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const errors = [];
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(350); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
const FREE = ['aurora', 'orbita', 'sakura'];
const PLUS = ['nebulosa', 'fenix', 'cristal', 'neon', 'realeza'];

async function person(username, displayName, viewport = { width: 1366, height: 820 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const raw = (method, url, data) => ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
  const call = async (method, url, data) => {
    const x = await raw(method, url, data);
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  const page = await ctx.newPage();
  watch(page, username);
  return { ctx, raw, call, me: me.user, page, username };
}
function watch(page, who) {
  page.on('pageerror', (e) => errors.push(`[${who}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) errors.push(`[${who}] ${m.text()}`); });
}
const openProfileTab = async (pg) => {
  await pg.locator('.me-tools .icon-btn').last().click();
  await pg.waitForSelector('.settings-overlay');
  await pg.click('.settings-tab[data-tab="perfil"]');
  await pg.waitForSelector('[data-testid="frames-section"]');
};
const closeSettings = async (pg) => { await pg.keyboard.press('Escape'); await pg.waitForSelector('.settings-overlay', { state: 'detached' }); };
const save = async (pg) => {
  await pg.click('[data-testid="save-profile"]');
  await pg.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
};
/** Moldura que a pessoa `id` mostra na lista de membros de quem está olhando (ou null). */
const memberFrame = (pg, id) => pg.evaluate((uid) => {
  const f = document.querySelector(`[data-testid="member-${uid}"] .avatar > .pf`);
  return f ? [...f.classList].find((c) => c.startsWith('pf-')).slice(3) : null;
}, id);
const waitMemberFrame = (pg, id, want, timeout = 8000) => pg.waitForFunction(([uid, w]) => {
  const f = document.querySelector(`[data-testid="member-${uid}"] .avatar > .pf`);
  return w ? !!f?.classList.contains('pf-' + w) : !f && !!document.querySelector(`[data-testid="member-${uid}"]`);
}, [id, want], { timeout }).then(() => true, () => false);
/** A caixa cabe inteira na janela? */
const inViewport = (pg, sel) => pg.evaluate((s) => {
  const el = document.querySelector(s); if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && r.width > 0;
}, sel);

try {
  const ana = await person('mol_ana_' + sfx, 'Ana Molduras');
  const bia = await person('mol_bia_' + sfx, 'Bia Molduras');
  const caio = await person('mol_caio_' + sfx, 'Caio Plus');
  const adm = await person('mol_adm_' + sfx, 'Admin Molduras');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Molduras ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  await caio.call('POST', `/api/invites/${invite.code}`, {});
  const cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../../scripts/admin.js', import.meta.url)), 'tornar-admin', adm.username], { encoding: 'utf8', env: process.env });
  if (cli.status !== 0) throw new Error('tornar-admin falhou: ' + cli.stdout + cli.stderr);

  const a = ana.page;
  const b = bia.page;
  await a.goto(`${BASE}/app/${server.id}/${text.id}`);
  await b.goto(`${BASE}/app/${server.id}/${text.id}`);
  await a.waitForSelector('[data-testid="me-button"]');
  await b.waitForSelector(`[data-testid="member-${ana.me.id}"]`);

  // ================================================================ painel do perfil
  await ana.call('PATCH', '/api/me', { customStatus: 'Estudando para a prova' });
  await a.waitForFunction(() => window.__papo.S.me.customStatus === 'Estudando para a prova');
  await a.click('[data-testid="me-button"]');
  await a.waitForSelector('[data-testid="user-panel"]');
  const anim = await a.evaluate(() => getComputedStyle(document.querySelector('.up-pop')).animationName);
  await a.waitForTimeout(350);
  await shot(a, 'painel-perfil');
  const panel = await a.innerText('[data-testid="user-panel"]');
  check('painel: abre com animação', anim && anim !== 'none', anim);
  check('painel: nome, @usuário e ID da conta', panel.includes('Ana Molduras') && panel.includes('@' + ana.username) && panel.includes(String(ana.me.id)));
  check('painel: seções Status e Áudio, editar perfil e configurações',
    (await a.locator('[data-testid="user-panel"] [data-testid^="presence-"]').count()) === 4
    && (await a.locator('[data-testid="up-mic"], [data-testid="up-deafen"], [data-testid="up-devices"], [data-testid="up-edit-profile"], [data-testid="up-settings"], [data-testid="set-activity"], [data-testid="set-custom-status"]').count()) === 7);
  check('painel: cabe na janela (1366×820)', await inViewport(a, '.up-pop'));
  // etiqueta de status (Etapa 12): ao lado do avatar, junto do nome, sem cobrir a foto
  const bub = await a.evaluate(() => {
    const p = document.querySelector('[data-testid="user-panel"]');
    const s = p.querySelector('[data-testid="status-bubble"]'); const img = p.querySelector('.up-avatar');
    if (!s || !img) return null;
    const r1 = s.getBoundingClientRect(); const r2 = img.getBoundingClientRect();
    // círculo da foto: centro e raio; o balão (corpo) não pode ter nenhum canto dentro dele
    const cx = r2.left + r2.width / 2; const cy = r2.top + r2.height / 2; const rad = r2.width / 2;
    const body = s.querySelector('.sb-body').getBoundingClientRect();
    const corners = [[body.left, body.top], [body.right, body.top], [body.left, body.bottom], [body.right, body.bottom]];
    const overPhoto = corners.some(([x, y]) => Math.hypot(x - cx, y - cy) < rad - 1) || (body.left < cx && body.right > cx && body.bottom > cy - rad + 1 && body.top < cy + rad);
    const pr = p.getBoundingClientRect();
    return { text: s.innerText, overPhoto, right: body.left >= cx + rad, inside: body.top >= pr.top && body.right <= pr.right + 0.5, noTail: !s.querySelector('.sb-tail') };
  });
  check('etiqueta de status: mostra o status personalizado', bub?.text.includes('Estudando para a prova'), bub?.text);
  check('etiqueta de status: fica ao lado da foto (sem cobri-la), inteira no painel e sem o "rabinho" de balão', bub && !bub.overPhoto && bub.right && bub.inside && bub.noTail, JSON.stringify(bub));
  // mudar a presença pelo painel muda a cor do balão e chega para os outros
  await a.click('[data-testid="presence-dnd"]');
  const closedOnPick = await a.waitForSelector('[data-testid="user-panel"]', { state: 'detached', timeout: 2000 }).then(() => true, () => false);
  await a.click('[data-testid="me-button"]');
  await a.waitForFunction(() => document.querySelector('[data-testid="user-panel"] .status-bubble')?.classList.contains('st-dnd'));
  const seenDnd = await b.waitForFunction((id) => window.__papo.S.users.get(id)?.presence === 'dnd', ana.me.id, { timeout: 8000 }).then(() => true, () => false);
  check('painel: escolher "Não perturbe" fecha o painel, muda o balão e chega para os outros', closedOnPick && seenDnd);
  await a.click('[data-testid="presence-online"]');
  await a.waitForSelector('[data-testid="user-panel"]', { state: 'detached' });
  await a.click('[data-testid="me-button"]');
  await a.waitForSelector('[data-testid="up-mic"]');
  // microfone pelo painel = mesmo estado do botão da barra
  const micBar = () => a.evaluate(() => document.querySelector('.me-tools .icon-btn').classList.contains('red'));
  const mic0 = [await a.getAttribute('[data-testid="up-mic"]', 'aria-pressed'), await micBar()];
  await a.click('[data-testid="up-mic"]');
  await a.waitForTimeout(150);
  const mic1 = [await a.getAttribute('[data-testid="up-mic"]', 'aria-pressed'), await micBar()];
  check('painel: botão do microfone alterna (e a barra de baixo acompanha)', mic0[0] !== mic1[0] && mic0[1] !== mic1[1] && (mic1[0] === 'false') === mic1[1], JSON.stringify([mic0, mic1]));
  await a.click('[data-testid="up-mic"]');
  // fechar: animação de saída e some
  await a.evaluate(() => {
    window.__leaving = false;
    const pop = document.querySelector('.up-pop');
    new MutationObserver(() => { if (pop.classList.contains('leaving')) window.__leaving = true; }).observe(pop, { attributes: true });
  });
  await a.click('[data-testid="me-button"]');
  await a.waitForSelector('[data-testid="user-panel"]', { state: 'detached', timeout: 2000 });
  const leaving = await a.evaluate(() => window.__leaving);
  check('painel: fecha com animação de saída (e sai da página)', leaving === true, String(leaving));
  // atalho para editar o perfil
  await a.click('[data-testid="me-button"]');
  await a.click('[data-testid="up-edit-profile"]');
  await a.waitForSelector('[data-testid="frames-section"]');
  check('painel: "Editar perfil" abre a edição de perfil (com Molduras)', true);

  // ================================================================ molduras: conta gratuita
  const cards = await a.locator('[data-testid="frames-section"] .frame-card').count();
  const plusCards = await a.locator('[data-testid="frames-section"] .frame-card.plus').count();
  check('Molduras: 8 molduras + "Nenhuma"; 5 marcadas como Plus', cards === 9 && plusCards === 5, `${cards} cartões, ${plusCards} Plus`);
  let allPreview = true;
  for (const id of [...FREE, ...PLUS]) {
    await a.click(`[data-testid="frame-${id}"]`);
    const okp = await a.evaluate((f) => !!document.querySelector(`.profile-preview .avatar > .pf-${f}`)
      && document.querySelector('[data-testid="frame-detail"]').innerText.length > 10, id);
    if (!okp) { allPreview = false; console.log('  sem prévia:', id); }
    if (id === 'sakura' || id === 'realeza') { await a.locator('[data-testid="frame-detail"]').scrollIntoViewIfNeeded(); await shot(a, 'molduras-' + id); }
  }
  check('Molduras: todas as 8 têm prévia (conta gratuita também)', allPreview);
  check('Molduras: só experimentar não muda nada (sem barra de salvar)', await a.evaluate(() => document.querySelector('.save-bar').classList.contains('hidden')));

  // exclusiva sem Plus: apresentação do Plus
  await a.click('[data-testid="frame-neon"]');
  const equipCls = await a.getAttribute('[data-testid="frame-equip"]', 'class');
  check('exclusiva sem Plus: botão de equipar é o do Plus', /plus-cta/.test(equipCls), equipCls);
  await a.click('[data-testid="frame-equip"]');
  await a.waitForSelector('[data-testid="plus-showcase"]');
  const sc = await a.innerText('[data-testid="plus-showcase"]');
  const scFocus = await a.evaluate(() => !!document.querySelector('.ps-stage .pf-neon'));
  await a.click('[data-testid="ps-pick-fenix"]');
  const scSwitch = await a.evaluate(() => !!document.querySelector('.ps-stage .pf-fenix'));
  await shot(a, 'apresentacao-plus');
  check('apresentação do Plus: abre na moldura escolhida e troca entre as 5', scFocus && scSwitch && (await a.locator('[data-testid^="ps-pick-"]').count()) === 5);
  check('apresentação do Plus: sem pagamento inventado, com o ID da conta', sc.includes('ainda não está disponível') && sc.includes(String(ana.me.id)));
  await a.click('.plus-showcase-modal button:has-text("Agora não")');
  await a.waitForSelector('[data-testid="plus-showcase"]', { state: 'detached' });
  check('exclusiva sem Plus: nada foi equipado', await a.evaluate(() => document.querySelector('.save-bar').classList.contains('hidden')));
  const forced = await ana.raw('PATCH', '/api/me', { avatarFrame: 'neon' });
  check('exclusiva sem Plus: o servidor recusa mesmo pela API (403)', forced.status() === 403, String(forced.status()));

  // gratuita: equipa, salva, a Bia vê na hora
  await a.click('[data-testid="frame-sakura"]');
  await a.click('[data-testid="frame-equip"]');
  await save(a);
  check('gratuita: salva e aparece como "em uso"', await a.evaluate(() => document.querySelector('[data-testid="frame-sakura"]').classList.contains('equipped')));
  check('outra pessoa vê a moldura na lista de membros, sem recarregar', await waitMemberFrame(b, ana.me.id, 'sakura'));
  await closeSettings(a);
  await shot(b, 'bia-ve-ana-sakura');

  // persistência: sair e entrar de novo (outro navegador)
  // Desde a Etapa 11, "Sair" manda para o login as abas abertas com a mesma sessão. A aba `a` vai para /entrar, e a tela de
  // entrada sempre registra no console o 401 de "quem está logado?" e o 404 do instalador local: não são erros desta aba.
  a.removeAllListeners('console'); a.removeAllListeners('pageerror');
  await ana.call('POST', '/api/auth/logout');
  await a.waitForURL(/\/entrar/, { timeout: 10000 }).catch(() => {});
  check('sair pela outra aba: esta aba (mesma sessão) volta para o login na hora', /\/entrar/.test(a.url()), a.url().replace(BASE, ''));
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 820 }, locale: 'pt-BR' });
  const lg = await ctx2.request.post(BASE + '/api/auth/login', { headers: H, data: { username: ana.username, password: 'senha-forte-123' } });
  const a2 = await ctx2.newPage();
  watch(a2, 'ana-2');
  await a2.goto(`${BASE}/app/${server.id}/${text.id}`);
  await a2.waitForSelector('[data-testid="me-button"]');
  const after = await a2.evaluate(() => [window.__papo.S.me.avatarFrame, !!document.querySelector('[data-testid="me-button"] .pf-sakura, .user-panel .pf-sakura')]);
  check('persistência: depois de sair e entrar, a moldura continua (e aparece na barra)', lg.ok() && after[0] === 'sakura' && after[1], JSON.stringify(after));
  await b.reload();
  await b.waitForSelector(`[data-testid="member-${ana.me.id}"]`);
  check('persistência: a outra pessoa continua vendo depois de recarregar', (await memberFrame(b, ana.me.id)) === 'sakura');

  // ================================================================ molduras: conta Plus
  await adm.call('POST', `/api/admin/users/${caio.me.id}/plus`, { action: 'grant', days: 30, note: 'teste de molduras' });
  await caio.call('PATCH', '/api/me', { customStatus: 'Ouvindo lo-fi e programando o fim de semana inteiro' });
  const c = caio.page;
  await c.goto(`${BASE}/app/${server.id}/${text.id}`);
  await c.waitForSelector('[data-testid="me-button"]');
  await openProfileTab(c);
  let plusOk = true;
  for (const id of PLUS) {
    await c.click(`[data-testid="frame-${id}"]`);
    const cls = await c.getAttribute('[data-testid="frame-equip"]', 'class');
    if (/plus-cta/.test(cls)) plusOk = false;
  }
  check('conta Plus: as 5 exclusivas têm o botão "Equipar" normal', plusOk);
  await c.click('[data-testid="frame-realeza"]');
  await c.click('[data-testid="frame-equip"]');
  await save(c);
  check('conta Plus: equipa a Realeza e a Bia vê', await waitMemberFrame(b, caio.me.id, 'realeza'));
  await c.click('[data-testid="frame-realeza"]');
  await c.click('[data-testid="frame-remove"]');
  await save(c);
  check('conta Plus: remove e some para a Bia', await waitMemberFrame(b, caio.me.id, null));
  await c.click('[data-testid="frame-nebulosa"]');
  await c.click('[data-testid="frame-equip"]');
  await save(c);
  check('conta Plus: troca para a Nebulosa', await waitMemberFrame(b, caio.me.id, 'nebulosa'));
  await shot(b, 'bia-ve-caio-nebulosa');

  // Plus retirado: some para todos na hora; a escolha fica pausada e volta ao renovar
  await adm.call('POST', `/api/admin/users/${caio.me.id}/plus`, { action: 'revoke', note: 'teste de expiração' });
  check('Plus retirado: a moldura exclusiva some para a Bia, sem recarregar', await waitMemberFrame(b, caio.me.id, null));
  const paused = await c.waitForSelector('[data-testid="frame-paused"]', { timeout: 8000 }).then(() => true, () => false);
  await c.click('[data-testid="frame-cristal"]');
  const lockedAgain = /plus-cta/.test(await c.getAttribute('[data-testid="frame-equip"]', 'class'));
  await shot(c, 'plus-retirado');
  check('Plus retirado: a edição avisa que a moldura está pausada e volta a pedir o Plus', paused && lockedAgain);
  const forced2 = await caio.raw('PATCH', '/api/me', { avatarFrame: 'realeza' });
  check('Plus retirado: o servidor recusa equipar exclusiva (403)', forced2.status() === 403, String(forced2.status()));
  await adm.call('POST', `/api/admin/users/${caio.me.id}/plus`, { action: 'grant', days: 7 });
  check('Plus renovado: a Nebulosa volta para a Bia', await waitMemberFrame(b, caio.me.id, 'nebulosa'));
  await closeSettings(c);

  // ================================================================ celular: painel cabe na tela
  const mctx = await browser.newContext({ viewport: { width: 390, height: 780 }, locale: 'pt-BR', hasTouch: true, isMobile: true });
  await mctx.addCookies(await ctx2.cookies());
  const m = await mctx.newPage();
  watch(m, 'celular');
  await m.goto(`${BASE}/app/${server.id}/${text.id}`);
  await m.waitForSelector('.mobile-nav-btn');
  await m.tap('.mobile-nav-btn');
  await m.waitForTimeout(400);
  await m.tap('[data-testid="me-button"]');
  await m.waitForSelector('[data-testid="user-panel"]');
  await m.waitForTimeout(350);
  await shot(m, 'painel-celular');
  const mob = await m.evaluate(() => {
    const box = document.querySelector('.up-pop').getBoundingClientRect();
    const sc = document.querySelector('.up-pop');
    return { inside: box.left >= 0 && box.right <= innerWidth + 0.5 && box.top >= 0 && box.bottom <= innerHeight + 0.5, scrolls: sc.scrollHeight > sc.clientHeight + 1, overflowY: getComputedStyle(sc).overflowY, w: Math.round(box.width), h: Math.round(box.height) };
  });
  check('celular (390×780): o painel cabe na tela (rola por dentro se precisar)', mob.inside && (!mob.scrolls || /auto|scroll/.test(mob.overflowY)), JSON.stringify(mob));
  await mctx.close();
  // janela baixa no computador: o painel não passa da tela; rola por dentro e o rodapé continua alcançável
  await a2.setViewportSize({ width: 1280, height: 560 });
  await a2.click('[data-testid="me-button"]');
  await a2.waitForSelector('[data-testid="user-panel"]');
  await a2.waitForTimeout(350);
  const low = await a2.evaluate(() => {
    const pop = document.querySelector('.up-pop'); const r = pop.getBoundingClientRect();
    return { inside: r.top >= 0 && r.bottom <= innerHeight + 0.5, scrolls: pop.scrollHeight > pop.clientHeight + 1, overflowY: getComputedStyle(pop).overflowY };
  });
  await a2.locator('[data-testid="up-settings"]').scrollIntoViewIfNeeded();
  const reach = await a2.evaluate(() => { const b = document.querySelector('[data-testid="up-settings"]').getBoundingClientRect(); const p = document.querySelector('.up-pop').getBoundingClientRect(); return b.top >= p.top && b.bottom <= p.bottom + 0.5; });
  await shot(a2, 'painel-janela-baixa');
  check('janela baixa (1280×560): o painel cabe, rola por dentro e o rodapé é alcançável', low.inside && low.scrolls && /auto|scroll/.test(low.overflowY) && reach, JSON.stringify({ ...low, reach }));
  await a2.keyboard.press('Escape');

  // ================================================================ desempenho
  // Medido com requestAnimationFrame (quadros desenhados) e PerformanceObserver (tarefas longas > 50 ms).
  const fpsWith = (pg, n, size) => pg.evaluate(async ([n, size]) => {
    const { avatarEl } = await import('/js/ui.js');
    const ids = ['aurora', 'orbita', 'sakura', 'nebulosa', 'fenix', 'cristal', 'neon', 'realeza'];
    const box = document.createElement('div');
    // na tela, por cima de tudo (pelo CSSOM, que a CSP permite): animação fora da tela não seria desenhada
    Object.assign(box.style, { position: 'fixed', inset: '0', zIndex: '9999', display: 'flex', flexWrap: 'wrap', gap: '14px', padding: '20px', background: '#111' });
    if (n) document.body.append(box);
    for (let i = 0; i < n; i++) box.append(avatarEl({ ...window.__papo.S.me }, size, { frame: ids[i % 8], still: false }));
    const long = [];
    const obs = new PerformanceObserver((l) => long.push(...l.getEntries().map((e) => e.duration)));
    try { obs.observe({ entryTypes: ['longtask'] }); } catch {}
    // aquecimento: a primeira pintura das camadas novas não entra na medida (só o regime contínuo, que é o que importa)
    await new Promise((r) => setTimeout(r, 1000));
    let frames = 0; const t0 = performance.now();
    await new Promise((r) => { const tick = () => { frames++; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else r(); }; requestAnimationFrame(tick); });
    const fps = frames / ((performance.now() - t0) / 1000);
    obs.disconnect();
    box.remove();
    return { fps: Math.round(fps), longTasks: long.length, longest: Math.round(Math.max(0, ...long)) };
  }, [n, size]);
  // Uso real: as molduras só se mexem nos avatares grandes (cartão de perfil, painel, edição) — poucos por vez.
  await b.click(`[data-testid="member-${caio.me.id}"]`);
  await b.waitForSelector('.profile-card .pf-nebulosa');
  await shot(b, 'cartao-perfil-caio');
  const cardBub = await b.evaluate(() => {
    const card = document.querySelector('.profile-card'); const body = card.querySelector('.status-bubble .sb-body');
    const img = card.querySelector('.pc-avatar');
    if (!body || !img) return null;
    const r = body.getBoundingClientRect(); const c = card.getBoundingClientRect(); const a = img.getBoundingClientRect();
    return { text: body.innerText, inside: r.top >= c.top && r.right <= c.right + 0.5, clearOfPhoto: r.left >= a.right - 2, lines: Math.round(r.height / 16) };
  });
  check('cartão de perfil (visto por outra pessoa): etiqueta com o status, inteira dentro do cartão e fora da foto', cardBub?.text.startsWith('Ouvindo lo-fi') && cardBub.inside && cardBub.clearOfPhoto, JSON.stringify(cardBub));
  const real = await fpsWith(b, 0, 0);
  const animatedNow = await b.evaluate(() => document.querySelectorAll('.avatar > .pf:not(.still)').length);
  await b.keyboard.press('Escape');
  check('desempenho (uso real: cartão de perfil aberto + lista de membros com molduras): ≥ 50 quadros/s, sem tarefas longas', real.fps >= 50 && real.longTasks === 0, JSON.stringify({ ...real, molduras_animadas: animatedNow }));
  // Estresse com margem: no app animam no máximo ~3 ao mesmo tempo (os avatares grandes). 24 e 48 ficam só registrados:
  // numa GPU integrada antiga (Intel HD 4600) 24 fica no limite (49–60 quadros/s) e 48 cai para ~20–26.
  const stress = await fpsWith(b, 16, 56);
  check('desempenho (estresse: 16 molduras animadas ao mesmo tempo): ≥ 50 quadros/s, sem tarefas longas', stress.fps >= 50 && stress.longTasks === 0, JSON.stringify(stress));
  for (const n of [24, 48]) console.log(`INFO desempenho (${n} molduras animadas ao mesmo tempo, não acontece no app):`, JSON.stringify(await fpsWith(b, n, 56)));
  // avatares pequenos (listas, conversas): moldura parada; anima só com o mouse em cima da linha
  await b.mouse.move(5, 5);
  await b.evaluate(async () => {
    const { avatarEl } = await import('/js/ui.js');
    const row = document.createElement('div');
    row.id = 'still-test';
    Object.assign(row.style, { position: 'fixed', right: '20px', bottom: '20px', zIndex: '9999', padding: '10px' });
    row.append(avatarEl({ ...window.__papo.S.me, avatarFrame: 'fenix' }, 32));
    document.body.append(row);
  });
  const playState = () => b.evaluate(() => {
    const anims = document.getElementById('still-test').getAnimations({ subtree: true });
    return { n: anims.length, paused: anims.every((x) => x.playState === 'paused'), running: anims.every((x) => x.playState === 'running') };
  });
  const idle = await playState();
  await b.hover('#still-test');
  await b.waitForTimeout(100);
  const hovered = await playState();
  await b.evaluate(() => document.getElementById('still-test').remove());
  check('desempenho: avatares pequenos (listas) ficam parados e só animam com o mouse em cima', idle.n > 0 && idle.paused && hovered.running, JSON.stringify({ idle, hovered }));

  check('nenhum erro no navegador', errors.length === 0, errors.slice(0, 5).join(' | '));
} catch (e) {
  console.error(e);
  check('execução sem exceção', false, e.message);
} finally {
  await browser.close();
}
process.exit(ok() ? 0 : 1);
