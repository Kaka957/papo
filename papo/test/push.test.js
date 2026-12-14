// Notificações push (Web Push): inscrição, validação e envio ao receber mensagens, contra um "serviço de push" falso.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp, Client, uniq } from './helpers.js';

let app; let push; const hits = [];

// Certificado de teste só para este arquivo (o serviço de push real é sempre HTTPS).
function selfSigned() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-push-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'),
    '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
}
const b64u = (b) => Buffer.from(b).toString('base64url');
function fakeDevice(port, id) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { endpoint: `https://localhost:${port}/push/${id}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
}

async function newUser(p) { const c = new Client(app.base, p); await c.register(uniq(p)); return c; }

describe('notificações push', () => {
  let port; let srv;
  before(async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // aceita o certificado de teste do serviço falso
    srv = https.createServer(selfSigned(), (req, res) => {
      const chunks = []; req.on('data', (c) => chunks.push(c));
      req.on('end', () => { hits.push({ url: req.url, auth: req.headers.authorization, enc: req.headers['content-encoding'], len: Buffer.concat(chunks).length }); res.writeHead(req.url.endsWith('/gone') ? 410 : 201); res.end(); });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    port = srv.address().port;
    app = await startApp({ TRUST_PROXY: '1' });
    push = await import('../server/push.js');
  });
  after(async () => { await app.stop(); srv.close(); delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; });

  test('chave pública disponível e inscrição validada', async () => {
    const a = await newUser('pa');
    const { key } = await a.get('/api/push/key');
    assert.match(key, /^[A-Za-z0-9_-]{80,100}$/);
    assert.equal((await a.api('POST', '/api/push/subscribe', { subscription: { endpoint: 'http://inseguro/x', keys: {} } })).status, 400);
    assert.equal((await a.api('POST', '/api/push/subscribe', { subscription: fakeDevice(port, 'ok'), mode: 'all' })).status, 200);
    assert.equal((await new Client(app.base).api('POST', '/api/push/subscribe', {})).status, 401);
  });

  test('toda mensagem recebida gera push (modo "todas"); "menções" só DM/menção; quem enviou e quem está em "Não perturbe" não recebem', async () => {
    hits.length = 0;
    const A = await newUser('pm1'); const B = await newUser('pm2'); const C = await newUser('pm3'); const D = await newUser('pm4');
    const { server } = await A.post('/api/servers', { name: 'Push' });
    const code = (await A.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    for (const u of [B, C, D]) await u.post(`/api/invites/${code}`);
    const ch = server.channels.find((c) => c.type === 'text');
    await A.post('/api/push/subscribe', { subscription: fakeDevice(port, 'a'), mode: 'all' });
    await B.post('/api/push/subscribe', { subscription: fakeDevice(port, 'b'), mode: 'all' });
    await C.post('/api/push/subscribe', { subscription: fakeDevice(port, 'c'), mode: 'mentions' });
    await D.post('/api/push/subscribe', { subscription: fakeDevice(port, 'd'), mode: 'all' });
    await D.api('PATCH', '/api/me', { presence: 'dnd' });
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'olá a todos' });
    await new Promise((r) => setTimeout(r, 1500));
    const to = hits.map((h) => h.url.split('/').pop()).sort();
    assert.deepEqual(to, ['b'], 'só B: A enviou, C quer só menções, D está em Não perturbe');
    assert.ok(hits[0].auth.startsWith('vapid '), 'assinado com VAPID');
    assert.equal(hits[0].enc, 'aes128gcm', 'conteúdo criptografado');
    hits.length = 0;
    await A.post(`/api/channels/${ch.id}/messages`, { content: `oi @${C.me.username}` });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['b', 'c'], 'C recebe porque foi mencionado');
  });

  test('aparelho que cancelou a inscrição (410) é removido; sair da inscrição funciona', async () => {
    const A = await newUser('pg1'); const B = await newUser('pg2');
    const { server } = await A.post('/api/servers', { name: 'Gone' });
    await B.post(`/api/invites/${(await A.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    const ch = server.channels.find((c) => c.type === 'text');
    const dev = fakeDevice(port, 'gone');
    await B.post('/api/push/subscribe', { subscription: dev });
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'x' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM push_subscriptions WHERE endpoint = ?', dev.endpoint)).c, 0);
    const dev2 = fakeDevice(port, 'keep');
    await B.post('/api/push/subscribe', { subscription: dev2 });
    await B.post('/api/push/unsubscribe', { endpoint: dev2.endpoint });
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM push_subscriptions WHERE endpoint = ?', dev2.endpoint)).c, 0);
  });

  test('o service worker e a política de segurança permitem o push', async () => {
    const r = await new Client(app.base).raw('GET', '/sw.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.match(r.headers.get('content-security-policy'), /worker-src 'self'/);
  });
});
