// Interface principal (Etapa 4: "moldura e palco") em navegador real, nos tamanhos de tela pedidos
// (1920, 1440, 1366, tablet deitado e em pé, 390 e 360) e nos três temas:
//  - sem rolagem horizontal; palco recuado e arredondado no computador/tablet, tela cheia no celular;
//  - cabeçalho da lateral alinhado com o do palco; nome no painel do usuário sem corte;
//  - campos de busca (cabeçalho, amigos, "Buscar conversas", configurações, adicionar amigo) com limite ≥ 3:1;
//  - seleção em azul (canal, Amigos, aba, servidor) e anel de foco do teclado na barra de servidores;
//  - "Adicionar amigo" sempre à vista no celular; navegação, menus e gavetas continuam funcionando;
//  - microinterações: esmaecer na troca de conversa, que zera com "reduzir movimento"; sem erros de JavaScript.
// SHOTS=pasta salva capturas de cada tamanho e tema.
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const errors = [];
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const settle = (pg) => pg.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running' || x.effect?.getComputedTiming().endTime === Infinity), null, { timeout: 4000 }).catch(() => {});
const THEMES = [['escuro', ''], ['meia-noite', 'darker'], ['claro', 'light']];
const setTheme = async (pg, attr) => {
  await pg.evaluate((a) => { if (a) document.documentElement.dataset.theme = a; else delete document.documentElement.dataset.theme; }, attr);
  await pg.waitForTimeout(30);
  await settle(pg);
};

async function person(username, displayName) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, call, me: me.user };
}
const watch = (pg, label) => {
  pg.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) errors.push(`[${label}] ${m.text()}`); });
  return pg;
};

// Ferramentas de medida injetadas na página: cor efetiva (com transparência), contraste WCAG e tokens resolvidos.
const TOOLS = () => {
  const parse = (c) => {
    if (!c || c === 'transparent') return [0, 0, 0, 0];
    let m = c.match(/^rgba?\(([^)]+)\)/);
    if (m) { const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; }
    m = c.match(/^color\(srgb ([^)]+)\)/);
    if (m) { const v = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v[3] ?? 1]; }
    return [0, 0, 0, 0];
  };
  const over = (top, bot) => { const a = top[3]; return [top[0] * a + bot[0] * (1 - a), top[1] * a + bot[1] * (1 - a), top[2] * a + bot[2] * (1 - a), 1]; };
  // fundo efetivo atrás de um elemento: compõe as camadas semitransparentes até achar uma opaca
  const bgBehind = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let acc = [255, 255, 255, 1];
    for (const l of layers.reverse()) acc = over(l, acc);
    return acc;
  };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const token = (name, prop = 'color') => { const t = document.createElement('i'); t.style[prop] = `var(${name})`; document.body.append(t); const v = getComputedStyle(t)[prop]; t.remove(); return v; };
  window.__rd = { parse, over, bgBehind, ratio, token };
};

