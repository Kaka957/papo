// App instalável (PWA) — etapa final. Confere sem navegador:
//  - o manifesto (nome PAPO, start_url dentro do escopo, standalone, cores, ícones "any" e "maskable" que existem e
//    têm o tamanho declarado; ícone do iPhone opaco);
//  - as regras do service worker, executando o sw.js num ambiente simulado: a API, os arquivos enviados, os
//    instaladores, pedidos que não são GET e outros sites NUNCA passam por ele; páginas vêm sempre da rede; o cache
//    só guarda a tela "Sem conexão"; caches de versões antigas são apagados; no app do Windows só o push vale;
//  - as páginas novas (/instalar e /offline.html) com a mesma política de segurança (CSP) do app;
//  - a versão dos arquivos do app em /api/health (aviso "versão nova").
// O comportamento no navegador de verdade (instalação, offline, logout, atualização) está em test/e2e/pwa.e2e.mjs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp, Client } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUB = path.join(ROOT, 'papo/public');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** Largura, altura e o primeiro pixel (RGBA) de um PNG de 8 bits RGBA. O primeiro pixel da primeira linha não depende
 *  do filtro (não há vizinho à esquerda nem acima), então dá para ler sem decodificar a imagem inteira. */
function png(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', file);
  const [w, hgt, depth, color] = [b.readUInt32BE(16), b.readUInt32BE(20), b[24], b[25]];
  const idat = [];
  for (let o = 8; o < b.length;) {
    const len = b.readUInt32BE(o); const type = b.toString('latin1', o + 4, o + 8);
    if (type === 'IDAT') idat.push(b.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const ch = color === 6 ? 4 : color === 2 ? 3 : null;
  assert.ok(depth === 8 && ch, `${file}: PNG de 8 bits RGB/RGBA`);
  const px = [...raw.subarray(1, 1 + ch)];
  return { w, h: hgt, corner: ch === 4 ? px : [...px, 255] };
}

describe('manifesto do app (PWA)', () => {
  const mf = JSON.parse(read('papo/public/manifest.webmanifest'));

  test('nome PAPO, abre em janela própria, start_url e id dentro do escopo, cores do tema escuro', () => {
    assert.equal(mf.name, 'PAPO');
    assert.equal(mf.short_name, 'PAPO');
    assert.equal(mf.display, 'standalone');
    assert.equal(mf.scope, '/');
    assert.equal(mf.start_url, '/app');
    assert.equal(mf.id, '/app');
    assert.ok(mf.start_url.startsWith(mf.scope));
    assert.equal(mf.lang, 'pt-BR');
    assert.equal(mf.theme_color, '#0b0e14');
    assert.equal(mf.background_color, '#0b0e14');
    assert.ok(mf.description && mf.description.length <= 300);
  });

  test('ícones: "any" e "maskable" em 192 e 512, arquivos que existem com o tamanho declarado', () => {
    const want = [['any', 192], ['any', 512], ['maskable', 192], ['maskable', 512]];
    for (const [purpose, size] of want) {
      const icon = mf.icons.find((i) => i.purpose === purpose && i.sizes === `${size}x${size}`);
      assert.ok(icon, `falta ícone ${purpose} ${size}`);
      assert.equal(icon.type, 'image/png');
      const p = png(path.join(PUB, icon.src));
      assert.deepEqual([p.w, p.h], [size, size], icon.src);
    }
    for (const i of mf.icons) assert.ok(!/\s/.test(i.purpose), `propósito único por ícone (${i.src})`);
  });

  test('maskable ocupa o quadrado inteiro (o sistema recorta); "any" tem cantos transparentes; iPhone: 180 px opaco', () => {
    assert.equal(png(path.join(PUB, 'img/icon-192.png')).corner[3], 255);
    assert.equal(png(path.join(PUB, 'img/icon-512.png')).corner[3], 255);
    assert.equal(png(path.join(PUB, 'img/icon-any-192.png')).corner[3], 0);
    assert.equal(png(path.join(PUB, 'img/icon-any-512.png')).corner[3], 0);
    const apple = png(path.join(PUB, 'img/apple-touch-icon.png'));
    assert.deepEqual([apple.w, apple.h, apple.corner[3]], [180, 180, 255]);
  });

  test('páginas do app: manifesto, ícone do iPhone, nome PAPO na Tela de Início e status bar legível', () => {
    for (const f of ['papo/public/index.html', 'papo/public/instalar.html']) {
      const html = read(f);
      assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/, f);
      assert.match(html, /<link rel="apple-touch-icon" href="\/img\/apple-touch-icon\.png">/, f);
      assert.match(html, /<meta name="apple-mobile-web-app-title" content="PAPO">/, f);
      assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/, f);
      assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black">/, f);
      assert.match(html, /viewport-fit=cover/, f);
    }
  });

  test('o gerador de ícones escreve os ícones novos (e continua sem gerar instalador)', () => {
    const gen = read('papo/scripts/gerar-icones.mjs');
    for (const out of ['icon-any-192.png', 'icon-any-512.png', 'apple-touch-icon.png']) assert.ok(gen.includes(out), out);
  });
});

