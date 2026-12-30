// Identidade visual própria (Etapa 12) em navegador real, nos três temas e nas larguras 360, 390, 820, 1024, 1366,
// 1440 e 1920:
//  - doca: avatar e controles de áudio no pé, sem rolagem horizontal, traço de seleção debaixo do ícone;
//  - símbolo do PAPO legível em 16 px (miolo vazado visível) e avatares padrão diferentes entre si em 24 px;
//  - sinais de presença: quatro formas diferentes (máscaras) e cor com contraste ≥ 3:1 nos três temas;
//  - teclado: Tab chega à doca, aos controles e ao avatar, com anel de foco visível;
//  - menus com ícone à esquerda; configurações com barra própria (Esc e clique fora fecham; celular em tela cheia);
//  - Amigos: controle segmentado e "Acontecendo agora" acima da lista; divisor "Novas mensagens" centrado;
//  - textos novos na tela (entrada, boas-vindas do canal); sem erros de JavaScript.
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
const watch = (pg, label) => {
  pg.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) errors.push(`[${label}] ${m.text()}`); });
  return pg;
};

async function person(username, displayName, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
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

// Contraste WCAG entre duas cores resolvidas pelo navegador (canvas lê qualquer formato).
const TOOLS = () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const token = (name) => { const t = document.createElement('i'); t.style.color = `var(${name})`; document.body.append(t); const v = getComputedStyle(t).color; t.remove(); return v; };
  window.__id = { ratio, token };
};

