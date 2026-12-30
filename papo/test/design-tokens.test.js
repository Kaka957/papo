// Fundação visual (Etapa 3): os tokens de design são a fonte única das cores, da tipografia e das escalas.
// Confere no código-fonte (o navegador confere o resultado em test/e2e/design-system.e2e.mjs):
//  - os três temas (Escuro, Meia-noite, Claro) têm a mesma estrutura e todos os tokens obrigatórios;
//  - nenhuma cor solta nas folhas de telas e componentes (nem nas telas locais do app Desktop);
//  - nenhuma cor da paleta antiga (anil como ação, grafites antigos) e nenhum token antigo sobrou;
//  - toda variável CSS usada existe; a fonte é local, com licença, e igual à do site; ordem das folhas;
//  - o roxo antigo do logo (#6b62f6/#6b62f5) não aparece mais em lugar nenhum da interface (Etapa 12: nova marca);
//  - as abas do seletor de emoji usam ícones da interface, não emojis.
// Etapa 4 (interface principal): campos de busca com limite ≥ 3:1, moldura e palco, seleção em azul, anel de foco
// na barra de servidores, tokens novos nos temas e aria-expanded no menu do servidor.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, p))).digest('hex');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const TOKENS = read('papo/public/css/tokens.css');
const COMPONENTS = read('papo/public/css/components.css');
const APP = read('papo/public/css/app.css');
const LEGAL = read('papo/public/css/legal.css');
const DESK_PAGES = read('desktop/pages/pages.css');
const DESK_PICKER = read('desktop/pages/picker.css');
const FRAMES = read('papo/public/css/frames.css');

