'use strict';
// Telas locais do app Desktop (desktop/pages: carregando, sem conexão e seletor de tela) com a fundação visual do
// aplicativo: as cópias dos tokens e da fonte precisam ser IGUAIS às de papo/public (o app instalado não lê
// arquivos do servidor nessas telas), a CSP de cada página aceita a fonte local e as folhas só usam tokens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const PAGES = path.join(ROOT, 'desktop', 'pages');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('css/tokens.css das telas locais é cópia idêntica de papo/public/css/tokens.css', () => {
  assert.equal(sha(path.join(PAGES, 'css', 'tokens.css')), sha(path.join(ROOT, 'papo', 'public', 'css', 'tokens.css')),
    'copie de novo: cp papo/public/css/tokens.css desktop/pages/css/tokens.css');
});

test('fonte Inter e licença OFL junto das telas locais, iguais às do app', () => {
  for (const f of ['inter-latin-wght-normal.woff2', 'LICENSE-Inter-OFL.txt']) {
    assert.equal(sha(path.join(PAGES, 'fonts', f)), sha(path.join(ROOT, 'papo', 'public', 'fonts', f)), f);
  }
  // o @font-face dos tokens aponta para ../fonts/, que existe ao lado de css/ nas telas locais também
  assert.match(fs.readFileSync(path.join(PAGES, 'css', 'tokens.css'), 'utf8'), /url\("\.\.\/fonts\/inter-latin-wght-normal\.woff2"\)/);
});

test('cada tela local carrega os tokens antes da própria folha e libera só fontes locais na CSP', () => {
  for (const [page, css] of [['loading.html', 'pages.css'], ['offline.html', 'pages.css'], ['picker.html', 'picker.css']]) {
    const html = fs.readFileSync(path.join(PAGES, page), 'utf8');
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] || '';
    assert.match(csp, /default-src 'none'/, page);
    assert.match(csp, /font-src 'self'(;|$)/, page);
    assert.doesNotMatch(csp, /https?:|\*/, `${page}: nada de fora`);
    const t = html.indexOf('href="css/tokens.css"');
    assert.ok(t > 0 && t < html.indexOf(`href="${css}"`), `${page}: tokens antes de ${css}`);
  }
});

test('as folhas das telas locais só usam tokens (nenhuma cor solta)', () => {
  for (const f of ['pages.css', 'picker.css']) {
    const css = fs.readFileSync(path.join(PAGES, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) || [], [], f);
  }
});

test('a cor da janela antes de a página pintar (main.js) é o fundo do tema padrão nos tokens', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const tokens = fs.readFileSync(path.join(ROOT, 'papo', 'public', 'css', 'tokens.css'), 'utf8');
  const dark = tokens.slice(tokens.indexOf(':root, [data-theme="dark"]'), tokens.indexOf('\n[data-theme="darker"] {'));
  const tok = (n) => new RegExp(`${n}:\\s*(#[0-9a-f]{6})`).exec(dark)?.[1];
  const bg = /const WINDOW_BG = \{ main: '(#[0-9a-f]{6})', picker: '(#[0-9a-f]{6})' \}/.exec(main);
  assert.ok(bg, 'WINDOW_BG em main.js');
  assert.equal(bg[1], tok('--bg-0'), 'janela principal = --bg-0');
  assert.equal(bg[2], tok('--bg-2'), 'seletor de tela = --bg-2 (o fundo de picker.css)');
  assert.doesNotMatch(main, /backgroundColor:\s*'#/, 'sem cor solta nas janelas');
});

test('o pacote do instalador leva as cópias (desktop/**/* sem os testes)', () => {
  const files = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build.files;
  assert.ok(files.includes('desktop/**/*') && files.includes('!desktop/test/**'), JSON.stringify(files));
});