try {
  const ana = await person('rd_ana_' + sfx, 'Ana Souza');
  const bia = await person('rd_bia_' + sfx, 'Bia Lima');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Estúdio ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { channel: extra } = await ana.call('POST', `/api/servers/${server.id}/channels`, { name: 'projetos', type: 'text', categoryId: null });
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  for (let i = 0; i < 5; i++) await (i % 2 ? bia : ana).call('POST', `/api/channels/${text.id}/messages`, { content: `Mensagem ${i + 1}` });
  await bia.call('POST', '/api/friends/request', { username: ana.me.username });

  const pg = watch(await ana.ctx.newPage(), 'computador');
  await pg.addInitScript(TOOLS);

  // ------------------------------------------------------------ tamanhos de tela
  const SIZES = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [820, 1180], [390, 844], [360, 780]];
  for (const [w, hgt] of SIZES) {
    await pg.setViewportSize({ width: w, height: hgt });
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
    await pg.waitForSelector('[data-testid="msg"]');
    await settle(pg);
    const m = await pg.evaluate(() => {
      const main = document.querySelector('.main');
      const cs = getComputedStyle(main);
      const r = main.getBoundingClientRect();
      const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, cy: b.y + b.height / 2, shown: b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden' }; };
      // doca (Etapa 12): o avatar e os controles de áudio ficam no pé da doca, inteiros na tela
      const dock = (() => {
        const d = document.querySelector('.rail-dock')?.getBoundingClientRect();
        const me = document.querySelector('[data-testid="me-button"]')?.getBoundingClientRect();
        const gear = document.querySelector('.me-tools .icon-btn:last-child')?.getBoundingClientRect();
        if (!d || !me || !gear) return null;
        return me.bottom <= d.bottom + 0.5 && me.top >= d.top && gear.bottom <= me.top + 1 && me.left >= d.left && me.right <= d.right + 0.5 && d.bottom <= innerHeight;
      })();
      return {
        scroll: document.documentElement.scrollWidth, inner: innerWidth,
        mainMargin: parseFloat(cs.marginTop), mainRadius: parseFloat(cs.borderTopLeftRadius), mainLeft: r.left, mainRight: r.right, mainTop: r.top,
        sbName: box('[data-testid="server-menu"]'), title: box('.chat-header .header-title'), tools: box('.header-tools'),
        composer: box('[data-testid="composer"]'), navBtn: box('.mobile-nav-btn'), search: box('.header-search'), searchBtn: box('.header-search-btn'),
        members: box('.members'), dock,
        titleClipped: (() => { const t = document.querySelector('.chat-header .header-title'); return t.scrollWidth > t.clientWidth + 1; })(),
      };
    });
    const phone = w <= 760;
    check(`${w}px: sem rolagem horizontal`, m.scroll <= m.inner, `${m.scroll} / ${m.inner}`);
    if (!phone) {
      check(`${w}px: palco recuado (8px) e arredondado (≥ 12px), dentro da tela`, m.mainMargin === 8 && m.mainRadius >= 12 && m.mainRight <= w - 7, JSON.stringify({ mg: m.mainMargin, r: m.mainRadius, right: m.mainRight }));
      check(`${w}px: nome do servidor alinhado com o título do palco (±2px)`, m.sbName && m.title && Math.abs(m.sbName.cy - m.title.cy) <= 2, `${m.sbName?.cy} × ${m.title?.cy}`);
      check(`${w}px: busca do cabeçalho visível e ferramentas cabem no palco`, m.search?.shown && m.tools.right <= m.mainRight && m.title.right <= m.tools.x && !m.titleClipped, JSON.stringify({ s: m.search, t: m.tools?.right, title: m.title, clipped: m.titleClipped }));
      check(`${w}px: doca com o avatar no pé e os controles de áudio logo acima, inteiros na tela`, m.dock === true);
      check(`${w}px: lista de membros ${w > 1100 ? 'ao lado da conversa' : 'vira gaveta (fora da tela)'}`, w > 1100 ? m.members?.shown && m.members.right <= m.mainRight + 1 : !m.members?.shown || m.members.x >= w, JSON.stringify(m.members));
    } else {
      check(`${w}px: palco ocupa a tela toda (sem recuo nem cantos) com botão de navegação e busca em botão`, m.mainMargin === 0 && m.mainRadius === 0 && m.mainLeft === 0 && m.navBtn?.shown && m.searchBtn?.shown && !m.search?.shown, JSON.stringify(m));
    }
    check(`${w}px: campo de mensagem visível`, m.composer?.shown && m.composer.right <= (phone ? w : m.mainRight));
    await shot(pg, `${w}-canal`);
    if (w === 1440 || w === 390) for (const [tn, attr] of THEMES.slice(1)) { await setTheme(pg, attr); await shot(pg, `${w}-canal-${tn}`); }
    await setTheme(pg, '');
  }

  // ------------------------------------------------------------ campos de busca: limite ≥ 3:1 nos três temas
  await pg.setViewportSize({ width: 1440, height: 900 });
  const fieldContrast = (sel, outerSel) => pg.evaluate(([s, o]) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const border = window.__rd.parse(cs.borderTopColor);
    const outer = window.__rd.bgBehind(o ? el.closest(o) || el.parentElement : el.parentElement);
    return { width: parseFloat(cs.borderTopWidth), ratio: +window.__rd.ratio(window.__rd.over(border, outer), outer).toFixed(2) };
  }, [sel, outerSel]);
  const results = [];
  for (const [tn, attr] of THEMES) {
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
    await pg.waitForSelector('[data-testid="msg"]');
    await setTheme(pg, attr);
    results.push([tn, 'cabeçalho', await fieldContrast('.header-search')]);
    await pg.click('[data-testid="home"]');
    await pg.waitForSelector('[data-testid="friends-search"]');
    await setTheme(pg, attr);
    results.push([tn, 'Buscar conversas', await fieldContrast('[data-testid="open-switcher"]')]);
    results.push([tn, 'amigos', await fieldContrast('[data-testid="friends-search"]')]);
    await pg.click('[data-testid="tab-add"]');
    await pg.waitForSelector('[data-testid="friend-username"]');
    results.push([tn, 'adicionar amigo', await fieldContrast('.friend-add-row')]);
    await pg.click('.me-tools .icon-btn[aria-label="Configurações do usuário"]');
    await pg.waitForSelector('.settings-overlay .settings-search-wrap');
    await setTheme(pg, attr);
    results.push([tn, 'configurações', await fieldContrast('.settings-search-wrap')]);
    if (tn === 'claro') await shot(pg, 'config-claro');
    await pg.keyboard.press('Escape');
    await pg.waitForSelector('.settings-overlay', { state: 'detached', timeout: 4000 }).catch(() => {});
  }
  await setTheme(pg, '');
  const weak = results.filter(([, , r]) => !r || r.width < 1 || r.ratio < 3);
  check(`campos de busca com limite visível ≥ 3:1 (${results.length} medições, 5 campos × 3 temas)`, results.length === 15 && !weak.length, JSON.stringify(weak.length ? weak : results.map(([t, n, r]) => `${t}/${n}:${r?.ratio}`)));

  // ------------------------------------------------------------ seleção em azul e indicadores
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="msg"]');
  for (const [tn, attr] of THEMES) {
    await setTheme(pg, attr);
    const sel = await pg.evaluate((cid) => {
      const row = document.querySelector(`[data-testid="channel-${cid}"]`).closest('.channel');
      const accentText = window.__rd.token('--accent-text');
      const pill = document.querySelector('.rail-item.active .pill');
      const home = document.querySelector('[data-testid="home"]');
      const membersBtn = document.querySelector('.header-tools .icon-btn.active');
      return {
        rowBg: window.__rd.parse(getComputedStyle(row).backgroundColor)[3] > 0,
        icon: getComputedStyle(row.querySelector('.ch-icon')).color === accentText,
        // traço de seleção debaixo do ícone (Etapa 12)
        pill: pill && getComputedStyle(pill).backgroundColor === window.__rd.token('--accent-text', 'backgroundColor') && parseFloat(getComputedStyle(pill).width) >= 20
          && pill.getBoundingClientRect().top >= pill.parentElement.querySelector('.rail-btn').getBoundingClientRect().bottom,
        homeBrand: !!home.querySelector('img.logo[src$="/img/logo.svg"]'),
        toggle: membersBtn && getComputedStyle(membersBtn).color === accentText,
      };
    }, text.id);
    check(`${tn}: canal aberto, servidor aberto (traço debaixo do ícone) e botão ligado em azul; início com o símbolo do PAPO`, Object.values(sel).every(Boolean), JSON.stringify(sel));
  }
  await setTheme(pg, '');

  // ------------------------------------------------------------ navegação, menus e gavetas continuam funcionando
  await pg.click(`[data-testid="channel-${extra.id}"]`);
  await pg.waitForFunction((p) => location.pathname === p, `/app/${server.id}/${extra.id}`, { timeout: 8000 });
  check('trocar de canal pela lateral', await pg.evaluate((cid) => document.querySelector(`[data-testid="channel-${cid}"]`).closest('.channel').classList.contains('active'), extra.id));
  const anim = await pg.evaluate(() => getComputedStyle(document.querySelector('.messages-wrap')).animationName);
  check('troca de conversa entra com esmaecer curto', anim === 'fade', anim);
  await pg.click('[data-testid="server-menu"]');
  check('menu do servidor abre pelo nome do servidor', await pg.waitForSelector('.menu-pop .menu-item', { timeout: 3000 }).then(() => true, () => false));
  check('botão do servidor indica o menu aberto', await pg.evaluate(() => document.querySelector('[data-testid="server-menu"]').getAttribute('aria-expanded') === 'true'));
  await pg.keyboard.press('Escape');
  await pg.click('.header-tools .icon-btn[aria-label*="lista de membros"]');
  await pg.waitForTimeout(200);
  check('botão de membros esconde a coluna (computador)', await pg.evaluate(() => document.querySelector('.members').classList.contains('hidden')));
  await pg.click('.header-tools .icon-btn[aria-label*="lista de membros"]');
  await pg.waitForTimeout(200);
  check('e mostra de novo', await pg.evaluate(() => !document.querySelector('.members').classList.contains('hidden')));
  await pg.fill('[data-testid="search-input"]', 'Mensagem');
  await pg.keyboard.press('Enter');
  check('busca do cabeçalho abre o painel de resultados', await pg.waitForSelector('.side-panel:not(.hidden) .mini-msg', { timeout: 6000 }).then(() => true, () => false));
  await pg.keyboard.press('Control+k');
  check('Ctrl+K abre a troca rápida', await pg.waitForSelector('[data-testid="switcher-input"]', { timeout: 3000 }).then(() => true, () => false));
  await pg.keyboard.press('Escape');
  await pg.click('[data-testid="home"]');
  await pg.waitForSelector('[data-testid="nav-friends"].active');
  const homeSel = await pg.evaluate(() => {
    const nav = document.querySelector('[data-testid="nav-friends"]');
    const tab = document.querySelector('.friends-tab.active');
    const add = document.querySelector('[data-testid="tab-add"]');
    return {
      nav: getComputedStyle(nav.querySelector('.icon')).color === window.__rd.token('--accent-text'),
      tab: tab && getComputedStyle(tab).color === window.__rd.token('--accent-text'),
      add: getComputedStyle(add).backgroundColor === window.__rd.token('--accent', 'backgroundColor'),
      pendingBadge: !!document.querySelector('[data-testid="tab-pending"] .badge'),
      kbd: (() => { const k = document.querySelector('.find-btn .kbd'); const t = document.querySelector('.find-btn > span:not(.kbd)'); return k.getBoundingClientRect().width < 60 && t.scrollWidth <= t.clientWidth + 1; })(),
    };
  });
  check('início: "Amigos" e a aba aberta em azul, "Adicionar amigo" no azul principal, pedido pendente sinalizado, "Buscar conversas" sem corte', Object.values(homeSel).every(Boolean), JSON.stringify(homeSel));
  await shot(pg, '1440-amigos');

  // ------------------------------------------------------------ teclado: anel de foco na barra de servidores
  const ring = await pg.evaluate(() => {
    const out = [];
    for (const id of ['home', 'add-server']) {
      const b = document.querySelector(`[data-testid="${id}"]`);
      b.focus({ focusVisible: true });
      const cs = getComputedStyle(b);
      out.push(cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2);
    }
    document.activeElement.blur();
    return out;
  });
  // focus() por script nem sempre liga o :focus-visible; confirma com o Tab de verdade no "Adicionar um servidor"
  await pg.focus('[data-testid="home"]');
  let tabbed = null;
  for (let i = 0; i < 12 && tabbed !== 'add-server'; i++) {
    await pg.keyboard.press('Tab');
    tabbed = await pg.evaluate(() => document.activeElement?.dataset.testid || null);
  }
  const addRing = await pg.evaluate(() => { const cs = getComputedStyle(document.activeElement); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; });
  check('Tab chega em "Adicionar um servidor" com anel de foco visível', tabbed === 'add-server' && addRing, JSON.stringify({ tabbed, addRing, ring }));

  // ------------------------------------------------------------ reduzir movimento
  await pg.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="msg"]');
  await pg.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; });
  const reduced = await pg.evaluate(() => ({
    t: getComputedStyle(document.documentElement).getPropertyValue('--t').trim(),
    anim: parseFloat(getComputedStyle(document.querySelector('.messages-wrap')).animationDuration) * 1000,
    trans: Math.max(...getComputedStyle(document.querySelector('.rail-btn')).transitionDuration.split(',').map((x) => parseFloat(x) * 1000)),
  }));
  check('com "reduzir movimento": esmaecer e transições da navegação zerados', reduced.t === '0ms' && reduced.anim <= 1 && reduced.trans <= 1, JSON.stringify(reduced));
  await pg.evaluate(() => { delete document.documentElement.dataset.motion; });
  await pg.close();

  // ------------------------------------------------------------ celular (toque de verdade): 390 e 360
  for (const [w, hgt] of [[390, 844], [360, 780]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: hgt }, locale: 'pt-BR', hasTouch: true, isMobile: true });
    await ctx.addCookies(await ana.ctx.cookies());
    const m = watch(await ctx.newPage(), `celular-${w}`);
    await m.addInitScript(TOOLS);
    await m.goto(`${BASE}/app`);
    // Etapa 5: no celular "Adicionar amigo" fica na linha do título (cabeçalho) e as abas na linha de baixo,
    // sem nada por cima do contador de "Pendentes".
    await m.waitForSelector('[data-testid="friends-add"]');
    await settle(m);
    const add = await m.evaluate(() => {
      const b = document.querySelector('[data-testid="friends-add"]').getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      const badge = document.querySelector('[data-testid="tab-pending"] .badge')?.getBoundingClientRect();
      const overBadge = badge ? document.elementFromPoint(badge.x + badge.width / 2, badge.y + badge.height / 2) : null;
      return {
        inside: b.left >= 0 && b.right <= innerWidth, onTop: !!top?.closest('[data-testid="friends-add"]'), h: b.height,
        badge: !badge || (badge.right <= innerWidth && !!overBadge?.closest('[data-testid="tab-pending"]')),
      };
    });
    check(`${w}px: "Adicionar amigo" à vista e tocável no cabeçalho; contador de "Pendentes" sem nada por cima`, add.inside && add.onTop && add.h >= 32 && add.badge, JSON.stringify(add));
    const actions = await m.evaluate(() => [...document.querySelectorAll('.home-actions .btn')].map((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.height >= 38; }));
    check(`${w}px: atalhos do início inteiros na tela e com altura de toque`, actions.length === 2 && actions.every(Boolean), JSON.stringify(actions));
    await m.tap('[data-testid="friends-add"]');
    check(`${w}px: tocar em "Adicionar amigo" abre o formulário`, await m.waitForSelector('[data-testid="friend-username"]', { timeout: 3000 }).then(() => true, () => false));
    await shot(m, `${w}-amigos-adicionar`);
    await m.goto(`${BASE}/app/${server.id}/${text.id}`);
    await m.waitForSelector('[data-testid="msg"]');
    await m.tap('.mobile-nav-btn');
    await m.waitForTimeout(450);
    const nav = await m.evaluate(() => {
      const me = document.querySelector('[data-testid="me-button"]').getBoundingClientRect();
      const side = document.querySelector('.sidebar').getBoundingClientRect();
      const main = document.querySelector('.main').getBoundingClientRect();
      return { open: document.body.classList.contains('nav-open'), meOk: me.width >= 40 && me.bottom <= innerHeight && me.right <= side.left + 1, aligned: Math.abs(main.left - side.right) <= 1, scroll: document.documentElement.scrollWidth <= innerWidth };
    });
    check(`${w}px: navegação abre, a conversa encosta na lateral e o seu avatar aparece no pé da doca`, Object.values(nav).every(Boolean), JSON.stringify(nav));
    await shot(m, `${w}-navegacao`);
    await m.tap(`[data-testid="channel-${extra.id}"]`);
    await m.waitForFunction((p) => location.pathname === p, `/app/${server.id}/${extra.id}`, { timeout: 8000 });
    await m.waitForTimeout(450);
    check(`${w}px: escolher canal fecha a navegação`, !(await m.evaluate(() => document.body.classList.contains('nav-open'))));
    await ctx.close();
  }

  check('sem erros de JavaScript', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
