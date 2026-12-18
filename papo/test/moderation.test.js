// Moderação: proprietário e hierarquia de administradores, suspensão (banimento) com tela de suspensão,
// expiração e retirada, contorno de banimento (aparelho/IP), exclusão definitiva pelo painel e histórico administrativo.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
// OWNER_USER_ID=1: a primeira conta deste banco novo é a proprietária principal.
before(async () => { app = await startApp({ OWNER_USER_ID: '1' }); });
after(async () => { await app.stop(); });

const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));
const DEVICE = 'papo_aparelho';
let owner;
let admin;
let mod2;

describe('proprietário e administradores', () => {
  test('a conta proprietária é reconhecida e é administradora', async () => {
    owner = await newUser('dono');
    assert.equal(owner.me.id, 1);
    assert.equal(owner.me.owner, true);
    assert.equal(owner.me.admin, true);
    const o = await owner.get('/api/admin/overview');
    assert.equal(o.me.owner, true);
    assert.equal(o.me.ownerConfigured, true);
  });

  test('só o proprietário nomeia administradores; administradores não mexem no proprietário nem em outros administradores', async () => {
    admin = await newUser('adm');
    mod2 = await newUser('mod');
    const plain = await newUser('comum');
    // conta comum: tudo 404
    for (const [m, p] of [['GET', '/api/admin/actions'], ['GET', '/api/admin/bans'], ['GET', '/api/admin/security'], ['POST', `/api/admin/users/${plain.me.id}/ban`], ['POST', `/api/admin/users/${plain.me.id}/delete`]]) {
      assert.equal((await plain.api(m, p, m === 'POST' ? { days: 1, reason: 'teste' } : undefined)).status, 404, `${m} ${p}`);
    }
    await owner.post(`/api/admin/users/${admin.me.id}/admin`, { admin: true });
    await owner.post(`/api/admin/users/${mod2.me.id}/admin`, { admin: true });
    assert.equal((await admin.get('/api/me')).user.admin, true);
    // administrador comum não nomeia ninguém
    const r1 = await admin.api('POST', `/api/admin/users/${plain.me.id}/admin`, { admin: true });
    assert.equal(r1.status, 403);
    // proprietário protegido: Plus, suspensão, exclusão, cargo
    for (const [p, b] of [['plus', { action: 'grant', days: 5 }], ['ban', { days: 1, reason: 'tentativa' }], ['delete', { confirm: owner.username, reason: 'tentativa' }], ['admin', { admin: false }]]) {
      const r = await admin.api('POST', `/api/admin/users/${owner.me.id}/${p}`, b);
      assert.equal(r.status, 403, p);
      assert.match(r.data.error, /proprietário/);
    }
    // outro administrador: só o proprietário suspende/exclui
    assert.equal((await admin.api('POST', `/api/admin/users/${mod2.me.id}/ban`, { days: 1, reason: 'tentativa' })).status, 403);
    assert.equal((await admin.api('POST', `/api/admin/users/${mod2.me.id}/delete`, { confirm: mod2.username, reason: 'tentativa' })).status, 403);
    // ninguém se suspende pelo painel
    assert.equal((await owner.api('POST', `/api/admin/users/${owner.me.id}/ban`, { days: 1, reason: 'eu mesmo' })).status, 403);
    // as tentativas negadas ficam no histórico
    const { actions } = await owner.get(`/api/admin/actions?target=${owner.me.id}`);
    assert.ok(actions.some((a) => a.result === 'negado' && a.action === 'ban' && a.admin === '@' + admin.username));
    // o proprietário tira o cargo
    await owner.post(`/api/admin/users/${mod2.me.id}/admin`, { admin: false });
    assert.equal((await mod2.api('GET', '/api/admin/overview')).status, 404);
  });
});