try {
  const ana = await person('id_ana_' + sfx, 'Ana Identidade');
  const bia = await person('id_bia_' + sfx, 'Bia Identidade');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Marca ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  for (let i = 0; i < 4; i++) await ana.call('POST', `/api/channels/${text.id}/messages`, { content: `Mensagem antiga ${i + 1}` });

  const pg = watch(await ana.ctx.newPage(), 'ana');
  await pg.addInitScript(TOOLS);

  // ------------------------------------------------------------ símbolo e avatares em tamanho pequeno
  await pg.goto(BASE + '/entrar');
  const marks = await pg.evaluate(async () => {
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const draw = (img, px) => { const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d'); x.drawImage(img, 0, 0, px, px); return x; };
    const logo = await load('/img/logo.svg');
    const at = (x, px, gx, gy) => x.getImageData(Math.floor((gx / 64) * px), Math.floor((gy / 64) * px), 1, 1).data[3];
    // no desenho 64×64: miolo em (35, 26), anel em (35, 10), perna em (17, 50), fora em (58, 58)
    const res = {};
    for (const px of [16, 24, 32, 64]) { const x = draw(logo, px); res[px] = { miolo: at(x, px, 35, 26), anel: at(x, px, 35, 10), perna: at(x, px, 17, 50), fora: at(x, px, 58, 58) }; }
    const avg = [];
    for (let i = 0; i < 5; i++) {
      const x = draw(await load(`/img/avatar-${i}.svg`), 24);
      const d = x.getImageData(0, 0, 24, 24).data;
      let r = 0; let g = 0; let b = 0; let n = 0;
      for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; n++; }
      avg.push([r / n, g / n, b / n]);
    }
    let minDist = Infinity;
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) minDist = Math.min(minDist, Math.hypot(...avg[i].map((v, k) => v - avg[j][k])));
    return { res, minDist: Math.round(minDist) };
  });
  check('símbolo em 16 px: o miolo ("o" de papo) continua vazado e o anel e a perna aparecem',
    marks.res[16].miolo < 60 && marks.res[16].anel > 200 && marks.res[16].perna > 150 && marks.res[16].fora === 0, JSON.stringify(marks.res[16]));
  check('símbolo em 24, 32 e 64 px: mesmo desenho legível', [24, 32, 64].every((p) => marks.res[p].miolo < 40 && marks.res[p].anel > 200 && marks.res[p].perna > 200), JSON.stringify(marks.res));
  check(`avatares padrão em 24 px: os cinco se distinguem (menor distância de cor média ${marks.minDist})`, marks.minDist >= 40);
  // a tela de entrada é vista por quem ainda não entrou: contexto novo, sem a sessão da Ana
  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR' });
  const pl = await anon.newPage(); // sem vigia: quem não entrou recebe 401 de /api/me, o que é o esperado
  await pl.goto(BASE + '/entrar');
  await pl.waitForSelector('.auth-card h1');
  const login = await pl.evaluate(() => ({ h1: document.querySelector('.auth-card h1')?.textContent, logo: document.querySelector('.auth-brand img.logo')?.getAttribute('src') }));
  await anon.close();
  check('entrada: título novo e o símbolo do PAPO', login.h1 === 'De volta ao papo' && login.logo === '/img/logo.svg', JSON.stringify(login));

  // ------------------------------------------------------------ larguras × temas na conversa
  // Mensagem nova de outra pessoa depois da leitura: abre o divisor "Novas mensagens".
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="msg"]');
  await bia.call('POST', `/api/channels/${text.id}/messages`, { content: `Oi, <@${ana.me.id}>! Chegou mensagem nova.` });
  await pg.goto(`${BASE}/app/@me`);
  await pg.waitForSelector('[data-testid="me-button"]');
  const SIZES = [[1920, 1080], [1440, 900], [1366, 768], [1024, 768], [820, 1180], [390, 844], [360, 780]];
  let dividerChecked = false;
  for (const [w, hgt] of SIZES) {
    await pg.setViewportSize({ width: w, height: hgt });
    await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
    await pg.waitForSelector('[data-testid="msg"]');
    await settle(pg);
    const phone = w <= 760;
    if (!dividerChecked) {
      const d = await pg.waitForSelector('.unread-divider', { timeout: 4000 }).then(() => pg.evaluate(() => {
        const div = document.querySelector('.unread-divider').getBoundingClientRect();
        const lab = document.querySelector('.unread-divider span');
        const r = lab.getBoundingClientRect();
        return { text: lab.textContent, centered: Math.abs((r.left + r.right) / 2 - (div.left + div.right) / 2) <= 2, after: getComputedStyle(document.querySelector('.unread-divider'), '::after').content !== 'none' };
      }), () => null);
      check('divisor "Novas mensagens": etiqueta no centro, com filetes dos dois lados', d && d.text === 'Novas mensagens' && d.centered && d.after, JSON.stringify(d));
      const mention = await pg.evaluate(() => { const m = document.querySelector('.msg.mentioned'); return m && { bg: getComputedStyle(m).backgroundColor, shadow: getComputedStyle(m).boxShadow }; });
      check('mensagem que menciona você: faixa azul suave com filetes em cima e embaixo (sem barra lateral)', mention && mention.bg !== 'rgba(0, 0, 0, 0)' && !/ 2px 0px 0px/.test(mention.shadow), JSON.stringify(mention));
      const welcome = await pg.evaluate(() => [document.querySelector('[data-testid="welcome"] .welcome-eyebrow')?.textContent, document.querySelector('[data-testid="welcome"] h2')?.textContent]);
      check('boas-vindas do canal com o texto novo', welcome[0] === 'Canal de texto' && welcome[1] === `Aqui começa o #${'geral'}`, JSON.stringify(welcome));
      dividerChecked = true;
    }
    if (phone) { await pg.click('.mobile-nav-btn'); await pg.waitForTimeout(450); }
    for (const [tn, attr] of THEMES) {
      await setTheme(pg, attr);
      const m = await pg.evaluate(() => {
        const r = (s) => document.querySelector(s)?.getBoundingClientRect();
        const dock = r('.rail-dock'); const me = r('[data-testid="me-button"]'); const tools = r('.me-tools');
        const pill = document.querySelector('.rail-item.active .pill'); const btn = pill?.parentElement.querySelector('.rail-btn');
        const pr = pill?.getBoundingClientRect(); const br = btn?.getBoundingClientRect();
        return {
          scroll: document.documentElement.scrollWidth <= innerWidth,
          dock: !!dock && !!me && !!tools && me.bottom <= dock.bottom + 0.5 && tools.bottom <= me.top + 1 && dock.bottom <= innerHeight + 0.5 && dock.left >= 0,
          pill: !!pr && !!br && pr.top >= br.bottom && Math.abs((pr.left + pr.right) / 2 - (br.left + br.right) / 2) <= 1 && pr.width >= 20,
          status: ['online', 'idle', 'dnd', 'offline'].map((k) => window.__id.ratio(window.__id.token('--status-' + k), getComputedStyle(document.querySelector('.rail-dock')).backgroundColor)),
        };
      });
      check(`${w}px ${tn}: sem rolagem lateral; doca com controles e avatar no pé; traço de seleção centrado debaixo do ícone`, m.scroll && m.dock && m.pill, JSON.stringify(m));
      check(`${w}px ${tn}: cores de status com contraste ≥ 3:1 sobre a doca`, m.status.every((x) => x >= 3), JSON.stringify(m.status));
      await shot(pg, `${w}-${tn}-${phone ? 'navegacao' : 'canal'}`);
    }
    await setTheme(pg, '');
  }

  // ------------------------------------------------------------ sinais de presença: quatro formas diferentes
  await pg.setViewportSize({ width: 1440, height: 900 });
  await pg.goto(`${BASE}/app/${server.id}/${text.id}`);
  await pg.waitForSelector('[data-testid="me-button"]');
  const sig = await pg.evaluate(() => {
    const out = {};
    for (const k of ['online', 'idle', 'dnd', 'offline']) {
      const s = document.createElement('span'); s.className = 'presence static ' + k; document.body.append(s);
      const cs = getComputedStyle(s, '::before');
      out[k] = { mask: cs.maskImage || cs.webkitMaskImage, w: s.getBoundingClientRect().width, inside: (() => { const b = s.getBoundingClientRect(); return b.width <= 12 && b.height <= 12; })() };
      s.remove();
    }
    return out;
  });
  check('presença: online, ausente, não perturbe e offline com máscaras (formas) diferentes', new Set(Object.values(sig).map((x) => x.mask)).size === 4 && Object.values(sig).every((x) => /url\(/.test(x.mask)), JSON.stringify(Object.fromEntries(Object.entries(sig).map(([k, v]) => [k, v.mask.slice(0, 60)]))));
  check('presença: o sinal solto fica dentro do próprio quadradinho (10 px)', Object.values(sig).every((x) => x.inside), JSON.stringify(sig));

  // ------------------------------------------------------------ teclado na doca
  await pg.focus('[data-testid="home"]');
  const order = [];
  for (let i = 0; i < 12; i++) {
    await pg.keyboard.press('Tab');
    const f = await pg.evaluate(() => { const a = document.activeElement; const cs = getComputedStyle(a); return { id: a.dataset.testid || a.getAttribute('aria-label') || a.className, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 || cs.boxShadow !== 'none', inRail: !!a.closest('.rail') }; });
    order.push(f);
    if (f.id === 'me-button') break;
  }
  const reached = order.filter((f) => f.inRail);
  check('teclado: o Tab percorre a doca até os controles de áudio e o seu avatar, com anel de foco visível',
    reached.some((f) => /Silenciar microfone|Ativar microfone/.test(f.id)) && reached.some((f) => f.id === 'me-button') && reached.every((f) => f.ring), JSON.stringify(order));

  // ------------------------------------------------------------ menu com ícone à esquerda
  await pg.click('[data-testid="server-menu"]');
  await pg.waitForSelector('.menu-pop .menu-item');
  const menu = await pg.evaluate(() => [...document.querySelectorAll('.menu-pop .menu-item')].filter((b) => b.querySelector('.icon')).map((b) => b.querySelector('.icon').getBoundingClientRect().right <= b.querySelector('.menu-label, span').getBoundingClientRect().left + 0.5));
  check('menu do servidor: ícone à esquerda do texto em todos os itens', menu.length >= 3 && menu.every(Boolean), JSON.stringify(menu));
  await pg.keyboard.press('Escape');

  // ------------------------------------------------------------ configurações com barra própria
  await pg.click('.me-tools .icon-btn:last-child');
  await pg.waitForSelector('.settings-overlay .settings-bar');
  const set = await pg.evaluate(() => {
    const panel = document.querySelector('.settings-panel').getBoundingClientRect();
    const close = document.querySelector('.settings-bar .settings-close button').getBoundingClientRect();
    return { title: document.querySelector('.settings-title').textContent, centered: panel.left > 0 && panel.right < innerWidth && panel.top > 0, closeInBar: close.top >= panel.top && close.bottom <= panel.top + 60, oldEsc: [...document.querySelectorAll('.settings-overlay span')].some((s) => s.textContent === 'ESC') };
  });
  check('configurações: janela centrada com barra de título própria, seção atual e Fechar no topo (sem o "ESC" antigo)', set.title.startsWith('Configurações') && set.title.includes('Minha conta') && set.centered && set.closeInBar && !set.oldEsc, JSON.stringify(set));
  await pg.click('.settings-tab[data-tab="aparencia"]');
  check('configurações: a barra mostra a seção aberta', (await pg.textContent('.settings-crumb')) === 'Aparência');
  await pg.mouse.click(4, 450);
  check('configurações: clicar fora da janela fecha', await pg.waitForSelector('.settings-overlay', { state: 'detached', timeout: 3000 }).then(() => true, () => false));
  await pg.click('.me-tools .icon-btn:last-child');
  await pg.waitForSelector('.settings-overlay');
  await pg.keyboard.press('Escape');
  check('configurações: Esc fecha', await pg.waitForSelector('.settings-overlay', { state: 'detached', timeout: 3000 }).then(() => true, () => false));

  // ------------------------------------------------------------ amigos
  await pg.goto(`${BASE}/app/@me`);
  await pg.waitForSelector('.friends-seg');
  const fr = await pg.evaluate(() => {
    const seg = document.querySelector('.friends-seg');
    const now = document.querySelector('.active-now')?.getBoundingClientRect();
    const search = document.querySelector('.friends-search-wrap')?.getBoundingClientRect();
    return {
      tabs: [...seg.querySelectorAll('[role="tab"]')].map((t) => t.dataset.testid),
      add: !!document.querySelector('.friends-tabs > [data-testid="tab-add"]'),
      nowFirst: !!now && !!search && now.bottom <= search.top,
      title: document.querySelector('.active-now-title')?.textContent,
    };
  });
  check('amigos: Online, Todos, Pendentes e Bloqueados num controle segmentado; "Adicionar amigo" à parte', JSON.stringify(fr.tabs) === JSON.stringify(['tab-online', 'tab-all', 'tab-pending', 'tab-blocked']) && fr.add, JSON.stringify(fr));
  check('amigos: "Acontecendo agora" fica acima da busca e da lista', fr.nowFirst && fr.title === 'Acontecendo agora', JSON.stringify(fr));
  for (const [tn, attr] of THEMES) { await setTheme(pg, attr); await shot(pg, `amigos-1440-${tn}`); }
  await setTheme(pg, '');

  // ------------------------------------------------------------ celular: configurações em tela cheia
  const phoneCtx = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: 'pt-BR', hasTouch: true, isMobile: true, storageState: await ana.ctx.storageState() });
  const m = watch(await phoneCtx.newPage(), 'ana celular');
  await m.goto(`${BASE}/app/${server.id}/${text.id}`);
  await m.waitForSelector('[data-testid="msg"]');
  await m.evaluate(async () => { const s = await import('/js/profile.js'); s.openUserSettings(); });
  await m.waitForSelector('.settings-overlay .settings-tab[data-tab]');
  await m.waitForTimeout(400);
  const ms = await m.evaluate(() => {
    const p = document.querySelector('.settings-panel').getBoundingClientRect();
    const c = document.querySelector('.settings-close button').getBoundingClientRect();
    return { full: p.left === 0 && p.top === 0 && Math.round(p.width) === innerWidth, close: c.right <= innerWidth && c.top >= 0 && c.width >= 36, crumbHidden: getComputedStyle(document.querySelector('.settings-crumb')).display === 'none' };
  });
  check('celular: configurações em tela cheia, com Fechar à vista na barra', ms.full && ms.close && ms.crumbHidden, JSON.stringify(ms));
  await shot(m, '360-configuracoes');
  await phoneCtx.close();

  check('sem erros de JavaScript', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
