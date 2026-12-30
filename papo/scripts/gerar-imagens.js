// Gera o símbolo do PAPO, os avatares padrão e os emojis do Papo Plus (desenhos em SVG feitos neste projeto).
// Uso: node scripts/gerar-imagens.js   (os arquivos já vêm prontos; só rode se quiser recriá-los)
// Depois, para os PNGs e o .ico: node scripts/gerar-icones.mjs (usa o Chrome/Edge já instalado).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = path.join(ROOT, 'public', 'img');
const EMO = path.join(ROOT, 'public', 'emoji', 'plus');

const BUBBLE = 'M32 6C17.6 6 6 15.9 6 28.2c0 6.5 3.3 12.4 8.6 16.4L12 57l12.6-6.6c2.4.6 4.9.9 7.4.9 14.4 0 26-9.9 26-22.1S46.4 6 32 6z';
const svg = (body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`;
const grad = (id, a, b) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

// ---------------------------------------------------------------- marca (Etapa 12)
// Símbolo "Balão-P": a letra P desenhada como um balão de fala. A perna do P é a ponta do balão e o miolo é o "o" de
// "papo". Sem rosto e sem o roxo antigo: só os azuis da paleta do PAPO (tokens --blue-400, --blue-500 e --blue-700).
// Regras de uso: docs/IDENTIDADE-VISUAL.md. Os PNGs (ícone do app, instalador e PWA) saem de scripts/gerar-icones.mjs.
export const MARK = 'M35 6a20 20 0 1 1-6.6 38.9L15 58V26A20 20 0 0 1 35 6Z M35 18a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z';
export const MARK_STOPS = [['0', '#6aaeff'], ['.5', '#2a6af5'], ['1', '#1b50cc']];
const markGrad = `<linearGradient id="papo-g" x1="0" y1="0" x2="1" y2="1">${MARK_STOPS.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
export const markSvg = (fill) => svg(`<path fill-rule="evenodd" fill="${fill}" d="${MARK}"/>`, fill.startsWith('url') ? markGrad : '');

// ---------------------------------------------------------------- avatares padrão (Etapa 12)
// Cinco padrões geométricos (não é mais o logo sobre um fundo colorido). Cada um tem cor E desenho próprios, para
// que dois avatares padrão vizinhos se distingam mesmo para quem não diferencia as cores. O avatar é cortado em
// círculo no app, por isso as formas ficam longe das quinas. Fotos enviadas pelas pessoas continuam como estão.
export const AVATARS = [
  ['Horizonte', '#2a6af5', '<circle cx="44" cy="52" r="27" fill="#6aaeff" fill-opacity=".55"/><circle cx="21" cy="21" r="7" fill="#b9d4ff"/>'],
  ['Facetas', '#3b4558', '<path d="M0 64 64 12V64Z" fill="#62728d"/><path d="M0 0h38L0 42Z" fill="#283040"/><path d="M41 31l7 7-7 7-7-7Z" fill="#a9b0bc"/>'],
  ['Correnteza', '#13857a', '<g fill="#5fdcc8" fill-opacity=".42"><path d="M-8 30 34-8h12L-8 42Z"/><path d="M-4 56 52 0h12L8 56Z"/><path d="M20 72 76 16v12L32 72Z"/></g>'],
  ['Mosaico', '#b86f0c', '<path d="M32 32H0A32 32 0 0 1 32 0Z" fill="#e9a23b"/><path d="M32 32h32A32 32 0 0 1 32 64Z" fill="#ffd27a" fill-opacity=".8"/><circle cx="48" cy="16" r="6" fill="#ffd27a"/>'],
  ['Losango', '#c4435d', '<path d="M32 9l23 23-23 23L9 32Z" fill="#ff8fa3" fill-opacity=".5"/><circle cx="32" cy="32" r="7" fill="#ffe3e8"/>'],
];

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  fs.writeFileSync(path.join(IMG, 'logo.svg'), markSvg('url(#papo-g)'));
  fs.writeFileSync(path.join(IMG, 'logo-white.svg'), markSvg('#ffffff'));
  fs.writeFileSync(path.join(ROOT, '..', 'desktop', 'pages', 'logo.svg'), markSvg('url(#papo-g)'));
  AVATARS.forEach(([, bg, art], i) => {
    fs.writeFileSync(path.join(IMG, `avatar-${i}.svg`), svg(`<rect width="64" height="64" fill="${bg}"/>${art}`));
  });
}

// ---------------------------------------------------------------- emojis Plus
const face = (features, g = ['#6aaeff', '#2a6af5'], extraDefs = '', extra = '') => svg(
  `<path d="${BUBBLE}" fill="url(#f)"/>${features}${extra}`, grad('f', g[0], g[1]) + extraDefs,
);
const W = '#ffffff';
const D = '#0b1734';
const eyes = `<circle cx="23" cy="26" r="3.6" fill="${D}"/><circle cx="41" cy="26" r="3.6" fill="${D}"/>`;
const smile = `<path d="M22 34q10 9 20 0" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/>`;
const blush = `<ellipse cx="17" cy="33" rx="4" ry="2.4" fill="#ff7aa8" opacity=".6"/><ellipse cx="47" cy="33" rx="4" ry="2.4" fill="#ff7aa8" opacity=".6"/>`;
const heart = (x, y, s, c = '#ff4d6d') => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 3C0-1 5-2 6 1.5 7-2 12-1 12 3c0 4-6 7.5-6 7.5S0 7 0 3z" fill="${c}"/>`;

const E = {
  papo_oi: face(eyes + smile + blush),
  papo_riso: face(`<path d="M18 26q5-6 10 0M36 26q5-6 10 0" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/><path d="M20 32h24q-2 11-12 11T20 32z" fill="${D}"/><path d="M25 38q7 4 14 0" fill="#ff6b8b"/>` + blush),
  papo_amor: face(heart(16, 20, 1.05) + heart(35, 20, 1.05) + smile),
  papo_uau: face(`<circle cx="23" cy="25" r="5" fill="${W}"/><circle cx="41" cy="25" r="5" fill="${W}"/><circle cx="23" cy="25" r="2.6" fill="${D}"/><circle cx="41" cy="25" r="2.6" fill="${D}"/><ellipse cx="32" cy="38" rx="4.5" ry="5.5" fill="${D}"/>`),
  papo_triste: face(`<path d="M18 24l8 3M46 24l-8 3" stroke="${D}" stroke-width="3" stroke-linecap="round"/>${eyes.replace(/cy="26"/g, 'cy="29"')}<path d="M23 41q9-7 18 0" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/><path d="M42 32q-3 5 0 7q3-2 0-7z" fill="#7cc8ff"/>`, ['#7d9bd6', '#4b67b0']),
  papo_bravo: face(`<path d="M17 21l10 5M47 21l-10 5" stroke="${D}" stroke-width="3.4" stroke-linecap="round"/>${eyes.replace(/cy="26"/g, 'cy="29"')}<path d="M23 41q9-6 18 0" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/>`, ['#ff6b5f', '#d94a8a']),
  papo_legal: face(`<path d="M13 22h38v3l-3 7q-1 3-5 3h-4q-4 0-5-4l-2-4h-0l-2 4q-1 4-5 4h-4q-4 0-5-3l-3-7z" fill="${D}"/><path d="M17 25l3 0M37 25l3 0" stroke="#8fb8ff" stroke-width="2" stroke-linecap="round"/><path d="M25 40q8 4 15-2" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/>`),
  papo_pensando: face(`<circle cx="24" cy="24" r="3.4" fill="${D}"/><circle cx="42" cy="24" r="3.4" fill="${D}"/><path d="M25 38h13" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/><circle cx="48" cy="10" r="2.5" fill="#cfe0ff"/><circle cx="54" cy="5" r="3.5" fill="#cfe0ff"/>`),
  papo_sono: face(`<path d="M18 27q5 4 10 0M36 27q5 4 10 0" fill="none" stroke="${D}" stroke-width="3" stroke-linecap="round"/><ellipse cx="32" cy="38" rx="3" ry="2.4" fill="${D}"/><text x="44" y="16" font-family="Arial" font-weight="700" font-size="12" fill="#fff">z</text><text x="51" y="9" font-family="Arial" font-weight="700" font-size="9" fill="#fff">z</text>`, ['#6f93e0', '#3d5fc0']),
  papo_piscada: face(`<circle cx="23" cy="26" r="3.6" fill="${D}"/><path d="M36 26q5 4 10 0" fill="none" stroke="${D}" stroke-width="3.2" stroke-linecap="round"/>` + smile + blush),
  papo_ok: face(`<path d="M20 29l8 8 16-17" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`, ['#2ec27e', '#2aa0b8']),
  papo_fogo: svg(`<path d="M32 4c4 10 16 16 16 31a16 16 0 01-32 0c0-8 5-12 7-17 1 5 3 7 5 8 0-9 3-16 4-22z" fill="url(#f)"/><path d="M32 30c3 5 8 8 8 15a8 8 0 01-16 0c0-5 4-7 5-11 1 2 2 3 3 3z" fill="#ffe27a"/>`, grad('f', '#ffb547', '#ff4d4d')),
  papo_estrela: svg(`<path d="M32 4l8.2 17.4 19 2.4-14 13.2 3.6 18.9L32 46.6 15.2 55.9l3.6-18.9-14-13.2 19-2.4z" fill="url(#f)"/><circle cx="26" cy="30" r="2.6" fill="#7a4b00"/><circle cx="38" cy="30" r="2.6" fill="#7a4b00"/><path d="M27 37q5 4 10 0" fill="none" stroke="#7a4b00" stroke-width="2.6" stroke-linecap="round"/>`, grad('f', '#ffe066', '#ffb020')),
  papo_coroa: svg(`<path d="M6 22l13 11 13-19 13 19 13-11-5 30H11z" fill="url(#f)"/><rect x="11" y="50" width="42" height="6" rx="2" fill="#e09a12"/><circle cx="32" cy="38" r="4" fill="#ff4d6d"/><circle cx="19" cy="41" r="3" fill="#4fc3ff"/><circle cx="45" cy="41" r="3" fill="#4fc3ff"/>`, grad('f', '#ffe27a', '#f5a623')),
  papo_cafe: svg(`<path d="M12 26h32v14a14 14 0 01-14 14h-4a14 14 0 01-14-14z" fill="url(#f)"/><path d="M44 30h4a7 7 0 010 14h-5" fill="none" stroke="#1b50cc" stroke-width="4"/><path d="M22 8q-4 5 0 10M30 6q-4 6 0 12M38 8q-4 5 0 10" fill="none" stroke="#cfe0ff" stroke-width="3" stroke-linecap="round"/><path d="M20 38q8 5 16 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`, grad('f', '#6aaeff', '#2a6af5')),
  papo_trofeu: svg(`<path d="M18 8h28v14a14 14 0 01-28 0z" fill="url(#f)"/><path d="M18 12h-8a8 10 0 008 12M46 12h8a8 10 0 01-8 12" fill="none" stroke="#f5a623" stroke-width="4"/><rect x="28" y="35" width="8" height="10" fill="#e09a12"/><rect x="18" y="45" width="28" height="9" rx="2" fill="#2a6af5"/><path d="M27 18l5-6 5 6-5 6z" fill="#fff" opacity=".8"/>`, grad('f', '#ffe27a', '#f5a623')),

  // ---------------------------------------------------------- animados (SMIL)
  papo_pulo: svg(`<g><animateTransform attributeName="transform" type="translate" values="0 4;0 -4;0 4" dur=".7s" repeatCount="indefinite" calcMode="spline" keySplines=".5 0 .5 1;.5 0 .5 1"/><path d="${BUBBLE}" fill="url(#f)"/>${eyes}${smile}${blush}</g>`, grad('f', '#6aaeff', '#2a6af5')),
  papo_coracao: svg(`<g transform="translate(32 34)"><g><animateTransform attributeName="transform" type="scale" values="1;1.18;1;1.12;1" dur="1s" repeatCount="indefinite"/><path transform="translate(-26 -22) scale(4.3)" d="M0 3C0-1 5-2 6 1.5 7-2 12-1 12 3c0 4-6 7.5-6 7.5S0 7 0 3z" fill="url(#f)"/></g></g>`, grad('f', '#ff6b8b', '#d63384')),
  papo_brilho: svg(`<g transform="translate(32 32)"><g><animateTransform attributeName="transform" type="rotate" values="0;45;0" dur="1.6s" repeatCount="indefinite"/><path d="M0-28C3-8 8-3 28 0 8 3 3 8 0 28-3 8-8 3-28 0-8-3-3-8 0-28z" fill="url(#f)"><animate attributeName="opacity" values="1;.6;1" dur="1.6s" repeatCount="indefinite"/></path></g></g><circle cx="52" cy="12" r="3" fill="#fff"><animate attributeName="r" values="0;3.5;0" dur="1.2s" repeatCount="indefinite"/></circle><circle cx="12" cy="50" r="2.5" fill="#fff"><animate attributeName="r" values="3;0;3" dur="1.2s" repeatCount="indefinite"/></circle>`, grad('f', '#ffe27a', '#6aaeff')),
  papo_festa: svg(`<path d="${BUBBLE}" fill="url(#f)"/><path d="M18 26q5-6 10 0M36 26q5-6 10 0" fill="none" stroke="${D}" stroke-width="3" stroke-linecap="round"/><path d="M22 34q10 9 20 0" fill="${D}"/>`
    + [['#ff4d6d', 10, 0], ['#ffd166', 22, .3], ['#06d6a0', 36, .6], ['#4fc3ff', 48, .15], ['#ffffff', 56, .45]].map(([c, x, d]) => `<rect x="${x}" y="-6" width="4" height="7" rx="1" fill="${c}"><animate attributeName="y" values="-8;64" dur="1.4s" begin="${d}s" repeatCount="indefinite"/><animateTransform attributeName="transform" type="rotate" values="0 ${x} 30;360 ${x} 30" dur="1.4s" begin="${d}s" repeatCount="indefinite"/></rect>`).join(''),
  grad('f', '#6aaeff', '#2a6af5')),
  papo_aceno: svg(`<path d="${BUBBLE}" fill="url(#f)"/>${eyes}${smile}<g><animateTransform attributeName="transform" type="rotate" values="-15 50 52;20 50 52;-15 50 52" dur=".8s" repeatCount="indefinite"/><path d="M44 36c0-3 4-3 4 0v-8c0-3 4-3 4 0v6c0-3 4-3 4 0v4c0-2 3-2 3 0v8c0 6-4 10-9 10-4 0-6-2-8-5l-4-6c-1-2 1-4 3-3l3 2z" fill="#ffd8a8" stroke="${D}" stroke-width="1.5"/></g>`, grad('f', '#6aaeff', '#2a6af5')),
  papo_girando: svg(`<path d="${BUBBLE}" fill="url(#f)" transform="translate(32 32) scale(.62) translate(-32 -32)"/><circle cx="32" cy="32" r="27" fill="none" stroke="#cfe0ff" stroke-width="5" stroke-linecap="round" stroke-dasharray="40 130"><animateTransform attributeName="transform" type="rotate" values="0 32 32;360 32 32" dur="1s" repeatCount="indefinite"/></circle><circle cx="25" cy="31" r="2.6" fill="#fff"/><circle cx="32" cy="31" r="2.6" fill="#fff"/><circle cx="39" cy="31" r="2.6" fill="#fff"/>`, grad('f', '#6aaeff', '#1b50cc')),
};
if (isMain) {
  for (const [name, content] of Object.entries(E)) fs.writeFileSync(path.join(EMO, name + '.svg'), content);
  console.log(`Gerados: símbolo, ${AVATARS.length} avatares e ${Object.keys(E).length} emojis.`);
}
