// Molduras de perfil: o desenho de cada uma (camadas animadas em CSS + formas em SVG, sem imagens e sem innerHTML).
// Quem pode usar cada moldura é decidido no servidor (server/frames.js): as gratuitas valem para todos; as exclusivas
// só com o Papo Plus ativo — e somem para todos se o Plus vencer.
//
// Geometria: a moldura é uma caixa 40% maior que o avatar (20% para cada lado), com o centro no centro do avatar.
// Nas coordenadas do SVG (0..140), o avatar é o círculo de raio 50 em (70,70); os anéis ficam entre 52 e 60 e os
// enfeites vão até a borda. Nada cobre o rosto: tudo fica na borda do avatar ou fora dele.
//
// Desempenho: só se anima transform/opacidade (o navegador faz na placa de vídeo). Em avatares pequenos (listas,
// conversas) a moldura fica parada e só se mexe ao passar o mouse; "Reduzir movimento" para tudo.
import { h } from './dom.js';

export const FRAMES = [
  { id: 'aurora', name: 'Aurora', plus: false, text: 'Luzes do norte girando devagar, com cortinas de luz que respiram.' },
  { id: 'orbita', name: 'Órbita', plus: false, text: 'Um pequeno sistema solar: planeta com anel e uma lua em volta de você.' },
  { id: 'sakura', name: 'Sakura', plus: false, text: 'Um galho de cerejeira florido e pétalas caindo com o vento.' },
  { id: 'nebulosa', name: 'Nebulosa', plus: true, text: 'Nuvens de gás cósmico, estrelas cintilando e um cometa de vez em quando.' },
  { id: 'fenix', name: 'Fênix', plus: true, text: 'Um anel de fogo vivo, asas de fênix batendo e brasas subindo.' },
  { id: 'cristal', name: 'Cristal', plus: true, text: 'Cristais de gelo facetados, brilho que corre pela borda e neve caindo.' },
  { id: 'neon', name: 'Neon', plus: true, text: 'Anéis de neon em sentidos opostos, varredura de luz e mira holográfica.' },
  { id: 'realeza', name: 'Realeza', plus: true, text: 'Anel de ouro, coroa com pedras preciosas, louros e faíscas douradas.' },
];
const BY_ID = new Map(FRAMES.map((f) => [f.id, f]));
export const frameInfo = (id) => BY_ID.get(id) || null;

// ------------------------------------------------------------------ peças
const NS = 'http://www.w3.org/2000/svg';
let seq = 0;
/** Elemento SVG (só atributos de apresentação: a política de segurança do Papo não aceita style="" em marcação). */
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k) el.append(k);
  return el;
}
const svg = (cls, ...kids) => s('svg', { class: cls, viewBox: '0 0 140 140', 'aria-hidden': 'true', focusable: 'false' }, ...kids);
/** Gradiente linear com id único (vários avatares com a mesma moldura na mesma página). */
function grad(stops, { x1 = 0, y1 = 0, x2 = 0, y2 = 1 } = {}) {
  const id = 'pfg' + (++seq);
  const el = s('linearGradient', { id, x1, y1, x2, y2 }, stops.map(([o, c, op]) => s('stop', { offset: o, 'stop-color': c, 'stop-opacity': op ?? 1 })));
  return { id, el, url: `url(#${id})` };
}
/** Camada que ocupa a moldura inteira. */
const layer = (cls) => h('i', { class: 'pf-l ' + cls });
/**
 * Coloca uma peça na borda: ângulo (0 = em cima, sentido horário) e distância do centro (unidades de 0..70).
 * A peça aponta "para fora". d = atraso da animação (s), para as peças não se mexerem todas juntas.
 */
function at(angle, r, child, d = 0) {
  return h('i', { class: 'pf-at', style: { '--a': angle + 'deg', '--t': ((70 - r) / 140 * 100).toFixed(2) + '%', '--d': d + 's' } }, child);
}
/** Peça solta com posição/tamanho em % da moldura (para o que cai ou sobe). */
const bit = (cls, left, top, size, d = 0, dur = null) => h('i', { class: 'pf-bit ' + cls, style: { left: left + '%', top: top + '%', '--s': size + '%', '--d': d + 's', '--dur': dur ? dur + 's' : null } });

const STAR4 = 'M10 0 L12.6 7.4 L20 10 L12.6 12.6 L10 20 L7.4 12.6 L0 10 L7.4 7.4Z';
const star = (cls, fill) => s('svg', { class: cls, viewBox: '0 0 20 20', 'aria-hidden': 'true' }, s('path', { d: STAR4, fill }));

