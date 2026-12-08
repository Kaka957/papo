// Segurança: CSRF, origem, cookies, força bruta, injeção, XSS, permissões, uploads, controle de acesso a arquivos, Plus.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
before(async () => { app = await startApp({ SECURE_COOKIES: '1', MAX_UPLOAD_MB: '1', PLUS_MAX_UPLOAD_MB: '3' }); });
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));

// GIF animado mínimo (2 quadros) e GIF estático (1 quadro).
function gif(frames) {
  const parts = [Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0])];
  for (let i = 0; i < frames; i++) parts.push(Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0]));
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

describe('sessão e cookies', () => {
  test('cookie com __Host-, HttpOnly, Secure e SameSite=Strict; só o hash do token vai ao banco', async () => {
    const c = new Client(app.base);
    const name = uniq('ck');
    const res = await c.raw('POST', '/api/auth/register', { body: { username: name, displayName: name, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
    const set = res.headers.getSetCookie()[0];
    assert.match(set, /^__Host-papo_sessao=/);
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.match(set, new RegExp(flag));
    assert.doesNotMatch(set, /Domain=/i);
    const token = set.split(';')[0].split('=')[1];
    const rows = await app.db.all('SELECT token_hash FROM sessions');
    assert.ok(!rows.some((r) => r.token_hash === token), 'token em claro no banco!');
    assert.ok(rows.some((r) => r.token_hash === crypto.createHash('sha256').update(token).digest('hex')));
    assert.equal(res.headers.get('strict-transport-security')?.startsWith('max-age='), true);
  });

  test('senha é guardada com scrypt + sal (nunca em texto)', async () => {
    const a = await newUser('hash');
    const row = await app.db.get('SELECT pass_hash FROM users WHERE id = ?', a.me.id);
    assert.match(row.pass_hash, /^scrypt\$32768\$8\$1\$/);
    assert.ok(!row.pass_hash.includes(a.password));
  });

  test('sessão expirada ou apagada deixa de valer', async () => {
    const a = await newUser('exp');
    await app.db.run('UPDATE sessions SET expires_at = ? WHERE user_id = ?', Date.now() - 1000, a.me.id);
    assert.equal((await a.api('GET', '/api/me')).status, 401);
  });

  test('logout-all derruba todos os aparelhos e fecha o tempo real', async () => {
    const pc = await newUser('lo');
    const web = new Client(app.base, 'web');
    await web.login(pc.username, pc.password);
    await web.connect();
    await pc.post('/api/auth/logout-all');
    await web.waitFor('session_end', () => true);
    assert.equal((await web.api('GET', '/api/me')).status, 401);
  });

  test('cabeçalhos de segurança: CSP sem inline, nosniff, frame-ancestors none', async () => {
    const r = await new Client(app.base).raw('GET', '/');
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.headers.get('permissions-policy'), /camera=\(self\)/);
  });
});

describe('CSRF e origem', () => {
  test('requisição que altera dados exige X-Papo e o token CSRF', async () => {
    const a = await newUser('csrf');
    const noHeader = await a.api('POST', '/api/servers', { name: 'Sem cabeçalho' }, { headers: { 'X-Papo': '' } });
    assert.equal(noHeader.status, 403);
    const saved = a.csrf;
    a.csrf = 'errado';
    assert.equal((await a.api('POST', '/api/servers', { name: 'Token errado' })).status, 403);
    a.csrf = '';
    assert.equal((await a.api('POST', '/api/servers', { name: 'Sem token' })).status, 403);
    a.csrf = saved;
    assert.equal((await a.api('POST', '/api/servers', { name: 'Certo' })).status, 200);
  });

  test('origem de outro site é recusada (Origin e Sec-Fetch-Site)', async () => {
    const a = await newUser('orig');
    assert.equal((await a.api('POST', '/api/servers', { name: 'X' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await a.api('POST', '/api/servers', { name: 'X' }, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    const host = new URL(app.base).host;
    assert.equal((await a.api('POST', '/api/servers', { name: 'Origem ok' }, { headers: { Origin: 'http://' + host } })).status, 200);
  });

  test('CORS: nenhuma origem externa é autorizada', async () => {
    const r = await new Client(app.base).raw('GET', '/api/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
    const pre = await new Client(app.base).raw('OPTIONS', '/api/servers', { headers: { Origin: 'https://evil.example' } });
    assert.ok(pre.status >= 400);
  });

  test('corpo que não é JSON é recusado em rotas JSON', async () => {
    const a = await newUser('ct');
    const r = await a.api('POST', '/api/servers', undefined, { rawBody: 'name=x', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.equal(r.status, 415);
  });
});

describe('abuso e injeção', () => {
  test('força bruta: após 8 tentativas erradas na mesma conta o login é bloqueado (429) mesmo com a senha certa', async () => {
    const a = await newUser('bf');
    const c = new Client(app.base);
    for (let i = 0; i < 8; i++) assert.equal((await c.api('POST', '/api/auth/login', { username: a.username, password: 'errada-' + i })).status, 401);
    const blocked = await c.api('POST', '/api/auth/login', { username: a.username, password: a.password });
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get('retry-after'));
  });

  test('SQL injection em login, cadastro, busca e convite não funciona', async () => {
    const c = new Client(app.base);
    const evil = ["' OR '1'='1", "admin'--", "x'; DROP TABLE users; --", '\\'];
    for (const e of evil) {
      const r = await c.api('POST', '/api/auth/login', { username: e, password: e });
      assert.ok([400, 401, 429].includes(r.status), `${e} -> ${r.status}`);
      const g = await c.api('POST', '/api/auth/register', { username: e, displayName: e, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true });
      assert.equal(g.status, 400);
    }
    const a = await newUser('sqli');
    assert.equal((await a.api('GET', "/api/invites/abcd1234'%20OR%20'1'='1")).status, 404);
    assert.equal((await a.api('GET', `/api/users/search?q=${encodeURIComponent("%' OR 1=1 --")}`)).status, 200);
    assert.ok((await app.db.get('SELECT COUNT(*) AS c FROM users')).c > 0, 'a tabela users ainda existe');
  });

  test('XSS: HTML na mensagem é guardado como texto e a API só devolve JSON (nada é interpretado)', async () => {
    const a = await newUser('xss');
    const { server } = await a.post('/api/servers', { name: '<img src=x onerror=alert(1)>' });
    const ch = server.channels.find((x) => x.type === 'text');
    const payload = '<script>alert(1)</script> <img src=x onerror=alert(2)>';
    const m = (await a.post(`/api/channels/${ch.id}/messages`, { content: payload })).message;
    assert.equal(m.content, payload);
    const raw = await a.raw('GET', `/api/channels/${ch.id}/messages`);
    assert.match(raw.headers.get('content-type'), /^application\/json/);
    assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
  });

  test('o cliente não consegue se dar permissões: cargo e propriedade vêm só do servidor', async () => {
    const owner = await newUser('perm');
    const user = await newUser('perm2');
    const { server } = await owner.post('/api/servers', { name: 'Perm' });
    await user.post(`/api/invites/${(await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    assert.equal((await user.api('PATCH', `/api/servers/${server.id}/members/${user.me.id}`, { role: 'owner' })).status, 403);
    assert.equal((await user.api('PATCH', `/api/servers/${server.id}/members/${user.me.id}`, { role: 'mod' })).status, 403);
    assert.equal((await user.api('PATCH', `/api/servers/${server.id}/roles`, { member: 63 })).status, 403);
    assert.equal((await user.api('PATCH', `/api/servers/${server.id}`, { name: 'Hack', ownerId: user.me.id })).status, 403);
    assert.equal((await user.api('DELETE', `/api/servers/${server.id}`, { password: user.password })).status, 403);
    await user.api('PATCH', '/api/me', { role: 'owner', plusUntil: 9e15, plus_until: 9e15 });
    const me = (await user.get('/api/me')).user;
    assert.equal(me.plus, false, 'não dá para se conceder Plus pelo cliente');
    // o dono só concede o que existe: bits fora do conjunto válido são descartados
    await owner.patch(`/api/servers/${server.id}/roles`, { member: 0xffff });
    const cfg = (await owner.get(`/api/servers/${server.id}`)).server.permsConfig;
    assert.ok(cfg.member <= 63);
  });

  test('pessoa de fora não vê nada: servidor, membros, convites, canais — sempre 404', async () => {
    const owner = await newUser('priv');
    const stranger = await newUser('priv2');
    const { server } = await owner.post('/api/servers', { name: 'Privado' });
    const ch = server.channels[0];
    for (const [m, p] of [['GET', `/api/servers/${server.id}`], ['GET', `/api/servers/${server.id}/members`],
      ['GET', `/api/servers/${server.id}/invites`], ['GET', `/api/channels/${ch.id}/messages`], ['GET', `/api/voice/${server.channels.find((c) => c.type === 'voice').id}`],
      ['POST', `/api/channels/${ch.id}/typing`]]) {
      const r = await stranger.api(m, p, m === 'POST' ? {} : undefined);
      assert.equal(r.status, 404, `${m} ${p} -> ${r.status}`);
    }
  });
});

describe('uploads e arquivos', () => {
  test('só tipos permitidos, validados pelo CONTEÚDO (não pela extensão)', async () => {
    const a = await newUser('up');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal((await a.upload('attachment', svg, 'x.png')).status, 200, 'texto puro é aceito como download text/plain'); // SVG é só texto: nunca é servido como imagem
    const svgRow = await app.db.get("SELECT mime FROM uploads WHERE kind = 'attachment' ORDER BY created_at DESC LIMIT 1");
    assert.equal(svgRow.mime, 'text/plain');
    assert.equal((await a.upload('avatar', svg, 'avatar.svg')).status, 415, 'avatar precisa ser imagem de verdade');
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.from([0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff])]);
    assert.equal((await a.upload('attachment', exe, 'foto.png')).status, 415, 'executável disfarçado de .png');
    assert.equal((await a.upload('avatar', Buffer.from('não sou imagem'), 'a.png')).status, 415);
    assert.equal((await a.upload('attachment', Buffer.alloc(0), 'vazio.txt')).status, 400);
    assert.equal((await a.upload('avatar', PNG_1X1, 'a.png')).status, 200);
    assert.equal((await a.api('POST', '/api/uploads?kind=hack', undefined, { rawBody: PNG_1X1, headers: { 'Content-Type': 'application/octet-stream' } })).status, 400);
  });

  test('limite de tamanho (1 MB nesta configuração)', async () => {
    const a = await newUser('big');
    const big = Buffer.concat([PNG_1X1, Buffer.alloc(1.5 * 1048576)]);
    assert.equal((await a.upload('attachment', big, 'grande.png')).status, 413);
  });

  test('arquivo anexado: membros do servidor baixam; de fora e deslogados não; entrega com cabeçalhos seguros', async () => {
    const A = await newUser('anx');
    const B = await newUser('anx2');
    const outsider = await newUser('anx3');
    const { server } = await A.post('/api/servers', { name: 'Anexos' });
    await B.post(`/api/invites/${(await A.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    const ch = server.channels.find((c) => c.type === 'text');
    const up = (await A.upload('attachment', PNG_1X1, 'foto.png')).data;
    // antes de usar numa mensagem, só o dono do upload enxerga
    assert.equal((await B.raw('GET', '/files/' + up.id)).status, 404);
    assert.equal((await A.raw('GET', '/files/' + up.id)).status, 200);
    const msg = (await A.post(`/api/channels/${ch.id}/messages`, { content: 'veja', attachments: [up.id] })).message;
    assert.equal(msg.attachments[0].id, up.id);
    const viaB = await B.raw('GET', '/files/' + up.id);
    assert.equal(viaB.status, 200);
    assert.equal(viaB.headers.get('content-type'), 'image/png');
    assert.equal(viaB.headers.get('x-content-type-options'), 'nosniff');
    assert.match(viaB.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await outsider.raw('GET', '/files/' + up.id)).status, 404);
    assert.equal((await new Client(app.base).raw('GET', '/files/' + up.id)).status, 401);
    // anexo de outra pessoa não pode ser "roubado" numa mensagem
    const mine = (await B.upload('attachment', PNG_1X1, 'b.png')).data;
    assert.equal((await A.api('POST', `/api/channels/${ch.id}/messages`, { content: 'roubo', attachments: [mine.id] })).status, 400);
    // Range (vídeo/áudio)
    const range = await A.raw('GET', '/files/' + up.id, { headers: { Range: 'bytes=0-3' } });
    assert.equal(range.status, 206);
    assert.equal((await range.arrayBuffer()).byteLength, 4);
  });

  test('anexos de DM só aparecem para os dois participantes', async () => {
    const A = await newUser('dma');
    const B = await newUser('dmb');
    const C = await newUser('dmc');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    const up = (await A.upload('attachment', PNG_1X1, 'p.png')).data;
    await A.post(`/api/channels/${dm.id}/messages`, { content: '', attachments: [up.id] });
    assert.equal((await B.raw('GET', '/files/' + up.id)).status, 200);
    assert.equal((await C.raw('GET', '/files/' + up.id)).status, 404);
  });

  test('imagem animada no perfil é benefício do Plus — e o Plus segue a CONTA em qualquer dispositivo', async () => {
    const pc = await newUser('plus');
    assert.equal((await pc.upload('avatar', gif(2), 'a.gif')).status, 403);
    assert.equal((await pc.upload('avatar', gif(1), 'a.gif')).status, 200, 'GIF parado não precisa de Plus');
    await app.db.run('UPDATE users SET plus_until = ? WHERE id = ?', Date.now() + 86400_000, pc.me.id);
    const up = await pc.upload('avatar', gif(2), 'a.gif');
    assert.equal(up.status, 200);
    assert.equal(up.data.animated, true);
    await pc.patch('/api/me', { avatar: up.data.id });
    const notebook = new Client(app.base, 'notebook');
    await notebook.login(pc.username, pc.password);
    const me = (await notebook.get('/api/me')).user;
    assert.equal(me.plus, true);
    assert.equal(me.avatar, up.data.id);
    assert.equal((await notebook.get('/api/me')).limits.maxUploadMB, 3);
    await pc.patch('/api/me', { nameColor: '#abcdef' });
  });

  test('uploads órfãos são limpos; os em uso permanecem', async () => {
    const a = await newUser('orf');
    const used = (await a.upload('avatar', PNG_1X1, 'u.png')).data;
    const orphan = (await a.upload('attachment', PNG_1X1, 'o.png')).data;
    await a.patch('/api/me', { avatar: used.id });
    const { sweepUploads } = await import('../server/app.js');
    const n = await sweepUploads(0);
    assert.ok(n >= 1);
    assert.equal(await app.db.get('SELECT 1 FROM uploads WHERE id = ?', orphan.id), undefined);
    assert.ok(await app.db.get('SELECT 1 FROM uploads WHERE id = ?', used.id));
    assert.equal((await a.raw('GET', '/files/' + used.id)).status, 200);
  });
});