// ------------------------------------------------------------------------- service worker num ambiente simulado
const SW_SRC = read('papo/public/sw.js');
const ORIGIN = 'https://papo.test';
const CHROME_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const ELECTRON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) papo-desktop/2.1.0 Chrome/140.0 Electron/45.8.2 Safari/537.36';

function fakeCaches(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, new Map(v.map((u) => [u, new Response('antigo')]))]));
  const log = { addAll: [], put: [], deleted: [] };
  const open = async (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      addAll: async (reqs) => { log.addAll.push(...reqs); for (const r of reqs) m.set(new URL(r.url).pathname, new Response('guardado:' + new URL(r.url).pathname, { headers: { 'Content-Type': 'text/html' } })); },
      put: async (r) => { log.put.push(r); },
      match: async (u) => { const x = m.get(typeof u === 'string' ? new URL(u, ORIGIN).pathname : new URL(u.url).pathname); return x ? x.clone() : undefined; },
    };
  };
  return {
    store, log,
    api: {
      open,
      keys: async () => [...store.keys()],
      delete: async (k) => { log.deleted.push(k); return store.delete(k); },
      match: async (u, { cacheName } = {}) => { const c = store.get(cacheName); const x = c?.get(new URL(u, ORIGIN).pathname); return x ? x.clone() : undefined; },
    },
  };
}

/** Carrega o sw.js com um "navegador" falso. net: função que faz o papel da rede (pode rejeitar = sem internet). */
function loadSw({ ua = CHROME_UA, net = async (r) => new Response('rede:' + new URL(r.url).pathname), caches = fakeCaches() } = {}) {
  const handlers = {};
  const calls = { skipWaiting: 0, claim: 0, net: [] };
  const self = {
    navigator: { userAgent: ua },
    location: { origin: ORIGIN },
    addEventListener: (t, fn) => { handlers[t] = fn; },
    skipWaiting: () => { calls.skipWaiting++; return Promise.resolve(); },
    clients: { claim: async () => { calls.claim++; }, matchAll: async () => [] },
    registration: { showNotification: async () => {} },
  };
  const fetch = async (r) => { calls.net.push(r); return net(r); };
  // Como no navegador: endereço relativo vale em relação ao endereço do service worker.
  const SwRequest = class extends Request { constructor(u, o) { super(typeof u === 'string' ? new URL(u, ORIGIN) : u, o); } };
  vm.runInNewContext(SW_SRC, { self, caches: caches.api, fetch, Request: SwRequest, Response, URL, Promise, console });
  return { handlers, calls, caches };
}
/** Dispara um "fetch" no service worker e devolve a resposta dada por ele (ou null, se ele não respondeu). */
async function fire(sw, url, { method = 'GET', mode = 'cors' } = {}) {
  let responded = null; const waits = [];
  const req = new Request(new URL(url, ORIGIN), { method });
  Object.defineProperty(req, 'mode', { value: mode });
  sw.handlers.fetch({ request: req, respondWith: (p) => { responded = Promise.resolve(p); }, waitUntil: (p) => waits.push(p) });
  const res = responded ? await responded : null;
  await Promise.all(waits);
  return res;
}
const OFFLINE_ASSETS = ['/offline.html', '/css/tokens.css', '/css/offline.css', '/js/offline.js', '/img/logo.svg', '/fonts/inter-latin-wght-normal.woff2'];

