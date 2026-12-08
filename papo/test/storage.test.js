// Armazenamento S3 (contra um emulador S3 local, usando o SDK oficial).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

// ---- Emulador mínimo de S3 (modo "path-style"): PUT, GET (Range), HEAD, DELETE e ListObjectsV2.
function fakeS3() {
  const objects = new Map(); // "bucket/key" -> { body, type }
  const log = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const key = decodeURIComponent(url.pathname.slice(1));
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      log.push(`${req.method} ${url.pathname}`);
      if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256')) { res.writeHead(403); return res.end('<Error><Code>AccessDenied</Code></Error>'); }
      if (req.method === 'PUT') {
        objects.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] });
        res.writeHead(200, { ETag: '"x"' }); return res.end();
      }
      if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
        const bucket = key.replace(/\/$/, '');
        const prefix = url.searchParams.get('prefix') || '';
        const items = [...objects.entries()].filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
          .map(([k, o]) => `<Contents><Key>${k.slice(bucket.length + 1)}</Key><LastModified>2020-01-01T00:00:00.000Z</LastModified><Size>${o.body.length}</Size></Contents>`).join('');
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return res.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${items}</ListBucketResult>`);
      }
      const o = objects.get(key);
      if (!o) { res.writeHead(404, { 'Content-Type': 'application/xml' }); return res.end(req.method === 'HEAD' ? undefined : '<Error><Code>NoSuchKey</Code></Error>'); }
      if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
      if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Length': o.body.length }); return res.end(); }
      if (req.method === 'GET') {
        const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || '');
        const body = m ? o.body.subarray(Number(m[1]), Number(m[2]) + 1) : o.body;
        res.writeHead(m ? 206 : 200, { 'Content-Length': body.length, 'Content-Type': o.type || 'application/octet-stream' });
        return res.end(body);
      }
      res.writeHead(405); res.end();
    });
  });
  return { server, objects, log };
}

describe('armazenamento S3 (emulador local + SDK oficial)', () => {
  let app; let s3; let port;
  before(async () => {
    s3 = fakeS3();
    await new Promise((r) => s3.server.listen(0, '127.0.0.1', r));
    port = s3.server.address().port;
    app = await startApp({
      STORAGE: 's3', S3_BUCKET: 'papo-arquivos', S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_FORCE_PATH_STYLE: '1',
      S3_ACCESS_KEY_ID: 'AKIATESTE', S3_SECRET_ACCESS_KEY: 'segredo', S3_REGION: 'auto', S3_PREFIX: 'prod/uploads/',
    });
  });
  after(async () => { await app.stop(); await new Promise((r) => s3.server.close(r)); });

  test('upload vai para o bucket (nada no disco), é entregue com controle de acesso e Range, e apagado no S3', async () => {
    const a = await new Client(app.base).register(uniq('s3'));
    const b = await new Client(app.base).register(uniq('s3b'));
    const { server } = await a.post('/api/servers', { name: 'S3' });
    await b.post(`/api/invites/${(await a.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    const ch = server.channels.find((c) => c.type === 'text');
    const up = (await a.upload('attachment', PNG_1X1, 'foto.png')).data;

    const key = `papo-arquivos/prod/uploads/${up.id}`;
    assert.ok(s3.objects.has(key), 'objeto no bucket com o prefixo configurado');
    assert.equal(s3.objects.get(key).type, 'image/png');
    assert.deepEqual(s3.objects.get(key).body, PNG_1X1);
    const local = (await import('../server/config.js')).uploadsDir;
    assert.equal(fs.existsSync(local) ? fs.readdirSync(local).length : 0, 0, 'nenhum arquivo de produção no disco');
    assert.equal((await app.db.get('SELECT storage FROM uploads WHERE id = ?', up.id)).storage, 's3');

    await a.post(`/api/channels/${ch.id}/messages`, { content: 'oi', attachments: [up.id] });
    const r = await b.raw('GET', '/files/' + up.id);
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG_1X1);
    const part = await b.raw('GET', '/files/' + up.id, { headers: { Range: 'bytes=0-7' } });
    assert.equal(part.status, 206);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), PNG_1X1.subarray(0, 8));
    const outsider = await new Client(app.base).register(uniq('s3c'));
    assert.equal((await outsider.raw('GET', '/files/' + up.id)).status, 404);
    assert.equal((await new Client(app.base).raw('GET', '/files/' + up.id)).status, 401);
    assert.ok(s3.log.every((l) => !l.includes('/files/')), 'o bucket nunca é exposto ao navegador');
  });

  test('limpeza: upload órfão é removido do bucket; arquivo no bucket sem registro também', async () => {
    const a = await new Client(app.base).register(uniq('s3o'));
    const orphan = (await a.upload('attachment', PNG_1X1, 'o.png')).data;
    const stray = 'f'.repeat(32);
    s3.objects.set(`papo-arquivos/prod/uploads/${stray}`, { body: Buffer.from('lixo'), type: 'text/plain' });
    const { sweepUploads } = await import('../server/app.js');
    await sweepUploads(0);
    assert.ok(!s3.objects.has(`papo-arquivos/prod/uploads/${orphan.id}`));
    assert.ok(!s3.objects.has(`papo-arquivos/prod/uploads/${stray}`));
  });

  test('credenciais ausentes impedem a inicialização (nada de segredo no código)', async () => {
    const { configProblems, config } = await import('../server/config.js');
    const saved = { ...config.s3 };
    config.s3.secretAccessKey = '';
    assert.ok(configProblems().some((p) => /S3_ACCESS_KEY_ID/.test(p)));
    Object.assign(config.s3, saved);
    assert.deepEqual(configProblems(), []);
  });
});

