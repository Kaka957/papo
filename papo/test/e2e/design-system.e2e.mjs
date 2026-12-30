// Design system em navegador real (Etapa 3: fundação visual). Tudo medido no Chrome, com o CSS de verdade:
//  - tokens: os obrigatórios existem nos três temas (Escuro, Meia-noite, Claro) e os componentes usam os do tema;
//  - contraste WCAG AA da matriz de tokens (texto ≥ 4,5:1; bordas de campos, foco, ícones e indicadores ≥ 3:1),
//    com transparências e color-mix compostas de verdade (canvas) sobre a superfície;
//  - contraste de TODO texto visível e de todo ícone nas telas reais: entrada, conversa (menção, não lidas, código,
//    link, citação), lista lateral com contador de menções, configurações (todas as seções), janela, confirmação de
//    perigo, avisos (toasts), menus, amigos, chamada com tela compartilhada ("AO VIVO"), microfone silenciado
//    (barra do usuário, lista do canal de voz e bloco da chamada) e o botão de desligar; páginas legais;
//  - foco visível em cada parada do Tab; dica (tooltip) também pelo teclado; Esc fecha janelas; na janela o foco
//    começa dentro, o Tab não escapa e volta para quem abriu; estado desabilitado; movimento reduzido;
//  - fonte Inter carregada do próprio servidor; telas de celular (360 e 390 px) sem rolagem lateral;
//  - botão ocupado (aria-busy + indicador); nenhum erro de JavaScript.
//   npm run test:e2e -- design-system.e2e.mjs
// SHOTS=pasta salva capturas de cada tela em cada tema (para a revisão visual).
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
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const jsErrors = [];
const MODAL = '.modal-backdrop:not(.out) .modal';
const THEMES = [['Escuro', null], ['Meia-noite', 'darker'], ['Claro', 'light']];
const cliPath = fileURLToPath(new URL('../../scripts/admin.js', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', cliPath, ...args], { encoding: 'utf8', env: process.env });

// Ferramentas de medição injetadas na página (window.__ds).
const DS = () => {
  const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const invalid = new Set();
  const alphaOf = (c) => {
    if (!c || c === 'transparent') return 0;
    let m = /rgba?\(([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) * (p[3].endsWith('%') ? 0.01 : 1) : 1; }
    m = /color\([a-z0-9-]+\s+([^)]+)\)/.exec(c);
    if (m) { const s = m[1].split('/'); return s[1] ? parseFloat(s[1]) : 1; }
    return 1;
  };
  // Compõe camadas (de baixo para cima) como o navegador pinta e devolve o RGB final.
  const comp = (layers) => {
    cx.globalAlpha = 1; cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = '#000'; cx.fillRect(0, 0, 1, 1);
    for (const l of layers) {
      const [color, op = 1] = Array.isArray(l) ? l : [l];
      cx.fillStyle = 'rgba(1, 2, 3, 0)'; const before = cx.fillStyle;
      cx.fillStyle = color;
      if (cx.fillStyle === before && alphaOf(color) > 0) invalid.add(color);
      cx.globalAlpha = op; cx.fillRect(0, 0, 1, 1); cx.globalAlpha = 1;
    }
    const d = cx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const probe = document.createElement('span');
  probe.style.cssText = 'position:fixed;left:-99px;top:-99px;pointer-events:none';
  const resolve = (v, host = document.body) => {
    if (probe.parentElement !== host) host.append(probe);
    probe.style.color = ''; probe.style.color = v;
    const out = getComputedStyle(probe).color;
    return out;
  };
  const splitTop = (s) => { const out = []; let d = 0; let cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
  const COLORS = /(rgba?\([^)]*\)|color\([^)]*\))/gi;
  // Pilhas de fundo atrás de um elemento (uma por cor de degradê); null = há uma imagem atrás (fora da conta).
  const stacksOf = (el) => {
    const chain = [];
    let opaque = false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const imgs = cs.backgroundImage && cs.backgroundImage !== 'none' ? splitTop(cs.backgroundImage) : [];
      const sizes = splitTop(cs.backgroundSize || 'auto');
      let grad = null;
      for (let i = 0; i < imgs.length; i++) {
        if (/url\(/.test(imgs[i])) return null;
        const sz = sizes[i % sizes.length] || 'auto';
        const hpx = /(\d+(?:\.\d+)?)px\s*$/.exec(sz);
        if (hpx && parseFloat(hpx[1]) <= 2) continue; // filete de luz de 1px (surface-sheen): não fica atrás do texto
        const stops = (imgs[i].match(COLORS) || []).filter((c) => alphaOf(c) > 0);
        if (stops.length) grad = (grad || []).concat(stops);
      }
      const a = alphaOf(cs.backgroundColor);
      chain.push({ bc: a > 0 ? cs.backgroundColor : null, grad });
      if (a >= 0.999) { opaque = true; break; }
    }
    let stacks = [opaque ? [] : [resolve('var(--bg-0)')]];
    for (let i = chain.length - 1; i >= 0; i--) {
      const { bc, grad } = chain[i];
      if (bc) stacks = stacks.map((s) => [...s, bc]);
      if (grad) stacks = stacks.flatMap((s) => grad.map((g) => [...s, g])).slice(0, 24);
    }
    return stacks;
  };
  const opacityOf = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && opacityOf(el) > 0.05;
  };
  const SKIP = '[disabled], [aria-disabled="true"], .disabled, .readonly, .wordmark, .skeleton, [inert]';
  const desc = (el) => {
    const own = el.tagName.toLowerCase() + [...el.classList].slice(0, 2).map((c) => '.' + c).join('');
    const ctx = el.closest('[data-testid]')?.dataset.testid || el.parentElement?.closest('[class]')?.classList[0] || '';
    return ctx ? `${ctx} › ${own}` : own;
  };
  const worst = (fgColor, op, stacks) => Math.min(...stacks.map((s) => ratio(comp([...s, [fgColor, op]]), comp(s))));
  // Contraste de todo texto visível e de todos os ícones dentro de root.
  const audit = (rootSel = 'body', { icons = true } = {}) => {
    const roots = [...document.querySelectorAll(rootSel)];
    const fails = []; let texts = 0; let iconsN = 0; let userColored = 0;
    const seen = new Set();
    for (const root of roots) {
      const els = [root, ...root.querySelectorAll('*')];
      for (const el of els) {
        if (seen.has(el)) continue; seen.add(el);
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || el.closest('svg') && tag !== 'svg') continue;
        const isField = (tag === 'INPUT' && !['checkbox', 'radio', 'range', 'color', 'file', 'hidden'].includes(el.type)) || tag === 'TEXTAREA' || tag === 'SELECT';
        const isIcon = tag === 'svg' && el.classList.contains('icon');
        const ownText = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
        const hasText = isField ? !!el.value : !!ownText && !/^[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\s·•|/–—-]+$/u.test(ownText);
        if (!hasText && !(icons && isIcon)) continue;
        if (el.closest(SKIP) || !visible(el)) continue;
        if (el.closest('[style*="color"]')?.style.color && !/var\(/.test(el.closest('[style*="color"]').style.color)) { userColored++; continue; } // cor escolhida pelo usuário (cargo, perfil)
        const stacks = stacksOf(el);
        if (!stacks) continue; // texto sobre imagem ou vídeo
        const cs = getComputedStyle(el);
        if (alphaOf(cs.color) === 0) continue; // cor totalmente transparente: nada é pintado (ex.: marca de opção não escolhida)
        const op = opacityOf(el);
        if (isIcon && hasText === false) {
          iconsN++;
          const c = worst(cs.color, op, stacks);
          if (c < 3) fails.push({ kind: 'ícone', where: desc(el.parentElement || el), ratio: c, need: 3 });
          continue;
        }
        texts++;
        const size = parseFloat(cs.fontSize); const weight = parseInt(cs.fontWeight, 10);
        const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
        const c = worst(cs.color, op, stacks);
        if (c < need) fails.push({ kind: 'texto', where: desc(el), text: (ownText || el.value || '').slice(0, 32), ratio: c, need, size });
      }
    }
    return { texts, icons: iconsN, userColored, fails, invalid: [...invalid] };
  };
  // Par de tokens: texto/ícone fg sobre bg (bg composto sobre "under" quando é transparente).
  const pair = (fg, bg, under) => {
    const B = under ? [resolve(under), resolve(bg)] : [resolve(bg)];
    return ratio(comp([...B, resolve(fg)]), comp(B));
  };
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  window.__ds = { audit, pair, resolve, token, comp, ratio, stacksOf, worstOf: (sel) => { const el = document.querySelector(sel); if (!el) return null; const s = stacksOf(el); return s ? worst(getComputedStyle(el).color, opacityOf(el), s) : null; } };
};

async function person(username, viewport = { width: 1366, height: 860 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  await ctx.addInitScript(DS);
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
    if (/Failed to load resource|Permissions-Policy|favicon/.test(t)) return;
    jsErrors.push(`[${label}] console: ${t}`);
  });
  return page;
}
async function openApp(p, url, label) {
  const page = watch(await p.ctx.newPage(), label);
  await page.goto(BASE + url);
  await page.waitForSelector('[data-testid="server-menu"]', { timeout: 15000 });
  return page;
}
// Espera as transições e animações finitas acabarem (trocar de tema anima as cores; janelas entram com animação).
const settle = (pg) => pg.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running" || x.effect?.getComputedTiming().endTime === Infinity), null, { timeout: 4000 }).catch(() => {});
const setTheme = async (pg, attr) => {
  await pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
  await pg.waitForTimeout(30);
  await settle(pg);
};
const fmt = (r) => r.fails.slice(0, 6).map((f) => `${f.kind} ${f.ratio}<${f.need} ${f.where}${f.text ? ` "${f.text}"` : ''}`).join(' | ');
async function auditAll(pg, tela, sel = 'body', opts) {
  await settle(pg);
  for (const [tema, attr] of THEMES) {
    await setTheme(pg, attr);
    const r = await pg.evaluate(([s, o]) => window.__ds.audit(s, o), [sel, opts || {}]);
    check(`${tela} (${tema}): contraste AA de ${r.texts} textos e ${r.icons} ícones`, r.texts > 0 && !r.fails.length && !r.invalid.length,
      r.fails.length ? `${r.fails.length} abaixo: ${fmt(r)}` : r.invalid.length ? 'cores não lidas: ' + r.invalid.join(', ') : '');
    await shot(pg, `${tela.replace(/[^\p{L}\d]+/gu, '-').toLowerCase()}-${tema.toLowerCase()}`);
  }
  await setTheme(pg, null);
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}
const closeModals = async (pg) => {
  for (let i = 0; i < 4 && await pg.locator('.modal-backdrop:not(.out), .settings-overlay').count(); i++) { await pg.keyboard.press('Escape'); await pg.waitForTimeout(250); }
};

