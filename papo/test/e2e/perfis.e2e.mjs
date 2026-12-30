// Perfis (Etapa 6) em navegador real, com contas diferentes:
//  - Bia (visitante) vê o cartão e o perfil completo da Ana: hierarquia, presença, cargo, "Sobre mim", datas,
//    servidores em comum e só as ações que pode usar; amizade (pedir, aceitar), "Mais ações" pelo teclado,
//    bloquear e desbloquear (o servidor recusa conversa com bloqueio), fechar e Esc;
//  - Estranho (sem servidor, conversa ou amizade em comum) não consegue ver o perfil (404, nada abre);
//  - Ana (conta comum) edita: validação, prévia, cores, recorte de avatar e banner (Aplicar, Cancelar, teclado),
//    GIF animado recusado pelo servidor, erro ao salvar sem perder o rascunho, "Descartar alterações?" (Esc, X e
//    troca de aba) e cor do nome bloqueada (o servidor também recusa);
//  - Caio (Papo Plus, dado pela administração) usa cor do nome (os outros veem), aviso de pouco contraste e GIF;
//  - responsivo (1920 → 360 px: sem rolagem lateral, cartão inteiro na tela, botões inteiros, 44 px no toque),
//    contraste AA nos três temas, movimento reduzido e nenhum erro de JavaScript.
//   npm run test:e2e -- perfis.e2e.mjs   (SHOTS=pasta salva capturas)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const errors = [];
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(300); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
const THEMES = [['Escuro', null], ['Meia-noite', 'darker'], ['Claro', 'light']];
const MODAL = '.modal-backdrop:not(.out) .modal';

// O auditor de contraste do design system (design-system.e2e.mjs): o mesmo código, sem copiar.
const dsFile = fs.readFileSync(new URL('./design-system.e2e.mjs', import.meta.url), 'utf8');
const dsAt = dsFile.indexOf('const DS = () => {');
const DS_SRC = dsFile.slice(dsAt + 'const DS = '.length, dsFile.indexOf('\n};', dsAt) + 2);

/** PNG de verdade, w×h, de uma cor só. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
/** GIF de 2 quadros (animado). */
function gifAnimated() {
  const parts = [Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0])];
  for (let i = 0; i < 2; i++) parts.push(Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0]));
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

async function person(username, displayName, viewport = { width: 1366, height: 860 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  await ctx.addInitScript({ content: `(${DS_SRC})();` });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const api = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    const txt = await x.text();
    let body = null; try { body = txt ? JSON.parse(txt) : null; } catch { body = txt; }
    return { status: x.status(), body };
  };
  const call = async (method, url, data) => {
    const x = await api(method, url, data);
    if (x.status < 200 || x.status >= 300) throw new Error(`${method} ${url} -> ${x.status} ${JSON.stringify(x.body)}`);
    return x.body;
  };
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${username}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy|Failed to load resource|favicon/.test(m.text())) errors.push(`[${username}] ${m.text()}`); });
  return { ctx, api, call, me: me.user, page, username };
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}
const settle = (pg) => pg.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running' || x.effect?.getComputedTiming().endTime === Infinity), null, { timeout: 4000 }).catch(() => {});
const setTheme = async (pg, attr) => {
  await pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
  await pg.waitForTimeout(30);
  await settle(pg);
};
const openCard = async (pg, userId, serverId) => {
  await pg.evaluate(async ([id, sid]) => { const m = await import('/js/profile.js'); await m.openProfileCard(id, { x: Math.round(innerWidth / 2), y: 120 }, sid); }, [userId, serverId]);
  await pg.waitForSelector('.profile-pop [data-testid="profile-card"]');
  await settle(pg);
};
const openFull = async (pg, userId, serverId) => {
  await pg.evaluate(async ([id, sid]) => { const m = await import('/js/profile.js'); m.openFullProfile(id, sid); }, [userId, serverId]);
  await pg.waitForSelector('.profile-modal [data-testid="full-profile"]');
  await pg.waitForFunction(() => !document.querySelector('.profile-modal .pc-loading'));
  await settle(pg);
};
const closeAll = async (pg) => {
  for (let i = 0; i < 5 && await pg.locator('.profile-pop, .modal-backdrop:not(.out), .settings-overlay').count(); i++) { await pg.keyboard.press('Escape'); await pg.waitForTimeout(200); }
};
const openProfileTab = async (pg) => {
  await pg.locator('.me-tools .icon-btn').last().click();
  await pg.waitForSelector('.settings-overlay');
  await pg.click('.settings-tab[data-tab="perfil"]');
  await pg.waitForSelector('[data-testid="profile-preview"]');
};
const statusOf = (pg, field) => pg.innerText(`[data-testid="${field}-status"]`);
const waitStatus = (pg, field, re, timeout = 10000) => pg.waitForFunction(([f, src]) => new RegExp(src).test(document.querySelector(`[data-testid="${f}-status"]`)?.innerText || ''), [field, re.source], { timeout });
const testids = (pg, sel) => pg.$$eval(sel, (els) => els.map((e) => e.dataset.testid));
/** Caixa inteira na janela, sem rolagem lateral, e nenhum rótulo de botão cortado. */
const layoutOf = (pg, sel) => pg.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return { found: false };
  const r = el.getBoundingClientRect();
  const cut = [...el.querySelectorAll('.pc-actions .btn > span, .media-actions .btn > span, .save-bar .btn')].filter((x) => x.offsetParent && x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent);
  const small = [...el.querySelectorAll('.pc-actions .btn, .media-actions .btn, .pc-full-link')].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().height));
  return {
    found: true, inside: r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.width > 0,
    fitsH: r.bottom <= innerHeight + 0.5 || el.scrollHeight > el.clientHeight || !!el.closest('.modal-body, .settings-content'),
    hscroll: document.documentElement.scrollWidth > innerWidth + 0.5, cut, minTarget: small.length ? Math.min(...small) : null,
  };
}, sel);