describe('service worker: o que passa por ele e o que fica guardado', () => {
  test('instalação guarda SÓ a tela "Sem conexão" e o que ela usa (direto da rede, sem cookies)', async () => {
    const sw = loadSw();
    let wait; sw.handlers.install({ waitUntil: (p) => { wait = p; } });
    await wait;
    assert.equal(sw.calls.skipWaiting, 1);
    assert.deepEqual(sw.caches.log.addAll.map((r) => new URL(r.url).pathname), OFFLINE_ASSETS);
    for (const r of sw.caches.log.addAll) { assert.equal(r.cache, 'reload'); assert.equal(r.credentials, 'omit'); }
    assert.deepEqual([...sw.caches.store.keys()], ['papo-offline-v1']);
    for (const f of OFFLINE_ASSETS) assert.ok(fs.existsSync(path.join(PUB, f)), `${f} existe em public/`);
  });

  test('ativação apaga os caches de versões antigas do PAPO (e não mexe em caches de outros)', async () => {
    const caches = fakeCaches({ 'papo-offline-v0': ['/offline.html'], 'papo-velho': ['/app'], 'papo-offline-v1': ['/offline.html'], 'outro-cache': ['/x'] });
    const sw = loadSw({ caches });
    let wait; sw.handlers.activate({ waitUntil: (p) => { wait = p; } });
    await wait;
    assert.deepEqual(caches.log.deleted.sort(), ['papo-offline-v0', 'papo-velho']);
    assert.deepEqual([...caches.store.keys()].sort(), ['outro-cache', 'papo-offline-v1']);
    assert.equal(sw.calls.claim, 1);
  });

  test('API, arquivos enviados, instaladores, pedidos que não são GET e outros sites: o service worker nem responde', async () => {
    const sw = loadSw();
    const cases = [
      ['/api/me', {}], ['/api/bootstrap', {}], ['/api/events', {}], ['/api/auth/logout', { method: 'POST' }], ['/api/health', {}],
      ['/api/me', { mode: 'navigate' }], ['/files/0123456789abcdef0123456789abcdef', {}], ['/files/0123456789abcdef0123456789abcdef', { mode: 'navigate' }],
      ['/downloads/Papo-Setup-2.1.0.exe', { mode: 'navigate' }], ['/downloads/latest.json', {}],
      ['/app', { method: 'POST', mode: 'navigate' }], ['https://outro.example/app', { mode: 'navigate' }], ['https://api.github.com/repos/x', {}],
      ['/js/main.js', {}], ['/css/app.css', {}], ['/img/icon-192.png', {}], ['/css/tokens.css?v=2', {}],
    ];
    for (const [url, opts] of cases) assert.equal(await fire(sw, url, opts), null, `${opts.method || 'GET'} ${url} ${opts.mode || ''}`);
    assert.equal(sw.calls.net.length, 0, 'o service worker não fez pedido nenhum por conta própria');
  });

  test('página com internet: vem da rede e NÃO é guardada', async () => {
    const sw = loadSw();
    for (const p of ['/app', '/app/123/456', '/entrar', '/', '/instalar', '/termos']) {
      const res = await fire(sw, p, { mode: 'navigate' });
      assert.equal(await res.text(), 'rede:' + p);
    }
    assert.equal(sw.caches.log.put.length, 0, 'nenhuma página guardada');
    // Só a tela "Sem conexão" entra no cache (na primeira abertura, se a instalação não conseguiu guardar).
    assert.deepEqual([...new Set(sw.caches.log.addAll.map((r) => new URL(r.url).pathname))], OFFLINE_ASSETS);
  });

  test('página sem internet: a tela "Sem conexão" guardada; sem ela, uma página mínima sem script', async () => {
    const caches = fakeCaches({ 'papo-offline-v1': OFFLINE_ASSETS });
    const sw = loadSw({ caches, net: async () => { throw new TypeError('Failed to fetch'); } });
    const res = await fire(sw, '/app', { mode: 'navigate' });
    assert.equal(await res.text(), 'antigo'); // o conteúdo guardado da tela "Sem conexão"
    const empty = loadSw({ net: async () => { throw new TypeError('Failed to fetch'); } });
    const min = await fire(empty, '/app', { mode: 'navigate' });
    assert.equal(min.status, 503);
    assert.match(min.headers.get('content-security-policy'), /default-src 'none'/);
    assert.equal(min.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await min.text(), /<script/i);
  });

  test('erro do servidor (500, 401) NÃO vira a tela "Sem conexão": a resposta da rede passa como veio', async () => {
    const sw = loadSw({ net: async () => new Response('falhou', { status: 500 }) });
    assert.equal((await fire(sw, '/app', { mode: 'navigate' })).status, 500);
  });

  test('arquivos da tela "Sem conexão": da rede quando há rede; do cache só quando ela falha', async () => {
    const caches = fakeCaches({ 'papo-offline-v1': OFFLINE_ASSETS });
    assert.equal(await (await fire(loadSw({ caches }), '/css/tokens.css')).text(), 'rede:/css/tokens.css');
    const off = loadSw({ caches, net: async () => { throw new TypeError('offline'); } });
    assert.equal(await (await fire(off, '/css/tokens.css')).text(), 'antigo');
  });

  test('app do Windows (Electron): o service worker não responde nada (a tela sem conexão é a do aplicativo)', async () => {
    const sw = loadSw({ ua: ELECTRON_UA, net: async () => { throw new TypeError('offline'); } });
    for (const p of ['/app', '/entrar', '/css/tokens.css']) assert.equal(await fire(sw, p, { mode: p.endsWith('.css') ? 'cors' : 'navigate' }), null, p);
  });

  test('o código não guarda nada além da lista (sem cache.put, sem caches.open de outro nome) e mantém o push', () => {
    assert.doesNotMatch(SW_SRC, /\.put\(/);
    assert.equal((SW_SRC.match(/caches\.open\(/g) || []).length, 2);
    assert.match(SW_SRC, /caches\.open\(CACHE\)/);
    assert.doesNotMatch(SW_SRC, /navigationPreload\.enable/);
    assert.match(SW_SRC, /addEventListener\('push'/);
    assert.match(SW_SRC, /addEventListener\('notificationclick'/);
  });
});

// ------------------------------------------------------------------------- servidor
describe('servidor: páginas do PWA e versão dos arquivos', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app?.stop(); });

  test('/instalar e /offline.html: HTML, sem cache privado, com a mesma CSP do app (sem inline)', async () => {
    const c = new Client(app.base);
    for (const p of ['/instalar', '/offline.html']) {
      const r = await c.raw('GET', p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /text\/html/);
      assert.equal(r.headers.get('cache-control'), 'no-cache');
      const csp = r.headers.get('content-security-policy');
      assert.match(csp, /script-src 'self'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
      assert.match(csp, /worker-src 'self'/);
      assert.match(csp, /manifest-src 'self'/);
      const html = await r.text();
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${p}: script embutido`);
      assert.doesNotMatch(html, /\sstyle=/i, `${p}: estilo embutido`);
    }
  });

  test('sw.js e manifesto: tipos certos e sempre conferidos com o servidor (no-cache)', async () => {
    const c = new Client(app.base);
    const sw = await c.raw('GET', '/sw.js');
    assert.equal(sw.status, 200);
    assert.match(sw.headers.get('content-type'), /javascript/);
    assert.equal(sw.headers.get('cache-control'), 'no-cache');
    const mf = await c.raw('GET', '/manifest.webmanifest');
    assert.match(mf.headers.get('content-type'), /application\/manifest\+json/);
    for (const i of JSON.parse(await mf.text()).icons) {
      const r = await c.raw('GET', i.src);
      assert.equal(r.status, 200, i.src);
      assert.equal(r.headers.get('content-type'), 'image/png');
    }
    assert.equal((await c.raw('GET', '/img/apple-touch-icon.png')).status, 200);
  });

  test('/api/health traz a versão dos arquivos (16 letras/números), estável entre chamadas e sem cache', async () => {
    const c = new Client(app.base);
    const a = await c.raw('GET', '/api/health');
    assert.equal(a.headers.get('cache-control'), 'no-store');
    const { build, ok, service } = await a.json();
    assert.equal(ok, true); assert.equal(service, 'papo');
    assert.match(build, /^[a-f0-9]{16}$/);
    assert.equal((await (await c.raw('GET', '/api/health')).json()).build, build);
  });

  test('PAPO_BUILD_ID (opcional) substitui a versão calculada e aceita só letras, números, ponto, hífen e sublinhado', () => {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', "const { config } = await import('./server/config.js'); console.log(JSON.stringify(config.buildId));"],
      { cwd: path.join(ROOT, 'papo'), env: { ...process.env, PAPO_BUILD_ID: ' v2.1/<script>_ok ' }, encoding: 'utf8' });
    assert.equal(JSON.parse(out.trim().split('\n').pop()), 'v2.1script_ok');
  });
});

// ------------------------------------------------------------------------- textos e código do cliente
describe('instalação e aviso de versão nova no código do app', () => {
  test('/instalar: o botão "Instalar" começa escondido e só aparece com o convite real do navegador', () => {
    const html = read('papo/public/instalar.html');
    for (const box of html.match(/<div class="install-box" data-install-box[^>]*>/g)) assert.match(box, /\shidden>/);
    const js = read('papo/public/js/instalar.js');
    assert.equal((js.match(/setAvailable\(true\)/g) || []).length, 1);
    assert.match(js, /addEventListener\('beforeinstallprompt', \(e\) => \{\s*e\.preventDefault\(\);[^}]*deferred = e;\s*setAvailable\(true\)/);
  });

  test('/instalar: iPhone pelo Safari (Compartilhar > Adicionar à Tela de Início) e aviso para outros navegadores do iPhone', () => {
    const html = read('papo/public/instalar.html');
    assert.match(html, /Abra esta página no <strong>Safari<\/strong>/);
    assert.match(html, /Toque em <strong>Compartilhar<\/strong>/);
    assert.match(html, /<strong>Adicionar à Tela de Início<\/strong>/);
    assert.match(html, /Não precisa da App Store/);
    assert.match(html, /Não precisa da Play Store/);
    assert.match(html, /data-ios-other hidden/);
    assert.match(read('papo/public/js/instalar.js'), /CriOS\|FxiOS\|EdgiOS/);
  });

  test('o app registra o service worker fora do app do Windows e confere a versão só ao voltar para a tela', () => {
    const pwa = read('papo/public/js/pwa.js');
    assert.match(pwa, /if \(isDesktopApp \|\| !\('serviceWorker' in navigator\)\) return;/);
    assert.match(pwa, /const MIN_GAP = 60_000;/);
    assert.match(pwa, /cache: 'no-store'/);
    assert.doesNotMatch(pwa, /location\.reload\(\)/, 'nada recarrega sem a pessoa pedir');
    const main = read('papo/public/js/main.js');
    assert.match(main, /pwa\.registerServiceWorker\(\)/);
    assert.match(main, /pwa\.watchForUpdates\(showUpdateNotice\)/);
    assert.match(main, /voice\.currentRoom\(\) && !\(await confirmDialog/);
  });
  test('o site institucional usa o mesmo símbolo oficial do app (topo, favicon e ícone)', () => {
    for (const name of ['logo.svg', 'icon-192.png']) {
      assert.ok(fs.readFileSync(path.join(ROOT, 'site/img', name)).equals(fs.readFileSync(path.join(PUB, 'img', name))), name);
    }
  });
});