// Tokens que todo tema precisa resolver (a lista completa está em css/tokens.css e no teste de servidor).
const REQUIRED = ['--bg-0', '--bg-1', '--bg-2', '--bg-3', '--bg-4', '--bg-5', '--bg-elev', '--bg-panel', '--bg-sunken', '--text-strong', '--text', '--muted', '--faint',
  '--disabled', '--line', '--line-2', '--control-border', '--brand-primary', '--brand-secondary', '--brand-highlight', '--accent', '--accent-hover', '--accent-text', '--link',
  '--on-accent', '--focus-ring', '--success', '--success-text', '--warning', '--warning-text', '--danger', '--danger-text', '--danger-solid', '--info', '--info-text',
  '--status-online', '--status-idle', '--status-dnd', '--status-offline', '--shadow-1', '--shadow-2', '--shadow-3', '--radius', '--space-4', '--fs', '--font', '--t', '--ease', '--theme-color'];

// Matriz de contraste: [frente, fundo, mínimo, (fundo de baixo, quando o fundo é transparente)].
const SURF = ['--bg-0', '--bg-1', '--bg-2', '--bg-3', '--bg-elev', '--bg-panel'];
const MATRIX = [
  ...SURF.flatMap((s) => ['--text-strong', '--text', '--muted', '--faint', '--accent-text', '--link', '--danger-text', '--warning-text', '--success-text', '--info-text'].map((f) => [f, s, 4.5])),
  ['--text-strong', '--bg-4', 4.5], ['--muted', '--bg-4', 4.5], ['--text-strong', '--bg-5', 4.5],
  ['--on-accent', '--accent', 4.5], ['--on-accent', '--accent-hover', 4.5], ['--on-accent', '--accent-active', 4.5],
  ['--on-solid', '--danger-solid', 4.5], ['--on-solid', '--danger-solid-hover', 4.5], ['--on-solid', '--success-solid', 4.5], ['--on-solid', '--success-solid-hover', 4.5],
  ['--tooltip-fg', '--tooltip-bg', 4.5], ['--code-fg', '--code-bg', 4.5],
  ...SURF.flatMap((s) => [['--focus-ring', s, 3], ['--control-border', s, 3], ['--accent', s, 3], ['--danger', s, 3], ['--success', s, 3], ['--warning', s, 3],
    ['--status-online', s, 3], ['--status-idle', s, 3], ['--status-dnd', s, 3], ['--status-offline', s, 3]]),
  ['--switch-off', '--bg-elev', 3], ['--switch-off', '--bg-2', 3], ['--knob', '--switch-off', 3], ['--knob', '--switch-on', 3],
  ['--accent-text', '--accent-soft', 4.5, '--bg-2'], ['--mention-me-text', '--mention-me-bg', 4.5, '--bg-2'],
  ['--danger-text', '--danger-soft', 4.5, '--bg-elev'], ['--warning-text', '--warning-soft', 4.5, '--bg-elev'],
  ['--success-text', '--success-soft', 4.5, '--bg-elev'], ['--info-text', '--info-soft', 4.5, '--bg-elev'],
  ['--text-strong', '--selected', 4.5, '--bg-elev'], ['--text-strong', '--selected', 4.5, '--bg-1'],
  ['--on-media', '--overlay-media', 4.5, '#ffffff'], ['--danger-on-media', '--overlay-media', 3, '#ffffff'],
  ['--plus-text', '--bg-2', 4.5], ['--plus-text', '--bg-elev', 4.5],
  // Papo Plus (Etapa 8): painel grafite (duas pontas do degradê) e a vitrine das prévias (grafite escuro nos três temas)
  ...['--plus-bg', '--plus-bg-2'].flatMap((s) => [['--text-strong', s, 4.5], ['--text', s, 4.5], ['--muted', s, 4.5], ['--plus-text', s, 4.5], ['--focus-ring', s, 3], ['--plus-ring', s, 3]]),
  ['--on-solid', '--plus-solid-1', 4.5], ['--on-solid', '--plus-solid-2', 4.5],
  ['--plus-stage-text', '--plus-stage-bg', 4.5], ['--plus-stage-muted', '--plus-stage-bg', 4.5], ['--plus-stage-accent', '--plus-stage-bg', 4.5],
  ['--plus-stage-text', '--graphite-800', 4.5], ['--plus-stage-muted', '--graphite-800', 4.5], ['--plus-stage-accent', '--graphite-800', 4.5],
  ['--plus-stage-muted', '--graphite-950', 4.5],
];

