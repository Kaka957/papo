// Etapa 11 (auditoria final): testes de regressão das falhas encontradas na auditoria de segurança.
//  1. Inscrição de push com endereço qualquer (SSRF): o servidor mandava pedidos para o endereço que a pessoa quisesse.
//  2. "Sair" não fechava o tempo real das outras abas da mesma sessão: elas continuavam recebendo mensagens.
// E das melhorias de desempenho medidas: carga inicial em lote (4 consultas em vez de 4 por servidor) e compressão
// dos arquivos do app (JS/CSS/HTML), sem comprimir a API.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, Client, uniq } from './helpers.js';

let app;
before(async () => { app = await startApp(); }); // sem PUSH_ALLOWED_HOSTS: vale a lista dos navegadores
after(async () => { await app?.stop(); });

const b64u = (b) => Buffer.from(b).toString('base64url');
function subscription(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { endpoint, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
}

describe('push: só serviços de push conhecidos (contra SSRF)', () => {
  test('a lista padrão aceita os serviços dos navegadores e recusa endereços internos', async () => {
    const { pushEndpointAllowed } = await import('../server/push.js');
    const ok = (u) => pushEndpointAllowed(u, []);
    for (const u of [
      'https://fcm.googleapis.com/fcm/send/abc123',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-bl2p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/QGx1',
      'https://fcm.googleapis.com:443/fcm/send/abc',
    ]) assert.equal(ok(u), true, `deveria aceitar ${u}`);
    for (const u of [
      'https://localhost/x', 'https://127.0.0.1/x', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x',
      'https://10.0.0.5/x', 'http://fcm.googleapis.com/fcm/send/abc', 'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://user:pw@fcm.googleapis.com/fcm/send/abc', 'https://fcm.googleapis.com.evil.example/x',
      'https://evilnotify.windows.com/w', 'https://notify.windows.com/w', 'https://papo-api.internal/x', 'não é url',
    ]) assert.equal(ok(u), false, `deveria recusar ${u}`);
    // Lista própria (PUSH_ALLOWED_HOSTS): só ela vale, e a porta pode ser outra.
    assert.equal(pushEndpointAllowed('https://localhost:9443/p', ['localhost']), true);
    assert.equal(pushEndpointAllowed('https://fcm.googleapis.com/fcm/send/a', ['localhost']), false);
  });

  test('a rota de inscrição recusa endereço interno e aceita um serviço de push', async () => {
    const a = new Client(app.base, 'push');
    await a.register(uniq('ssrf'));
    for (const endpoint of ['https://127.0.0.1:5432/x', 'https://169.254.169.254/latest/meta-data/', 'https://localhost:3000/api/health']) {
      const r = await a.api('POST', '/api/push/subscribe', { subscription: subscription(endpoint), mode: 'all' });
      assert.equal(r.status, 400, `aceitou ${endpoint}`);
      assert.match(r.data.error, /serviço de push desconhecido/);
    }
    const good = subscription('https://fcm.googleapis.com/fcm/send/teste-auditoria-' + uniq('e'));
    assert.equal((await a.api('POST', '/api/push/subscribe', { subscription: good, mode: 'all' })).status, 200);
    // Tira a inscrição na hora: este teste não pode fazer o servidor chamar o serviço de push real.
    assert.equal((await a.api('POST', '/api/push/unsubscribe', { endpoint: good.endpoint })).status, 200);
  });
});

describe('carga inicial em lote (desempenho)', () => {
  test('a carga inicial (4 consultas para todos os servidores) devolve exatamente a mesma visão de cada servidor', async () => {
    const dono = new Client(app.base, 'dono'); await dono.register(uniq('lote'));
    const mod = new Client(app.base, 'mod'); await mod.register(uniq('lotem'));
    const membro = new Client(app.base, 'membro'); await membro.register(uniq('loteb'));
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const { server } = await dono.post('/api/servers', { name: 'Lote ' + i });
      ids.push(server.id);
      const cat = (await dono.post(`/api/servers/${server.id}/categories`, { name: 'Extra ' + i })).category;
      await dono.post(`/api/servers/${server.id}/channels`, { type: 'voice', name: 'Sala ' + i, categoryId: cat.id, userLimit: 4 });
      // canal privado (só moderadores), e outro liberado só para o membro
      await dono.post(`/api/servers/${server.id}/channels`, { type: 'text', name: 'equipe', permissionOverwrites: [{ targetType: 'role', targetId: 'member', deny: 1 }] });
      const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
      await mod.post(`/api/invites/${code}`); await membro.post(`/api/invites/${code}`);
      await dono.patch(`/api/servers/${server.id}/members/${mod.me.id}`, { role: 'mod' });
      if (i === 1) {
        await dono.post(`/api/servers/${server.id}/channels`, {
          type: 'text', name: 'so-membro', permissionOverwrites: [{ targetType: 'role', targetId: 'member', deny: 1 }, { targetType: 'user', targetId: String(membro.me.id), allow: 1 }],
        });
      }
    }
    for (const c of [dono, mod, membro]) {
      const boot = await c.get('/api/bootstrap');
      for (const id of ids) {
        const fromBoot = boot.servers.find((s) => s.id === id);
        const single = (await c.get(`/api/servers/${id}`)).server; // caminho de um servidor só (loadServerParts)
        assert.deepEqual(fromBoot, single, `${c.name}: servidor ${id} diferente na carga inicial`);
        assert.equal(typeof fromBoot.memberCount, 'number');
        assert.equal(fromBoot.memberCount, 3);
      }
    }
    // o membro comum não vê "equipe"; vê "so-membro" só no servidor em que foi liberado
    const boot = await membro.get('/api/bootstrap');
    for (const s of boot.servers.filter((x) => ids.includes(x.id))) {
      assert.ok(!s.channels.some((ch) => ch.name === 'equipe'));
      assert.equal(s.channels.some((ch) => ch.name === 'so-membro'), s.id === ids[1]);
      assert.ok(s.channels.every((ch) => ch.permissionOverwrites.length === 0), 'regras de permissão só para quem gerencia');
    }
  });
});

