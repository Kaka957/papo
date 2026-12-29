// Auditoria visual final (Etapa 11) em navegador real: as telas principais nas 9 larguras pedidas (1920, 1440, 1366,
// 1280, 1024, 820, 768, 390 e 360 px) e nos 3 temas (Escuro, Meia-noite, Claro). Em cada combinação confere:
//  - sem rolagem lateral na página;
//  - nenhum botão, link ou campo cortado pela borda da janela (fora de uma área com rolagem própria);
//  - nenhum botão, aba, rótulo ou título com texto cortado sem reticências;
//  - nenhum "undefined", "null", "NaN" ou "[object Object]" visível;
//  - nenhuma área interna rolando de lado sem querer (só barras de abas e blocos de código podem);
//  - contraste AA de todo texto e ícone visível (o mesmo auditor do design-system.e2e.mjs);
//  - nenhum erro de JavaScript.
// Depois, vazamentos: trocar de canal, abrir/fechar Configurações e o perfil completo, 25 vezes cada, sem acumular ouvintes
// de eventos, nós do DOM, intervalos nem memória; e soltar 1 arquivo no chat depois de tantas trocas vira 1 anexo.
// Telas: conversa de servidor, conversa direta, amigos, perfil completo, Configurações (Minha conta, Aparência),
// Papo Plus, central de denúncias, painel administrativo, registro de atividades do servidor e chamada (palco).
// O Friend-PC tem a sua própria varredura de larguras e temas (friendpc.e2e.mjs).
//   npm run test:e2e -- auditoria-final.e2e.mjs   (SHOTS=pasta salva uma captura de cada combinação)
//   AUD_TELAS=plus,denuncias,chamada,vazamentos   roda só as partes indicadas (para conferir uma correção)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch({ fakeMedia: true });
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const WIDTHS = [1920, 1440, 1366, 1280, 1024, 820, 768, 390, 360];
const HEIGHT = (w) => (w <= 430 ? 800 : w <= 820 ? 1000 : w >= 1920 ? 1080 : 860);
const THEMES = [['escuro', null], ['meia-noite', 'darker'], ['claro', 'light']];
const jsErrors = [];

const dsFile = fs.readFileSync(new URL('./design-system.e2e.mjs', import.meta.url), 'utf8');
const dsAt = dsFile.indexOf('const DS = () => {');
const DS_SRC = dsFile.slice(dsAt + 'const DS = '.length, dsFile.indexOf('\n};', dsAt) + 2);

async function person(username, displayName) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  await ctx.addInitScript({ content: `(${DS_SRC})();` });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const api = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    const t = await x.text();
    let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; }
    if (x.status() >= 300) throw new Error(`${method} ${url} -> ${x.status()} ${t}`);
    return body;
  };
  return { ctx, api, me: me.user, username };
}

