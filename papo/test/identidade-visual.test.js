// Identidade visual própria do PAPO (Etapa 12). Confere no código-fonte e nos arquivos de imagem:
//  - o símbolo "Balão-P" (logo, versão branca, Desktop, ícones PNG/ICO), sem rosto e só nos azuis da paleta;
//  - os avatares padrão: padrões geométricos diferentes entre si (não são mais o logo sobre um fundo);
//  - os sinais de presença: quatro formas diferentes (dá para distinguir sem depender da cor);
//  - a nova estrutura da tela (doca, cabeçalhos de grupo, configurações com barra própria, abas de amigos);
//  - a voz dos textos (sem as frases que lembravam outro aplicativo) e a documentação da marca.
// O resultado na tela (temas, larguras, contraste) é conferido no navegador por test/e2e/identidade.e2e.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const bytes = (p) => fs.readFileSync(path.join(ROOT, p));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const { MARK, MARK_STOPS, AVATARS } = await import(pathToFileURL(path.join(ROOT, 'papo/scripts/gerar-imagens.js')).href);

/** Largura e altura de um PNG (cabeçalho IHDR). */
const pngSize = (b) => { assert.equal(b.toString('latin1', 1, 4), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
/** Tamanhos guardados num .ico (largura 0 = 256). */
const icoSizes = (b) => { assert.equal(b.readUInt16LE(2), 1, 'não é um .ico'); return [...Array(b.readUInt16LE(4)).keys()].map((i) => b[6 + i * 16] || 256); };
/** Matiz (0–360) de uma cor #rrggbb. */
const hue = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (!d) return null;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

describe('símbolo do PAPO (Balão-P)', () => {
  const logo = read('papo/public/img/logo.svg');
  const white = read('papo/public/img/logo-white.svg');

  test('logo, versão branca e cópia do Desktop usam o mesmo desenho (um único traçado, com o miolo vazado)', () => {
    for (const s of [logo, white]) {
      assert.equal((s.match(/<path\b/g) || []).length, 1, 'o símbolo é um traçado só');
      assert.ok(s.includes(`d="${MARK}"`), 'traçado diferente do gerador');
      assert.match(s, /fill-rule="evenodd"/);
    }
    assert.equal(read('desktop/pages/logo.svg'), logo, 'o Desktop usa uma cópia diferente do logo');
  });

  test('sem rosto (nada de olhos, boca ou figura) e sem o roxo antigo', () => {
    for (const s of [logo, white]) {
      assert.doesNotMatch(s, /<(circle|ellipse|rect|polygon|line)\b/, 'o símbolo novo não tem elementos de rosto');
      assert.doesNotMatch(s, /6b62f[56]/i);
    }
    assert.match(white, /fill="#ffffff"/);
  });

  test('o gradiente do logo fica nos azuis da paleta (tokens --blue-400, --blue-500 e --blue-700)', () => {
    const tokens = read('papo/public/css/tokens.css');
    const colors = MARK_STOPS.map(([, c]) => c);
    for (const c of colors) {
      assert.ok(logo.includes(`stop-color="${c}"`), `${c} fora do logo`);
      const h = hue(c);
      assert.ok(h >= 205 && h <= 228, `${c} não é azul (matiz ${Math.round(h)})`);
    }
    for (const [token, c] of [['--blue-400', colors[0]], ['--blue-500', colors[1]], ['--blue-700', colors[2]]]) {
      assert.match(tokens, new RegExp(`${token}: ${c};`), `${token} não é ${c}`);
    }
  });

  test('ícones do app: PWA 192 e 512, instalador 256 e .ico com 16, 32, 48, 64, 128 e 256 px', () => {
    assert.deepEqual(pngSize(bytes('papo/public/img/icon-192.png')), [192, 192]);
    assert.deepEqual(pngSize(bytes('papo/public/img/icon-512.png')), [512, 512]);
    assert.deepEqual(pngSize(bytes('build/icon.png')), [256, 256]);
    assert.deepEqual(icoSizes(bytes('build/icon.ico')), [16, 32, 48, 64, 128, 256]);
  });

  test('o gerador de ícones só escreve os ícones (não gera instalador nem mexe em dist/)', () => {
    const gen = read('papo/scripts/gerar-icones.mjs');
    for (const out of ['icon-192.png', 'icon-512.png', 'icon.png', 'icon.ico']) assert.ok(gen.includes(out), out);
    assert.doesNotMatch(gen, /child_process|\bdist\//, 'o gerador não chama outros programas nem escreve em dist/');
  });

  test('a página web, o manifesto e a tela de entrada usam o símbolo novo', () => {
    const index = read('papo/public/index.html');
    assert.match(index, /img\/logo\.svg|img\/icon-192\.png/);
    const manifest = JSON.parse(read('papo/public/manifest.webmanifest'));
    assert.ok(manifest.icons.some((i) => i.src.includes('icon-512.png')));
    const auth = read('papo/public/js/auth.js');
    assert.match(auth, /export function logo\(size = 48, src = '\/img\/logo\.svg'\)/);
    // início da doca: o símbolo em gradiente num ladrilho neutro (não mais o branco sobre gradiente)
    assert.match(read('papo/public/js/layout.js'), /cls: 'home', testid: 'home',[\s\S]{0,160}content: logo\(28\)/);
  });
});

describe('avatares padrão', () => {
  const files = [0, 1, 2, 3, 4].map((i) => read(`papo/public/img/avatar-${i}.svg`));

  test('cinco arquivos, todos diferentes, e cada um com o padrão e a cor do gerador', () => {
    assert.equal(new Set(files.map(sha)).size, 5, 'há avatares padrão repetidos');
    files.forEach((s, i) => {
      const [, base, art] = AVATARS[i];
      assert.ok(s.includes(`fill="${base}"`), `avatar-${i}: fundo diferente do gerador`);
      assert.ok(s.includes(art), `avatar-${i}: desenho diferente do gerador`);
    });
    assert.equal(new Set(AVATARS.map(([, base]) => base)).size, 5, 'duas cores de fundo iguais');
  });

  test('não são mais o logo sobre um fundo colorido (nem têm rosto)', () => {
    for (const s of files) {
      assert.ok(!s.includes(MARK), 'avatar com o símbolo do PAPO');
      assert.doesNotMatch(s, /6b62f[56]/i);
    }
  });

  test('foto enviada pela pessoa continua valendo (o avatar padrão só entra quando não há foto)', () => {
    const state = read('papo/public/js/state.js');
    assert.match(state, /avatar-\$\{|avatar-' \+|\/img\/avatar-/);
  });
});

describe('emojis do Papo Plus', () => {
  const dir = path.join(ROOT, 'papo/public/emoji/plus');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.svg'));

  test('os 22 emojis continuam lá, com os mesmos nomes (o benefício do Plus não muda)', () => {
    assert.equal(files.length, 22);
    for (const n of ['papo_oi', 'papo_riso', 'papo_amor', 'papo_festa', 'papo_trofeu', 'papo_girando']) assert.ok(files.includes(n + '.svg'), n);
  });

  test('sem o lilás e o violeta da marca antiga: os balões usam os azuis da paleta', () => {
    const all = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n').toLowerCase();
    for (const old of ['#9a6bff', '#8b5cf6', '#8a5cff', '#5c8dff', '#1d1640', '#8467d9', '#7a6bc0', '#7d8cff', '#cfd7ff', '#6b62f6', '#6b62f5']) assert.ok(!all.includes(old), 'ainda aparece: ' + old);
    assert.ok(read('papo/public/emoji/plus/papo_oi.svg').toLowerCase().includes('#2a6af5'), 'o balão usa o azul principal');
  });
});

describe('sinais de presença', () => {
  const css = noComments(read('papo/public/css/components.css'));
  const sig = (name) => (css.match(new RegExp(`--sig-${name}: (url\\("[^"]+"\\))`)) || [])[1];

  test('quatro formas diferentes: círculo, círculo com pausa, quadrado arredondado e traço', () => {
    const s = { online: sig('online'), idle: sig('idle'), dnd: sig('dnd'), offline: sig('offline') };
    for (const [k, v] of Object.entries(s)) assert.ok(v, `--sig-${k} não existe`);
    assert.equal(new Set(Object.values(s)).size, 4, 'dois estados com a mesma forma');
    assert.match(decodeURIComponent(s.online), /<circle/);
    assert.match(decodeURIComponent(s.idle), /evenodd/, 'ausente: círculo com as duas barras vazadas');
    assert.match(decodeURIComponent(s.dnd), /<rect[^>]*rx/);
    assert.match(decodeURIComponent(s.offline), /<rect[^>]*height='3\.8'/);
  });

  test('a forma vem de uma máscara e a cor, de um token: o desenho não depende da cor', () => {
    assert.match(css, /\.presence::before \{[^}]*mask: var\(--sig\)/);
    assert.match(css, /\.presence-dot, \.pc-dot, \.sb-dot \{[^}]*mask: var\(--sig\)/);
    for (const k of ['online', 'idle', 'dnd']) assert.match(css, new RegExp(`\\.${k}[^{]*\\{ --sig: var\\(--sig-${k}\\); --sig-c: var\\(--status-${k}\\); \\}`));
    assert.match(css, /\{ --sig: var\(--sig-offline\); --sig-c: var\(--status-offline\); \}/);
  });

  test('o sinal solto (menu de status) fica dentro do próprio quadradinho', () => {
    assert.match(css, /\.presence\.static \{ position: relative;/);
  });
});

describe('tela principal (Etapa 12)', () => {
  const layout = read('papo/public/js/layout.js');
  const app = noComments(read('papo/public/css/app.css'));
  const rule = (sel) => { const i = app.indexOf('\n' + sel + ' {'); assert.ok(i >= 0, `regra ${sel} não existe`); return app.slice(i, app.indexOf('}', i)); };

  test('doca: servidores rolam em cima e o pé guarda áudio, engrenagem (por último) e o avatar', () => {
    assert.match(layout, /R\.rail = h\('div', \{ class: 'rail' \}, h\('div', \{ class: 'rail-dock' \}, R\.railScroll, R\.userPanel\)\)/);
    assert.match(layout, /R\.railScroll = h\('nav', \{ class: 'rail-scroll', attrs: \{ 'aria-label': 'Servidores' \} \}\)/);
    assert.doesNotMatch(layout, /R\.sidebar = h\([^;]*R\.userPanel/, 'o painel do usuário saiu da lateral');
    const panel = layout.slice(layout.indexOf('export function renderUserPanel'), layout.indexOf('function gearWithReports'));
    assert.ok(panel.indexOf("class: 'me-tools'") < panel.indexOf("class: 'me-btn'"), 'o avatar vem depois dos controles');
    assert.match(panel, /gearWithReports\(\)\),/, 'a engrenagem é o último controle');
    assert.match(rule('.rail-dock'), /background: var\(--dock-bg\)/);
    assert.match(rule('.me-tools'), /flex-direction: column/);
  });

  test('seleção na doca: traço debaixo do ícone (não na lateral esquerda)', () => {
    assert.match(rule('.pill'), /left: 50%; bottom: -8px;/);
    assert.match(rule('.rail-item.active .pill'), /width: 22px/);
  });

  test('cabeçalhos de grupo com nome e contador em etiqueta (sem "Nome — n")', () => {
    for (const f of ['layout.js', 'friends.js', 'profile.js']) assert.doesNotMatch(read('papo/public/js/' + f), /(Online|Offline|Dono|Moderadores|Recebidos|Enviados|Bloqueados|em comum) — \$\{/, f);
    assert.match(layout, /h\('h3', \{ class: 'members-title' \}, h\('span', \{ text: title \}\), h\('span', \{ class: 'members-count'/);
    assert.match(rule('.members-title'), /font-size: var\(--fs-sm\)/);
    assert.doesNotMatch(rule('.members-title'), /uppercase/);
  });

  test('dono do servidor: chave (a coroa fica só para a administração do Papo)', () => {
    assert.match(layout, /'Dono do servidor' \} \}, icon\('key', 14\)\)/);
    assert.match(read('papo/public/js/icons.js'), /\n  key: \{ d: /);
  });

  test('menus: ícone à esquerda e destaque neutro ao passar o mouse', () => {
    const comp = noComments(read('papo/public/css/components.css'));
    assert.match(comp, /\.menu-item > \.icon \{ order: -1;/);
    assert.match(comp, /\.menu-item:hover:not\(:disabled\) \{ background: var\(--active\);/);
    assert.doesNotMatch(read('papo/public/js/serverSettings.js'), /'Convidar pessoas', 'userPlus', \(\) => openInvite\(server\), 'accent'/);
  });

  test('configurações: janela com barra de título própria (sem o X redondo com "ESC" no canto)', () => {
    const ui = read('papo/public/js/ui.js');
    assert.match(ui, /export function settingsShell\(/);
    assert.match(ui, /h\('header', \{ class: 'settings-bar' \}/);
    for (const f of ['settings.js', 'serverSettings.js']) {
      const s = read('papo/public/js/' + f);
      assert.match(s, /settingsShell\(\{ label: /, f);
      assert.doesNotMatch(s, /text: 'ESC'/, f);
    }
    assert.match(rule('.settings-panel'), /width: min\(1200px, 100%\)/);
  });

  test('amigos: listas num controle segmentado e "Acontecendo agora" no alto da lista (sem coluna lateral)', () => {
    const fr = read('papo/public/js/friends.js');
    assert.match(fr, /h\('span', \{ class: 'friends-seg', attrs: \{ role: 'none' \} \}/);
    assert.match(fr, /h\('div', \{ class: 'friends-body' \}, nowEl, /);
    assert.doesNotMatch(app, /\.active-now \{[^}]*width: 340px/);
    assert.match(rule('.active-now-list'), /grid-template-columns: repeat\(auto-fill/);
  });

  test('chamada: barra de controles própria e cartão "Na chamada" no pé da lateral', () => {
    assert.match(rule('.stage-controls'), /border-radius: var\(--radius-xl\)/);
    assert.match(rule('.stage-controls .icon-btn.round.hangup'), /width: 64px/);
    assert.match(read('papo/public/js/voice.js'), /return \{ kind: 'ok', text: 'Na chamada' \};/);
  });
});

describe('voz dos textos', () => {
  const all = ['auth.js', 'chat.js', 'friends.js', 'userPanel.js', 'layout.js'].map((f) => read('papo/public/js/' + f)).join('\n');

  test('sem as frases antigas que lembravam outro aplicativo', () => {
    for (const old of ['Que bom te ver', 'Bem-vindo(a) a #', 'Este é o começo do canal', 'Tudo tranquilo por aqui', "'Ativo agora'", 'Abram espaço', 'Conversar em #', 'Voz conectada']) {
      assert.ok(!all.includes(old) && !read('papo/public/js/voice.js').includes(`text: '${old}'`), `ainda aparece: ${old}`);
    }
  });

  test('textos novos: entrada, boas-vindas do canal, avisos de entrada e "Acontecendo agora"', () => {
    assert.match(all, /'De volta ao papo'/);
    assert.match(all, /`Aqui começa o #\$\{channel\.name\}`/);
    assert.match(all, /'Acontecendo agora'/);
    assert.match(all, /`Escreva em #\$\{channel\.name\}`/);
    const chat = read('papo/public/js/chat.js');
    const phrases = chat.slice(chat.indexOf('const JOIN_PHRASES'), chat.indexOf('];', chat.indexOf('const JOIN_PHRASES')));
    assert.equal((phrases.match(/\(n\) =>/g) || []).length, 5, 'cinco avisos de entrada');
    assert.equal((phrases.match(/puxar uma cadeira/g) || []).length, 1, '"puxar uma cadeira" aparece uma vez só');
  });

  test('a interface não cita outro aplicativo como referência', () => {
    const files = fs.readdirSync(path.join(ROOT, 'papo/public/js')).map((f) => 'papo/public/js/' + f).concat(['papo/public/index.html']);
    const hits = files.filter((f) => /discord/i.test(read(f)));
    assert.deepEqual(hits, []);
  });
});

describe('documentação da marca e direitos', () => {
  test('existe o guia de identidade visual com as seções pedidas', () => {
    const doc = read('docs/IDENTIDADE-VISUAL.md');
    for (const s of ['Conceito', 'Logo', 'Paleta', 'Tipografia', 'Avatares', 'Presença', 'Ícones', 'Componentes', 'Temas', 'Uso correto', 'Uso incorreto']) {
      assert.ok(doc.includes(s), `falta a seção "${s}"`);
    }
  });

  test('existe o inventário de recursos de terceiros, com a fonte Inter e a licença OFL', () => {
    const inv = read('docs/ATIVOS-DE-TERCEIROS.md');
    assert.match(inv, /Inter/);
    assert.match(inv, /SIL Open Font License|OFL/);
  });

  test('a documentação não apresenta o PAPO como "Discord 2.0"', () => {
    const docs = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => 'docs/' + f);
    const hits = docs.filter((f) => /discord 2\.0/i.test(read(f)) && f !== 'docs/RELATORIO-IDENTIDADE-VISUAL.md');
    assert.deepEqual(hits, []);
  });
});