/** GET cru (sem descomprimir), para ver os bytes e os cabeçalhos que vão pela rede. */
function rawGet(p, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(app.base + p);
    http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

describe('arquivos do app comprimidos (desempenho)', () => {
  const disk = (rel) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', rel));

  test('escolha da codificação pelo Accept-Encoding', async () => {
    const { pickEncoding } = await import('../server/app.js');
    assert.equal(pickEncoding('gzip, deflate, br'), 'br');
    assert.equal(pickEncoding('gzip, deflate'), 'gzip');
    assert.equal(pickEncoding('br;q=0, gzip'), 'gzip');
    assert.equal(pickEncoding('gzip;q=0'), null);
    assert.equal(pickEncoding('identity'), null);
    assert.equal(pickEncoding(''), null);
    assert.equal(pickEncoding(undefined), null);
  });

  test('JS, CSS e HTML saem comprimidos, com o mesmo conteúdo e cache por codificação; sem Accept-Encoding, sem compressão', async () => {
    for (const [p, rel] of [['/js/voice.js', 'js/voice.js'], ['/css/app.css', 'css/app.css'], ['/app', 'index.html']]) {
      const original = disk(rel);
      const br = await rawGet(p, { 'Accept-Encoding': 'gzip, deflate, br' });
      assert.equal(br.status, 200);
      assert.equal(br.headers['content-encoding'], 'br', p);
      assert.equal(br.headers.vary, 'Accept-Encoding');
      assert.ok(br.body.length < original.length / 2, `${p}: ${br.body.length} de ${original.length} bytes`);
      assert.ok(zlib.brotliDecompressSync(br.body).equals(original), `${p}: conteúdo diferente depois de descomprimir`);
      assert.match(br.headers.etag, /-br"$/);
      const gz = await rawGet(p, { 'Accept-Encoding': 'gzip' });
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.ok(zlib.gunzipSync(gz.body).equals(original));
      const plain = await rawGet(p);
      assert.equal(plain.headers['content-encoding'], undefined);
      assert.ok(plain.body.equals(original));
      assert.notEqual(plain.headers.etag, br.headers.etag, 'cada codificação precisa do seu ETag');
      // revalidação: o mesmo ETag na mesma codificação dá 304; o ETag de outra codificação não serve
      assert.equal((await rawGet(p, { 'Accept-Encoding': 'br', 'If-None-Match': br.headers.etag })).status, 304);
      assert.equal((await rawGet(p, { 'Accept-Encoding': 'gzip', 'If-None-Match': br.headers.etag })).status, 200);
    }
    // imagens e fontes já são comprimidas: vão como estão
    const font = await rawGet('/fonts/' + fs.readdirSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'fonts')).find((f) => f.endsWith('.woff2')), { 'Accept-Encoding': 'br' });
    assert.equal(font.status, 200);
    assert.equal(font.headers['content-encoding'], undefined);
  });

  test('respostas da API NÃO são comprimidas (token CSRF junto de texto de outras pessoas: BREACH)', async () => {
    const c = new Client(app.base, 'api'); await c.register(uniq('brch'));
    for (const p of ['/api/me', '/api/bootstrap']) {
      const r = await rawGet(p, { Cookie: c.cookie, 'X-Papo': '1', 'X-Forwarded-For': c.ip, 'Accept-Encoding': 'gzip, deflate, br' });
      assert.equal(r.status, 200);
      assert.equal(r.headers['content-encoding'], undefined, p);
      assert.ok(JSON.parse(r.body.toString('utf8')).csrf);
    }
  });
});