// Medidas de layout de uma tela (rodam na página).
const LAYOUT = () => {
  const W = innerWidth;
  const desc = (el) => {
    const own = el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => '.' + c).join('');
    const ctx = el.closest('[data-testid]')?.dataset.testid || el.parentElement?.closest('[class]')?.classList[0] || '';
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    return `${ctx ? ctx + ' › ' : ''}${own}${label ? ` "${label}"` : ''}`;
  };
  const opacityOf = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    return opacityOf(el) > 0.05;
  };
  const clipper = (el) => {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return e;
    }
    return null;
  };
  const out = { hscroll: document.scrollingElement.scrollWidth > W + 1, scrollW: document.scrollingElement.scrollWidth, off: [], cut: [], bad: [], areas: [], spill: [] };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || p.closest('script, style, textarea, code, pre, .msg-content')) continue;
    if (/\b(undefined|null|NaN)\b|\[object Object\]/.test(n.textContent) && vis(p)) out.bad.push(desc(p) + ': ' + n.textContent.trim().slice(0, 60));
  }
  for (const el of document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], .settings-tab')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    const partlyOut = (r.left < -1 && r.right > 1) || (r.right > W + 1 && r.left < W - 1);
    if (!partlyOut) continue;
    const c = clipper(el);
    if (c) { const a = c.getBoundingClientRect(); if (a.left >= -1 && a.right <= W + 1) continue; } // área com rolagem própria, inteira na tela
    out.off.push(desc(el) + ` [${Math.round(r.left)}..${Math.round(r.right)} de ${W}]`);
  }
  for (const el of document.querySelectorAll('button, .btn, .settings-tab, label, h1, h2, h3, [role="tab"]')) {
    if (!vis(el) || !el.textContent.trim()) continue;
    if (el.scrollWidth <= el.clientWidth + 2) continue;
    const cs = getComputedStyle(el);
    if (cs.textOverflow === 'ellipsis' || /(auto|scroll)/.test(cs.overflowX)) continue;
    if ([...el.querySelectorAll('*')].some((k) => getComputedStyle(k).textOverflow === 'ellipsis' && k.scrollWidth > k.clientWidth)) continue;
    out.cut.push(desc(el) + ` (${el.scrollWidth}>${el.clientWidth})`);
  }
  // áreas com rolagem LATERAL própria: barras de abas e blocos de código podem rolar de lado (só listadas, para conferência);
  // qualquer outra área que role de lado é falha (ex.: o "ESC" das Configurações empurrado 6 px para fora em Denúncias)
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (!/(auto|scroll)/.test(cs.overflowX) || el.scrollWidth <= el.clientWidth + 1 || !vis(el)) continue;
    // o que passa da borda direita (o maior), para saber o que causa a rolagem
    const edge = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth; // borda visível (sem a barra de rolagem)
    let worst = null;
    for (const k of el.querySelectorAll('*')) { const kr = k.getBoundingClientRect(); if (kr.width > 0 && kr.right > edge + 1 && (!worst || kr.right > worst.r)) worst = { k, r: kr.right }; }
    const line = desc(el) + ` (${el.scrollWidth}>${el.clientWidth})` + (worst ? ` ← ${desc(worst.k)} até ${Math.round(worst.r - edge)}px além` : '');
    (el.matches('.admin-tabs, [role="tablist"], pre, code') ? out.areas : out.spill).push(line);
  }
  out.areas = [...new Set(out.areas)].slice(0, 6);
  return out;
};

const setTheme = (pg, attr) => pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
const settle = (pg) => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120)))));

/** Abre a tela `screen.open` em cada largura e confere os 3 temas. Devolve as falhas encontradas. */
async function sweep(pg, screen, problems, contrast) {
  for (const w of WIDTHS) {
    await pg.setViewportSize({ width: w, height: HEIGHT(w) });
    await screen.open(pg, w);
    await settle(pg);
    for (const [tema, attr] of THEMES) {
      await setTheme(pg, attr);
      await settle(pg);
      const m = await pg.evaluate(LAYOUT);
      const where = `${screen.name} ${w}px ${tema}`;
      if (m.hscroll) problems.push(`${where}: rolagem lateral (${m.scrollW}px)`);
      for (const x of m.off) problems.push(`${where}: fora da janela ${x}`);
      for (const x of m.cut) problems.push(`${where}: texto cortado ${x}`);
      for (const x of m.bad) problems.push(`${where}: texto técnico ${x}`);
      if (m.areas.length) screen.areas.add(`${w}px ${tema}: ` + m.areas.join(' | '));
      for (const x of m.spill) problems.push(`${where}: área transborda de lado ${x}`);
      const a = await pg.evaluate((sel) => window.__ds.audit(sel), screen.root || 'body');
      contrast.n += a.texts + a.icons;
      for (const f of a.fails) contrast.fails.push(`${where}: ${f.kind} ${f.where}${f.text ? ` "${f.text}"` : ''} ${f.ratio}:1 (mín. ${f.need})`);
      if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, `${screen.name}-${w}-${tema}.png`) });
    }
    await setTheme(pg, null);
    if (screen.close) await screen.close(pg);
  }
}

