// Rich Presence com imagens: capa oficial de jogos do catálogo (buscada pelo servidor, com cache e lista fechada de IDs),
// ícone do programa / capa do álbum enviados pelo app (conferidos e guardados só na memória enquanto usados).
// Uma "loja" falsa local faz o papel do CDN da Steam (ACTIVITY_ART_CDN), para o teste não depender da internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
let cdn;
const cdnHits = [];
before(async () => {
  cdn = http.createServer((req, res) => {
    cdnHits.push(req.url);
    if (req.url === '/427520/header.jpg' || req.url === '/730/header.jpg') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG_1X1); }
    if (req.url === '/570/header.jpg') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>não é imagem</html>'); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
  app = await startApp({ ACTIVITY_ART_CDN: `http://127.0.0.1:${cdn.address().port}` });
});
after(async () => { await app.stop(); cdn.close(); });

const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));
const raw = (c, url) => fetch(app.base + url, { headers: { cookie: c.cookie } });
const dataUrl = (type, buf) => `data:${type};base64,${buf.toString('base64')}`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

test('capa oficial: só para "Jogando" e só jogos do catálogo (nome exato, sem adivinhar)', async () => {
  const a = await newUser('art');
  await a.connect();
  const r = await a.put('/api/me/activity', { type: 'playing', name: 'Factorio', startedAt: Date.now() });
  assert.equal(r.activity.art, '/api/art/steam/427520');
  assert.equal((await a.put('/api/me/activity', { type: 'playing', name: 'counter-strike™ 2' })).activity.art, '/api/art/steam/730', 'apelidos e ™ são normalizados');
  assert.equal((await a.put('/api/me/activity', { type: 'playing', name: 'CS2' })).activity.art, '/api/art/steam/730');
  assert.equal((await a.put('/api/me/activity', { type: 'playing', name: 'Factorio 2 Fan Edition' })).activity.art, null, 'nome parecido não ganha capa');
  assert.equal((await a.put('/api/me/activity', { type: 'playing', name: 'Meu Jogo Indie' })).activity.art, null);
  assert.equal((await a.put('/api/me/activity', { type: 'listening', name: 'Factorio' })).activity.art, null, 'só jogos');
  const forged = await a.put('/api/me/activity', { type: 'custom', name: 'Oi', art: 'https://site-estranho.example/x.png', image: undefined });
  assert.equal(forged.activity.art, null, 'o aparelho não escolhe a capa');
});

test('capa: o servidor busca no CDN uma vez (cache), recusa IDs fora do catálogo e respostas que não são imagem', async () => {
  const a = await newUser('cdn');
  const r1 = await raw(a, '/api/art/steam/427520');
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('content-type'), 'image/png');
  assert.match(r1.headers.get('cache-control'), /max-age=604800/);
  assert.deepEqual(Buffer.from(await r1.arrayBuffer()), PNG_1X1);
  const before = cdnHits.length;
  assert.equal((await raw(a, '/api/art/steam/427520')).status, 200);
  assert.equal(cdnHits.length, before, 'segunda vez vem do cache');
  assert.equal((await raw(a, '/api/art/steam/999999')).status, 404, 'fora do catálogo: não vira proxy aberto');
  assert.equal(cdnHits.includes('/999999/header.jpg'), false);
  assert.equal((await raw(a, '/api/art/steam/570')).status, 404, 'resposta que não é imagem é descartada');
  assert.equal((await fetch(app.base + '/api/art/steam/427520')).status, 401, 'só para quem está logado');
});

test('imagem enviada pelo app: confere tipo, tamanho e assinatura; endereço pelo hash; some quando ninguém usa', async () => {
  const a = await newUser('img');
  const b = await newUser('vej');
  await a.connect();
  const bad = [
    'https://exemplo.com/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/gif;base64,R0lGODlh',
    dataUrl('image/png', JPEG), // diz que é PNG mas é JPEG
    dataUrl('image/png', Buffer.concat([PNG_1X1, Buffer.alloc(25 * 1024)])), // grande demais (limite: 24 KB)
    'data:image/png;base64,***',
  ];
  for (const image of bad) assert.equal((await a.api('PUT', '/api/me/activity', { type: 'using', name: 'Blender', image })).status, 400, image.slice(0, 40));
  const r = await a.put('/api/me/activity', { type: 'using', name: 'Blender', image: dataUrl('image/png', PNG_1X1), source: 'auto' });
  assert.match(r.activity.image, /^\/api\/activity-art\/[a-f0-9]{32}$/);
  assert.equal(r.activity.type, 'using');
  const img = await raw(b, r.activity.image);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG_1X1);
  // troca a imagem (capa de álbum JPEG): a anterior é liberada da memória
  const r2 = await a.put('/api/me/activity', { type: 'listening', name: 'Aquarela', details: 'de Toquinho', image: dataUrl('image/jpeg', JPEG), source: 'auto' });
  assert.notEqual(r2.activity.image, r.activity.image);
  assert.equal((await raw(b, r.activity.image)).status, 404, 'imagem antiga não fica guardada');
  assert.equal((await raw(b, r2.activity.image)).headers.get('content-type'), 'image/jpeg');
  await a.del('/api/me/activity');
  assert.equal((await raw(b, r2.activity.image)).status, 404, 'atividade apagada: imagem apagada');
});
