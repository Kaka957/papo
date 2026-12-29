// Canais em navegador real (Chrome), com três contas: o dono do servidor, Ana (terá acesso ao canal privado) e
// Bia (membro SEM acesso). Cobre:
//  - as janelas de canal abrem por TODOS os caminhos: menu do servidor, "+" da categoria, clique direito na
//    categoria, engrenagem do canal e clique direito no canal (antes nenhuma abria: funções que não existiam);
//  - criar canal de texto privado pela janela (atalho "Canal privado" + regra para uma pessoa) e canal de voz com
//    as opções de chamada (o limite de pessoas só vai até o máximo real das chamadas);
//  - editar, renomear, mudar de categoria, reordenar e excluir pela interface;
//  - isolamento entre contas: Bia não vê o canal nem recebe nada dele (tempo real, busca);
//  - quem perde o acesso com o canal aberto sai dele na hora; canal sem "enviar mensagens";
//  - "gerenciar este canal" dado a um membro pela janela;
//  - cancelamento de ruído do canal respeitado no microfone durante a chamada; perder "falar" na chamada;
//  - erro mostrado na janela (sem aviso duplicado) e legível, assim como os botões de perigo, nos temas Escuro,
//    Meia-noite e Claro; janela em tela de celular; nenhum erro de JavaScript nas três contas.
//   npm run test:e2e -- channels.e2e.mjs
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch({ fakeMedia: true });
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const jsErrors = [];
const MODAL = '.modal-backdrop:not(.out) .modal';

// Registra o que o app pede ao microfone (para conferir o cancelamento de ruído do canal).
const RECORD_GUM = () => {
  window.__gum = [];
  const orig = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (orig) navigator.mediaDevices.getUserMedia = (c) => { window.__gum.push(JSON.parse(JSON.stringify(c))); return orig(c); };
};
// Contraste (WCAG) entre a cor do texto de um elemento e o primeiro fundo opaco atrás dele.
const CONTRAST = () => {
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map(parseFloat); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255 }; };
  window.__contrast = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const [a, b] = [lum(parse(getComputedStyle(el).color)), lum(bgOf(el))].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  };
};

