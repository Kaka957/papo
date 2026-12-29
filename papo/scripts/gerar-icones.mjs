// Gera os ícones em PNG/ICO a partir do símbolo do PAPO (scripts/gerar-imagens.js), usando o Chrome/Edge já
// instalado no computador (playwright-core, que o projeto já usa nos testes; nenhuma dependência nova).
//
//   node scripts/gerar-icones.mjs
//
// Saídas:
//   public/img/icon-192.png e icon-512.png  ícone do PWA (maskable): fundo grafite inteiro e o símbolo azul no centro,
//                                            dentro da zona segura de 80% (o sistema recorta em círculo ou quadrado)
//   public/img/icon-any-192.png e -512.png   ícone do PWA (any): placa grafite de cantos arredondados com respiro
//                                            transparente (Windows, Mac, ChromeOS e lançadores que não recortam)
//   public/img/apple-touch-icon.png (180 px) iPhone/iPad (Adicionar à Tela de Início): quadrado opaco, o iOS arredonda
//   ../build/icon.png (256 px)               ícone do aplicativo Windows (janela e bandeja)
//   ../build/icon.ico (16 a 256 px)          ícone do instalador e do executável (PNG dentro do ICO)
// Os arquivos já vêm prontos no projeto; rode só se o símbolo mudar. Não gera instalador.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../test/e2e/browser.mjs';
import { MARK, MARK_STOPS } from './gerar-imagens.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMG = path.join(ROOT, 'public', 'img');
const BUILD = path.join(ROOT, '..', 'build');

// Grafite do PAPO (os mesmos tons das superfícies do tema Escuro) e o azul do símbolo.
const TILE_TOP = '#1b212c';
const TILE_BOTTOM = '#0d1118';
const grad = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">${MARK_STOPS.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`
  + `<linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${TILE_TOP}"/><stop offset="1" stop-color="${TILE_BOTTOM}"/></linearGradient>`;

/** Símbolo sobre grafite. full: quadrado inteiro (PWA maskable); senão, placa de cantos arredondados com respiro. */
function iconSvg(px, { full = false, share = 0 } = {}) {
  const S = 256;
  // Em tamanhos pequenos o símbolo cresce um pouco dentro da placa para continuar legível.
  const markShare = share || (full ? 0.5 : px <= 24 ? 0.74 : px <= 48 ? 0.68 : 0.62);
  const inset = full ? 0 : px <= 24 ? 4 : 10;
  const tile = full
    ? `<rect width="${S}" height="${S}" fill="url(#t)"/>`
    : `<rect x="${inset}" y="${inset}" width="${S - 2 * inset}" height="${S - 2 * inset}" rx="${(S - 2 * inset) * 0.23}" fill="url(#t)"/>`
      + `<rect x="${inset + 1.5}" y="${inset + 1.5}" width="${S - 2 * inset - 3}" height="${S - 2 * inset - 3}" rx="${(S - 2 * inset) * 0.23 - 1.5}" fill="none" stroke="#ffffff" stroke-opacity=".07" stroke-width="3"/>`;
  const m = S * markShare;
  const off = (S - m) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${px}" height="${px}"><defs>${grad}</defs>${tile}`
    + `<g transform="translate(${off + m * 0.03} ${off}) scale(${m / 64})"><path fill-rule="evenodd" fill="url(#g)" d="${MARK}"/></g></svg>`;
}

/** ICO com as imagens em PNG (aceito pelo Windows desde o Vista e pelo electron-builder). */
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(([size, buf], i) => {
    const o = 6 + 16 * i;
    head[o] = size >= 256 ? 0 : size; head[o + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(buf.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += buf.length;
  });
  return Buffer.concat([head, ...pngs.map(([, b]) => b)]);
}

const browser = await launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(svg, px) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block}</style>${svg}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
}
try {
  fs.writeFileSync(path.join(IMG, 'icon-192.png'), await render(iconSvg(192, { full: true }), 192));
  fs.writeFileSync(path.join(IMG, 'icon-512.png'), await render(iconSvg(512, { full: true }), 512));
  fs.writeFileSync(path.join(IMG, 'icon-any-192.png'), await render(iconSvg(192), 192));
  fs.writeFileSync(path.join(IMG, 'icon-any-512.png'), await render(iconSvg(512), 512));
  // O iOS não recorta em círculo (só arredonda os cantos): o símbolo pode ocupar um pouco mais do quadrado.
  fs.writeFileSync(path.join(IMG, 'apple-touch-icon.png'), await render(iconSvg(180, { full: true, share: 0.56 }), 180));
  fs.writeFileSync(path.join(BUILD, 'icon.png'), await render(iconSvg(256), 256));
  const sizes = [16, 32, 48, 64, 128, 256];
  const pngs = [];
  for (const s of sizes) pngs.push([s, await render(iconSvg(s), s)]);
  fs.writeFileSync(path.join(BUILD, 'icon.ico'), ico(pngs));
  console.log(`Gerados: icon-192.png, icon-512.png, icon-any-192.png, icon-any-512.png, apple-touch-icon.png, build/icon.png e build/icon.ico (${sizes.join(', ')} px).`);
} finally {
  await browser.close();
}