/** Declarações (--nome: valor) do bloco cujo seletor é exatamente `selector`. */
function block(css, selector) {
  const src = noComments(css);
  // o seletor precisa começar a linha (o do Escuro também cita [data-theme="darker"] no meio)
  const lines = src.split('\n');
  const at = lines.findIndex((l) => l.startsWith(selector + ' {'));
  assert.ok(at >= 0, `bloco "${selector}" não encontrado em tokens.css`);
  const i = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0);
  let depth = 0; let j = src.indexOf('{', i);
  const start = j;
  for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break; }
  const body = src.slice(start + 1, j);
  return new Map([...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const DARK = block(TOKENS, ':root, [data-theme="dark"], [data-theme="darker"]');
const DARKER = block(TOKENS, '[data-theme="darker"]');
const LIGHT = block(TOKENS, '[data-theme="light"]');

// Tokens obrigatórios por categoria (o pedido da Etapa 3: cores, tipografia, espaços, raios, sombras, elevação,
// bordas, transições, animações, estados interativos, foco e desabilitado).
const REQUIRED = {
  'cores da marca': ['--brand-primary', '--brand-secondary', '--brand-highlight', '--brand-gradient'],
  'azul-grafite e superfícies': ['--bg-sunken', '--bg-0', '--bg-panel', '--bg-1', '--bg-2', '--bg-elev', '--bg-3', '--bg-4', '--bg-5', '--scrim', '--media-bg'],
  'bordas e divisores': ['--line', '--line-2', '--line-3', '--control-border', '--control-border-hover', '--field-bg'],
  'texto': ['--text-strong', '--text', '--muted', '--faint', '--disabled', '--on-accent', '--on-solid', '--link'],
  'ação': ['--accent', '--accent-hover', '--accent-active', '--accent-soft', '--accent-text', '--selected'],
  'semânticas': ['--success', '--success-text', '--success-solid', '--success-soft', '--warning', '--warning-text', '--warning-soft',
    '--danger', '--danger-text', '--danger-solid', '--danger-soft', '--info', '--info-text', '--info-soft'],
  'presença': ['--status-online', '--status-idle', '--status-dnd', '--status-offline'],
  'tipografia': ['--font', '--font-display', '--mono', '--fs-2xs', '--fs-xs', '--fs-sm', '--fs', '--fs-md', '--fs-lg', '--fs-xl', '--fs-2xl',
    '--fw-regular', '--fw-medium', '--fw-semibold', '--fw-bold', '--lh-tight', '--lh', '--lh-text', '--type-display', '--type-title', '--type-heading',
    '--type-subheading', '--type-body', '--type-secondary', '--type-caption', '--type-overline', '--type-button'],
  'espaços': ['--space-1', '--space-2', '--space-3', '--space-4', '--space-6', '--space-8'],
  'raios e bordas': ['--radius-xs', '--radius-sm', '--radius', '--radius-lg', '--radius-xl', '--radius-full', '--border-w'],
  'sombras e elevação': ['--shadow-1', '--shadow-2', '--shadow-3', '--z-drawer', '--z-modal', '--z-popover', '--z-tooltip', '--z-toast'],
  'movimento': ['--ease', '--ease-out', '--t-fast', '--t', '--t-slow'],
  'estados, foco e desabilitado': ['--hover', '--active', '--focus-ring', '--focus-shadow', '--focus-width', '--focus-offset', '--disabled-opacity', '--disabled-cursor'],
};

describe('tokens de design (css/tokens.css)', () => {
  for (const [cat, names] of Object.entries(REQUIRED)) {
    test(`tema Escuro define os tokens de ${cat}`, () => {
      const missing = names.filter((n) => !DARK.has(n));
      assert.deepEqual(missing, [], `faltam: ${missing.join(', ')}`);
    });
  }

  test('Meia-noite e Claro só trocam tokens que existem no Escuro (mesma estrutura nos três temas)', () => {
    for (const [nome, t] of [['Meia-noite', DARKER], ['Claro', LIGHT]]) {
      const orfaos = [...t.keys()].filter((k) => !DARK.has(k));
      assert.deepEqual(orfaos, [], `${nome} cria tokens que o Escuro não tem: ${orfaos.join(', ')}`);
    }
  });

  test('o tema Claro redefine superfícies, textos, bordas e cores de texto de estado (os que precisam mudar)', () => {
    const must = ['--bg-sunken', '--bg-0', '--bg-panel', '--bg-1', '--bg-2', '--bg-elev', '--bg-3', '--bg-4', '--bg-5', '--text-strong', '--text', '--muted', '--faint',
      '--line', '--line-2', '--control-border', '--field-bg', '--accent-text', '--link', '--danger-text', '--warning', '--warning-text', '--success-text', '--theme-color'];
    const missing = must.filter((n) => !LIGHT.has(n));
    assert.deepEqual(missing, [], `o Claro não redefine: ${missing.join(', ')}`);
    assert.match(TOKENS, /\[data-theme="light"\] \{\s*color-scheme: light;/);
  });

  test('Meia-noite redefine as superfícies (quase preto)', () => {
    for (const n of ['--bg-0', '--bg-1', '--bg-2', '--bg-3', '--bg-elev']) assert.ok(DARKER.has(n), n);
    assert.equal(DARKER.get('--bg-0'), '#000000');
  });

  test('identidade (Etapa 12): ação e marca no azul; o roxo antigo saiu da marca; destaque azul-claro', () => {
    assert.equal(DARK.get('--blue-500'), '#2a6af5');
    assert.equal(DARK.get('--indigo-500'), undefined, 'o roxo antigo do logo não é mais um token');
    assert.equal(DARK.get('--accent'), 'var(--blue-500)');
    assert.equal(DARK.get('--brand-primary'), 'var(--blue-500)');
    assert.equal(DARK.get('--brand-secondary'), 'var(--blue-700)');
    assert.match(DARK.get('--brand-gradient'), /var\(--blue-400\).*var\(--blue-500\).*var\(--blue-700\)/);
    assert.equal(DARK.get('--focus-ring'), 'var(--blue-400)');
  });

  test('movimento reduzido zera as durações (do sistema e pela preferência do app)', () => {
    assert.match(TOKENS, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root:not\(\[data-motion="full"\]\)\s*\{[^}]*--t: 0ms/);
    assert.match(TOKENS, /:root\[data-motion="reduce"\]\s*\{[^}]*--t: 0ms/);
    assert.match(COMPONENTS, /:root\[data-motion="reduce"\] \*[^{]*\{[^}]*animation-duration: 1ms !important/);
  });
});

describe('higiene de cores', () => {
  const RAW = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g;
  for (const [nome, css] of [['components.css', COMPONENTS], ['app.css', APP], ['legal.css', LEGAL], ['desktop/pages/pages.css', DESK_PAGES], ['desktop/pages/picker.css', DESK_PICKER]]) {
    test(`${nome}: nenhuma cor solta (só tokens)`, () => {
      const hits = noComments(css).match(RAW) || [];
      assert.deepEqual(hits, [], `cores soltas: ${hits.join(' ')}`);
    });
  }

  test('frames.css (arte das molduras de perfil) é a única folha com cores próprias: são a arte, não a interface', () => {
    assert.ok((noComments(FRAMES).match(/#[0-9a-fA-F]{3,8}\b/g) || []).length > 0);
  });

  test('nenhuma cor da paleta antiga (anil como ação, grafites e estados antigos) sobrou no app e no Desktop', () => {
    const OLD = ['#8a83fb', '#5b52e6', '#4b43cc', '#b7b2ff', '#0d0e14', '#13141c', '#191a24', '#20212d', '#292a39', '#333547', '#1c1d29', '#dfe0ea',
      '#f7f7fc', '#a4a6bc', '#757892', '#565870', '#2bb673', '#23a064', '#f0b232', '#ee4b5b', '#d83b4b', '#8db6ff', '#6f7390', '#f47b86', '#ffc960',
      '#101119', '#0a0b10', '#07080c', '#08090c', '#0c0d11', '#15161c', '#1f2029', '#292a36', '#111218', '#050608', '#e4e5ec', '#f0f1f5', '#f1f2f6',
      '#e2e4eb', '#d5d8e1', '#e8e9ef', '#d9dbe3', '#2a2c39', '#101118', '#5a5d72', '#7d8197', '#a6a9ba', '#4a42cf', '#1c9a59'];
    const files = [
      ...['css/tokens.css', 'css/components.css', 'css/app.css', 'css/legal.css', 'index.html', 'manifest.webmanifest', 'legal/termos.html', 'legal/privacidade.html'].map((f) => 'papo/public/' + f),
      ...fs.readdirSync(path.join(ROOT, 'papo/public/js')).filter((f) => f.endsWith('.js') && f !== 'frames.js').map((f) => 'papo/public/js/' + f),
      ...['pages.css', 'picker.css', 'loading.html', 'offline.html', 'picker.html', 'loading.js', 'offline.js', 'picker.js'].map((f) => 'desktop/pages/' + f),
    ];
    const hits = [];
    for (const f of files) { const s = read(f).toLowerCase(); for (const c of OLD) if (new RegExp(c + '(?![0-9a-f])').test(s)) hits.push(`${f}: ${c}`); }
    assert.deepEqual(hits, []);
  });

  test('nenhum token antigo é usado (--green, --red, --yellow, --gray-status, --brand-500...)', () => {
    const OLD = /var\(--(green|red|yellow|gray-status|red-soft|yellow-text|green-hover|red-hover|brand-[0-9]{3})\)/g;
    const files = ['papo/public/css/components.css', 'papo/public/css/app.css', 'papo/public/css/frames.css', 'papo/public/css/legal.css',
      ...fs.readdirSync(path.join(ROOT, 'papo/public/js')).map((f) => 'papo/public/js/' + f)];
    const hits = files.flatMap((f) => (read(f).match(OLD) || []).map((m) => `${f}: ${m}`));
    assert.deepEqual(hits, []);
  });

  test('o roxo antigo do logo (#6b62f6 e #6b62f5) não aparece em nenhum arquivo da interface, do Desktop, dos geradores e do e-mail', () => {
    const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]);
    const files = [...walk('papo/public'), ...walk('desktop/pages'), ...walk('papo/scripts'), 'papo/server/mailer.js'].filter((f) => /\.(css|js|mjs|html|svg|json|webmanifest)$/.test(f));
    const hits = files.filter((f) => /6b62f[56]/i.test(read(f)));
    assert.deepEqual(hits, []);
  });

  test('perfil, painel e conta: a cor padrão do banner vem do token da marca (sem cor fixa no JS)', () => {
    const profile = read('papo/public/js/profile.js');
    const panel = read('papo/public/js/userPanel.js');
    const ui = read('papo/public/js/ui.js');
    assert.match(profile, /getPropertyValue\('--brand-primary'\)/);
    assert.doesNotMatch(profile, /const BRAND\s*=/);
    // Etapa 6: um só banner (ui.js profileBanner) para cartão, perfil completo, painel, conta e prévia
    assert.match(panel, /profileBanner\(me, \{ size: 'panel'/);
    const at = ui.indexOf('export function profileBanner');
    assert.ok(at > 0, 'profileBanner existe em ui.js');
    assert.doesNotMatch(ui.slice(at, ui.indexOf('\n}', at)), /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    assert.match(noComments(APP), /\.pc-banner \{ --pc-c: var\(--pc-color, var\(--brand-primary\)\)/);
    assert.match(read('papo/public/js/appearance.js'), /getPropertyValue\('--theme-color'\)/);
  });
});

describe('variáveis, fonte e folhas', () => {
  test('toda var(--x) usada nas folhas existe nos tokens (ou é local do componente, ou tem valor reserva)', () => {
    const defined = new Set();
    for (const css of [TOKENS, COMPONENTS, APP, FRAMES, LEGAL, DESK_PAGES, DESK_PICKER]) for (const m of noComments(css).matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(m[1]);
    // definidas pelo JavaScript em tempo de execução (style.setProperty)
    const js = fs.readdirSync(path.join(ROOT, 'papo/public/js')).map((f) => read('papo/public/js/' + f)).join('\n');
    for (const m of js.matchAll(/setProperty\('(--[a-z0-9-]+)'/g)) defined.add(m[1]);
    for (const m of js.matchAll(/['"](--[a-z0-9-]+)['"]\s*:/g)) defined.add(m[1]); // style: { '--av': ... } do h()
    const missing = [];
    for (const [nome, css] of [['components.css', COMPONENTS], ['app.css', APP], ['frames.css', FRAMES], ['legal.css', LEGAL], ['pages.css', DESK_PAGES], ['picker.css', DESK_PICKER]]) {
      for (const m of noComments(css).matchAll(/var\((--[a-z0-9-]+)\s*(,)?/g)) if (!m[2] && !defined.has(m[1])) missing.push(`${nome}: ${m[1]}`);
    }
    assert.deepEqual([...new Set(missing)], []);
  });

  test('fonte Inter local: arquivo woff2 válido, licença OFL junto, igual à do site e referenciada pelos tokens', () => {
    const font = 'papo/public/fonts/inter-latin-wght-normal.woff2';
    assert.equal(fs.readFileSync(path.join(ROOT, font)).subarray(0, 4).toString('latin1'), 'wOF2');
    assert.match(read('papo/public/fonts/LICENSE-Inter-OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/i);
    assert.ok(exists('papo/public/fonts/FONTES.txt'));
    assert.equal(sha(font), sha('site/fonts/inter-latin-wght-normal.woff2'), 'mesma fonte do site');
    assert.match(TOKENS, /@font-face\s*\{[^}]*font-family: "Inter";[^}]*url\("\.\.\/fonts\/inter-latin-wght-normal\.woff2"\) format\("woff2"\)/);
    assert.match(DARK.get('--font'), /^"Inter",/);
  });

  test('nada vem de fora: sem @import, sem url(http...) e sem CDN nas folhas e páginas', () => {
    for (const [nome, s] of [['tokens.css', TOKENS], ['components.css', COMPONENTS], ['app.css', APP], ['legal.css', LEGAL], ['index.html', read('papo/public/index.html')]]) {
      assert.doesNotMatch(s, /@import|url\(\s*["']?https?:|fonts\.googleapis|cdn\./i, nome);
    }
  });

  test('o servidor entrega .woff2 com o tipo certo (a CSP só aceita fontes do próprio site)', () => {
    assert.match(read('papo/server/app.js'), /'\.woff2':\s*'font\/woff2'/);
    assert.match(read('papo/server/http.js'), /font-src 'self'/);
  });

  test('index.html: tokens → componentes → telas → molduras, com a fonte pré-carregada', () => {
    const html = read('papo/public/index.html');
    const pos = ['/fonts/inter-latin-wght-normal.woff2', '/css/tokens.css', '/css/components.css', '/css/app.css', '/css/frames.css'].map((s) => html.indexOf(s));
    assert.ok(pos.every((p) => p > 0), JSON.stringify(pos));
    assert.deepEqual([...pos].sort((a, b) => a - b), pos);
    assert.match(html, /<meta name="theme-color" content="#0b0e14">/);
    for (const t of [DARK, DARKER, LIGHT]) assert.equal(t.get('--theme-color'), t.get('--bg-0'), 'a barra do sistema tem a cor do fundo do tema');
    const mf = JSON.parse(read('papo/public/manifest.webmanifest'));
    assert.equal(mf.theme_color, '#0b0e14');
    assert.equal(mf.background_color, '#0b0e14');
  });

  test('páginas legais usam os tokens do app', () => {
    for (const f of ['papo/public/legal/termos.html', 'papo/public/legal/privacidade.html']) {
      const html = read(f);
      assert.ok(html.indexOf('/css/tokens.css') > 0 && html.indexOf('/css/tokens.css') < html.indexOf('/css/legal.css'), f);
    }
  });
});

describe('ícones', () => {
  test('abas do seletor de emoji: cada categoria tem um ícone da interface (não um emoji)', () => {
    const emoji = read('papo/public/js/emoji.js');
    const icons = read('papo/public/js/icons.js');
    const cats = [...emoji.matchAll(/^\s*'?([A-ZÀ-Ú][\p{L}]+)'?:\s*\[\s*$/gmu)].map((m) => m[1]);
    const map = Object.fromEntries([...emoji.match(/CATEGORY_ICONS = \{([^}]+)\}/)[1].matchAll(/'([^']+)':\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
    assert.ok(cats.length >= 8, `categorias lidas: ${cats.join(', ')}`);
    assert.ok(Object.keys(map).length >= 8, JSON.stringify(map));
    for (const c of cats) assert.ok(map[c], `categoria sem ícone: ${c}`);
    for (const ic of Object.values(map)) assert.match(icons, new RegExp(`^\\s*${ic}: \\{ d: '`, 'm'), `ícone inexistente: ${ic}`);
  });
});

// Etapa 4 (interface principal, "moldura e palco"): o navegador confere o resultado em test/e2e/redesign.e2e.mjs.
/** Corpo da regra cujo seletor começa a linha exatamente como `selector` (sem comentários). */
function rule(css, selector) {
  const src = noComments(css);
  const at = src.split('\n').findIndex((l) => l.startsWith(selector + ' {'));
  assert.ok(at >= 0, `regra "${selector}" não encontrada`);
  const i = src.split('\n').slice(0, at).reduce((n, l) => n + l.length + 1, 0);
  const open = src.indexOf('{', i);
  return src.slice(open + 1, src.indexOf('}', open));
}

describe('interface principal (Etapa 4)', () => {
  test('campos de busca têm limite visível (--control-border, ≥ 3:1) e foco com borda azul + halo', () => {
    const fields = ['.find-btn', '.header-search', '.friends-search', '.friend-add-row', '.settings-search-wrap'];
    for (const f of fields) {
      const r = rule(APP, f);
      assert.match(r, /border:\s*var\(--border-w\) solid var\(--control-border\)/, `${f} sem a borda de controle`);
      assert.match(r, /background:\s*var\(--field-bg\)/, `${f} sem o fundo de campo`);
    }
    for (const f of ['.header-search:focus', '.friends-search:focus', '.friend-add-row:focus-within', '.settings-search-wrap:focus-within']) {
      assert.match(rule(APP, f), /border-color:\s*var\(--accent\).*box-shadow:\s*var\(--focus-shadow\)/s, `${f} sem o foco padrão`);
    }
  });

  test('moldura e palco: moldura em --bg-1; palco recuado, com filete, raio e sombra; no celular, tela cheia', () => {
    assert.match(rule(APP, '.layout'), /background:\s*var\(--bg-1\)/);
    assert.match(rule(APP, '.sidebar'), /background:\s*transparent/);
    const main = rule(APP, '.main');
    for (const re of [/margin:\s*var\(--stage-gap\) var\(--stage-gap\) var\(--stage-gap\) 0/, /border:\s*var\(--border-w\) solid var\(--line-2\)/, /border-radius:\s*var\(--radius-xl\)/, /box-shadow:\s*var\(--shadow-1\)/]) assert.match(main, re);
    const phone = noComments(APP).split('@media (max-width: 760px)')[1];
    assert.match(phone, /\.main \{[^}]*margin: 0; border: 0; border-radius: 0;/, 'no celular o palco não ocupa a tela toda');
  });

  test('seleção em azul: canal, conversa, Amigos, aba, configurações e botão ligado', () => {
    for (const s of ['.channel.active', '.dm-item.active', '.sb-nav-item.active', '.settings-tab.active']) {
      assert.match(rule(APP, s), /background:\s*var\(--selected\)/, `${s} sem o fundo de seleção azul`);
    }
    // abas de Amigos (Etapa 12): controle segmentado — a aba aberta fica em relevo, com o texto azul
    assert.match(rule(APP, '.friends-tab.active'), /background:\s*var\(--bg-elev\);\s*color:\s*var\(--accent-text\)/);
    assert.match(rule(APP, '.channel.active .ch-icon'), /color:\s*var\(--accent-text\)/);
    assert.match(rule(COMPONENTS, '.icon-btn.active'), /color:\s*var\(--accent-text\);\s*background:\s*var\(--selected\)/);
    assert.match(rule(APP, '.rail-item.active .pill'), /background:\s*var\(--accent-text\)/);
  });

  test('barra de servidores: nenhum outline fixo (o anel de foco do teclado continua aparecendo)', () => {
    const rail = noComments(APP).split('\n').filter((l) => /^\.(rail|pill)/.test(l));
    assert.ok(rail.length >= 10);
    for (const l of rail) assert.doesNotMatch(l, /outline(-[a-z]+)?:/, l);
  });

  test('tokens novos existem no Escuro e no Claro (também valem na miniatura do tema)', () => {
    for (const t of ['--rail-edge', '--ring-side-selected']) {
      assert.ok(DARK.get(t), `${t} sem valor no Escuro`);
      assert.ok(LIGHT.get(t), `${t} sem valor no Claro`);
    }
    assert.match(rule(APP, '.theme-mock'), /background:\s*var\(--bg-1\)/, 'miniatura sem a moldura');
    assert.match(rule(APP, '.theme-mock i:nth-child(1)'), /background:\s*var\(--bg-2\)/, 'miniatura sem o palco');
  });

  test('o botão do nome do servidor informa quando o menu está aberto (aria-expanded)', () => {
    assert.match(read('papo/public/js/layout.js'), /'data-testid': 'server-menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false'/);
    const ui = read('papo/public/js/ui.js');
    assert.match(ui, /opener\?\.setAttribute\('aria-expanded', 'true'\)/);
    assert.match(ui, /opener\?\.setAttribute\('aria-expanded', 'false'\)/);
  });
});

describe('servidores, canais e conversas (Etapa 5)', () => {
  test('campo de mensagem: moldura única com borda de controle (≥ 3:1) e foco com borda azul + halo', () => {
    assert.match(rule(APP, '.composer-frame'), /border:\s*1px solid var\(--control-border\)/);
    assert.match(rule(APP, '.composer-frame:focus-within'), /border-color:\s*var\(--accent\);\s*box-shadow:\s*var\(--focus-shadow\)/);
    const chat = read('papo/public/js/chat.js');
    assert.match(chat, /class: \['composer-frame', disabled && 'readonly'\][^)]*\}, replyBar, attList, box\)/, 'resposta e anexos dentro da moldura');
  });

  test('menu de contexto vira folha no celular e em telas de toque; itens de toque com 44 px ou mais', () => {
    const ui = read('papo/public/js/ui.js');
    assert.match(ui, /matchMedia\('\(max-width: 760px\), \(hover: none\) and \(pointer: coarse\)'\)/);
    assert.match(rule(COMPONENTS, '.popout.sheet .menu-item'), /min-height:\s*48px/);
    assert.match(noComments(COMPONENTS), /@media \(pointer: coarse\) \{ \.menu-item \{ min-height: 44px; \} \}/);
    assert.match(rule(COMPONENTS, '.popout.sheet'), /bottom:\s*0/);
  });

  test('teclado virtual: viewport encolhe com o teclado (Android) e altura visível como reserva (iPhone)', () => {
    assert.match(read('papo/public/index.html'), /interactive-widget=resizes-content/);
    assert.match(read('papo/public/js/shell.js'), /visualViewport/);
    assert.match(rule(COMPONENTS, '.popout.sheet'), /var\(--app-h, 100dvh\)/);
  });

  test('canal privado: o selo vem do servidor (só leitura) e a interface só mostra o cadeado', () => {
    assert.match(read('papo/server/model.js'), /private: rows\.some\(\(o\) => o\.target_type === 'role' && o\.target_id === 'member'/);
    assert.match(read('papo/public/js/layout.js'), /c\.private \? h\('span', \{ class: 'ch-lock'/);
  });

  test('Amigos: abas no cabeçalho; no tablet e no celular, "Adicionar" na linha do título (nada cobre o contador)', () => {
    const app = noComments(APP);
    assert.doesNotMatch(app, /\.friends-tab\.add \{[^}]*position:\s*sticky/, 'o botão fixo que cobria o contador voltou');
    const tablet = app.split('@media (max-width: 1100px)')[1].split('@media')[0];
    assert.match(tablet, /\.friends-tab\.add \{ display: none; \}|\.friends-divider, \.friends-tab\.add \{ display: none; \}/);
    assert.match(tablet, /\.friends-add-head \{ display: inline-flex; \}/);
  });

  test('mensagem só com emoji: o texto também fica grande (não só a imagem do emoji)', () => {
    assert.match(noComments(APP), /\.msg-content\.jumbo, \.msg-content\.jumbo \.uni \{ font-size: 44px;/);
  });
});

describe('perfis (Etapa 6)', () => {
  const PROFILE = read('papo/public/js/profile.js');
  const app = noComments(APP);

  test('nada do perfil é montado com HTML de texto (bio, status e nomes entram sempre como texto)', () => {
    assert.doesNotMatch(PROFILE, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    assert.match(PROFILE, /h\('p', \{ class: 'pc-bio', text: u\.bio \}\)/);
  });

  test('toda classe de perfil usada no JS tem estilo (pc-, fp-, pe-, pp-, media-, swatch, crop-, save-bar)', () => {
    const used = new Set();
    for (const m of PROFILE.matchAll(/class: (\[[^\]]*\]|'[^']*')/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) for (const k of t[1].split(/\s+/)) if (/^(pc|fp|pe|pp|media|crop)-|^swatch|^save-bar/.test(k) && !k.endsWith('-')) used.add(k); // "pc-" + variante é montado na hora
    }
    // ganchos sem estilo próprio (só agrupam ou marcam a variante)
    const hooks = new Set(['pc-host', 'pe-color', 'pc-card', 'pc-preview']);
    const missing = [...used].filter((c) => !hooks.has(c) && !new RegExp('\\.' + c + '(?![a-z0-9-])').test(app));
    assert.deepEqual(missing, []);
    assert.ok(used.size > 30, 'a lista de classes foi lida');
  });

  test('a cor do perfil só decora: entra como variável (--pc-color) e nunca vira cor de texto', () => {
    assert.match(PROFILE, /'--pc-color'/);
    const rules = app.split('}').filter((r) => /--pc-c\b/.test(r));
    for (const r of rules) assert.doesNotMatch(r, /(^|[;{\s])color:\s*var\(--pc-c\)/, r.trim().slice(0, 80));
  });

  test('telas de toque: ações do perfil, imagens, barra de salvar e amostras de cor com 44 px', () => {
    const touch = app.split('@media (max-width: 760px), (pointer: coarse)').slice(1).join('');
    assert.match(touch, /\.pc-actions > \.btn[^{]*\.media-actions \.btn[^{]*\.save-bar \.btn[^{]*\{ min-height: 44px; \}/);
    assert.match(touch, /\.swatch \{[^}]*width: 44px; height: 44px;/);
  });

  test('números do Plus vêm do catálogo de molduras (sem "5 exclusivas" escrito à mão)', () => {
    assert.doesNotMatch(PROFILE, /'[^']*\b[0-9]+ (molduras )?exclusivas/);
    assert.match(PROFILE, /FRAMES\.filter\(\(f\) => f\.plus\)\.length/);
  });

  test('a edição protege alterações não salvas (Esc, X, troca de aba e fechar a página)', () => {
    assert.match(PROFILE, /title: 'Descartar alterações\?'/);
    assert.match(PROFILE, /leaveGuard/);
    assert.match(PROFILE, /beforeunload/);
  });
});

describe('configurações (Etapa 7)', () => {
  const SETTINGS = read('papo/public/js/settings.js');
  const css = noComments(APP) + noComments(COMPONENTS);

  test('a central de configurações não monta HTML de texto e não usa o append nativo (que escreveria "null" na tela)', () => {
    assert.doesNotMatch(SETTINGS, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    assert.doesNotMatch(SETTINGS, /\.append\(/);
    assert.match(SETTINGS, /function put\(el, \.\.\.kids\) \{ return append\(el, kids\); \}/);
  });

  test('toda classe nova das configurações usada no JS tem estilo (set-, st-, sk-, settings-, session-, sync-note…)', () => {
    const used = new Set();
    for (const m of SETTINGS.matchAll(/class: (\[[^\]]*\]|'[^']*')/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) for (const k of t[1].split(/\s+/)) if (/^(set|st|sk|settings|session|srv|plus-short|mic|shortcuts|sync|account)-/.test(k)) used.add(k);
    }
    const missing = [...used].filter((c) => !new RegExp('\\.' + c + '(?![a-z0-9-])').test(css));
    assert.deepEqual(missing, []);
    assert.ok(used.size > 25, 'a lista de classes foi lida');
  });

  test('contraste alto e links sublinhados só trocam tokens (nenhuma cor solta) e reforçam o foco', () => {
    const app = noComments(APP);
    const hc = app.match(/:root\[data-contrast="high"\] \{([^}]*)\}/);
    assert.ok(hc, 'regra de contraste alto existe');
    assert.doesNotMatch(hc[1], /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    assert.match(hc[1], /--focus-width: 3px;/);
    assert.match(hc[1], /--muted: var\(--text\);/);
    assert.match(app, /:root\[data-links="underline"\] a, :root\[data-links="underline"\] \.link \{ text-decoration: underline;/);
    const ap = read('papo/public/js/appearance.js');
    assert.match(ap, /contrast: 'normal'/);
    assert.match(ap, /underlineLinks: false/);
  });

  test('sessões: a tela não recebe nem mostra o código da sessão, o token ou o IP', () => {
    const at = SETTINGS.indexOf('function renderSessions');
    assert.ok(at > 0, 'renderSessions existe');
    const body = SETTINGS.slice(at, SETTINGS.indexOf('\n}\n', at));
    // o id público só é usado na URL do DELETE, nunca vira texto, atributo ou data-*
    assert.doesNotMatch(body, /text: [^,}]*\.id\b|dataset: \{[^}]*\.id\b|'data-[a-z-]+': [^,}]*\.id\b/);
    assert.doesNotMatch(body, /\bs\.(token|tokenHash|token_hash|hash|ip|csrf|publicId|public_id)\b/);
    assert.match(body, /DELETE\(`\/api\/me\/sessions\/\$\{encodeURIComponent\(s\.id\)\}`\)/);
  });

  test('2FA não aparece como botão sem implementação completa', () => {
    assert.doesNotMatch(SETTINGS, /dois fatores|2FA|autenticador|two-factor/i);
  });
});

describe('Papo Plus (Etapa 8)', () => {
  const PLUS = read('papo/public/js/plusPage.js');
  const css = noComments(APP) + noComments(COMPONENTS);

  test('identidade em azul e grafite: os tokens do Plus apontam para o azul do app (nenhum violeta ou rosa)', () => {
    assert.equal(DARK.get('--plus-1'), 'var(--blue-400)');
    assert.equal(DARK.get('--plus-2'), 'var(--blue-600)');
    assert.equal(DARK.get('--plus-solid-1'), 'var(--blue-500)');
    assert.equal(DARK.get('--plus-solid-2'), 'var(--blue-700)');
    assert.equal(DARK.get('--plus-text'), 'var(--blue-300)');
    assert.equal(LIGHT.get('--plus-text'), 'var(--blue-700)');
    assert.match(DARK.get('--plus-bg'), /^var\(--graphite-/);
    assert.match(DARKER.get('--plus-bg'), /^var\(--graphite-/);
    assert.match(LIGHT.get('--plus-bg'), /^var\(--graphite-/);
    // a vitrine das prévias é grafite escuro nos três temas (o Claro não a redefine)
    assert.equal(DARK.get('--plus-stage-bg'), 'var(--graphite-900)');
    assert.ok(!LIGHT.has('--plus-stage-bg') && !LIGHT.has('--plus-stage-text'));
    const OLD_PLUS = ['#8b6bff', '#ff6fb5', '#6f4cf0', '#c63c84', '#a48bff', '#c9b8ff', '#5b3fcc'];
    const files = ['papo/public/css/tokens.css', 'papo/public/css/app.css', 'papo/public/css/components.css', 'desktop/pages/css/tokens.css',
      ...fs.readdirSync(path.join(ROOT, 'papo/public/js')).filter((f) => f.endsWith('.js')).map((f) => 'papo/public/js/' + f)];
    const hits = [];
    for (const f of files) { const s = read(f).toLowerCase(); for (const c of OLD_PLUS) if (s.includes(c)) hits.push(`${f}: ${c}`); }
    assert.deepEqual(hits, []);
  });

  test('a página do Plus não monta HTML de texto nem usa o append nativo', () => {
    assert.doesNotMatch(PLUS, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    assert.doesNotMatch(PLUS, /\.append\(/);
  });

  test('toda classe pl- usada na página do Plus tem estilo', () => {
    const used = new Set();
    for (const m of PLUS.matchAll(/class: (\[[^\]]*\]|'[^']*')/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) for (const k of t[1].split(/\s+/)) if (/^pl(-|$)/.test(k) && !k.endsWith('-')) used.add(k);
    }
    const missing = [...used].filter((c) => !new RegExp('\\.' + c + '(?![a-z0-9-])').test(css));
    assert.deepEqual(missing, []);
    assert.ok(used.size > 40, `a lista de classes foi lida (${used.size})`);
  });

  test('nada inventado: preços, números do Plus e prova social não são escritos à mão', () => {
    assert.doesNotMatch(PLUS, /R\$\s?\d/, 'preço fixo no código (os planos vêm do servidor)');
    assert.doesNotMatch(PLUS, /assinantes|avalia[çc][ãa]o|depoimento|estrelas|\d+\s?mil (pessoas|usuários)/i);
    assert.doesNotMatch(PLUS, /'[^']*\b[0-9]+ (molduras )?exclusivas/);
    assert.match(PLUS, /FRAMES\.filter\(\(f\) => f\.plus\)/);
    // o botão de assinar só existe quando o servidor diz que a assinatura está disponível
    assert.match(PLUS, /if \(!billing\.available\) \{/);
    assert.match(PLUS, /POST\('\/api\/billing\/checkout'/);
  });

  test('nenhum segredo de pagamento no app (chaves, tokens e segredo do aviso ficam só no servidor)', () => {
    const files = fs.readdirSync(path.join(ROOT, 'papo/public/js')).filter((f) => f.endsWith('.js')).map((f) => 'papo/public/js/' + f);
    const hits = files.filter((f) => /BILLING_PROVIDER|PLUS_PLANS|WEBHOOK_SECRET|ACCESS_TOKEN|SECRET_KEY|sk_(live|test)_|APP_USR-|x-teste-assinatura|pagamento\.teste/i.test(read(f)));
    assert.deepEqual(hits, []);
  });

  test('a página só abre o pagamento por um endereço que o servidor devolveu (nada de URL montada no navegador)', () => {
    assert.match(PLUS, /const \{ url \} = await POST\('\/api\/billing\/checkout', \{ plan: pl\.id \}\);\n\s*toast\([^)]*\);\n\s*location\.assign\(url\);/);
    assert.doesNotMatch(PLUS, /location\.(assign|href)\s*\(?\s*['`]/);
  });
});

describe('Etapa 9: central de denúncias, fila de envio e registro de atividades', () => {
  const REPORTS = read('papo/public/js/reports.js');
  const OUTBOX = read('papo/public/js/outbox.js');
  const SERVER_SETTINGS = read('papo/public/js/serverSettings.js');
  const LAYOUT = read('papo/public/js/layout.js');
  const SETTINGS = read('papo/public/js/settings.js');
  const CHAT = read('papo/public/js/chat.js');
  const css = noComments(APP) + noComments(COMPONENTS);
  const classesOf = (src, re) => {
    const used = new Set();
    for (const m of src.matchAll(/class: (\[[^\]]*\]|'[^']*')/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) for (const k of t[1].split(/\s+/)) if (re.test(k) && !k.endsWith('-')) used.add(k);
    }
    return used;
  };

  test('central de denúncias e fila de envio não montam HTML de texto; a central não usa o append nativo', () => {
    for (const src of [REPORTS, OUTBOX]) assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    assert.doesNotMatch(REPORTS, /\.append\(/);
    assert.doesNotMatch(SERVER_SETTINGS.slice(SERVER_SETTINGS.indexOf('function renderAudit')), /innerHTML|insertAdjacentHTML/);
  });

  test('toda classe dn-, ra- e ob- usada no app tem estilo', () => {
    const used = new Set();
    for (const src of [REPORTS, SERVER_SETTINGS, LAYOUT, SETTINGS]) for (const c of classesOf(src, /^(dn|ra|ob)-/)) used.add(c);
    // classes montadas com o nome da situação ('dn-' + status): as que pedem estilo próprio
    for (const s of ['aberta', 'em_analise']) used.add('dn-' + s);
    const missing = [...used].filter((c) => !new RegExp('\\.' + c + '(?![a-z0-9_-])').test(css));
    assert.deepEqual(missing, []);
    assert.ok(used.size > 40, `a lista de classes foi lida (${used.size})`);
  });

  test('fila e rascunhos: por conta, só neste aparelho, apagados ao sair; a fila nunca dura mais que o nonce no servidor', () => {
    assert.match(OUTBOX, /const key = \(kind\) => `papo\.\$\{kind\}\.\$\{uid\}`;/);
    assert.match(SETTINGS, /outbox\.clearAll\(\);/);
    const days = Number(/const OUTBOX_MAX_AGE = (\d+) \* 86400_000;/.exec(OUTBOX)?.[1]);
    const nonceDays = Number(/export const NONCE_DAYS = (\d+);/.exec(read('papo/server/app.js'))?.[1]);
    assert.ok(days > 0 && nonceDays > days, `fila ${days} dia(s) < nonce ${nonceDays} dia(s): tentar de novo nunca duplica`);
  });

  test('o nonce que o app gera é aceito pelo servidor', () => {
    assert.match(CHAT, /const nonce = 'n' \+ Date\.now\(\) \+ Math\.random\(\)\.toString\(36\)\.slice\(2, 8\);/);
    const re = new RegExp(/const NONCE_RE = \/(.+)\/;/.exec(read('papo/server/routes/messages.js'))[1]);
    for (let i = 0; i < 20; i++) assert.match('n' + Date.now() + Math.random().toString(36).slice(2, 8), re);
  });

  test('nova tentativa automática só para falhas de rede ou do servidor (recusas esperam a pessoa)', () => {
    const set = /export const RETRYABLE = new Set\(\[([^\]]+)\]\);/.exec(OUTBOX)?.[1].split(',').map((x) => Number(x.trim()));
    assert.deepEqual(set, [0, 408, 429, 500, 502, 503, 504]);
  });
});

describe('Etapa 10: Friend-PC (tela, som do computador e interação visual)', () => {
  const FPC = read('papo/public/js/friendpc.js');
  const VOICE = read('papo/public/js/voice.js');
  const MAIN = read('main.js');
  const css = noComments(APP) + noComments(COMPONENTS);
  const classesOf = (src, re) => {
    const used = new Set();
    for (const m of src.matchAll(/(?:class|cls): (\[[^\]]*\]|'[^']*')/g)) {
      for (const t of m[1].matchAll(/'([^']+)'/g)) for (const k of t[1].split(/\s+/)) if (re.test(k) && !k.endsWith('-')) used.add(k);
    }
    return used;
  };

  test('a camada de interação não monta HTML de texto e não passa itens vazios ao append nativo', () => {
    assert.doesNotMatch(FPC, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
    // Element.append(null) escreve "null" na tela (defeito visto e corrigido nesta etapa).
    assert.match(FPC, /bar\.append\(\.\.\.\[[\s\S]*?\]\.filter\(Boolean\)\);/);
  });

  test('toda classe fpc- usada no app tem estilo', () => {
    const used = new Set([...classesOf(FPC, /^fpc-/), ...classesOf(VOICE, /^fpc-/), 'fpc-narrow']);
    const missing = [...used].filter((c) => !new RegExp('\\.' + c + '(?![a-z0-9_-])').test(css));
    assert.deepEqual(missing, []);
    assert.ok(used.size > 30, `a lista de classes foi lida (${used.size})`);
  });

  test('protocolo: versão 1, limites e os dois canais negociados dentro da conexão da chamada (sem infraestrutura nova)', () => {
    assert.match(FPC, /export const PROTOCOL = 1;/);
    const lim = (k) => Number(new RegExp(k + ': (\\d+(?:\\.\\d+)?),').exec(FPC)?.[1]);
    assert.ok(lim('pointerHz') <= 30 && lim('pointerMinMove') > 0, 'ponteiro limitado');
    assert.ok(lim('maxMessageBytes') <= 8192 && lim('maxPointsPerMessage') <= 120 && lim('maxMarksPerUser') <= 40, 'mensagens e marcações limitadas');
    assert.ok(lim('markTtl') <= 10000 && lim('pingTtl') <= 5000, 'marcações temporárias');
    assert.match(VOICE, /createDataChannel\('papo-fpc', \{ negotiated: true, id: 7, ordered: true \}\)/);
    assert.match(VOICE, /createDataChannel\('papo-fpc-live', \{ negotiated: true, id: 8, ordered: false, maxRetransmits: 0 \}\)/);
    assert.doesNotMatch(FPC, /RTCPeerConnection|WebSocket|EventSource|fetch\(/);
  });

  test('nada é gravado e nada vai para o sistema: sem MediaRecorder, sem guardar marcações, sem comandos ao computador', () => {
    const js = fs.readdirSync(path.join(ROOT, 'papo/public/js')).filter((f) => f.endsWith('.js'));
    for (const f of js) assert.doesNotMatch(read('papo/public/js/' + f), /MediaRecorder/, f);
    assert.doesNotMatch(FPC, /localStorage|sessionStorage|indexedDB|toDataURL|toBlob|papoNative/);
    for (const f of ['main.js', 'desktop/preload.js', 'desktop/picker-preload.js']) assert.doesNotMatch(read(f), /sendInputEvent|robotjs|nut-tree|keyTap|moveMouse|SendInput/, f);
  });

  test('som do computador no app: nunca o "loopback" puro (traria o eco da chamada), só a captura que deixa o Papo de fora', () => {
    assert.match(MAIN, /const SYSTEM_AUDIO_DEVICE = 'loopbackWithoutChrome';/);
    assert.match(MAIN, /if \(choice\.audio\) res\.audio = SYSTEM_AUDIO_DEVICE;/);
    assert.doesNotMatch(MAIN, /audio\s*[:=]\s*'loopback(WithMute)?'/);
    assert.match(VOICE, /echoCancellation: false, noiseSuppression: false, autoGainControl: false/);
  });

  test('cores das marcações: tokens próprios, lidos do tema, e as duas cópias de tokens.css iguais', () => {
    for (let i = 1; i <= 6; i++) assert.ok(DARK.has('--annot-' + i), '--annot-' + i);
    assert.ok(DARK.has('--annot-halo') && DARK.has('--warning-on-media'));
    assert.match(FPC, /getPropertyValue\(`--annot-\$\{i \+ 1\}`\)/);
    assert.doesNotMatch(FPC.replace(/\/\/.*$/gm, ''), /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    assert.equal(sha('papo/public/css/tokens.css'), sha('desktop/pages/css/tokens.css'));
  });
});