let failed = false;
try {
  // ---------------------------------------------------------------- dados de teste (com nomes compridos de propósito)
  const ana = await person('ana_aud_' + sfx, 'Ana Beatriz Albuquerque Figueira');
  const bia = await person('bia_aud_' + sfx, 'Bia');
  const caio = await person('caio_aud_' + sfx, 'Caio');
  const cli = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../../scripts/admin.js', import.meta.url)), 'tornar-admin', ana.username], { encoding: 'utf8', env: process.env });
  check('preparação: Ana vira administradora pela linha de comando', cli.status === 0, (cli.stdout + cli.stderr).trim().split('\n').pop());
  await ana.api('POST', `/api/admin/users/${ana.me.id}/plus`, { action: 'grant', days: 30, note: 'auditoria visual' });
  const { server } = await ana.api('POST', '/api/servers', { name: 'Servidor de Testes com um Nome Bem Comprido Mesmo' });
  const longCh = (await ana.api('POST', `/api/servers/${server.id}/channels`, { type: 'text', name: 'canal-com-um-nome-muito-comprido-para-ver-o-corte', topic: 'Um tópico também comprido, para conferir o corte do cabeçalho do canal em telas estreitas.' })).channel;
  await ana.api('POST', `/api/servers/${server.id}/channels`, { type: 'text', name: 'equipe', permissionOverwrites: [{ targetType: 'role', targetId: 'member', deny: 1 }] });
  const text = server.channels.find((c) => c.type === 'text');
  const voiceCh = server.channels.find((c) => c.type === 'voice');
  const code = (await ana.api('POST', `/api/servers/${server.id}/invites`, {})).invite.code;
  await bia.api('POST', `/api/invites/${code}`); await caio.api('POST', `/api/invites/${code}`);
  await ana.api('PATCH', `/api/servers/${server.id}/members/${bia.me.id}`, { role: 'mod' });
  await ana.api('POST', `/api/channels/${text.id}/messages`, { content: 'Bom dia! Link comprido: https://exemplo.com.br/um/caminho/bem/comprido/que/nao/pode/estourar/a/tela?com=parametros&mais=parametros' });
  const bm = await bia.api('POST', `/api/channels/${text.id}/messages`, { content: 'Palavrasemespacosmuitocompridaparaverseaconversaquebraalinhacorretamentesemrolagemlateral e **negrito** e `código`' });
  await ana.api('POST', `/api/channels/${text.id}/messages`, { content: 'Respondendo com @' + bia.username, replyTo: bm.message.id });
  await ana.api('PUT', `/api/messages/${bm.message.id}/reactions`, { emoji: '👍' });
  await caio.api('POST', `/api/messages/${bm.message.id}/report`, { reason: 'Teste da auditoria visual: denúncia de exemplo.' });
  await ana.api('POST', `/api/channels/${longCh.id}/messages`, { content: 'Mensagem no canal de nome comprido.' });
  await ana.api('POST', '/api/friends/request', { userId: bia.me.id });
  await bia.api('POST', `/api/friends/${ana.me.id}/accept`);
  const { dm } = await ana.api('POST', '/api/dms', { userId: bia.me.id });
  await ana.api('POST', `/api/channels/${dm.id}/messages`, { content: 'Oi, Bia! Tudo certo para a reunião?' });
  await bia.api('POST', `/api/channels/${dm.id}/messages`, { content: 'Tudo! Até já.' });

  const pg = await ana.ctx.newPage();
  pg.on('pageerror', (e) => jsErrors.push(e.message));
  const go = async (url, sel) => { await pg.goto(BASE + url); await pg.waitForSelector(sel, { timeout: 20000 }); };
  const settings = async (tab, sel) => {
    await pg.evaluate(async (t) => { const m = await import('/js/settings.js'); m.openUserSettings(t); }, tab);
    await pg.waitForSelector('.settings-overlay .settings-tab[data-tab]');
    await pg.waitForSelector(sel, { timeout: 15000 });
  };
  const closeOverlays = async () => {
    for (let i = 0; i < 3 && await pg.locator('.settings-overlay, .modal-backdrop:not(.out)').count(); i++) { await pg.keyboard.press('Escape'); await pg.waitForTimeout(250); }
  };
  const SCREENS = [
    { name: 'conversa-servidor', open: (p) => go(`/app/${server.id}/${text.id}`, '[data-testid="msg"]') },
    { name: 'canal-nome-comprido', open: (p) => go(`/app/${server.id}/${longCh.id}`, '[data-testid="msg"]') },
    { name: 'conversa-direta', open: (p) => go(`/app/@me/${dm.id}`, '[data-testid="msg"]') },
    { name: 'amigos', open: (p) => go('/app/@me', '.me-tools') },
    { name: 'perfil', open: async () => { await go(`/app/${server.id}/${text.id}`, '.me-tools'); await pg.evaluate(async ([u, s]) => { const m = await import('/js/profile.js'); await m.openFullProfile(u, s); }, [bia.me.id, server.id]); await pg.waitForSelector('.profile-modal'); }, close: closeOverlays },
    { name: 'config-conta', open: async () => { await go('/app/@me', '.me-tools'); await settings('conta', '.settings-tab[data-tab="conta"].active'); }, close: closeOverlays },
    { name: 'config-aparencia', open: async () => { await go('/app/@me', '.me-tools'); await settings('aparencia', '.settings-tab[data-tab="aparencia"].active'); }, close: closeOverlays },
    { name: 'plus', open: async () => { await go('/app/@me', '.me-tools'); await settings('plus', '.settings-tab[data-tab="plus"].active'); }, close: closeOverlays },
    { name: 'denuncias', open: async () => { await go('/app/@me', '.me-tools'); await settings('denuncias', '.settings-tab[data-tab="denuncias"].active'); }, close: closeOverlays },
    { name: 'admin', open: async () => { await go('/app/@me', '.me-tools'); await settings('admin', '[data-testid="admin-stats"] .admin-stat'); }, close: closeOverlays },
    {
      name: 'registro-atividades',
      open: async () => {
        await go(`/app/${server.id}/${text.id}`, '.me-tools');
        await pg.evaluate(async (sid) => { const { S } = await import('/js/state.js'); const m = await import('/js/serverSettings.js'); m.openServerSettings(S.servers.get ? S.servers.get(sid) : S.servers.find((s) => s.id === sid)); }, server.id);
        await pg.click('.settings-tab[data-tab="atividades"]');
        await pg.waitForSelector('.settings-tab[data-tab="atividades"].active');
        await pg.waitForTimeout(400);
      },
      close: closeOverlays,
    },
  ];
  // AUD_TELAS=plus,denuncias roda só essas telas (para conferir uma correção sem a varredura inteira)
  const only = (process.env.AUD_TELAS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (only.length) SCREENS.splice(0, SCREENS.length, ...SCREENS.filter((s) => only.includes(s.name)));
  for (const s of SCREENS) s.areas = new Set();
  const problems = [];
  const contrast = { n: 0, fails: [] };
  for (const s of SCREENS) {
    try { await sweep(pg, s, problems, contrast); } catch (e) { problems.push(`${s.name}: não abriu (${e.message.split('\n')[0]})`); }
  }

  // ---------------------------------------------------------------- chamada (palco), sozinha na sala, câmera de teste
  const call = { name: 'chamada', areas: new Set(), open: async () => {
    await pg.evaluate(async () => { const v = await import('/js/voice.js'); v.openStage(); });
    await pg.waitForSelector('.stage-controls', { timeout: 15000 });
    await pg.waitForTimeout(300);
  } };
  if (!only.length || only.includes('chamada')) try {
    await pg.setViewportSize({ width: 1366, height: 860 });
    await go(`/app/${server.id}/${text.id}`, `[data-testid="channel-${voiceCh.id}"]`);
    await pg.click(`[data-testid="channel-${voiceCh.id}"]`);
    await pg.waitForSelector('[data-testid="voice-panel"]', { timeout: 20000 });
    await sweep(pg, call, problems, contrast);
  } catch (e) { problems.push(`chamada: não abriu (${e.message.split('\n')[0]})`); }
  await pg.close(); // sai da chamada

  // ---------------------------------------------------------------- vazamentos: as mesmas ações muitas vezes
  // Troca de canal, Configurações e perfil completo, 3 voltas de aquecimento e depois 25. Depois de coletar o lixo, ouvintes de
  // eventos, nós do DOM, intervalos ativos e memória do JS não podem crescer volta a volta.
  let leak = null;
  let dropped = null;
  if (!only.length || only.includes('vazamentos')) try {
    const p2 = await ana.ctx.newPage();
    p2.on('pageerror', (e) => jsErrors.push(e.message));
    await p2.addInitScript(() => {
      const live = new Set(); window.__liveIntervals = live;
      const si = window.setInterval, ci = window.clearInterval, ct = window.clearTimeout;
      window.setInterval = function (...a) { const id = si.apply(this, a); live.add(id); return id; };
      window.clearInterval = function (id) { live.delete(id); return ci.call(this, id); };
      window.clearTimeout = function (id) { live.delete(id); return ct.call(this, id); };
    });
    // esperas sem ElementHandle: um handle guardado segura o elemento (e a tela inteira) na memória e falsearia a medida
    const W = (sel, o) => p2.locator(sel).first().waitFor(o);
    await p2.setViewportSize({ width: 1366, height: 860 });
    await p2.goto(`${BASE}/app/${server.id}/${text.id}`);
    await W('[data-testid="msg"]', { timeout: 20000 });
    const cdp = await ana.ctx.newCDPSession(p2);
    await cdp.send('Performance.enable');
    const measure = async () => {
      for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
      const { metrics } = await cdp.send('Performance.getMetrics');
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      return { listeners: m.JSEventListeners, nodes: m.Nodes, heapMB: m.JSHeapUsedSize / 1048576, intervals: await p2.evaluate(() => window.__liveIntervals.size) };
    };
    const openChannel = async (id) => {
      await p2.click(`[data-testid="channel-${id}"]`);
      await W(`[data-testid="channel-${id}"][aria-current="page"]`);
      await W('[data-testid="msg"]');
    };
    const escapeAll = async (sel) => { for (let i = 0; i < 4 && await p2.locator(sel).count(); i++) { await p2.keyboard.press('Escape'); await p2.waitForTimeout(200); } };
    const ACTIONS = {
      'trocar de canal': async () => { await openChannel(longCh.id); await openChannel(text.id); },
      'Configurações': async () => {
        await p2.evaluate(async () => { const m = await import('/js/settings.js'); m.openUserSettings('conta'); });
        await W('.settings-overlay .settings-tab[data-tab="conta"].active');
        await escapeAll('.settings-overlay');
      },
      'perfil completo': async () => {
        await p2.evaluate(async ([u, s]) => { const m = await import('/js/profile.js'); await m.openFullProfile(u, s); }, [bia.me.id, server.id]);
        await W('.profile-modal');
        await escapeAll('.profile-modal');
      },
    };
    leak = [];
    for (const [name, act] of Object.entries(ACTIONS)) {
      for (let i = 0; i < 3; i++) await act();
      const before = await measure();
      for (let i = 0; i < 25; i++) await act();
      leak.push({ name, before, after: await measure() });
    }
    // Depois de tantas trocas de canal, soltar UM arquivo no chat vira UM anexo (antes da Etapa 11 os ouvintes de arrastar e
    // soltar acumulavam a cada conversa aberta e o mesmo arquivo entrava uma vez por conversa visitada).
    await p2.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['conteúdo de teste'], 'um-arquivo.txt', { type: 'text/plain' }));
      const area = document.querySelector('section.chat');
      for (const type of ['dragenter', 'dragover', 'drop']) area.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await W('[data-testid="att-chip"]');
    await p2.waitForTimeout(300);
    dropped = { chips: await p2.locator('[data-testid="att-chip"]').count(), overlayHidden: await p2.locator('section.chat > .drop-overlay.hidden').count(), overlays: await p2.locator('.drop-overlay').count() };
    await p2.close();
  } catch (e) { problems.push(`vazamentos: não rodou (${e.message.split('\n')[0]})`); }

  const nScreens = SCREENS.length + (!only.length || only.includes('chamada') ? 1 : 0);
  const combos = nScreens * WIDTHS.length * THEMES.length;
  const by = (re) => problems.filter((p) => re.test(p));
  check(`${nScreens} telas × ${WIDTHS.length} larguras × 3 temas (${combos} combinações) abriram`, !by(/não abriu/).length, by(/não abriu/).join(' || '));
  check('nenhuma combinação com rolagem lateral na página', !by(/rolagem lateral/).length, by(/rolagem lateral/).slice(0, 12).join(' || '));
  check('nenhum botão, link ou campo cortado pela borda da janela', !by(/fora da janela/).length, by(/fora da janela/).slice(0, 12).join(' || '));
  check('nenhuma área rola de lado sem querer (só barras de abas e blocos de código)', !by(/transborda de lado/).length, by(/transborda de lado/).slice(0, 12).join(' || '));
  check('nenhum botão, aba, rótulo ou título com texto cortado sem reticências', !by(/texto cortado/).length, by(/texto cortado/).slice(0, 12).join(' || '));
  check('nenhum "undefined", "null", "NaN" ou "[object Object]" na tela', !by(/texto técnico/).length, by(/texto técnico/).slice(0, 12).join(' || '));
  check(`contraste AA em todo texto e ícone visível (${contrast.n} medições)`, !contrast.fails.length, [...new Set(contrast.fails)].slice(0, 12).join(' || '));
  check('nenhum erro de JavaScript em toda a varredura', !jsErrors.length, jsErrors.slice(0, 5).join(' || '));
  if (!only.length || only.includes('vazamentos')) {
    const delta = (l) => ({ listeners: l.after.listeners - l.before.listeners, nodes: l.after.nodes - l.before.nodes, heapMB: l.after.heapMB - l.before.heapMB, intervals: l.after.intervals - l.before.intervals });
    const fmt = (x) => `${x.listeners} ouvintes, ${x.nodes} nós, ${x.intervals} intervalos, ${x.heapMB.toFixed(1)} MB`;
    const info = leak ? leak.map((l) => `${l.name}: +${fmt(delta(l))} (de ${fmt(l.before)})`).join(' || ') : by(/vazamentos/).join(' ');
    const all = (fn) => !!leak && leak.length === 3 && leak.every((l) => fn(delta(l)));
    check('25 vezes cada (trocar canal, Configurações, perfil): ouvintes de eventos não acumulam', all((d) => d.listeners <= 25), info);
    check('25 vezes cada: nós do DOM não acumulam (telas fechadas são liberadas)', all((d) => d.nodes <= 600), info);
    check('25 vezes cada: nenhum intervalo (timer) esquecido', all((d) => d.intervals <= 0), info);
    check('25 vezes cada: memória do JS estável depois de coletar o lixo (≤ 4 MB a mais)', all((d) => d.heapMB <= 4), info);
    check('depois de 56 trocas de canal, soltar 1 arquivo no chat vira 1 anexo (e há uma só camada "Solte para enviar", escondida)', !!dropped && dropped.chips === 1 && dropped.overlays === 1 && dropped.overlayHidden === 1, JSON.stringify(dropped));
  }
  const areas = [...SCREENS, call].filter((s) => s.areas.size).map((s) => `${s.name} (${s.areas.size}×) ${[...s.areas][0]}`);
  console.log('  (barras com rolagem lateral de propósito, para conferência:', areas.length ? areas.join(' || ') : 'nenhuma', ')');
} catch (e) {
  failed = true;
  console.log('FALHOU', e.stack || e.message);
} finally {
  await browser.close();
}
console.log(ok() && !failed ? `\nauditoria-final: tudo certo` : `\nauditoria-final: há falhas`);
process.exit(ok() && !failed ? 0 : 1);
