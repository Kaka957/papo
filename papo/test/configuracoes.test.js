// Etapa 7 (configurações): dispositivos e sessões, privacidade conferida no servidor, novas preferências e
// notificações por servidor. Inclui os cenários de segurança: só a própria pessoa vê e encerra as próprias sessões,
// a sessão encerrada deixa de valer na hora (inclusive o tempo real) e nada sensível sai na lista.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';

let app;
const UA = {
  chromeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  safariIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  edgeWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  app: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) papo-desktop/2.1.0 Chrome/140.0.0.0 Electron/38.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

/** Entra na mesma conta como outro aparelho (outro navegador, com o User-Agent dado). */
async function loginAs(base, username, password, ua, name) {
  const c = new Client(base, name);
  const r = await c.api('POST', '/api/auth/login', { username, password }, { headers: { 'User-Agent': ua } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  c.username = username; c.password = password; c.me = r.data.user;
  await c.refreshCsrf();
  return c;
}
async function newUser(p) { const c = new Client(app.base, p); await c.register(uniq(p)); return c; }
async function serverWith(owner, ...others) {
  const { server } = await owner.post('/api/servers', { name: 'Srv ' + uniq('s') });
  const code = (await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  for (const u of others) await u.post(`/api/invites/${code}`);
  return server;
}

describe('configurações (Etapa 7)', () => {
  before(async () => { app = await startApp({ TRUST_PROXY: '1' }); });
  after(async () => { await app.stop(); });

  test('resumo do aparelho: só navegador e sistema (sem o User-Agent completo)', async () => {
    // importado depois de startApp: o servidor lê as variáveis de ambiente dos testes ao ser carregado
    const { describeClient } = await import('../server/auth.js');
    assert.deepEqual(describeClient(UA.chromeWin), { client: 'Chrome', platform: 'Windows' });
    assert.deepEqual(describeClient(UA.safariIphone), { client: 'Safari', platform: 'iPhone' });
    assert.deepEqual(describeClient(UA.firefoxLinux), { client: 'Firefox', platform: 'Linux' });
    assert.deepEqual(describeClient(UA.edgeWin), { client: 'Edge', platform: 'Windows' });
    assert.deepEqual(describeClient(UA.app), { client: 'App do Papo', platform: 'Windows' });
    assert.deepEqual(describeClient(UA.android), { client: 'Chrome', platform: 'Android' });
    assert.deepEqual(describeClient(''), { client: '', platform: '' });
    assert.deepEqual(describeClient(undefined), { client: '', platform: '' });
  });

  test('lista de sessões: a deste aparelho primeiro, as outras com aparelho e datas — nada de token, hash ou CSRF', async () => {
    const a = new Client(app.base, 'a-pc');
    const name = uniq('ses');
    await a.register(name);
    const cel = await loginAs(app.base, name, 'senha-forte-123', UA.safariIphone, 'a-cel');
    const pc = await loginAs(app.base, name, 'senha-forte-123', UA.chromeWin, 'a-pc2');
    const { sessions } = await pc.get('/api/me/sessions');
    assert.equal(sessions.length, 3);
    assert.equal(sessions[0].current, true, 'a sessão de quem pediu vem primeiro');
    assert.deepEqual([sessions[0].client, sessions[0].platform], ['Chrome', 'Windows']);
    assert.equal(sessions.filter((s) => s.current).length, 1);
    assert.ok(sessions.some((s) => s.client === 'Safari' && s.platform === 'iPhone'));
    for (const s of sessions) {
      assert.deepEqual(Object.keys(s).sort(), ['client', 'createdAt', 'current', 'expiresAt', 'id', 'lastSeen', 'platform']);
      assert.match(s.id, /^[A-Za-z0-9_-]{16,64}$/);
      assert.ok(s.expiresAt > Date.now() && s.createdAt <= Date.now());
    }
    // O identificador público não é o token nem o hash guardado.
    const rows = await app.db.all('SELECT token_hash, public_id, csrf FROM sessions WHERE user_id = ?', a.me.id);
    const json = JSON.stringify(sessions);
    for (const r of rows) {
      assert.ok(!json.includes(r.token_hash) && !json.includes(r.csrf));
      assert.notEqual(r.public_id, r.token_hash);
    }
    for (const c of [a, cel]) assert.ok(!json.includes(c.jar.get('papo_sessao')), 'o cookie de sessão nunca aparece na lista');
    // Sem login: 401.
    assert.equal((await new Client(app.base).api('GET', '/api/me/sessions')).status, 401);
  });

  test('encerrar uma sessão: o aparelho dela perde o acesso na hora (inclusive o tempo real); os outros continuam', async () => {
    const name = uniq('rev');
    const pc = new Client(app.base, 'pc'); await pc.register(name);
    const cel = await loginAs(app.base, name, 'senha-forte-123', UA.android, 'cel');
    await cel.connect();
    await pc.connect();
    const { sessions } = await pc.get('/api/me/sessions');
    const target = sessions.find((s) => !s.current);
    // Exige o cabeçalho CSRF como toda alteração.
    const noCsrf = new Client(app.base, 'sem-csrf'); noCsrf.jar = new Map(pc.jar);
    assert.equal((await noCsrf.api('DELETE', `/api/me/sessions/${target.id}`)).status, 403);
    await pc.del(`/api/me/sessions/${target.id}`);
    const end = await cel.waitFor('session_end');
    assert.equal(end.reason, 'revoked');
    assert.equal((await cel.api('GET', '/api/me')).status, 401, 'o cookie do aparelho encerrado não vale mais');
    assert.equal((await pc.api('GET', '/api/me')).status, 200, 'quem encerrou continua conectado');
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!pc.events.some((e) => e.t === 'session_end'), 'o tempo real de quem encerrou continua aberto');
    // De novo: já não existe.
    assert.equal((await pc.api('DELETE', `/api/me/sessions/${target.id}`)).status, 404);
    pc.disconnect(); cel.disconnect();
  });

  test('não dá para encerrar a sessão deste aparelho por aqui nem a de outra pessoa (mesma resposta de "não existe")', async () => {
    const a = await newUser('own');
    const b = await newUser('oth');
    const mine = (await a.get('/api/me/sessions')).sessions[0];
    const r = await a.api('DELETE', `/api/me/sessions/${mine.id}`);
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Sair/);
    const theirs = (await b.get('/api/me/sessions')).sessions[0];
    const r2 = await a.api('DELETE', `/api/me/sessions/${theirs.id}`);
    assert.equal(r2.status, 404);
    assert.equal(r2.data.error, (await a.api('DELETE', '/api/me/sessions/inexistente0000000000')).data.error);
    assert.equal((await b.api('GET', '/api/me')).status, 200, 'a sessão da outra pessoa continua valendo');
    // Identificador fora do formato não chega a ser procurado.
    assert.equal((await a.api('DELETE', '/api/me/sessions/curto')).status, 404);
    assert.equal((await a.api('DELETE', "/api/me/sessions/x'%20OR%201=1--aaaaaaaa")).status, 404);
  });

  test('encerrar todas as outras: devolve quantas, derruba as outras e mantém esta', async () => {
    const name = uniq('all');
    const me = new Client(app.base, 'me'); await me.register(name);
    const o1 = await loginAs(app.base, name, 'senha-forte-123', UA.firefoxLinux, 'o1');
    const o2 = await loginAs(app.base, name, 'senha-forte-123', UA.app, 'o2');
    await o1.connect();
    const r = await me.post('/api/me/sessions/revoke-others');
    assert.equal(r.revoked, 2);
    assert.equal((await o1.waitFor('session_end')).reason, 'revoked');
    for (const c of [o1, o2]) assert.equal((await c.api('GET', '/api/me')).status, 401);
    assert.equal((await me.api('GET', '/api/me')).status, 200);
    assert.equal((await me.get('/api/me/sessions')).sessions.length, 1);
    assert.equal((await me.post('/api/me/sessions/revoke-others')).revoked, 0);
    o1.disconnect();
  });

  test('sessão vencida não aparece na lista e não vale mais', async () => {
    const name = uniq('exp');
    const me = new Client(app.base, 'me'); await me.register(name);
    const old = await loginAs(app.base, name, 'senha-forte-123', UA.edgeWin, 'velha');
    const ids = (await me.get('/api/me/sessions')).sessions.filter((s) => !s.current).map((s) => s.id);
    await app.db.run('UPDATE sessions SET expires_at = ? WHERE public_id = ?', Date.now() - 1000, ids[0]);
    assert.equal((await me.get('/api/me/sessions')).sessions.length, 1);
    assert.equal((await old.api('GET', '/api/me')).status, 401);
    assert.equal((await me.api('DELETE', `/api/me/sessions/${ids[0]}`)).status, 404);
    // "encerrar todas as outras" conta só as que estavam valendo (a vencida não entra na conta)
    await loginAs(app.base, name, 'senha-forte-123', UA.edgeWin, 'nova');
    const [other] = (await me.get('/api/me/sessions')).sessions.filter((s) => !s.current);
    await app.db.run("INSERT INTO sessions (token_hash, user_id, csrf, created_at, expires_at, last_seen, public_id) VALUES ('vencida-' || ?, ?, 'x', ?, ?, ?, ?)", name, (await me.get('/api/me')).user.id, Date.now() - 9e5, Date.now() - 1000, Date.now() - 9e5, 'vencida_' + name.padEnd(16, 'x'));
    assert.ok(other);
    assert.equal((await me.post('/api/me/sessions/revoke-others')).revoked, 1);
  });

  test('trocar a senha encerra as outras sessões e fecha o tempo real delas na hora', async () => {
    const name = uniq('pwd');
    const me = new Client(app.base, 'me'); await me.register(name);
    const other = await loginAs(app.base, name, 'senha-forte-123', UA.chromeWin, 'outra');
    await other.connect();
    await me.post('/api/me/password', { current: 'senha-forte-123', next: 'outra-senha-forte-456' });
    assert.equal((await other.waitFor('session_end')).reason, 'password');
    assert.equal((await other.api('GET', '/api/me')).status, 401);
    assert.equal((await me.get('/api/me/sessions')).sessions.length, 1);
    other.disconnect();
  });

  test('último uso: anotado no máximo a cada 5 minutos; a renovação diária da validade continua', async () => {
    const me = await newUser('seen');
    const hash = (await app.db.get('SELECT token_hash FROM sessions WHERE user_id = ?', me.me.id)).token_hash;
    const t = Date.now();
    // Usada há 10 minutos: atualiza last_seen sem mexer na validade nem mandar cookie novo.
    await app.db.run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', t - 600_000, hash);
    const before = await app.db.get('SELECT expires_at FROM sessions WHERE token_hash = ?', hash);
    let r = await me.api('GET', '/api/me');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('set-cookie'), null);
    let row = await app.db.get('SELECT last_seen, expires_at FROM sessions WHERE token_hash = ?', hash);
    assert.ok(Number(row.last_seen) >= t - 1000, 'último uso atualizado');
    assert.equal(Number(row.expires_at), Number(before.expires_at), 'validade igual');
    // Renovada pela última vez há 2 dias: renova a validade e manda o cookie de novo.
    const days = 30 * 86400_000;
    await app.db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', t - 2 * 86400_000 + days, hash);
    r = await me.api('GET', '/api/me');
    assert.match(r.headers.get('set-cookie') || '', /papo_sessao=/);
    row = await app.db.get('SELECT expires_at FROM sessions WHERE token_hash = ?', hash);
    assert.ok(Number(row.expires_at) >= t + days - 5000, 'validade renovada');
  });

  test('privacidade: quem pode enviar pedidos de amizade é conferido no servidor', async () => {
    const ana = await newUser('pva'); const bia = await newUser('pvb'); const caio = await newUser('pvc');
    // Padrão: qualquer pessoa.
    assert.equal((await bia.post('/api/friends/request', { userId: ana.me.id })).state, 'outgoing');
    await bia.del(`/api/friends/${ana.me.id}`);
    // Ninguém.
    await ana.patch('/api/me', { settings: { privacy: { friendRequests: 'none' } } });
    let r = await bia.api('POST', '/api/friends/request', { userId: ana.me.id });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /não está recebendo pedidos/);
    // Pedido que a própria Ana fez continua podendo ser aceito (por qualquer caminho).
    await ana.post('/api/friends/request', { userId: caio.me.id });
    assert.equal((await caio.post('/api/friends/request', { userId: ana.me.id })).state, 'friend');
    // Só de servidores em comum.
    await ana.patch('/api/me', { settings: { privacy: { friendRequests: 'servers' } } });
    r = await bia.api('POST', '/api/friends/request', { userId: ana.me.id });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /servidor em comum/);
    await serverWith(ana, bia);
    assert.equal((await bia.post('/api/friends/request', { username: ana.username })).state, 'outgoing');
    // Bloqueio continua com a resposta genérica (não revela quem bloqueou quem).
    const duda = await newUser('pvd');
    await duda.put(`/api/blocks/${bia.me.id}`);
    r = await bia.api('POST', '/api/friends/request', { userId: duda.me.id });
    assert.equal(r.status, 403);
    assert.doesNotMatch(r.data.error, /bloque/i);
  });

  test('privacidade: "só amigos" vale para conversas novas; as que já existem continuam abrindo', async () => {
    const ana = await newUser('dma'); const bia = await newUser('dmb'); const caio = await newUser('dmc');
    await serverWith(ana, bia, caio);
    // Padrão: quem divide servidor pode abrir conversa.
    const { dm } = await bia.post('/api/dms', { userId: ana.me.id });
    await ana.patch('/api/me', { settings: { privacy: { dms: 'friends' } } });
    const r = await caio.api('POST', '/api/dms', { userId: ana.me.id });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /só aceita conversas novas de amigos/);
    assert.equal((await bia.post('/api/dms', { userId: ana.me.id })).dm.id, dm.id, 'conversa existente continua');
    // Amigos podem.
    await caio.post('/api/friends/request', { userId: ana.me.id });
    await ana.post(`/api/friends/${caio.me.id}/accept`);
    assert.ok((await caio.post('/api/dms', { userId: ana.me.id })).dm.id);
  });

  test('novas preferências validadas no servidor e visíveis só para a própria pessoa', async () => {
    const ana = await newUser('stg'); const bia = await newUser('stb');
    await serverWith(ana, bia);
    const { user } = await ana.patch('/api/me', { settings: {
      appearance: { contrast: 'high', underlineLinks: true },
      privacy: { friendRequests: 'servers', dms: 'friends' },
      notifications: { dms: false, friendRequests: false },
    } });
    assert.deepEqual(user.settings.appearance, { contrast: 'high', underlineLinks: true });
    assert.deepEqual(user.settings.privacy, { friendRequests: 'servers', dms: 'friends' });
    assert.deepEqual(user.settings.notifications, { dms: false, friendRequests: false });
    for (const bad of [
      { appearance: { contrast: 'extremo' } }, { appearance: { underlineLinks: 'sim' } },
      { privacy: { friendRequests: 'amigos' } }, { privacy: { dms: 'everyone' } }, { privacy: { quem: 'x' } },
      { notifications: { dms: 1 } }, { notifications: { mentions: true } },
    ]) assert.equal((await ana.api('PATCH', '/api/me', { settings: bad })).status, 400, JSON.stringify(bad));
    // null volta ao padrão.
    const after = (await ana.patch('/api/me', { settings: { privacy: { dms: null } } })).user.settings;
    assert.deepEqual(after.privacy, { friendRequests: 'servers' });
    // Outra pessoa nunca recebe as configurações.
    const seen = await bia.get(`/api/users/${ana.me.id}`);
    assert.equal(JSON.stringify(seen).includes('settings'), false);
    assert.equal(JSON.stringify(seen).includes('friendRequests'), false);
  });

  test('notificações por servidor: só membros, valores conferidos, aparecem na inicialização e null volta ao padrão', async () => {
    const ana = await newUser('nsa'); const bia = await newUser('nsb');
    const srv = await serverWith(ana);
    assert.equal((await bia.api('PUT', `/api/servers/${srv.id}/notifications`, { level: 'none' })).status, 404, 'quem não é membro não configura');
    assert.equal((await ana.api('PUT', `/api/servers/${srv.id}/notifications`, { level: 'tudo' })).status, 400);
    assert.equal((await ana.put(`/api/servers/${srv.id}/notifications`, { level: 'mentions' })).level, 'mentions');
    assert.equal((await ana.get('/api/bootstrap')).notifyPrefs[srv.id], 'mentions');
    await ana.put(`/api/servers/${srv.id}/notifications`, { level: 'none' });
    assert.equal((await ana.get('/api/bootstrap')).notifyPrefs[srv.id], 'none');
    assert.equal((await ana.put(`/api/servers/${srv.id}/notifications`, { level: null })).level, null);
    assert.deepEqual((await ana.get('/api/bootstrap')).notifyPrefs, {});
  });
});