try {
  // ================================================================ 1) entrada (sem sessão) e páginas legais
  await step('tela de entrada', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR' });
    await ctx.addInitScript(DS);
    const pg = watch(await ctx.newPage(), 'entrada');
    await pg.goto(BASE + '/entrar');
    await pg.waitForSelector('.auth-card');
    const font = await pg.evaluate(async () => {
      await document.fonts.ready;
      const faces = [...document.fonts].filter((f) => f.family.replace(/"/g, '') === 'Inter');
      return { family: getComputedStyle(document.body).fontFamily, loaded: faces.some((f) => f.status === 'loaded'), check: document.fonts.check('600 16px Inter') };
    });
    check('fonte: a interface usa Inter, carregada do próprio servidor (sem CDN)', font.family.startsWith('Inter') && font.loaded && font.check, JSON.stringify(font));
    const ext = await pg.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith('data:')));
    check('nenhum arquivo de fora do servidor (fontes, estilos, ícones)', !ext.length, ext.join(', '));
    await auditAll(pg, 'Entrada', '.auth-card');
    for (const [nome, url] of [['Termos', '/termos'], ['Privacidade', '/privacidade']]) {
      await pg.goto(BASE + url);
      await pg.waitForSelector('main h1');
      const r = await pg.evaluate(() => window.__ds.audit('body', { icons: false }));
      check(`página legal "${nome}": tokens e fonte do app, contraste AA de ${r.texts} textos`, r.texts > 20 && !r.fails.length
        && (await pg.evaluate(() => getComputedStyle(document.body).fontFamily.startsWith('Inter'))), fmt(r));
      await shot(pg, `legal-${nome.toLowerCase()}`);
    }
    await ctx.close();
  });

  // ================================================================ 2) contas, servidor e conversa
  const dono = await person('dono_' + sfx);
  const bia = await person('bia_' + sfx);
  const { server } = (await dono.api('POST', '/api/servers', { name: 'Design ' + sfx })).body;
  const { invite } = (await dono.api('POST', `/api/servers/${server.id}/invites`, {})).body;
  await bia.api('POST', `/api/invites/${invite.code}`, {});
  const geral = server.channels.find((c) => c.type === 'text');
  const voz = server.channels.find((c) => c.type === 'voice');
  const outro = (await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'outro', type: 'text' })).body.channel;
  const avisos = (await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'avisos', type: 'text', permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 2 }] })).body.channel;
  await bia.api('POST', `/api/channels/${geral.id}/messages`, { content: 'Mensagem de antes, já lida.' });

  const pd = await openApp(dono, `/app/${server.id}/${geral.id}`, 'dono');
  await pd.waitForSelector('[data-testid="msg"]');

  // ---------------------------------------------------------------- controle: o medidor reprova texto ilegível de verdade
  await step('controle negativo do medidor de contraste', async () => {
    const r = await pd.evaluate(() => {
      const host = document.querySelector('.chat');
      const bad = document.createElement('p'); bad.textContent = 'controle ilegível'; bad.style.color = 'var(--bg-4)';
      const faded = document.createElement('p'); faded.textContent = 'controle apagado'; faded.style.opacity = '.35';
      host.append(bad, faded);
      const out = window.__ds.audit('.chat');
      bad.remove(); faded.remove();
      return out.fails.map((f) => f.text);
    });
    check('controle: o medidor reprova texto com cor de fundo e texto quase transparente', r.includes('controle ilegível') && r.includes('controle apagado'), r.join(', '));
  });

  // ---------------------------------------------------------------- tokens em cada tema
  await step('tokens nos três temas', async () => {
    for (const [tema, attr] of THEMES) {
      await setTheme(pd, attr);
      const missing = await pd.evaluate((names) => names.filter((n) => !window.__ds.token(n)), REQUIRED);
      check(`tokens (${tema}): os ${REQUIRED.length} obrigatórios estão definidos`, !missing.length, missing.join(', '));
      const tc = await pd.evaluate(() => ({ meta: document.querySelector('meta[name="theme-color"]')?.content, token: window.__ds.token('--theme-color') }));
      if (!attr) check('cor da barra do sistema (theme-color) vem do token do tema', tc.meta === tc.token, JSON.stringify(tc));
      const res = await pd.evaluate((m) => m.map(([f, b, min, u]) => ({ f, b, min, u, c: window.__ds.pair(`var(${f})`, `var(${b})`, u ? (u.startsWith('#') ? u : `var(${u})`) : null) })), MATRIX);
      const bad = res.filter((x) => x.c < x.min);
      check(`matriz de contraste (${tema}): ${res.length} pares de tokens no mínimo AA`, !bad.length, bad.slice(0, 8).map((x) => `${x.f}/${x.b}${x.u ? '/' + x.u : ''}=${x.c}<${x.min}`).join(' '));
    }
    await setTheme(pd, null);
  });

  // ---------------------------------------------------------------- conversa com menção, não lidas e formatação
  await step('conversa: contador de menções e divisor de não lidas', async () => {
    await pd.click(`[data-testid="channel-${outro.id}"]`);
    await pd.waitForURL(new RegExp(`/app/${server.id}/${outro.id}$`));
    for (const content of [
      `Oi @${dono.username}, olha isso: \`código curto\` e https://example.com/link`,
      '```js\nconst papo = { tema: "azul" };\nconsole.log(papo);\n```',
      '> uma citação de exemplo\nE um **negrito** com _itálico_.',
    ]) await bia.api('POST', `/api/channels/${geral.id}/messages`, { content });
    await pd.waitForSelector(`.channel.unread [data-testid="channel-${geral.id}"]`, { timeout: 8000 });
    const badgeSel = `.channel:has([data-testid="channel-${geral.id}"]) .badge`;
    await pd.waitForSelector(badgeSel, { timeout: 8000 });
    for (const [tema, attr] of THEMES) {
      await setTheme(pd, attr);
      const c = await pd.evaluate((s) => window.__ds.worstOf(s), badgeSel);
      check(`contador de menções legível (${tema}): ${c}:1`, c >= 4.5);
    }
    await setTheme(pd, null);
    await auditAll(pd, 'Lista lateral com menção', '.sidebar');
    await pd.click(`[data-testid="channel-${geral.id}"]`);
    await pd.waitForSelector('.unread-divider');
    for (const [tema, attr] of THEMES) {
      await setTheme(pd, attr);
      const d = await pd.evaluate(() => {
        const lab = window.__ds.worstOf('.unread-divider span');
        const line = getComputedStyle(document.querySelector('.unread-divider'), '::before').backgroundColor;
        const bg = window.__ds.resolve('var(--bg-2)');
        return { lab, line: window.__ds.ratio(window.__ds.comp([bg, line]), window.__ds.comp([bg])) };
      });
      check(`divisor "Novas" legível (${tema}): rótulo ${d.lab}:1, linha ${d.line}:1`, d.lab >= 4.5 && (d.line >= 3 || Number.isNaN(d.line)));
    }
    await setTheme(pd, null);
    await pd.waitForSelector('.mention, .codeblock, code.inline', { timeout: 5000 });
    await auditAll(pd, 'Conversa', '.chat');
    await auditAll(pd, 'Lista de membros (com offline)', '.members');
  });

  // ---------------------------------------------------------------- componentes reais: janela, perigo, avisos, menus
  await step('componentes: janela, confirmação, avisos e menus', async () => {
    await pd.click('[data-testid="server-menu"]');
    await pd.waitForSelector('.popout .menu-item');
    await pd.keyboard.press('ArrowDown').catch(() => {});
    await auditAll(pd, 'Menu do servidor', '.popout');
    await pd.click('.server-menu .menu-item:has-text("Criar canal")');
    await pd.waitForSelector(`${MODAL} h2`);
    await auditAll(pd, 'Janela Criar canal', MODAL);
    for (const [tema, attr] of THEMES) {
      await setTheme(pd, attr);
      const b = await pd.evaluate(() => {
        const btn = document.querySelector('.modal-backdrop:not(.out) .modal .btn.primary');
        const input = document.querySelector('.modal-backdrop:not(.out) .modal .input');
        return { bg: getComputedStyle(btn).backgroundColor, accent: window.__ds.resolve('var(--accent)'), border: getComputedStyle(input).borderTopColor, control: window.__ds.resolve('var(--control-border)') };
      });
      check(`componentes seguem o tema (${tema}): botão principal = --accent, borda do campo = --control-border`, b.bg === b.accent && b.border === b.control, JSON.stringify(b));
    }
    await setTheme(pd, null);
    await pd.keyboard.press('Escape');
    check('Esc fecha a janela', await pd.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'), null, { timeout: 5000 }).then(() => true, () => false));
    // confirmação de perigo e avisos com os componentes do próprio app
    await pd.evaluate(() => import('/js/ui.js').then((ui) => { ui.confirmDialog({ title: 'Excluir canal', message: 'Esta ação não pode ser desfeita.', confirmLabel: 'Excluir', danger: true }); }));
    await pd.waitForSelector(`${MODAL} .btn.danger`);
    await auditAll(pd, 'Confirmação de perigo', MODAL);
    await closeModals(pd);
    // teclado na janela: foco inicial dentro dela, Tab não escapa e, ao fechar, o foco volta para quem abriu
    await pd.focus('[data-testid="composer"]');
    await pd.evaluate(() => import('/js/ui.js').then((ui) => { ui.confirmDialog({ title: 'Sair do servidor', message: 'Você pode voltar com um convite.', confirmLabel: 'Sair', danger: true }); }));
    await pd.waitForSelector(`${MODAL} .btn.danger`);
    await pd.waitForTimeout(120);
    const inside = [];
    inside.push(await pd.evaluate(() => !!document.activeElement.closest('.modal')));
    for (let i = 0; i < 7; i++) { await pd.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab'); inside.push(await pd.evaluate(() => !!document.activeElement.closest('.modal'))); }
    check('janela sem campo: o foco começa nela e o Tab (e Shift+Tab) circula só dentro dela', inside.every(Boolean), inside.join(','));
    await pd.keyboard.press('Escape');
    await pd.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'), null, { timeout: 5000 });
    check('ao fechar a janela, o foco volta para onde estava (campo de mensagem)', await pd.evaluate(() => document.activeElement?.dataset.testid === 'composer'));
    await pd.evaluate(() => import('/js/ui.js').then((ui) => { ui.toast('Informação de teste', 'info', 30000); ui.toast('Tudo certo, salvo', 'success', 30000); ui.toast('Não foi possível salvar', 'error', 30000); }));
    await pd.waitForSelector('.toast >> nth=2');
    await auditAll(pd, 'Avisos (toasts)', '.toasts');
  });

  // ---------------------------------------------------------------- configurações: todas as seções
  await step('configurações do usuário', async () => {
    await pd.click('.me-tools button[aria-label="Configurações do usuário"]');
    await pd.waitForSelector('.settings-overlay .settings-tab[data-tab]');
    const tabs = await pd.$$eval('.settings-overlay .settings-tab[data-tab]', (bs) => bs.map((b) => b.dataset.tab));
    for (const t of tabs) {
      await pd.click(`.settings-overlay .settings-tab[data-tab="${t}"]`);
      await pd.waitForTimeout(250);
      let worstFails = [];
      let total = 0;
      for (const [tema, attr] of THEMES) {
        await setTheme(pd, attr);
        const r = await pd.evaluate(() => window.__ds.audit('.settings-overlay'));
        total += r.texts;
        worstFails = worstFails.concat(r.fails.map((f) => ({ ...f, where: `${attr || 'dark'}: ${f.where}` })));
        if (t === 'aparencia' || t === 'conta') await shot(pd, `config-${t}-${(attr || 'escuro')}`);
        if (t === 'aparencia') {
          const ap = await pd.evaluate(() => {
            const cards = [...document.querySelectorAll('.settings-overlay .choice-card')];
            const act = document.querySelector('.settings-overlay .choice-cards.themes .choice-card.active');
            // miniatura = moldura do tema (fundo) + palco recuado (primeiro <i>), como a tela de verdade
            const mock = (k) => { const m = document.querySelector(`.theme-mock[data-theme="${k}"]`); return [getComputedStyle(m).backgroundColor, getComputedStyle(m.querySelector('i')).backgroundColor]; };
            return {
              cards: cards.length, styled: cards.every((c) => parseFloat(getComputedStyle(c).borderTopLeftRadius) >= 8 && getComputedStyle(c).borderTopStyle === 'solid'),
              activeBorder: act && getComputedStyle(act).borderTopColor === window.__ds.resolve('var(--accent)'),
              mocks: [mock('dark'), mock('darker'), mock('light')],
            };
          });
          // Etapa 7: Aparência tem tema (3), densidade (2) e hora (2); os controles deslizantes foram para Acessibilidade
          check(`Aparência (${attr || 'dark'}): cartões de escolha com estilo, escolhido em azul, miniaturas com as cores de cada tema`,
            ap.cards >= 7 && ap.styled && ap.activeBorder && ap.mocks[2][1] === 'rgb(255, 255, 255)' && ap.mocks.every(([frame, stage]) => frame !== stage) && new Set(ap.mocks.map((x) => x[0])).size === 3 && new Set(ap.mocks.map((x) => x[1])).size === 3, JSON.stringify(ap));
        }
        if (t === 'acessibilidade') {
          const ac = await pd.evaluate(() => {
            const ranges = [...document.querySelectorAll('.settings-overlay input.range')];
            return { n: ranges.length, styled: ranges.every((r) => getComputedStyle(r).appearance === 'none' && getComputedStyle(r).height === '6px'), cards: document.querySelectorAll('.settings-overlay .choice-card').length };
          });
          check(`Acessibilidade (${attr || 'dark'}): dois controles deslizantes com estilo e cartões de contraste e movimento`, ac.n === 2 && ac.styled && ac.cards === 5, JSON.stringify(ac));
        }
      }
      await setTheme(pd, null);
      check(`configurações › ${t}: contraste AA nos três temas (${total} textos)`, total > 0 && !worstFails.length, fmt({ fails: worstFails }));
    }
    // movimento reduzido pela própria preferência do app
    await pd.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
    const rm = await pd.evaluate(() => ({ t: window.__ds.token('--t'), tr: getComputedStyle(document.querySelector('.settings-tab')).transitionDuration }));
    check('movimento reduzido (preferência do app): durações vão a zero', parseFloat(rm.t) === 0 && rm.tr.split(',').every((d) => parseFloat(d) <= 0.001), JSON.stringify(rm));
    await pd.evaluate(() => { delete document.documentElement.dataset.motion; });
    await pd.keyboard.press('Escape');
    check('Esc fecha as configurações', await pd.waitForSelector('.settings-overlay', { state: 'detached', timeout: 5000 }).then(() => true, () => false));
  });

  // ---------------------------------------------------------------- teclado: foco visível em cada parada
  await step('teclado: foco visível', async () => {
    await pd.click('[data-testid="composer"]');
    await pd.keyboard.press('Escape');
    await pd.evaluate(() => document.activeElement?.blur());
    await pd.locator('body').focus().catch(() => {});
    const stops = [];
    for (let i = 0; i < 30; i++) {
      await pd.keyboard.press('Tab');
      stops.push(await pd.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
        const halo = cs.boxShadow && cs.boxShadow !== 'none';
        const r = el.getBoundingClientRect();
        let c = null;
        if (ring) { const s = window.__ds.stacksOf(el.parentElement || el); if (s) c = Math.min(...s.map((x) => window.__ds.ratio(window.__ds.comp([...x, cs.outlineColor]), window.__ds.comp(x)))); }
        return { what: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 24), ring, halo, c, onScreen: r.width > 0 && r.height > 0 };
      }));
    }
    const real = stops.filter(Boolean);
    const bad = real.filter((s) => !s.onScreen || !(s.ring || s.halo) || (s.ring && s.c !== null && s.c < 3));
    check(`Tab percorre ${real.length} controles com foco visível (anel ≥ 3:1)`, real.length >= 10 && !bad.length, bad.slice(0, 5).map((s) => JSON.stringify(s)).join(' '));
    // dica (tooltip) também com o teclado: anda com Tab até um botão só de ícone e espera a dica
    let tipped = null;
    for (let i = 0; i < 40 && !tipped; i++) {
      await pd.keyboard.press('Tab');
      tipped = await pd.evaluate(() => document.activeElement?.closest('[data-tip]')?.dataset.tip || null);
    }
    await pd.waitForTimeout(500);
    const tipText = await pd.evaluate(() => document.querySelector('.tooltip')?.textContent || null);
    check('dica aparece também quando o foco chega pelo teclado', tipped && tipText === tipped, `${tipped} → ${tipText}`);
    await pd.keyboard.press('Tab');
    await pd.waitForTimeout(100);
    const after = await pd.evaluate(() => ({ tip: document.querySelector('.tooltip')?.textContent || null, now: document.activeElement?.closest('[data-tip]')?.dataset.tip || null }));
    check('e some (ou troca) quando o foco sai', after.tip === null || after.tip === after.now, JSON.stringify(after));
  });

  // ---------------------------------------------------------------- estado desabilitado e amigos
  await step('desabilitado e amigos', async () => {
    const pb = await openApp(bia, `/app/${server.id}/${avisos.id}`, 'bia');
    await pb.waitForSelector('.composer.readonly');
    // Etapa 5: sem poder escrever, os botões (que não fariam nada) saem e um cadeado fica no lugar deles.
    const dis = await pb.evaluate(() => {
      const ta = document.querySelector('[data-testid="composer"]');
      const lock = document.querySelector('.composer.readonly [data-testid="composer-lock"]');
      const enabled = [...document.querySelectorAll('.composer.readonly button')].filter((b) => !b.disabled);
      return { ta: ta.disabled, cursor: getComputedStyle(ta).cursor, lock: !!lock && lock.getBoundingClientRect().width > 0, enabledButtons: enabled.length };
    });
    check('sem permissão de enviar: campo desabilitado (cursor de desabilitado), cadeado no lugar dos botões e nenhum botão ativo', dis.ta && dis.lock && dis.enabledButtons === 0 && dis.cursor === 'not-allowed', JSON.stringify(dis));
    await pb.close();
    await pd.goto(BASE + '/app');
    await pd.waitForSelector('.friends-tabs, .friends-view, .home-view', { timeout: 10000 });
    await auditAll(pd, 'Amigos', 'body');
    await pd.goto(`${BASE}/app/${server.id}/${geral.id}`);
    await pd.waitForSelector('[data-testid="msg"]');
  });

  // ---------------------------------------------------------------- chamada: AO VIVO, silenciado e desligar
  await step('chamada', async () => {
    const pb = await openApp(bia, `/app/${server.id}/${geral.id}`, 'bia');
    const connected = (p) => p.waitForFunction(() => { const i = window.__papo?.voice.info(); return i && i.peers.length === 1 && i.peers[0].state === 'connected'; }, null, { timeout: 25000 });
    await pd.click(`[data-testid="channel-${voz.id}"]`);
    await pb.click(`[data-testid="channel-${voz.id}"]`);
    await connected(pd); await connected(pb);
    await pb.click('[data-testid="toggle-screen"]');
    await pd.waitForSelector('.vu-icons .live-badge', { timeout: 20000 });
    await pd.waitForSelector('.stage .live-badge, .tile .live-badge', { timeout: 20000 });
    await pd.keyboard.press('Control+Shift+M');
    await pd.waitForSelector('.me-tools .icon-btn.red', { timeout: 5000 });
    await pd.waitForSelector('.vu-icons .icon.red', { timeout: 5000 });
    for (const [tema, attr] of THEMES) {
      await setTheme(pd, attr);
      const m = await pd.evaluate(() => ({
        liveSide: window.__ds.worstOf('.vu-icons .live-badge'),
        liveTile: window.__ds.worstOf('.tile .live-badge, .stage .live-badge'),
        micBar: window.__ds.worstOf('.me-tools .icon-btn.red svg'),
        micList: window.__ds.worstOf('.vu-icons .icon.red'),
        micTile: window.__ds.worstOf('.tile-label .icon.red'),
        hangup: window.__ds.worstOf('.icon-btn.round.hangup svg'),
      }));
      check(`chamada (${tema}): "AO VIVO" ${m.liveSide}/${m.liveTile}, silenciado ${m.micBar}/${m.micList}/${m.micTile}, desligar ${m.hangup}`,
        m.liveSide >= 4.5 && m.liveTile >= 4.5 && m.micBar >= 3 && m.micList >= 3 && (m.micTile === null || m.micTile >= 3) && m.hangup >= 4.5, JSON.stringify(m));
    }
    await setTheme(pd, null);
    await auditAll(pd, 'Chamada', '.sidebar, .stage');
    await pd.keyboard.press('Control+Shift+M');
    await pb.click('[data-testid="toggle-screen"]').catch(() => {});
    await pd.click('.icon-btn.round.hangup').catch(() => {});
    await pb.click('.icon-btn.round.hangup').catch(() => {});
    await pb.close();
  });

  // ---------------------------------------------------------------- botão ocupado
  await step('botão ocupado', async () => {
    await pd.route('**/api/servers/*/channels', async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
    await pd.click('[data-testid="server-menu"]');
    await pd.click('.server-menu .menu-item:has-text("Criar canal")');
    await pd.waitForSelector(`${MODAL} [data-testid="channel-name"]`);
    await pd.fill(`${MODAL} [data-testid="channel-name"]`, 'ocupado');
    const btn = pd.locator(`${MODAL} .modal-foot .btn.primary`).last();
    await btn.click();
    await pd.waitForTimeout(500);
    const busy = await pd.evaluate(() => {
      const b = document.querySelector('.modal .btn[aria-busy="true"]');
      return b ? { disabled: b.disabled, spinner: getComputedStyle(b, '::after').opacity, color: getComputedStyle(b).color } : null;
    });
    check('ação demorada: botão desabilitado, aria-busy e indicador girando no lugar do texto', busy && busy.disabled && parseFloat(busy.spinner) === 1 && /, 0\)$|transparent/.test(busy.color), JSON.stringify(busy));
    await pd.waitForFunction(() => !document.querySelector('.modal-backdrop:not(.out)'), null, { timeout: 8000 });
    await pd.unroute('**/api/servers/*/channels');
  });

  // ---------------------------------------------------------------- Etapa 9: central de denúncias e registro de atividades
  await step('central de denúncias e registro de atividades', async () => {
    const msg = (await bia.api('POST', `/api/channels/${geral.id}/messages`, { content: 'mensagem para a central ' + sfx })).body.message;
    await dono.api('POST', `/api/messages/${msg.id}/report`, { reason: 'conferir o contraste da central' });
    const mk = cli('tornar-moderador', dono.username);
    if (mk.status !== 0) throw new Error('tornar-moderador falhou: ' + mk.stderr);
    await closeModals(pd);
    await pd.reload();
    await pd.waitForSelector('[data-testid="server-menu"]');
    await pd.click('.me-tools .icon-btn:last-child');
    await pd.click('.settings-overlay .settings-tab[data-tab="denuncias"]');
    await pd.waitForSelector('[data-testid="dn-list"] .dn-item:not(.dn-skel)');
    await auditAll(pd, 'Central de denúncias', '.settings-overlay');
    await pd.click('[data-testid="dn-list"] .dn-item');
    await pd.waitForSelector('[data-testid="dn-snapshot"]');
    await auditAll(pd, 'Denúncia (detalhe)', '.settings-overlay');
    await closeModals(pd);
    await pd.click('[data-testid="server-menu"]');
    await pd.click('.server-menu .menu-item:has-text("Configurações do servidor")');
    await pd.click('.settings-overlay .settings-tab[data-tab="atividades"]');
    await pd.waitForSelector('[data-testid="audit-list"] .ra-item');
    await auditAll(pd, 'Registro de atividades', '.settings-overlay');
    await closeModals(pd);
    // deixa como estava para as próximas telas: denúncia decidida e sem o cargo
    const { cases } = (await dono.api('GET', '/api/mod/reports')).body;
    for (const c of cases) await dono.api('POST', `/api/mod/reports/${c.id}/reject`, { decision: 'Conferência de contraste.' });
    cli('remover-moderador', dono.username);
  });

  // ---------------------------------------------------------------- movimento reduzido pelo sistema
  await step('movimento reduzido pelo sistema', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'pt-BR', reducedMotion: 'reduce' });
    const pg = watch(await ctx.newPage(), 'movimento');
    await pg.goto(BASE + '/entrar');
    await pg.waitForSelector('.auth-card');
    const t = await pg.evaluate(() => ({ t: getComputedStyle(document.documentElement).getPropertyValue('--t').trim(), anim: getComputedStyle(document.querySelector('.auth-card')).animationDuration }));
    check('prefers-reduced-motion do sistema: durações dos tokens e animações vão a ~0', parseFloat(t.t) === 0 && t.anim.split(',').every((d) => parseFloat(d) <= 0.001), JSON.stringify(t));
    await ctx.close();
  });

  // ---------------------------------------------------------------- celular
  for (const w of [360, 390]) {
    await step(`celular ${w}px`, async () => {
      const ctx = await browser.newContext({ viewport: { width: w, height: 780 }, locale: 'pt-BR', isMobile: true, hasTouch: true });
      await ctx.addInitScript(DS);
      const lg = await ctx.request.post(BASE + '/api/auth/login', { headers: H, data: { username: dono.username, password: PW } });
      if (!lg.ok()) throw new Error('login falhou');
      const pg = watch(await ctx.newPage(), `celular-${w}`);
      await pg.goto(`${BASE}/app/${server.id}/${geral.id}`);
      await pg.waitForSelector('[data-testid="composer"]');
      const over = async () => pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(`celular ${w}px: conversa sem rolagem lateral`, (await over()) <= 1, `sobra ${await over()}px`);
      await auditAll(pg, `Celular ${w} conversa`, '.chat');
      await pg.evaluate(() => import('/js/ui.js').then((ui) => { ui.confirmDialog({ title: 'Sair do servidor', message: 'Você pode voltar com um convite.', confirmLabel: 'Sair', danger: true }); }));
      await pg.waitForSelector(`${MODAL} .btn.danger`);
      await settle(pg);
      const fit = await pg.evaluate(() => { const r = document.querySelector('.modal-backdrop:not(.out) .modal').getBoundingClientRect(); return { l: r.left, r: r.right, w: innerWidth }; });
      check(`celular ${w}px: janela cabe na tela`, fit.l >= 0 && fit.r <= fit.w + 0.5, JSON.stringify(fit));
      await shot(pg, `celular-${w}-janela`);
      await ctx.close();
    });
  }

  check('nenhum erro de JavaScript em nenhuma tela', !jsErrors.length, jsErrors.slice(0, 5).join(' | '));
} catch (e) {
  check('execução sem exceção', false, String(e.stack || e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
}
process.exit(ok() ? 0 : 1);
