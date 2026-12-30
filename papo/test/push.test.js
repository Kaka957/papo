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
    app = await startApp({ TRUST_PROXY: '1', PUSH_ALLOWED_HOSTS: 'localhost' }); // o "serviço de push" deste teste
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

  test('canal privado: o push vai só para quem vê o canal — quem não vê não recebe nem quando é mencionado', async () => {
    hits.length = 0;
    const A = await newUser('pv1'); const B = await newUser('pv2'); const C = await newUser('pv3');
    const { server } = await A.post('/api/servers', { name: 'Privado' });
    const code = (await A.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    for (const u of [B, C]) await u.post(`/api/invites/${code}`);
    const { channel } = await A.post(`/api/servers/${server.id}/channels`, {
      name: 'segredo', type: 'text',
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(B.me.id), allow: 1, deny: 0 }],
    });
    await B.post('/api/push/subscribe', { subscription: fakeDevice(port, 'vb'), mode: 'all' });
    await C.post('/api/push/subscribe', { subscription: fakeDevice(port, 'vc'), mode: 'all' });
    await A.post(`/api/channels/${channel.id}/messages`, { content: `conteúdo privado para @${C.me.username}` });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['vb'], 'só B (vê o canal); C não vê, mesmo mencionado');
    // controle: num canal público os dois recebem
    hits.length = 0;
    await A.post(`/api/channels/${server.channels.find((c) => c.type === 'text').id}/messages`, { content: 'aviso público' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['vb', 'vc']);
  });

  test('notificações por servidor (Etapa 7): "nenhuma" cala o servidor, "todas" vence o modo "menções" do aparelho, "menções" filtra', async () => {
    hits.length = 0;
    const A = await newUser('ns1'); const B = await newUser('ns2'); const C = await newUser('ns3'); const D = await newUser('ns4');
    const { server } = await A.post('/api/servers', { name: 'Por servidor' });
    const code = (await A.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    for (const u of [B, C, D]) await u.post(`/api/invites/${code}`);
    const ch = server.channels.find((c) => c.type === 'text');
    await B.post('/api/push/subscribe', { subscription: fakeDevice(port, 'nb'), mode: 'all' });
    await C.post('/api/push/subscribe', { subscription: fakeDevice(port, 'nc'), mode: 'mentions' });
    await D.post('/api/push/subscribe', { subscription: fakeDevice(port, 'nd'), mode: 'all' });
    await B.put(`/api/servers/${server.id}/notifications`, { level: 'none' });
    await C.put(`/api/servers/${server.id}/notifications`, { level: 'all' });
    await D.put(`/api/servers/${server.id}/notifications`, { level: 'mentions' });
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'mensagem comum' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['nc'], 'B calou o servidor; C pediu todas; D só menções');
    hits.length = 0;
    await A.post(`/api/channels/${ch.id}/messages`, { content: `oi @${B.me.username} e @${D.me.username}` });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['nc', 'nd'], '"nenhuma" vale até para menções; D foi mencionado');
    // Voltar ao padrão (null): B segue o modo do aparelho ("todas") de novo.
    hits.length = 0;
    await B.put(`/api/servers/${server.id}/notifications`, { level: null });
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'de novo' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()).sort(), ['nb', 'nc']);
  });

  test('mensagens diretas desligadas na conta (Etapa 7): a DM não gera push; ligadas de novo, volta', async () => {
    hits.length = 0;
    const A = await newUser('nd1'); const B = await newUser('nd2');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    await B.post('/api/push/subscribe', { subscription: fakeDevice(port, 'dmb'), mode: 'mentions' });
    await B.patch('/api/me', { settings: { notifications: { dms: false } } });
    await A.post(`/api/channels/${dm.id}/messages`, { content: 'oi' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits, [], 'DM desligada: nada');
    await B.patch('/api/me', { settings: { notifications: { dms: null } } });
    await A.post(`/api/channels/${dm.id}/messages`, { content: 'oi de novo' });
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits.map((h) => h.url.split('/').pop()), ['dmb']);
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