describe('Plus: ícone e banner animados de servidor depois do vencimento', () => {
  /** GIF de 2 quadros (animado), 1×1. */
  const gifAnimated = () => {
    const parts = [Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0])];
    for (let i = 0; i < 2; i++) parts.push(Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0]));
    parts.push(Buffer.from([0x3b]));
    return Buffer.concat(parts);
  };

  test('o animado some quando o Plus de quem enviou termina (carga inicial, servidor e convite) e volta com o Plus; o arquivo fica guardado', async () => {
    const { changePlus } = await import('../server/plus.js');
    const dono = new Client(app.base, 'dono-plus'); await dono.register(uniq('anim'));
    const membro = new Client(app.base, 'membro'); await membro.register(uniq('animm'));
    // sem Plus: o servidor recusa o envio animado para ícone
    assert.equal((await dono.upload('icon', gifAnimated(), 'icone.gif')).status, 403);
    await changePlus({ userId: dono.me.id, action: 'grant', days: 30, source: 'admin', note: 'teste' });
    const up = await dono.upload('icon', gifAnimated(), 'icone.gif');
    assert.equal(up.status, 200);
    const icon = up.data.id;
    const upb = await dono.upload('banner', gifAnimated(), 'banner.gif');
    assert.equal(upb.status, 200);
    const banner = upb.data.id;
    const { server } = await dono.post('/api/servers', { name: 'Animado' });
    await dono.patch(`/api/servers/${server.id}`, { icon, banner });
    const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await membro.post(`/api/invites/${code}`);
    const view = async (c) => ({
      boot: (await c.get('/api/bootstrap')).servers.find((s) => s.id === server.id),
      one: (await c.get(`/api/servers/${server.id}`)).server,
      invite: (await c.get(`/api/invites/${code}`)).invite.server,
    });
    let v = await view(membro);
    assert.deepEqual([v.boot.icon, v.one.icon, v.invite.icon, v.boot.banner], [icon, icon, icon, banner], 'com Plus: aparece');

    await changePlus({ userId: dono.me.id, action: 'revoke', source: 'admin', note: 'teste' });
    for (const c of [membro, dono]) {
      v = await view(c);
      assert.deepEqual([v.boot.icon, v.one.icon, v.invite.icon, v.boot.banner, v.one.banner, v.invite.banner], [null, null, null, null, null, null], `${c.name}: sem Plus, o animado fica pausado`);
    }
    // continua guardado (não foi apagado) e trocar o nome do servidor não mexe nele
    await dono.patch(`/api/servers/${server.id}`, { name: 'Animado (renomeado)' });
    const raw = await rawGet(`/files/${icon}`, { Cookie: dono.cookie, 'X-Forwarded-For': dono.ip });
    assert.equal(raw.status, 200, 'o arquivo do ícone continua guardado');

    await changePlus({ userId: dono.me.id, action: 'grant', days: 7, source: 'admin', note: 'teste' });
    v = await view(membro);
    assert.deepEqual([v.boot.icon, v.one.icon, v.invite.icon, v.boot.banner], [icon, icon, icon, banner], 'com o Plus de volta: aparece de novo');
  });
});

describe('sair encerra o tempo real da sessão', () => {
  test('"Sair" fecha o tempo real das outras abas da MESMA sessão; outro aparelho continua conectado', async () => {
    const aba1 = new Client(app.base, 'aba1');
    await aba1.register(uniq('sair'));
    await aba1.connect(); // a aba que clica em "Sair" também tem tempo real (e manda X-Papo-Conn no pedido)
    // Segunda aba do mesmo navegador: mesmo cookie de sessão.
    const aba2 = new Client(app.base, 'aba2');
    aba2.cookie = aba1.cookie; aba2.csrf = aba1.csrf; aba2.ip = aba1.ip;
    await aba2.connect();
    // Outro aparelho da mesma conta (outra sessão).
    const cel = new Client(app.base, 'celular');
    cel.ip = '10.200.0.9';
    await cel.login(aba1.username, aba1.password);
    await cel.connect();

    assert.equal((await aba1.api('POST', '/api/auth/logout', {})).status, 200);
    const end = await aba2.waitFor('session_end');
    assert.equal(end.reason, 'logout');
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!cel.events.some((e) => e.t === 'session_end'), 'o outro aparelho não pode ser desconectado');
    // A aba que pediu já vai sozinha para a tela de entrada: um segundo aviso faria duas navegações seguidas (ERR_ABORTED).
    assert.ok(!aba1.events.some((e) => e.t === 'session_end'), 'a própria aba que saiu não recebe o aviso');
    aba1.disconnect();
    // A sessão saiu de verdade: a aba antiga não consegue mais nada.
    assert.equal((await aba2.api('GET', '/api/me')).status, 401);
    assert.equal((await cel.api('GET', '/api/me')).status, 200);
    aba2.disconnect(); cel.disconnect();
  });
});