describe('suspensão (banimento)', () => {
  test('motivo obrigatório e duração válida', async () => {
    const u = await newUser('alvo');
    for (const b of [{ days: 1 }, { days: 1, reason: '  ' }, { days: 1, reason: 'ab' }, { reason: 'sem duração' }, { days: 0, reason: 'zero' }, { days: 1.5, reason: 'quebrado' }, { days: 40000, reason: 'demais' }]) {
      const r = await admin.api('POST', `/api/admin/users/${u.me.id}/ban`, b);
      assert.equal(r.status, 400, JSON.stringify(b));
    }
    assert.equal((await u.api('GET', '/api/me')).status, 200, 'nada foi aplicado');
  });

  test('suspender: desconecta na hora (com o motivo), revoga sessões, impede login e mostra a tela de suspensão', async () => {
    const u = await newUser('banido');
    const other = await new Client(app.base, 'outro-aparelho').login(u.username, u.password);
    await u.connect();
    await app.db.run("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, mode, user_agent, created_at) VALUES (?,?,?,?,?,?,?)",
      u.me.id, 'https://push.exemplo.invalid/' + u.me.id, 'chave', 'segredo', 'all', 'teste', Date.now());
    const before = Date.now();
    const d = await admin.post(`/api/admin/users/${u.me.id}/ban`, { days: 7, reason: 'Spam em vários servidores' });
    assert.equal(d.ban.reason, 'Spam em vários servidores');
    assert.equal(d.ban.permanent, false);
    assert.ok(Math.abs(d.ban.until - (before + 7 * 86400_000)) < 5000);
    // tempo real: a conexão aberta recebe o motivo e é fechada
    const end = await u.waitFor('session_end');
    assert.equal(end.reason, 'suspended');
    assert.equal(end.ban.reason, 'Spam em vários servidores');
    // sessões revogadas nos dois aparelhos
    assert.equal((await u.api('GET', '/api/me')).status, 401);
    assert.equal((await other.api('GET', '/api/me')).status, 401);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?', u.me.id)).c), 0);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?', u.me.id)).c), 0, 'sem notificações push enquanto banida');
    // login: senha errada continua "incorreta" (não revela a suspensão); senha certa mostra a suspensão
    const wrong = await new Client(app.base).api('POST', '/api/auth/login', { username: u.username, password: 'errada-123456' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.ban, undefined);
    const again = await new Client(app.base).api('POST', '/api/auth/login', { username: u.username, password: u.password });
    assert.equal(again.status, 403);
    assert.equal(again.data.error, 'Sua conta foi suspensa.');
    assert.equal(again.data.ban.reason, 'Spam em vários servidores');
    assert.equal(again.data.ban.days, 7);
    assert.ok(again.data.ban.createdAt >= before && again.data.ban.until > Date.now());
    assert.equal(again.headers.get('set-cookie')?.includes('papo_sessao=') && !/papo_sessao=;/.test(again.headers.get('set-cookie')), false, 'nenhuma sessão criada');
    // histórico e alerta de tentativa de login
    const { actions } = await admin.get(`/api/admin/actions?target=${u.me.id}`);
    assert.ok(actions.some((a) => a.action === 'ban' && a.reason === 'Spam em vários servidores' && a.detail === '7 dia(s)' && a.result === 'ok'));
    const sec = await admin.get('/api/admin/security');
    assert.ok(sec.events.some((e) => e.kind === 'login_suspensa' && e.user?.id === u.me.id));
    // lista de suspensões ativas
    const bans = await admin.get('/api/admin/bans');
    assert.ok(bans.bans.some((b) => b.userId === u.me.id && b.status === 'ativa'));
  });

  test('permanente, retirada manual e expiração automática', async () => {
    const u = await newUser('perma');
    const d = await admin.post(`/api/admin/users/${u.me.id}/ban`, { permanent: true, reason: 'Golpe contra outros usuários' });
    assert.equal(d.ban.permanent, true);
    assert.equal(d.ban.until, null);
    const r = await new Client(app.base).api('POST', '/api/auth/login', { username: u.username, password: u.password });
    assert.equal(r.status, 403);
    assert.equal(r.data.ban.permanent, true);
    // retirar pelo painel
    const lifted = await admin.post(`/api/admin/users/${u.me.id}/unban`, { reason: 'Recurso aceito' });
    assert.equal(lifted.ban, null);
    assert.equal(lifted.bans[0].status, 'retirada');
    assert.equal(lifted.bans[0].liftedBy, admin.username);
    assert.equal((await admin.api('POST', `/api/admin/users/${u.me.id}/unban`, {})).status, 409, 'já não está suspensa');
    await new Client(app.base).login(u.username, u.password);
    // expiração: uma suspensão de 1 dia que já passou deixa entrar sem ninguém mexer
    await admin.post(`/api/admin/users/${u.me.id}/ban`, { days: 1, reason: 'Flood no chat' });
    assert.equal((await new Client(app.base).api('POST', '/api/auth/login', { username: u.username, password: u.password })).status, 403);
    await app.db.run('UPDATE users SET banned_until = ? WHERE id = ?', Date.now() - 1000, u.me.id);
    await app.db.run('UPDATE account_bans SET until = ? WHERE user_id = ? AND lifted_at IS NULL', Date.now() - 1000, u.me.id);
    const back = await new Client(app.base).login(u.username, u.password);
    assert.equal(back.me.id, u.me.id);
    const det = await admin.get(`/api/admin/users/${u.me.id}`);
    assert.equal(det.ban, null);
    assert.equal(det.bans[0].status, 'expirada');
    assert.equal(det.user.banned, null);
  });

  test('uma sessão que escapou (corrida) também deixa de valer enquanto a suspensão durar', async () => {
    const u = await newUser('corrida');
    await app.db.run('UPDATE users SET banned_until = ? WHERE id = ?', Date.now() + 3600_000, u.me.id);
    assert.equal((await u.api('GET', '/api/me')).status, 401);
    await app.db.run('UPDATE users SET banned_until = 0 WHERE id = ?', u.me.id);
  });
});