// ------------------------------------------------------------------ as 8 molduras
const BUILD = {
  // Gratuita 1: Aurora — luzes do norte.
  aurora: () => [
    layer('au-glow pf-back'),
    layer('au-band'),
    layer('au-shine'),
    ...[-56, -28, 0, 28, 56].map((a, i) => at(a, 65, h('i', { class: 'au-curtain' }), -i * 0.7)),
  ],

  // Gratuita 2: Órbita — planeta com anel, lua e rastro.
  orbita: () => [
    layer('or-core'),
    layer('or-path'),
    h('i', { class: 'pf-l or-orbit or-o1' }, h('i', { class: 'or-trail' }), h('i', { class: 'or-planet' })),
    h('i', { class: 'pf-l or-orbit or-o2' }, h('i', { class: 'or-moon' })),
    ...[[25, 7, 0], [118, 12, -1.3], [212, 9, -0.6], [300, 13, -2]].map(([a, r, d]) => at(a, 70 - r, h('i', { class: 'or-twinkle' }), d)),
  ],

  // Gratuita 3: Sakura — galho florido e pétalas caindo.
  sakura: () => {
    const g = grad([[0, '#ffe3ef'], [1, '#ff86b8']]);
    const flower = (x, y, r, rot) => s('g', { transform: `translate(${x} ${y}) rotate(${rot})`, class: 'sk-flower' },
      [0, 72, 144, 216, 288].map((a) => s('ellipse', { cx: 0, cy: -r * 0.62, rx: r * 0.42, ry: r * 0.62, fill: g.url, transform: `rotate(${a})` })),
      s('circle', { cx: 0, cy: 0, r: r * 0.26, fill: '#ffd25e' }));
    return [
      layer('sk-glow pf-back'),
      layer('sk-band'),
      svg('sk-branch', s('defs', {}, g.el),
        s('g', { class: 'sk-sway' },
          s('path', { d: 'M4 46 C16 40 22 30 30 16 M22 30 C30 30 36 26 40 20', stroke: '#7a4a3a', 'stroke-width': 3, 'stroke-linecap': 'round', fill: 'none' }),
          s('ellipse', { cx: 13, cy: 39, rx: 5, ry: 2.4, fill: '#7fcf8a', transform: 'rotate(-35 13 39)' }),
          flower(30, 15, 9, 10), flower(41, 20, 7, -20), flower(19, 33, 6.5, 30))),
      ...[[86, 2, 0, 5.2], [6, 8, -1.7, 6.1], [92, 14, -3.1, 5.6], [12, 0, -4.2, 6.8], [80, 6, -2.4, 5.9]]
        .map(([l, t, d, dur]) => bit('sk-petal pf-back', l, t, 7, d, dur)),
    ];
  },

  // Plus 1: Nebulosa — nuvens cósmicas, estrelas e cometa.
  nebulosa: () => [
    layer('nb-halo pf-back'),
    h('i', { class: 'pf-l nb-clouds pf-back' }, h('i', { class: 'nb-cloud c1' }), h('i', { class: 'nb-cloud c2' }), h('i', { class: 'nb-cloud c3' })),
    layer('nb-band'),
    layer('nb-band2'),
    layer('nb-rim'),
    ...[[10, 66, 7, 0], [50, 61, 5, -0.8], [95, 67, 8, -1.6], [140, 62, 5, -0.4], [185, 67, 7, -2.1], [228, 61, 5, -1.1], [270, 66, 8, -2.6], [318, 62, 6, -1.9], [348, 68, 5, -0.9]]
      .map(([a, r, sz, d]) => at(a, r, h('i', { class: 'nb-star', style: { '--s': sz + '%' } }, star('', '#fff')), d)),
    h('i', { class: 'pf-l nb-moon-orbit' }, h('i', { class: 'nb-moon' })),
    h('i', { class: 'nb-comet pf-back' }),
  ],

  // Plus 2: Fênix — anel de fogo, chamas, asas e brasas.
  fenix: () => {
    const fire = grad([[0, '#fff3a6'], [0.35, '#ffb020'], [0.75, '#ff4d1c'], [1, '#b3120f', 0.9]]);
    const inner = grad([[0, '#ffffff'], [1, '#ffd34d']]);
    const wing = grad([[0, '#ffd34d'], [0.45, '#ff7a1a'], [1, '#c8160f']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    const flameSvg = () => s('svg', { viewBox: '0 0 20 32', 'aria-hidden': 'true' },
      s('path', { d: 'M10 0 C13 7 19 12 19 20 C19 27 15 32 10 32 C5 32 1 27 1 20 C1 12 7 7 10 0Z', fill: fire.url }),
      s('path', { d: 'M10 12 C12 16 15 19 15 23 C15 27 13 30 10 30 C7 30 5 27 5 23 C5 19 8 16 10 12Z', fill: inner.url, opacity: 0.85 }));
    const wingPath = 'M66 62 C46 40 16 24 -18 22 C-6 31 -2 37 -6 44 C7 44 11 50 7 57 C20 57 22 63 18 70 C30 70 32 76 28 83 C40 81 46 87 44 95 C55 88 62 80 66 62Z';
    const wingLine = 'M58 55 C40 40 14 30 -10 28 M50 62 C36 52 18 46 2 46';
    return [
      s('svg', { class: 'pf-defs', width: 0, height: 0, 'aria-hidden': 'true' }, s('defs', {}, fire.el, inner.el, wing.el)),
      layer('fx-glow pf-back'),
      svg('fx-wing left pf-back', s('path', { d: wingPath, fill: wing.url }), s('path', { d: wingLine, stroke: '#fff2b0', 'stroke-opacity': 0.6, 'stroke-width': 1.4, fill: 'none' })),
      svg('fx-wing right pf-back', s('g', { transform: 'translate(140 0) scale(-1 1)' }, s('path', { d: wingPath, fill: wing.url }), s('path', { d: wingLine, stroke: '#fff2b0', 'stroke-opacity': 0.6, 'stroke-width': 1.4, fill: 'none' }))),
      ...[0, 30, 60, 95, 130, 165, 195, 230, 265, 300, 330].map((a, i) => {
        const big = a <= 30 || a >= 330;
        return at(a, big ? 66 : 63.5, h('i', { class: ['fx-flame', big && 'big'], style: { '--dur': (0.55 + (i % 4) * 0.09).toFixed(2) + 's' } }, flameSvg()), -i * 0.17);
      }),
      layer('fx-band'),
      layer('fx-core'),
      ...[[18, 78, 0], [30, 84, -0.9], [74, 86, -1.7], [84, 76, -0.4], [50, 90, -2.3], [64, 80, -1.2], [24, 66, -2.8], [80, 64, -2]]
        .map(([l, t, d]) => bit('fx-ember pf-back', l, t, 3.2, d, 2.4)),
    ];
  },

  // Plus 3: Cristal — cristais de gelo facetados, brilho e neve.
  cristal: () => {
    const shard = (big) => s('svg', { viewBox: '0 0 12 28', 'aria-hidden': 'true' },
      s('path', { d: 'M6 0 L12 10 L6 28 Z', fill: big ? '#7fd3ff' : '#9fe0ff' }),
      s('path', { d: 'M6 0 L0 10 L6 28 Z', fill: '#e9fbff' }),
      s('path', { class: 'cr-facet', d: 'M6 0 L9 10 L6 20 L3 10Z', fill: '#ffffff' }));
    const flake = () => s('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' },
      s('g', { stroke: '#eafcff', 'stroke-width': 1.6, 'stroke-linecap': 'round' },
        [0, 60, 120].map((a) => s('path', { d: 'M10 1 V19 M10 4 L7.5 2 M10 4 L12.5 2 M10 16 L7.5 18 M10 16 L12.5 18', transform: `rotate(${a} 10 10)` }))));
    return [
      layer('cr-frost pf-back'),
      layer('cr-band'),
      layer('cr-glint'),
      ...[0, 36, 72, 108, 144, 180, 216, 252, 288, 324].map((a, i) => at(a, i % 2 ? 63 : 65, h('i', { class: ['cr-shard', i % 2 ? 'small' : 'big'] }, shard(!(i % 2))), -i * 0.31)),
      ...[[14, -4, 0, 6.5], [72, -8, -2.2, 7.4], [44, -6, -4.1, 6.8], [88, 0, -1.2, 7.9], [26, 2, -5.2, 7.1]]
        .map(([l, t, d, dur]) => { const b = bit('cr-flake pf-back', l, t, 7, d, dur); b.append(flake()); return b; }),
      ...[[52, 60, 0], [140, 68, -1.1], [232, 60, -2], [306, 68, -0.6]].map(([a, r, d]) => at(a, r, h('i', { class: 'cr-spark' }, star('', '#fff')), d)),
    ];
  },

  // Plus 4: Neon — anéis em sentidos opostos, varredura e mira holográfica.
  neon: () => {
    const bracket = () => s('svg', { viewBox: '0 0 20 12', 'aria-hidden': 'true' }, s('path', { d: 'M1 11 V4 Q1 1 4 1 H16 Q19 1 19 4 V11', fill: 'none', stroke: '#22f0ff', 'stroke-width': 2, 'stroke-linecap': 'round' }));
    return [
      layer('ne-haze pf-back'),
      h('i', { class: 'pf-l ne-glitch' }, layer('ne-outer'), layer('ne-dash-out'), layer('ne-dash-in'), layer('ne-scan')),
      ...[45, 135, 225, 315].map((a, i) => at(a, 66, h('i', { class: 'ne-bracket' }, bracket()), -i * 0.25)),
      h('i', { class: 'pf-l ne-nodes' }, h('i', { class: 'ne-node n1' }), h('i', { class: 'ne-node n2' }), h('i', { class: 'ne-node n3' })),
    ];
  },

  // Plus 5: Realeza — ouro, coroa com pedras, louros e faíscas.
  realeza: () => {
    const gold = grad([[0, '#fff4c2'], [0.4, '#f2c64b'], [0.75, '#b9831a'], [1, '#8a5a0c']]);
    const gem = (fill) => s('svg', { viewBox: '0 0 14 14', 'aria-hidden': 'true' },
      s('path', { d: 'M7 0 L14 7 L7 14 L0 7Z', fill }),
      s('path', { d: 'M7 0 L10.5 7 L7 14 L3.5 7Z', fill: '#ffffff', 'fill-opacity': 0.35 }),
      s('path', { d: 'M7 0 L14 7 L0 7Z', fill: '#ffffff', 'fill-opacity': 0.25 }));
    const leaf = (x, y, rot) => s('ellipse', { cx: x, cy: y, rx: 2.6, ry: 5.6, fill: '#e9c75a', stroke: '#6b4508', 'stroke-width': 0.7, transform: `rotate(${rot} ${x} ${y})` });
    return [
      s('svg', { class: 'pf-defs', width: 0, height: 0, 'aria-hidden': 'true' }, s('defs', {}, gold.el)),
      layer('re-aura pf-back'),
      layer('re-band'),
      layer('re-edge'),
      layer('re-shine'),
      svg('re-laurel',
        s('path', { d: 'M30 118 C44 134 58 139 70 139 C82 139 96 134 110 118', stroke: '#8a5a0c', 'stroke-width': 1.6, fill: 'none' }),
        leaf(34, 121, -40), leaf(42, 129, -55), leaf(51, 134, -68), leaf(60, 137, -80), leaf(106, 121, 40), leaf(98, 129, 55), leaf(89, 134, 68), leaf(80, 137, 80)),
      ...[[60, 'ruby'], [120, 'sapphire'], [180, 'emerald'], [240, 'sapphire'], [300, 'ruby']]
        .map(([a, k], i) => at(a, 57, h('i', { class: 're-gem ' + k }, gem({ ruby: '#e0234e', sapphire: '#2f6bff', emerald: '#18b878' }[k])), -i * 0.6)),
      at(0, 66, h('i', { class: 're-crown' }, s('svg', { viewBox: '0 0 40 26', 'aria-hidden': 'true' },
        s('path', { d: 'M2 24 L4 8 L13 16 L20 2 L27 16 L36 8 L38 24 Z', fill: gold.url, stroke: '#7a4f08', 'stroke-width': 1, 'stroke-linejoin': 'round' }),
        s('rect', { x: 3, y: 20, width: 34, height: 5, rx: 1.5, fill: gold.url, stroke: '#7a4f08', 'stroke-width': 0.8 }),
        s('circle', { cx: 20, cy: 3, r: 2.2, fill: '#fff6d6' }), s('circle', { cx: 4, cy: 8, r: 1.8, fill: '#fff6d6' }), s('circle', { cx: 36, cy: 8, r: 1.8, fill: '#fff6d6' }),
        s('path', { class: 're-crown-gem', d: 'M20 13 L23 17 L20 21 L17 17Z', fill: '#e0234e' }),
        s('circle', { class: 're-crown-gem b', cx: 11, cy: 22.5, r: 1.6, fill: '#2f6bff' }), s('circle', { class: 're-crown-gem b', cx: 29, cy: 22.5, r: 1.6, fill: '#2f6bff' })))),
      ...[[16, 70, 0], [82, 62, -1.1], [26, 30, -2.2], [88, 34, -0.5], [60, 92, -1.7], [10, 48, -2.8]]
        .map(([l, t, d]) => { const b = bit('re-spark pf-back', l, t, 5, d, 3.2); b.append(star('', '#ffe9a3')); return b; }),
    ];
  },
};

/**
 * Elemento da moldura para pôr dentro de um .avatar. still = parada (só anima ao passar o mouse).
 * Devolve null para id desconhecido (ex.: moldura que deixou de existir).
 */
export function frameEl(id, { still = false } = {}) {
  const build = BUILD[id];
  if (!build) return null;
  return h('span', { class: ['pf', 'pf-' + id, still && 'still'], attrs: { 'aria-hidden': 'true' }, dataset: { frame: id } }, build());
}