async function person(username) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR' });
  await ctx.addInitScript(RECORD_GUM);
  await ctx.addInitScript(CONTRAST);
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
async function openApp(p, path, label) {
  const page = await p.ctx.newPage();
  page.on('pageerror', (e) => jsErrors.push(`[${label}] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|Permissions-Policy|favicon/.test(t)) return; // respostas 4xx esperadas nos testes negativos
    jsErrors.push(`[${label}] console: ${t}`);
  });
  await page.goto(BASE + path);
  await page.waitForSelector('[data-testid="server-menu"]');
  return page;
}
const modalTitle = (pg) => pg.locator(`${MODAL} h2`).last().innerText().catch(() => '');
const waitModal = (pg) => pg.waitForSelector(`${MODAL} h2`, { timeout: 5000 });
const waitNoModal = (pg) => pg.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'), null, { timeout: 8000 });
async function closeModals(pg) {
  for (let i = 0; i < 4 && await pg.locator('.modal-backdrop:not(.out)').count(); i++) { await pg.keyboard.press('Escape'); await pg.waitForTimeout(250); }
}
const modalBtn = (pg, label) => pg.locator(`${MODAL} .modal-foot button:has-text("${label}")`).last();
const toggle = (pg, testid) => pg.click(`${MODAL} label.toggle-row:has([data-testid="${testid}"])`);
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}
const serverView = async (p, sid) => (await p.api('GET', `/api/servers/${sid}`)).body.server;
const rules = (ch) => (ch?.permissionOverwrites || []).map((o) => `${o.targetType}:${o.targetId}:${o.allow}:${o.deny}`).sort().join(' ');
const sidebarHas = (pg, id) => pg.locator(`[data-testid="channel-${id}"]`).count().then((n) => n > 0);
const got = (pg) => pg.evaluate(() => window.__got || []);
const liveCapture = (pg) => pg.evaluate(() => { window.__got = []; const es = new EventSource('/api/events'); es.onmessage = (e) => window.__got.push(e.data); });
async function waitGot(pg, text, timeout = 6000) {
  await pg.waitForFunction((t) => (window.__got || []).some((d) => d.includes(t)), text, { timeout });
}

try {
  const dono = await person('dono_' + sfx);
  const ana = await person('ana_' + sfx);
  const bia = await person('bia_' + sfx);
  const { server } = (await dono.api('POST', '/api/servers', { name: 'Canais ' + sfx })).body;
  const { invite } = (await dono.api('POST', `/api/servers/${server.id}/invites`, {})).body;
  for (const p of [ana, bia]) await p.api('POST', `/api/invites/${invite.code}`, {});
  const geral = server.channels.find((c) => c.type === 'text');
  const voz = server.channels.find((c) => c.type === 'voice');
  const [catTexto, catVoz] = [...server.categories].sort((a, b) => a.position - b.position);
  const cap = (await dono.api('GET', '/api/bootstrap')).body.limits.maxVoicePerRoom;

  const pd = await openApp(dono, `/app/${server.id}/${geral.id}`, 'dono');
  const pa = await openApp(ana, `/app/${server.id}/${geral.id}`, 'ana');
  const pb = await openApp(bia, `/app/${server.id}/${geral.id}`, 'bia');
  await liveCapture(pa);
  await liveCapture(pb);
  let sec = null; let som = null;

  // ---------------------------------------------------------------- 1) menu do servidor → canal de texto privado
  await step('menu do servidor → "Criar canal": canal de texto privado, liberado para a Ana', async () => {
    await pd.click('[data-testid="server-menu"]');
    await pd.click('.server-menu .menu-item:has-text("Criar canal")');
    await waitModal(pd);
    check('menu do servidor → "Criar canal" abre a janela, com as permissões do canal', (await modalTitle(pd)) === 'Criar canal' && await pd.locator(`${MODAL} [data-testid="overwrite-editor"]`).isVisible());
    check('canal de texto: as opções de chamada ficam escondidas', !(await pd.locator(`${MODAL} [data-testid="voice-options"]`).isVisible()));
    await pd.fill(`${MODAL} [data-testid="channel-name"]`, 'Planejamento Secreto');
    await toggle(pd, 'channel-private');
    check('"Canal privado" liga o bloqueio de "Ver o canal" para Membros', await pd.isChecked(`${MODAL} [data-testid="channel-private"]`)
      && (await pd.getAttribute(`${MODAL} [data-testid="ow-1-deny"]`, 'aria-pressed')) === 'true');
    await pd.waitForSelector(`${MODAL} [data-testid="ow-add-user"] option[value="${ana.me.id}"]`, { state: 'attached' });
    await pd.selectOption(`${MODAL} [data-testid="ow-add-user"]`, String(ana.me.id));
    await pd.click(`${MODAL} [data-testid="ow-1-allow"]`);
    check('regra para a Ana: "Ver o canal" = Permitir', (await pd.getAttribute(`${MODAL} [data-testid="ow-1-allow"]`, 'aria-pressed')) === 'true'
      && await pd.locator(`${MODAL} [data-testid="ow-target-user-${ana.me.id}"]`).count() === 1);
    await modalBtn(pd, 'Criar canal').click();
    await waitNoModal(pd);
    sec = (await serverView(dono, server.id)).channels.find((c) => c.name === 'planejamento-secreto');
    check('canal salvo com as regras certas (Membros e Moderadores sem ver; Ana liberada)', rules(sec) === `role:member:0:1 role:mod:0:1 user:${ana.me.id}:1:0`, rules(sec));
    await pd.waitForURL(new RegExp(`/app/${server.id}/${sec.id}$`), { timeout: 5000 });
    check('o dono vai direto para o canal novo', true);
    await pa.waitForSelector(`[data-testid="channel-${sec.id}"]`, { timeout: 5000 });
    check('Ana (liberada) vê o canal aparecer na hora', true);
  });

  // ---------------------------------------------------------------- 2) isolamento entre contas
  await step('mensagem no canal privado: Ana recebe; Bia não vê o canal nem recebe nada dele', async () => {
    await pa.click(`[data-testid="channel-${sec.id}"]`);
    await pa.waitForURL(new RegExp(`/app/${server.id}/${sec.id}$`));
    await pd.fill('[data-testid="composer"]', 'SEGREDO-UI combinado só com a Ana');
    await pd.keyboard.press('Enter');
    await pa.waitForSelector('.msg-content:has-text("SEGREDO-UI combinado")', { timeout: 6000 });
    check('Ana vê a mensagem do canal privado em tempo real', true);
    // controle: mensagem pública que Bia precisa receber (tudo o que veio antes já chegou)
    await dono.api('POST', `/api/channels/${geral.id}/messages`, { content: 'CONTROLE-1 público' });
    await waitGot(pb, 'CONTROLE-1');
    const leaks = (await got(pb)).filter((d) => d.includes('SEGREDO') || d.includes(`"channelId":${sec.id}`) || d.includes('planejamento-secreto'));
    check('Bia não recebeu nada do canal pelo tempo real (nem nome, nem mensagens)', leaks.length === 0, leaks.slice(0, 2).join(' | '));
    check('Bia não vê o canal na barra lateral', !(await sidebarHas(pb, sec.id)));
    await pb.fill('[data-testid="search-input"]', 'SEGREDO');
    await pb.keyboard.press('Enter');
    await pb.waitForTimeout(1200);
    check('busca da Bia não mostra a mensagem do canal privado', (await pb.locator('.msg-content:has-text("SEGREDO-UI")').count()) === 0);
    await closeModals(pb); await pb.keyboard.press('Escape');
  });

  // ---------------------------------------------------------------- 3) "+" da categoria → canal de voz com opções
  await step('"+" da categoria de voz → canal de voz com as opções de chamada', async () => {
    const head = pd.locator('.cat-head').nth(1);
    await head.hover();
    await head.locator('button[aria-label="Criar canal"]').click();
    await waitModal(pd);
    check('"+" da categoria → "Criar canal" abre a janela', (await modalTitle(pd)) === 'Criar canal');
    check('a categoria do "+" já vem escolhida', (await pd.inputValue(`${MODAL} [data-testid="channel-category"]`)) === String(catVoz.id));
    await pd.click(`${MODAL} label.radio-card:has([data-testid="channel-type-voice"])`);
    await pd.waitForSelector(`${MODAL} [data-testid="voice-options"]`, { state: 'visible' });
    const limits = await pd.$$eval(`${MODAL} [data-testid="voice-user-limit"] option`, (os) => os.map((o) => Number(o.value)));
    check(`limite de pessoas: só de "sem limite próprio" até o máximo real das chamadas (${cap})`, JSON.stringify(limits) === JSON.stringify(Array.from({ length: cap + 1 }, (_, i) => i)), limits.join(','));
    const helpText = await pd.locator(`${MODAL} [data-testid="voice-options"]`).innerText();
    check('a janela explica o máximo por chamada', helpText.includes(`no máximo ${cap} participantes`));
    const res = await pd.$$eval(`${MODAL} [data-testid="voice-screen-res"] option`, (os) => os.map((o) => o.value));
    check('resolução: só o que algum plano usa de verdade (720p e 1080p)', res.join(',') === '720p,1080p', res.join(','));
    check('permissões de voz aparecem (Falar) e as de texto somem (Enviar mensagens)',
      await pd.locator(`${MODAL} [data-testid="ow-8-deny"]`).count() === 1 && await pd.locator(`${MODAL} [data-testid="ow-2-deny"]`).count() === 0);
    await pd.fill(`${MODAL} [data-testid="channel-name"]`, 'Sala de Som');
    await pd.selectOption(`${MODAL} [data-testid="voice-user-limit"]`, '4');
    await pd.selectOption(`${MODAL} [data-testid="voice-bitrate"]`, '96000');
    await toggle(pd, 'voice-noise');
    await pd.selectOption(`${MODAL} [data-testid="voice-screen-res"]`, '720p');
    await pd.selectOption(`${MODAL} [data-testid="voice-screen-fps"]`, '60');
    await pd.click(`${MODAL} [data-testid="ow-32-deny"]`); // Membros: sem compartilhar a tela
    await modalBtn(pd, 'Criar canal').click();
    await waitNoModal(pd);
    som = (await serverView(dono, server.id)).channels.find((c) => c.name === 'Sala de Som');
    const okCfg = som && som.userLimit === 4 && som.audioBitrate === 96000 && som.noiseCancellation === false && som.screenResolution === '720p' && som.screenFps === 60 && som.categoryId === catVoz.id;
    check('canal de voz salvo com limite 4, 96 kbps, sem cancelamento de ruído, 720p a 60 fps, na categoria certa', okCfg, JSON.stringify(som && { u: som.userLimit, b: som.audioBitrate, n: som.noiseCancellation, r: som.screenResolution, f: som.screenFps, c: som.categoryId }));
    check('regra de voz salva (Membros sem compartilhar a tela)', rules(som) === 'role:member:0:32', rules(som));
  });

  // ---------------------------------------------------------------- 4) clique direito na categoria + erro na janela
  await step('clique direito na categoria → "Criar canal"; erro aparece na janela, sem aviso duplicado', async () => {
    await pd.click('.cat-head >> nth=0', { button: 'right' });
    await pd.click('.menu-pop .menu-item:has-text("Criar canal")');
    await waitModal(pd);
    check('clique direito na categoria → "Criar canal" abre a janela', (await modalTitle(pd)) === 'Criar canal');
    await pd.fill(`${MODAL} [data-testid="channel-name"]`, '###');
    await modalBtn(pd, 'Criar canal').click();
    await pd.waitForSelector(`${MODAL} .form-error:not(:empty)`, { timeout: 5000 });
    const msg = await pd.locator(`${MODAL} .form-error`).innerText();
    check('nome inválido: a janela continua aberta e explica o erro', msg.includes('Nome do canal inválido'), msg);
    check('o erro não vira também um aviso flutuante (sem duplicar)', (await pd.locator('.toast.error').count()) === 0);
    for (const [tema, attr] of [['Escuro', null], ['Meia-noite', 'darker'], ['Claro', 'light']]) {
      await pd.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
      const c = await pd.evaluate(() => window.__contrast('.modal-backdrop:not(.out) .modal .form-error'));
      const color = await pd.evaluate(() => getComputedStyle(document.querySelector('.modal-backdrop:not(.out) .modal .form-error')).color);
      const text = await pd.evaluate(() => getComputedStyle(document.querySelector('.modal-backdrop:not(.out) .modal h2')).color);
      check(`tema ${tema}: texto de erro vermelho e legível (contraste ${c}:1, mínimo 4,5)`, c >= 4.5 && color !== text, color);
    }
    await pd.evaluate(() => { delete document.documentElement.dataset.theme; });
    // janela em tela de celular: cabe sem rolagem lateral
    await pd.setViewportSize({ width: 390, height: 800 });
    await pd.waitForTimeout(300);
    const fits = await pd.evaluate(() => { const m = document.querySelector('.modal-backdrop:not(.out) .modal'); const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && m.scrollWidth <= m.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1; });
    check('janela "Criar canal" em tela de celular (390 px): cabe, sem rolagem lateral', fits);
    await pd.setViewportSize({ width: 1366, height: 860 });
    await closeModals(pd);
  });

  // ---------------------------------------------------------------- 5) engrenagem → editar, renomear, mover de categoria
  await step('engrenagem do canal → editar: renomear, tópico e mudar de categoria', async () => {
    await pd.hover(`[data-testid="channel-${sec.id}"]`);
    await pd.click(`.channel[data-channel="${sec.id}"] button[aria-label="Editar canal"]`);
    await waitModal(pd);
    check('engrenagem → janela "Editar #planejamento-secreto"', (await modalTitle(pd)) === 'Editar #planejamento-secreto');
    check('a janela abre com as regras atuais (privado, Ana liberada)', await pd.isChecked(`${MODAL} [data-testid="channel-private"]`)
      && await pd.locator(`${MODAL} [data-testid="ow-target-user-${ana.me.id}"]`).count() === 1);
    await pd.fill(`${MODAL} [data-testid="channel-name"]`, 'Planejamento Final');
    await pd.fill(`${MODAL} [data-testid="channel-topic"]`, 'Metas do trimestre');
    await pd.selectOption(`${MODAL} [data-testid="channel-category"]`, String(catVoz.id));
    await modalBtn(pd, 'Salvar').click();
    await waitNoModal(pd);
    await pd.waitForSelector('.toast:has-text("Canal salvo.")', { timeout: 5000 });
    const ch = (await serverView(dono, server.id)).channels.find((c) => c.id === sec.id);
    check('renomeado, com tópico e na outra categoria (salvo no servidor)', ch.name === 'planejamento-final' && ch.topic === 'Metas do trimestre' && ch.categoryId === catVoz.id, JSON.stringify({ n: ch.name, t: ch.topic, c: ch.categoryId }));
    check('as regras continuam as mesmas depois de editar', rules(ch) === `role:member:0:1 role:mod:0:1 user:${ana.me.id}:1:0`, rules(ch));
    await pa.waitForSelector(`[data-testid="channel-${sec.id}"] .ch-name:has-text("planejamento-final")`, { timeout: 5000 });
    check('Ana vê o nome novo na hora', true);
  });

  // ---------------------------------------------------------------- 6) clique direito no canal de voz → editar
  await step('clique direito no canal de voz → "Editar canal" abre com a configuração salva', async () => {
    await pd.click(`[data-testid="channel-${som.id}"]`, { button: 'right' });
    await pd.click('.menu-pop .menu-item:has-text("Editar canal")');
    await waitModal(pd);
    check('clique direito no canal de voz → janela "Editar Sala de Som"', (await modalTitle(pd)) === 'Editar Sala de Som');
    const vals = {
      limite: await pd.inputValue(`${MODAL} [data-testid="voice-user-limit"]`),
      bitrate: await pd.inputValue(`${MODAL} [data-testid="voice-bitrate"]`),
      ruido: await pd.isChecked(`${MODAL} [data-testid="voice-noise"]`),
      res: await pd.inputValue(`${MODAL} [data-testid="voice-screen-res"]`),
      fps: await pd.inputValue(`${MODAL} [data-testid="voice-screen-fps"]`),
    };
    check('a janela mostra o que foi salvo (cancelamento de ruído DESLIGADO aparece desligado)', vals.limite === '4' && vals.bitrate === '96000' && vals.ruido === false && vals.res === '720p' && vals.fps === '60', JSON.stringify(vals));
    check('canal de voz não tem campo de tópico', await pd.locator(`${MODAL} [data-testid="channel-topic"]`).count() === 0);
    await closeModals(pd);
  });

  // ---------------------------------------------------------------- 7) reordenar pelo menu do canal
  await step('"Mover para baixo" no menu do canal muda a ordem (na barra e no servidor)', async () => {
    const order = async () => (await serverView(dono, server.id)).channels.filter((c) => c.categoryId === catVoz.id).map((c) => c.id);
    const antes = await order();
    await pd.click(`[data-testid="channel-${antes[0]}"]`, { button: 'right' });
    await pd.click('.menu-pop .menu-item:has-text("Mover para baixo")');
    await pd.waitForTimeout(800);
    const depois = await order();
    check('o primeiro canal da categoria desceu uma posição', depois[0] === antes[1] && depois[1] === antes[0], `${antes} → ${depois}`);
    const barra = await pd.$$eval('.channel', (els) => els.map((e) => Number(e.dataset.channel)));
    check('a barra lateral mostra a nova ordem', barra.indexOf(depois[0]) < barra.indexOf(depois[1]));
  });

  // ---------------------------------------------------------------- 8) excluir pela janela
  await step('excluir canal pela janela (com confirmação): some para todos', async () => {
    const tmp = (await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'temporario', type: 'text' })).body.channel;
    await pa.waitForSelector(`[data-testid="channel-${tmp.id}"]`, { timeout: 5000 });
    await pd.hover(`[data-testid="channel-${tmp.id}"]`);
    await pd.click(`.channel[data-channel="${tmp.id}"] button[aria-label="Editar canal"]`);
    await waitModal(pd);
    const outline = await pd.evaluate(() => window.__contrast('.modal-backdrop:not(.out) .modal .btn.danger-outline'));
    await modalBtn(pd, 'Excluir canal').click();
    await pd.waitForSelector(`${MODAL} .btn.danger`, { timeout: 5000 });
    const contrasts = [];
    for (const [tema, attr] of [['Escuro', null], ['Meia-noite', 'darker'], ['Claro', 'light']]) {
      await pd.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
      contrasts.push([tema, await pd.evaluate(() => window.__contrast('.modal-backdrop:not(.out) .modal .btn.danger'))]);
    }
    await pd.evaluate(() => { delete document.documentElement.dataset.theme; });
    check('botão "Excluir canal" (contorno) legível no tema Escuro', outline >= 4.5, `${outline}:1`);
    check('botão de confirmar exclusão legível nos três temas (≥ 4,5:1)', contrasts.every(([, c]) => c >= 4.5), contrasts.map(([t, c]) => `${t} ${c}:1`).join(', '));
    await pd.locator(`${MODAL} .btn.danger`).click();
    await waitNoModal(pd);
    await pd.waitForSelector('.toast:has-text("Canal excluído.")', { timeout: 5000 });
    await pa.waitForSelector(`[data-testid="channel-${tmp.id}"]`, { state: 'detached', timeout: 5000 });
    const still = (await serverView(dono, server.id)).channels.some((c) => c.id === tmp.id);
    check('canal excluído: sai da barra do dono e da Ana, e do servidor', !(await sidebarHas(pd, tmp.id)) && !still);
  });

  // ---------------------------------------------------------------- 9) canal sem "enviar mensagens"
  await step('canal em que membros não podem enviar: caixa de mensagem bloqueada, e liberada na hora', async () => {
    const avisos = (await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'avisos', type: 'text', permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 2 }] })).body.channel;
    await pa.waitForSelector(`[data-testid="channel-${avisos.id}"]`, { timeout: 5000 });
    await pa.click(`[data-testid="channel-${avisos.id}"]`);
    await pa.waitForSelector('[data-testid="composer"]');
    const blocked = await pa.evaluate(() => { const t = document.querySelector('[data-testid="composer"]'); return { off: t.disabled, ph: t.placeholder }; });
    check('Ana vê a caixa desativada com o motivo', blocked.off && blocked.ph === 'Você não tem permissão para enviar mensagens neste canal.', JSON.stringify(blocked));
    await dono.api('PATCH', `/api/channels/${avisos.id}`, { permissionOverwrites: [] });
    await pa.waitForFunction(() => !document.querySelector('[data-testid="composer"]').disabled, null, { timeout: 5000 });
    await pa.fill('[data-testid="composer"]', 'agora posso falar');
    await pa.keyboard.press('Enter');
    let sent = false;
    for (let i = 0; i < 20 && !sent; i++) {
      sent = (await dono.api('GET', `/api/channels/${avisos.id}/messages`)).body.messages.some((m) => m.content === 'agora posso falar');
      if (!sent) await pd.waitForTimeout(250);
    }
    check('liberado pelo dono: a caixa volta na hora (sem recarregar) e a mensagem é enviada', sent);
  });

  // ---------------------------------------------------------------- 10) "gerenciar este canal" para a Ana
  await step('"gerenciar este canal" dado à Ana pela janela: ela edita só esse canal', async () => {
    await pd.hover(`[data-testid="channel-${geral.id}"]`);
    await pd.click(`.channel[data-channel="${geral.id}"] button[aria-label="Editar canal"]`);
    await waitModal(pd);
    await pd.waitForSelector(`${MODAL} [data-testid="ow-add-user"] option[value="${ana.me.id}"]`, { state: 'attached' });
    await pd.selectOption(`${MODAL} [data-testid="ow-add-user"]`, String(ana.me.id));
    await pd.click(`${MODAL} [data-testid="ow-64-allow"]`);
    await modalBtn(pd, 'Salvar').click();
    await waitNoModal(pd);
    await pa.waitForFunction((id) => !!document.querySelector(`.channel[data-channel="${id}"] button[aria-label="Editar canal"]`), geral.id, { timeout: 5000 });
    check('Ana passa a ter a engrenagem no canal que gerencia', true);
    check('e não nos outros', await pa.locator(`.channel[data-channel="${voz.id}"] button[aria-label="Editar canal"]`).count() === 0);
    await pa.click(`[data-testid="channel-${geral.id}"]`, { button: 'right' });
    const items = await pa.$$eval('.menu-pop .menu-item', (els) => els.map((e) => e.textContent));
    check('menu do canal da Ana: "Editar canal", sem "Mover" (reordenar é de quem gerencia os canais do servidor)', items.includes('Editar canal') && !items.some((t) => t.startsWith('Mover')), items.join(', '));
    await pa.click('.menu-pop .menu-item:has-text("Editar canal")');
    await waitModal(pa);
    await pa.fill(`${MODAL} [data-testid="channel-name"]`, 'geral da ana');
    await modalBtn(pa, 'Salvar').click();
    await waitNoModal(pa);
    const ch = (await serverView(dono, server.id)).channels.find((c) => c.id === geral.id);
    check('Ana renomeou o canal pela janela', ch.name === 'geral-da-ana', ch.name);
  });

  // ---------------------------------------------------------------- 11) Ana perde o acesso com o canal aberto
  await step('Ana perde o acesso com o canal privado aberto: sai dele na hora e não recebe mais nada', async () => {
    await pa.click(`[data-testid="channel-${sec.id}"]`);
    await pa.waitForURL(new RegExp(`/app/${server.id}/${sec.id}$`));
    await pd.hover(`[data-testid="channel-${sec.id}"]`);
    await pd.click(`.channel[data-channel="${sec.id}"] button[aria-label="Editar canal"]`);
    await waitModal(pd);
    await pd.click(`${MODAL} [data-testid="ow-remove-${ana.me.id}"]`);
    await modalBtn(pd, 'Salvar').click();
    await waitNoModal(pd);
    await pa.waitForSelector(`[data-testid="channel-${sec.id}"]`, { state: 'detached', timeout: 5000 });
    await pa.waitForFunction((id) => !location.pathname.endsWith('/' + id), sec.id, { timeout: 5000 });
    check('o canal some da barra da Ana e ela é levada para fora dele', (await pa.locator('.msg-content:has-text("SEGREDO-UI")').count()) === 0);
    const idx = (await got(pa)).length;
    await dono.api('POST', `/api/channels/${sec.id}/messages`, { content: 'SEGREDO-DEPOIS da saída' });
    await dono.api('POST', `/api/channels/${geral.id}/messages`, { content: 'CONTROLE-2 público' });
    await waitGot(pa, 'CONTROLE-2');
    const after = (await got(pa)).slice(idx).filter((d) => d.includes('SEGREDO') || d.includes(`"channelId":${sec.id}`));
    check('depois de perder o acesso, nada do canal chega à Ana', after.length === 0, after.slice(0, 2).join(' | '));
  });

  // ---------------------------------------------------------------- 12) chamada: cancelamento de ruído e "falar"
  await step('chamada: o cancelamento de ruído do canal vale no microfone, inclusive quando muda com a chamada aberta', async () => {
    await pa.evaluate(() => { window.__gum = []; });
    await pa.click(`[data-testid="channel-${som.id}"]`);
    await pa.waitForFunction(() => (window.__gum || []).some((c) => c.audio), null, { timeout: 8000 });
    const first = await pa.evaluate(() => window.__gum.filter((c) => c.audio).at(-1).audio.noiseSuppression);
    check('canal com cancelamento DESLIGADO: o microfone é pedido sem supressão de ruído', first === false, String(first));
    await pd.waitForSelector(`.channel[data-channel="${som.id}"] .ch-count`, { timeout: 6000 });
    const count = await pd.locator(`.channel[data-channel="${som.id}"] .ch-count`).innerText();
    check('a barra mostra ocupação contra o limite do canal (1/4)', count === '1/4', count);
    await dono.api('PATCH', `/api/channels/${som.id}`, { noiseCancellation: true });
    await pa.waitForFunction(() => window.__gum.filter((c) => c.audio).at(-1).audio.noiseSuppression === true, null, { timeout: 8000 });
    check('o dono liga o cancelamento com a chamada aberta: o microfone é pego de novo com supressão', true);

    await dono.api('PATCH', `/api/channels/${som.id}`, { permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 8 | 32 }] });
    await pa.waitForSelector('.toast:has-text("não tem mais permissão para falar")', { timeout: 6000 });
    const st = (await dono.api('GET', `/api/voice/${som.id}`)).body.participants.find((p) => p.userId === ana.me.id);
    check('perder "falar" na chamada: aviso na tela e microfone desligado no servidor', st && st.muted === true, JSON.stringify(st));

    await dono.api('PATCH', `/api/channels/${som.id}`, { permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(dono.me.id), allow: 1, deny: 0 }] });
    await pa.waitForSelector(`[data-testid="channel-${som.id}"]`, { state: 'detached', timeout: 6000 });
    const kicked = await pa.locator('.toast:has-text("Você não tem mais acesso a este canal de voz.")').count();
    check('perder "ver o canal" na chamada: sai da chamada com um único aviso (sem duplicar)', kicked === 1, `avisos: ${kicked}`);
    const left = (await dono.api('GET', `/api/voice/${som.id}`)).body.participants.some((p) => p.userId === ana.me.id);
    check('e o servidor tirou a Ana da sala', !left);
  });

  check('nenhum erro de JavaScript nas três contas', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