describe('contorno de banimento', () => {
  test('o aparelho de uma conta suspensa não cria contas novas; outras contas existentes ainda entram nele', async () => {
    const banned = await newUser('ban2');
    const friend = await newUser('amigo'); // outra pessoa que usa o mesmo computador
    await admin.post(`/api/admin/users/${banned.me.id}/ban`, { days: 30, reason: 'Assédio' });
    // tentativa de cadastro no mesmo aparelho (mesmo cookie de aparelho), de outro IP
    const evader = new Client(app.base, 'evasao');
    evader.cookie = `${DEVICE}=${banned.jar.get(DEVICE)}`;
    const r = await evader.api('POST', '/api/auth/register', { username: uniq('nova'), displayName: 'Nova', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /Não é possível criar uma conta neste aparelho/);
    assert.equal(r.data.ban, undefined, 'não revela dados da outra conta');
    // login de outra conta já existente no mesmo aparelho continua funcionando
    const shared = new Client(app.base, 'compartilhado');
    shared.cookie = `${DEVICE}=${banned.jar.get(DEVICE)}`;
    await shared.login(friend.username, friend.password);
    const sec = await admin.get('/api/admin/security');
    assert.ok(sec.events.some((e) => e.kind === 'cadastro_bloqueado' && e.related?.id === banned.me.id));
    // o painel mostra as contas ligadas ao mesmo aparelho (sinal para revisão)
    const det = await admin.get(`/api/admin/users/${banned.me.id}`);
    assert.ok(det.signals.sameDevice.some((x) => x.id === friend.me.id));
  });

  test('mesmo IP de uma conta suspensa: o cadastro passa, mas vira alerta para revisão (IP sozinho não bloqueia)', async () => {
    const banned = await newUser('ban3');
    await admin.post(`/api/admin/users/${banned.me.id}/ban`, { days: 3, reason: 'Conteúdo proibido' });
    const sameIp = new Client(app.base, 'mesmo-ip');
    sameIp.ip = banned.ip; // aparelho diferente, mesmo IP (casa, escola, operadora)
    await sameIp.register(uniq('vizinho'));
    assert.equal(sameIp.me.admin, false);
    assert.equal((await sameIp.api('GET', '/api/me')).status, 200, 'a conta nova funciona normalmente');
    const sec = await admin.get('/api/admin/security');
    const ev = sec.events.find((e) => e.kind === 'cadastro_ip_suspeito' && e.user?.id === sameIp.me.id);
    assert.ok(ev);
    assert.equal(ev.related.id, banned.me.id);
    assert.doesNotMatch(JSON.stringify(sec), /\d+\.\d+\.\d+\.\d+/, 'nenhum IP em claro nos alertas');
    // revisar o alerta
    await admin.post(`/api/admin/security/${ev.id}/review`);
    assert.ok(!(await admin.get('/api/admin/security')).events.some((e) => e.id === ev.id));
    // os sinais guardados são HMAC, nunca o IP ou o cookie em claro
    const rows = await app.db.all('SELECT ip_hash FROM ip_signals WHERE user_id = ?', banned.me.id);
    assert.ok(rows.length && rows.every((x) => !x.ip_hash.includes('.') && x.ip_hash.length >= 40));
    const dev = await app.db.all('SELECT device_hash FROM device_links WHERE user_id = ?', banned.me.id);
    assert.ok(dev.every((x) => x.device_hash !== banned.jar.get(DEVICE)));
  });

  test('limite de contas novas por aparelho', async () => {
    const c = new Client(app.base, 'fabrica');
    await c.register(uniq('f1'));
    const device = c.jar.get(DEVICE);
    let blocked = null;
    for (let i = 0; i < 4 && !blocked; i++) {
      const n = new Client(app.base, 'fabrica' + i);
      n.cookie = `${DEVICE}=${device}`;
      const r = await n.api('POST', '/api/auth/register', { username: uniq('f'), displayName: 'F', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true });
      if (r.status === 429) blocked = r;
    }
    assert.ok(blocked, 'o 4º cadastro no mesmo aparelho em 24 h é recusado');
    assert.match(blocked.data.error, /Muitas contas criadas neste aparelho/);
  });
});

describe('exclusão definitiva pelo painel', () => {
  test('confirmação, motivo, dados apagados de verdade, sessões revogadas e histórico sem dados pessoais', async () => {
    const u = await newUser('apagar');
    const friend = await newUser('amigo2');
    // dados: avatar, servidor próprio com mensagem, amizade, Plus, suspensão antiga
    const up = await u.upload('avatar', PNG_1X1, 'a.png');
    await u.patch('/api/me', { avatar: up.data.id, bio: 'Minha bio pessoal' });
    const { server } = await u.post('/api/servers', { name: 'Servidor que some' });
    await u.post(`/api/channels/${server.channels.find((c) => c.type === 'text').id}/messages`, { content: 'mensagem que some' });
    await u.post('/api/friends/request', { username: friend.username });
    await admin.post(`/api/admin/users/${u.me.id}/plus`, { action: 'grant', days: 10 });
    await u.connect();
    // confirmações exigidas no servidor
    assert.equal((await admin.api('POST', `/api/admin/users/${u.me.id}/delete`, { reason: 'Pedido da pessoa' })).status, 400);
    assert.equal((await admin.api('POST', `/api/admin/users/${u.me.id}/delete`, { confirm: 'outro_nome', reason: 'Pedido da pessoa' })).status, 400);
    assert.equal((await admin.api('POST', `/api/admin/users/${u.me.id}/delete`, { confirm: u.username, reason: '' })).status, 400);
    const res = await admin.post(`/api/admin/users/${u.me.id}/delete`, { confirm: u.username, reason: 'Pedido da pessoa por e-mail' });
    assert.equal(res.deletedId, u.me.id);
    // desconectado e sem sessão; login não funciona mais
    const end = await u.waitFor('session_end');
    assert.equal(end.reason, 'deleted');
    assert.equal((await u.api('GET', '/api/me')).status, 401);
    assert.equal((await new Client(app.base).api('POST', '/api/auth/login', { username: u.username, password: u.password })).status, 401);
    // nada órfão no banco
    const id = u.me.id;
    for (const [sql, label] of [
      ['SELECT COUNT(*) AS c FROM users WHERE id = ?', 'conta'], ['SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?', 'sessões'],
      ['SELECT COUNT(*) AS c FROM messages WHERE author_id = ?', 'mensagens'], ['SELECT COUNT(*) AS c FROM servers WHERE owner_id = ?', 'servidores'],
      ['SELECT COUNT(*) AS c FROM members WHERE user_id = ?', 'vínculos'], ['SELECT COUNT(*) AS c FROM friendships WHERE user_a = ? OR user_b = ?', 'amizades'],
      ['SELECT COUNT(*) AS c FROM uploads WHERE owner_id = ?', 'arquivos'], ['SELECT COUNT(*) AS c FROM plus_grants WHERE user_id = ?', 'Plus'],
      ['SELECT COUNT(*) AS c FROM device_links WHERE user_id = ?', 'aparelhos'], ['SELECT COUNT(*) AS c FROM ip_signals WHERE user_id = ?', 'IPs'],
    ]) {
      const n = Number((await app.db.get(sql, ...Array(sql.split('?').length - 1).fill(id))).c);
      assert.equal(n, 0, label);
    }
    assert.equal(Number((await app.db.get("SELECT COUNT(*) AS c FROM messages WHERE content = 'mensagem que some'")).c), 0);
    assert.equal((await friend.api('GET', `/files/${up.data.id}`)).status, 404);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM file_objects WHERE id = ?', up.data.id)).c), 0, 'bytes do avatar apagados');
    // histórico: só o número e o motivo, sem o nome
    const { actions } = await admin.get(`/api/admin/actions?target=${id}`);
    const del = actions.find((a) => a.action === 'delete');
    assert.equal(del.target, `conta excluída #${id}`);
    assert.equal(del.reason, 'Pedido da pessoa por e-mail');
    assert.ok(actions.every((a) => !String(a.target).includes(u.username)), 'o nome sumiu também das ações antigas');
    assert.equal((await admin.api('GET', `/api/admin/users/${id}`)).status, 404);
  });

  test('o histórico administrativo não tem rota para alterar ou apagar', async () => {
    for (const m of ['PUT', 'PATCH', 'DELETE']) {
      const r = await owner.api(m, '/api/admin/actions', {});
      assert.ok([404, 405].includes(r.status), `${m} -> ${r.status}`);
    }
  });
});