try {
  const ana = await person('pf_ana_' + sfx, 'Ana Perfil');
  const bia = await person('pf_bia_' + sfx, 'Bia Visita');
  const caio = await person('pf_caio_' + sfx, 'Caio Plus');
  const est = await person('pf_est_' + sfx, 'Estranho');
  const adm = await person('pf_adm_' + sfx, 'Admin Perfis');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Perfis ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`);
  await caio.call('POST', `/api/invites/${invite.code}`);
  await ana.call('PATCH', '/api/me', { bio: 'Designer de produto.\nGosto de café coado.', customStatus: 'Revisando perfis' });
  const cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../../scripts/admin.js', import.meta.url)), 'tornar-admin', adm.username], { encoding: 'utf8', env: process.env });
  if (cli.status !== 0) throw new Error('tornar-admin falhou: ' + cli.stdout + cli.stderr);
  await adm.call('POST', `/api/admin/users/${caio.me.id}/plus`, { action: 'grant', days: 30, note: 'teste de perfis' });

  const a = ana.page;
  const b = bia.page;
  const url = `${BASE}/app/${server.id}/${text.id}`;
  await a.goto(url);
  await b.goto(url);
  await a.waitForSelector('[data-testid="me-button"]');
  await b.waitForSelector(`[data-testid="member-${ana.me.id}"]`);

  // ================================================================ visitante (Bia vê a Ana)
  await step('cartão de outra pessoa', async () => {
    await b.click(`[data-testid="member-${ana.me.id}"]`);
    await b.waitForSelector('.profile-pop [data-testid="profile-card"]');
    await b.waitForFunction(() => document.querySelector('.profile-pop .pc-servers'));
    const card = '.profile-pop [data-testid="profile-card"]';
    const txt = await b.innerText(card);
    check('cartão: nome, @usuário, "Sobre mim" com quebra de linha e "No Papo desde"', txt.includes('Ana Perfil') && txt.includes('@' + ana.username) && (await b.innerText(card + ' .pc-bio')) === 'Designer de produto.\nGosto de café coado.' && txt.includes('No Papo desde'));
    check('cartão: cargo no servidor ("Dono do servidor") e servidores em comum', (await b.innerText('[data-testid="pc-chip-role"]')).includes('Dono do servidor') && /Servidores em comum\s*1/i.test(txt));
    check('cartão: nada de "null", "undefined" ou dado da conta', !/\bnull\b|\bundefined\b|NaN|@.+\.(com|br)\b/.test(txt));
    check('cartão: o nome é o título (h2) e a janela tem nome para o leitor de tela', await b.evaluate(() => {
      const card = document.querySelector('.profile-pop [data-testid="profile-card"]');
      return card.querySelector('h2.pc-name') && document.getElementById(card.getAttribute('aria-labelledby'))?.textContent.includes('Ana Perfil') && /Perfil de Ana Perfil/.test(document.querySelector('.profile-pop').getAttribute('aria-label'));
    }));
    check('cartão: ações de quem visita (mensagem, adicionar amigo, mais ações) e "Ver perfil completo"', JSON.stringify(await testids(b, `${card} .pc-actions [data-testid]`)) === JSON.stringify(['send-dm', 'add-friend', 'profile-more']) && await b.isVisible('[data-testid="open-full-profile"]'));
    check('cartão: nenhum rótulo de botão cortado e o cartão cabe na tela', await (async () => { const l = await layoutOf(b, '.profile-pop'); return l.inside && l.fitsH && !l.cut.length; })(), JSON.stringify(await layoutOf(b, '.profile-pop')));
    await shot(b, 'cartao-visitante');
  });

  await step('amizade pelo cartão', async () => {
    await b.click('[data-testid="add-friend"]');
    await b.waitForSelector('[data-testid="cancel-friend"]');
    check('"Adicionar amigo" vira "Cancelar pedido" e o selo "Pedido enviado" aparece', (await b.innerText('[data-testid="pc-chip-relation"]')).includes('Pedido enviado'));
    check('o foco continua nas ações do cartão depois do redesenho', await b.evaluate(() => !!document.activeElement?.closest('.profile-pop .pc-actions')));
    await b.keyboard.press('Escape');
    await a.waitForSelector(`[data-testid="member-${bia.me.id}"]`);
    await a.click(`[data-testid="member-${bia.me.id}"]`);
    await a.waitForSelector('.profile-pop [data-testid="accept-friend"]');
    check('quem recebeu vê "Quer ser seu amigo" e "Aceitar pedido"', (await a.innerText('[data-testid="pc-chip-relation"]')).includes('Quer ser seu amigo'));
    await a.click('[data-testid="profile-more"]');
    check('"Mais ações" de um pedido recebido: recusar, copiar e bloquear', JSON.stringify(await testids(a, '.profile-pop .pc-more .menu-item')) === JSON.stringify(['decline-friend', 'copy-username', 'block-user']));
    await a.keyboard.press('Escape');
    await a.click('[data-testid="accept-friend"]');
    await a.waitForFunction(() => document.querySelector('[data-testid="pc-chip-relation"]')?.innerText.includes('Amigos'));
    check('aceitar pelo cartão: selo "Amigos" e a ação de amizade sai da linha principal', !(await a.isVisible('[data-testid="accept-friend"]')) && !(await a.isVisible('[data-testid="add-friend"]')));
  });

  await step('"Mais ações" pelo teclado', async () => {
    await a.focus('[data-testid="profile-more"]');
    await a.keyboard.press('Enter');
    await a.waitForSelector('.profile-pop .pc-more:not([hidden])');
    const first = await a.evaluate(() => document.activeElement?.dataset.testid);
    await a.keyboard.press('ArrowDown');
    const second = await a.evaluate(() => document.activeElement?.dataset.testid);
    await a.keyboard.press('End');
    const last = await a.evaluate(() => document.activeElement?.dataset.testid);
    check('abre com Enter, foco no primeiro item; setas e End percorrem (remover, copiar, bloquear)', first === 'remove-friend' && second === 'copy-username' && last === 'block-user', `${first} ${second} ${last}`);
    check('o botão informa que a lista está aberta (aria-expanded)', (await a.getAttribute('[data-testid="profile-more"]', 'aria-expanded')) === 'true');
    await a.keyboard.press('Escape');
    const st = await a.evaluate(() => ({ hidden: document.querySelector('.profile-pop .pc-more').hidden, card: !!document.querySelector('.profile-pop'), focus: document.activeElement?.dataset.testid }));
    check('Esc fecha só a lista (o cartão continua) e o foco volta ao botão', st.hidden && st.card && st.focus === 'profile-more', JSON.stringify(st));
    await a.keyboard.press('Escape');
    await a.waitForSelector('.profile-pop', { state: 'detached' });
    check('segundo Esc fecha o cartão', true);
  });

  await step('bloquear e desbloquear', async () => {
    await b.click(`[data-testid="member-${ana.me.id}"]`);
    await b.waitForSelector('.profile-pop [data-testid="profile-card"]');
    await b.click('[data-testid="profile-more"]');
    await b.click('[data-testid="block-user"]');
    await b.waitForSelector(`${MODAL} >> text=Bloquear Ana Perfil?`);
    check('bloquear pede confirmação e o cartão fecha antes (a confirmação não fica atrás dele)', (await b.locator('.profile-pop').count()) === 0);
    await b.click(`${MODAL} .modal-foot button:has-text("Bloquear")`);
    await b.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'));
    await b.waitForTimeout(300);
    await b.click(`[data-testid="member-${ana.me.id}"]`);
    await b.waitForSelector('[data-testid="unblock-user"]');
    check('bloqueada: selo "Bloqueado", sem "Enviar mensagem", com "Desbloquear"', (await b.innerText('[data-testid="pc-chip-relation"]')).includes('Bloqueado') && !(await b.locator('.profile-pop [data-testid="send-dm"]').count()));
    const dm = await bia.api('POST', '/api/dms', { userId: ana.me.id });
    const fr = await ana.api('POST', '/api/friends/request', { userId: bia.me.id });
    check('com bloqueio, o servidor recusa conversa direta e pedido de amizade (não é só a interface)', dm.status === 403 && fr.status === 403, `${dm.status} ${fr.status}`);
    await b.click('[data-testid="unblock-user"]');
    await b.waitForSelector('.profile-pop [data-testid="send-dm"]');
    check('desbloquear devolve "Enviar mensagem" e "Adicionar amigo" (a amizade foi desfeita no bloqueio)', await b.isVisible('.profile-pop [data-testid="add-friend"]'));
    await b.keyboard.press('Escape');
  });

  await step('perfil completo', async () => {
    await b.click(`[data-testid="member-${ana.me.id}"]`);
    await b.click('[data-testid="open-full-profile"]');
    await b.waitForSelector('.profile-modal [data-testid="full-profile"]');
    await b.waitForSelector('.profile-modal .fp-server');
    const t = await b.innerText('.profile-modal');
    check('perfil completo: "Sobre mim", "Informações" e "Servidores em comum — 1" com o servidor', /Sobre mim/i.test(t) && /Informações/i.test(t) && /Servidores em comum\s*1/i.test(t) && t.includes('Perfis ' + sfx));
    check('perfil completo: ações (Mensagem, Adicionar amigo, Mais ações) e botão de fechar', JSON.stringify(await testids(b, '.profile-modal .pc-actions [data-testid]')) === JSON.stringify(['fp-send-dm', 'add-friend', 'profile-more']) && await b.isVisible('[data-testid="profile-close"]'));
    const l = await layoutOf(b, '.profile-modal');
    check('perfil completo cabe na tela e nada fica cortado', l.inside && !l.cut.length && !l.hscroll, JSON.stringify(l));
    await shot(b, 'perfil-completo-visitante');
    await b.click('[data-testid="profile-close"]');
    await b.waitForSelector('.profile-modal', { state: 'detached' });
    await openFull(b, ana.me.id, server.id);
    await b.keyboard.press('Escape');
    await b.waitForSelector('.profile-modal', { state: 'detached' });
    check('o X e o Esc fecham o perfil completo', true);
  });

  // ================================================================ sem permissão (Estranho)
  await step('sem permissão para ver', async () => {
    const r = await est.api('GET', `/api/users/${ana.me.id}`);
    check('estranho: o servidor responde 404 ao perfil (nada é revelado)', r.status === 404 && !JSON.stringify(r.body).includes(ana.username));
    await est.page.goto(BASE + '/app');
    await est.page.waitForSelector('[data-testid="me-button"]');
    await est.page.evaluate(async (id) => { const m = await import('/js/profile.js'); await m.openProfileCard(id, { x: 200, y: 200 }); await m.openFullProfile(id); }, ana.me.id);
    await est.page.waitForTimeout(400);
    check('estranho: nem o cartão nem o perfil completo abrem', (await est.page.locator('.profile-pop, .profile-modal').count()) === 0);
    const edit = await est.api('PATCH', `/api/users/${ana.me.id}`, { displayName: 'Invadido' });
    check('ninguém edita o perfil de outra pessoa (não existe essa rota)', edit.status === 404 || edit.status === 405, String(edit.status));
  });

  // ================================================================ edição (Ana, conta comum)
  await step('edição: Plus e campos', async () => {
    await openProfileTab(a);
    check('conta comum: faixa "Tudo aqui é gratuito" com "Conhecer o Papo Plus"', await a.isVisible('[data-testid="profile-plus-off"]') && await a.isVisible('[data-testid="profile-plus-learn"]'));
    check('conta comum: cor do nome bloqueada (amostras desabilitadas, selo Papo Plus)', await a.isDisabled('[data-testid="nameColor-swatch-ffa94d"]') && (await a.innerText('.pe-color.locked')).includes('Papo Plus'));
    const r = await ana.api('PATCH', '/api/me', { nameColor: '#ffa94d' });
    check('conta comum: o servidor também recusa a cor do nome (403)', r.status === 403);
    check('conta comum: avatar animado avisado como benefício do Plus', (await a.innerText('[data-testid="avatar-anim-note"]')).includes('Papo Plus'));
    check('sem alterações, a barra de salvar fica escondida', await a.evaluate(() => document.querySelector('.save-bar').classList.contains('hidden')));

    await a.fill('[data-testid="displayName-field"]', '');
    await a.waitForFunction(() => document.querySelector('[data-testid="displayName-error"]').textContent.length > 0);
    check('nome vazio: erro no campo, aria-invalid e "Salvar" desabilitado', (await a.getAttribute('[data-testid="displayName-field"]', 'aria-invalid')) === 'true' && await a.isDisabled('[data-testid="save-profile"]') && await a.isVisible('[data-testid="save-bar"]'));
    await a.fill('[data-testid="displayName-field"]', 'Ana Renovada');
    check('nome válido de novo: erro some e "Salvar" volta', !(await a.innerText('[data-testid="displayName-error"]')) && !(await a.isDisabled('[data-testid="save-profile"]')));
    await a.fill('[data-testid="bio-field"]', 'Linha 1\nLinha 2');
    check('prévia: nome e "Sobre mim" (com quebra de linha) mudam na hora', (await a.innerText('.profile-preview .pc-name')).includes('Ana Renovada') && (await a.innerText('.profile-preview .pc-bio')) === 'Linha 1\nLinha 2');
    check('contador do "Sobre mim" acompanha (15/190)', (await a.innerText('#pe-bio ~ .counter, .pe-text:has(#pe-bio) .counter')).trim() === '15/190');
    await a.click('[data-testid="accentColor-swatch-1f9d6b"]');
    check('cor do perfil: amostra marcada e a prévia usa a cor', (await a.getAttribute('[data-testid="accentColor-swatch-1f9d6b"]', 'aria-checked')) === 'true' && (await a.evaluate(() => document.querySelector('.profile-preview .profile-card').style.getPropertyValue('--pc-color'))) === '#1f9d6b');
    await a.focus('[data-testid="accentColor-swatch-1f9d6b"]');
    await a.keyboard.press('ArrowRight');
    check('cor do perfil pelo teclado: seta escolhe a próxima (grupo de opção única)', (await a.getAttribute('[data-testid="accentColor-swatch-13879b"]', 'aria-checked')) === 'true' && (await a.getAttribute('[data-testid="accentColor-swatch-1f9d6b"]', 'aria-checked')) === 'false');
    await shot(a, 'edicao-comum');
  });

  await step('edição: não perder alterações', async () => {
    await a.focus('[data-testid="displayName-field"]');
    await a.keyboard.press('Escape');
    await a.waitForSelector(`${MODAL} >> text=Descartar alterações?`);
    check('Esc com alterações pergunta "Descartar alterações?" e o foco começa em "Continuar editando"', (await a.evaluate(() => document.activeElement?.textContent)) === 'Continuar editando');
    await a.keyboard.press('Enter');
    await a.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'));
    check('Enter mantém a edição (nada se perde)', await a.isVisible('.settings-overlay') && (await a.inputValue('[data-testid="displayName-field"]')) === 'Ana Renovada');
    await a.click('.settings-tab[data-tab="conta"]');
    await a.waitForSelector(`${MODAL} >> text=Descartar alterações?`);
    await a.click(`${MODAL} .modal-foot button:has-text("Continuar editando")`);
    await a.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'));
    check('trocar de aba também pergunta; "Continuar editando" fica na aba Perfil', await a.evaluate(() => document.querySelector('.settings-tab[data-tab="perfil"]').classList.contains('active')) && (await a.inputValue('[data-testid="bio-field"]')) === 'Linha 1\nLinha 2');

    await a.route('**/api/me', (route) => (route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha simulada no servidor.' }) })
      : route.continue()));
    await a.click('[data-testid="save-profile"]');
    await a.waitForFunction(() => document.querySelector('[data-testid="save-error"]').textContent.length > 0);
    check('erro ao salvar: mensagem na barra e o rascunho continua', (await a.innerText('[data-testid="save-error"]')).includes('Falha simulada') && await a.isVisible('[data-testid="save-bar"]') && (await a.inputValue('[data-testid="displayName-field"]')) === 'Ana Renovada');
    await a.unroute('**/api/me');
    await a.click('[data-testid="save-profile"]');
    await a.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
    const me = (await ana.call('GET', '/api/me')).user;
    check('salvar de novo grava nome, "Sobre mim" e cor do perfil', me.displayName === 'Ana Renovada' && me.bio === 'Linha 1\nLinha 2' && me.accentColor === '#13879b', JSON.stringify([me.displayName, me.bio, me.accentColor]));
    const seen = await b.waitForFunction((id) => document.querySelector(`[data-testid="member-${id}"]`)?.innerText.includes('Ana Renovada'), ana.me.id, { timeout: 8000 }).then(() => true, () => false);
    check('quem está olhando recebe o nome novo sem recarregar', seen);

    await a.fill('[data-testid="customStatus-field"]', 'Rascunho que vai embora');
    await a.click('.settings-close button');
    await a.waitForSelector(`${MODAL} >> text=Descartar alterações?`);
    await a.click(`${MODAL} .modal-foot button:has-text("Descartar")`);
    await a.waitForSelector('.settings-overlay', { state: 'detached' });
    check('o X também pergunta; "Descartar" fecha sem salvar', (await ana.call('GET', '/api/me')).user.customStatus === 'Revisando perfis');
  });

  await step('edição: recorte de avatar e banner', async () => {
    await openProfileTab(a);
    await a.setInputFiles('[data-testid="avatar-input"]', { name: 'largo.png', mimeType: 'image/png', buffer: png(200, 100, [200, 40, 40]) });
    await a.waitForSelector(`${MODAL} [data-testid="crop-area"]`);
    check('imagem parada abre o recorte, com título e o foco já na área de recorte', (await a.innerText(`${MODAL} .modal-head`)).includes('Ajustar avatar') && (await a.evaluate(() => document.activeElement?.dataset.testid)) === 'crop-area');
    await a.keyboard.press('+');
    await a.keyboard.press('+');
    await a.keyboard.press('ArrowRight');
    const z = Number(await a.inputValue('[data-testid="crop-zoom"]'));
    check('recorte pelo teclado: + aproxima (controle acompanha) e as setas movem', z > 1.15 && z < 1.25, String(z));
    await a.click(`${MODAL} .modal-foot button:has-text("Cancelar")`);
    await a.waitForSelector('.crop-modal', { state: 'detached' });
    await waitStatus(a, 'avatar', /Envio cancelado/);
    check('Cancelar no recorte: nada é enviado e o aviso diz isso', (await statusOf(a, 'avatar')).includes('Nada mudou') && await a.evaluate(() => document.querySelector('.save-bar').classList.contains('hidden')));
    await a.setInputFiles('[data-testid="avatar-input"]', { name: 'largo.png', mimeType: 'image/png', buffer: png(200, 100, [200, 40, 40]) });
    await a.waitForSelector(`${MODAL} [data-testid="crop-area"]`);
    await a.click(`${MODAL} .modal-foot button:has-text("Aplicar")`);
    await a.waitForSelector('.crop-modal', { state: 'detached' });
    await waitStatus(a, 'avatar', /Pronto/);
    await a.setInputFiles('[data-testid="banner-input"]', { name: 'quadrado.png', mimeType: 'image/png', buffer: png(600, 600, [40, 80, 200]) });
    await a.waitForSelector(`${MODAL} [data-testid="crop-area"]`);
    check('banner abre o recorte largo (5:2)', await a.evaluate(() => { const r = document.querySelector('.modal-backdrop:not(.out) [data-testid="crop-area"]').getBoundingClientRect(); return Math.abs(r.width / r.height - 2.5) < 0.05; }));
    await a.click(`${MODAL} .modal-foot button:has-text("Aplicar")`);
    await a.waitForSelector('.crop-modal', { state: 'detached' });
    await waitStatus(a, 'banner', /Pronto/);
    check('prévia mostra avatar e banner novos antes de salvar', await a.evaluate(() => !!document.querySelector('.profile-preview .pc-banner img') && !!document.querySelector('[data-testid="avatar-thumb"] img')));
    await a.click('[data-testid="save-profile"]');
    await a.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
    const me = (await ana.call('GET', '/api/me')).user;
    const dims = await a.evaluate(async ([av, bn]) => {
      const size = async (id) => { const bmp = await createImageBitmap(await (await fetch('/files/' + id)).blob()); return [bmp.width, bmp.height]; };
      return { av: await size(av), bn: await size(bn), type: (await fetch('/files/' + av)).headers.get('content-type') };
    }, [me.avatar, me.banner]);
    check('o arquivo salvo é o recorte: avatar quadrado e banner 5:2 (gerados de novo no aparelho)', dims.av[0] === dims.av[1] && Math.abs(dims.bn[0] / dims.bn[1] - 2.5) < 0.02 && /image\/(webp|png|jpeg)/.test(dims.type), JSON.stringify(dims));

    await a.setInputFiles('[data-testid="avatar-input"]', { name: 'anima.gif', mimeType: 'image/gif', buffer: gifAnimated() });
    await waitStatus(a, 'avatar', /Papo Plus|Pronto/);
    check('GIF animado na conta comum: vai sem recorte e o servidor recusa com mensagem do Plus', (await statusOf(a, 'avatar')).includes('Papo Plus') && !(await statusOf(a, 'avatar')).includes('Pronto') && (await a.locator('.crop-modal').count()) === 0);
    await shot(a, 'edicao-imagens');
    await a.keyboard.press('Escape');
    await a.waitForSelector('.settings-overlay', { state: 'detached' });
  });

  // ================================================================ Papo Plus (Caio)
  await step('Papo Plus', async () => {
    const c = caio.page;
    await c.goto(url);
    await c.waitForSelector('[data-testid="me-button"]');
    await openProfileTab(c);
    check('Plus: faixa "Papo Plus ativo" e cor do nome liberada', await c.isVisible('[data-testid="profile-plus-on"]') && !(await c.isDisabled('[data-testid="nameColor-swatch-ffa94d"]')));
    await c.click('[data-testid="nameColor-swatch-ffa94d"]');
    check('Plus: a prévia pinta o nome na cor escolhida', (await c.evaluate(() => getComputedStyle(document.querySelector('.profile-preview .pc-name')).color)) === 'rgb(255, 169, 77)');
    await c.click('[data-testid="save-profile"]');
    await c.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
    await b.waitForFunction((id) => !!document.querySelector(`[data-testid="member-${id}"] .plus-badge`), caio.me.id, { timeout: 8000 }).catch(() => {});
    await openCard(b, caio.me.id, server.id);
    const seen = await b.evaluate(() => ({ color: getComputedStyle(document.querySelector('.profile-pop .pc-name')).color, badge: !!document.querySelector('.profile-pop .pc-name .plus-badge') }));
    check('Plus: os outros veem o nome colorido e o selo Plus no cartão', seen.color === 'rgb(255, 169, 77)' && seen.badge, JSON.stringify(seen));
    await closeAll(b);
    await c.click('[data-testid="nameColor-swatch-e9c14a"]');
    check('Plus: cor clara demais avisa em qual tema fica difícil de ler', (await c.innerText('[data-testid="name-color-hint"]')).includes('Claro'));
    await c.setInputFiles('[data-testid="avatar-input"]', { name: 'anima.gif', mimeType: 'image/gif', buffer: gifAnimated() });
    await waitStatus(c, 'avatar', /Pronto|pronta|Papo Plus/);
    check('Plus: GIF animado aceito (sem recorte, para não perder a animação)', (await statusOf(c, 'avatar')).includes('animada pronta'));
    await shot(c, 'edicao-plus');
    await c.click('[data-testid="discard-profile"]');
    check('"Descartar" desfaz tudo o que não foi salvo', await c.evaluate(() => document.querySelector('.save-bar').classList.contains('hidden')) && (await c.getAttribute('[data-testid="nameColor-swatch-ffa94d"]', 'aria-checked')) === 'true');
  });

  // ================================================================ responsivo
  await step('responsivo', async () => {
    const res = [];
    for (const w of [1920, 1440, 1366, 1024, 820, 390, 360]) {
      const phone = w <= 760;
      await b.setViewportSize({ width: w, height: phone ? 800 : 900 });
      await b.waitForTimeout(150);
      await openCard(b, ana.me.id, server.id);
      const card = await layoutOf(b, '.profile-pop');
      const sheet = await b.locator('.profile-pop.sheet').count();
      await shot(b, `cartao-${w}`);
      await closeAll(b);
      await openFull(b, ana.me.id, server.id);
      const full = await layoutOf(b, '.profile-modal');
      const close = await b.evaluate(() => document.querySelector('[data-testid="profile-close"]')?.getBoundingClientRect().width || 0);
      await shot(b, `completo-${w}`);
      await closeAll(b);
      const okCard = card.inside && card.fitsH && !card.hscroll && !card.cut.length && (!phone || (sheet === 1 && card.minTarget >= 44));
      const okFull = full.inside && !full.hscroll && !full.cut.length && (!phone || (full.minTarget >= 44 && close >= 40));
      res.push(okCard && okFull ? null : `${w}: cartão ${JSON.stringify(card)} folha=${sheet} | completo ${JSON.stringify(full)} fechar=${close}`);
    }
    const bad = res.filter(Boolean);
    check('cartão e perfil completo em 1920, 1440, 1366, 1024, 820, 390 e 360 px: inteiros, sem rolagem lateral, sem rótulo cortado; no celular, folha com alvos de 44 px', !bad.length, bad.join(' || '));

    const edit = [];
    for (const w of [1024, 820, 390, 360]) {
      const phone = w <= 760;
      await b.setViewportSize({ width: w, height: phone ? 800 : 900 });
      await b.waitForTimeout(150);
      // no celular o painel do usuário fica no menu: abre as configurações direto na aba Perfil
      await b.evaluate(async () => { const m = await import('/js/profile.js'); m.openUserSettings('perfil'); });
      await b.waitForSelector('[data-testid="bio-field"]');
      await b.fill('[data-testid="bio-field"]', 'Teste de tela ' + w);
      await b.waitForSelector('[data-testid="save-bar"]:not(.hidden)');
      const l = await layoutOf(b, '.settings-content');
      const bar = await b.evaluate(() => { const r = document.querySelector('.save-bar').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; });
      await shot(b, `edicao-${w}`);
      await b.click('[data-testid="discard-profile"]');
      await closeAll(b);
      edit.push(!l.hscroll && !l.cut.length && bar && (!phone || l.minTarget >= 44) ? null : `${w}: ${JSON.stringify(l)} barra=${bar}`);
    }
    const badEdit = edit.filter(Boolean);
    check('edição em 1024, 820, 390 e 360 px: sem rolagem lateral, barra de salvar visível, botões de 44 px no celular', !badEdit.length, badEdit.join(' || '));
    await b.setViewportSize({ width: 1366, height: 860 });
  });

  // ================================================================ temas e acessibilidade
  await step('temas', async () => {
    const fmt = (r) => r.fails.slice(0, 5).map((f) => `${f.kind} ${f.ratio.toFixed(2)}<${f.need} ${f.where}${f.text ? ` "${f.text}"` : ''}`).join(' | ');
    for (const [label, sel, open] of [
      ['cartão', '.profile-pop', () => openCard(b, ana.me.id, server.id)],
      ['perfil completo', '.profile-modal', () => openFull(b, ana.me.id, server.id)],
    ]) {
      await open();
      for (const [tema, attr] of THEMES) {
        await setTheme(b, attr);
        const r = await b.evaluate((s) => window.__ds.audit(s), sel);
        check(`${label} (${tema}): contraste AA de ${r.texts} textos e ${r.icons} ícones`, r.texts > 5 && !r.fails.length && !r.invalid.length, r.fails.length ? fmt(r) : r.invalid.join(', '));
        await shot(b, `${label.replace(/\s/g, '-')}-${tema.toLowerCase()}`);
      }
      await setTheme(b, null);
      await closeAll(b);
    }
  });

  await step('movimento reduzido', async () => {
    await b.emulateMedia({ reducedMotion: 'reduce' });
    await openCard(b, ana.me.id, server.id);
    const m = await b.evaluate(() => {
      const pop = getComputedStyle(document.querySelector('.profile-pop'));
      const bubble = document.querySelector('.profile-pop .status-bubble');
      const running = document.getAnimations().filter((x) => x.playState === 'running' && x.effect?.getComputedTiming().endTime === Infinity && document.querySelector('.profile-pop')?.contains(x.effect.target));
      return { pop: pop.animationDuration, bubble: bubble ? getComputedStyle(bubble).animationIterationCount : 'sem balão', infinite: running.length };
    });
    check('movimento reduzido: o cartão entra sem animação e nada fica se mexendo (balão parado)', /^(0s|0\.001s|1e-0\d s)$/.test(m.pop) && m.bubble !== 'infinite' && m.infinite === 0, JSON.stringify(m));
    await closeAll(b);
    await b.emulateMedia({ reducedMotion: 'no-preference' });
  });

  await step('fechar a página com alterações', async () => {
    await b.evaluate(async () => { const m = await import('/js/profile.js'); m.openUserSettings('perfil'); });
    await b.waitForSelector('[data-testid="bio-field"]');
    // abrir a aba de novo não pode acumular avisos (um só ouvinte de beforeunload)
    await b.click('.settings-tab[data-tab="conta"]');
    await b.click('.settings-tab[data-tab="perfil"]');
    await b.click('[data-testid="bio-field"]');
    await b.keyboard.type(' (rascunho)');
    const asked = new Promise((resolve) => b.once('dialog', async (d) => { resolve(d.type()); await d.dismiss(); }));
    await b.close({ runBeforeUnload: true });
    const kind = await Promise.race([asked, new Promise((r) => setTimeout(() => r('nenhum'), 4000))]);
    check('fechar a página com o perfil alterado: o navegador pergunta antes (e dá para ficar)', kind === 'beforeunload' && !b.isClosed(), kind);
  });

  check('nenhum erro de JavaScript', !errors.length, errors.slice(0, 5).join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
