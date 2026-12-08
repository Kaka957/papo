// Fluxos principais com DUAS (ou mais) contas independentes no mesmo servidor central:
// cadastro, login, sessões, perfil, servidores, convites, canais, mensagens, DMs, amizades, busca.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.stop(); });

const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));

describe('conta e sessão', () => {
  test('cadastro, /me, logout e login de novo', async () => {
    const c = new Client(app.base, 'ana');
    await c.register('ana_' + uniq('x'));
    const me = await c.get('/api/me');
    assert.equal(me.user.username, c.username);
    assert.ok(me.csrf);
    await c.post('/api/auth/logout');
    assert.equal((await c.api('GET', '/api/me')).status, 401);
    await c.login();
    assert.equal((await c.api('GET', '/api/me')).status, 200);
  });

  test('nome de usuário repetido é recusado (mesmo em corrida)', async () => {
    const name = uniq('dup');
    const results = await Promise.all([1, 2, 3, 4].map(() => new Client(app.base).api('POST', '/api/auth/register', {
      username: name, displayName: name, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true,
    })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.ok(results.every((r) => r.status === 200 || r.status === 409));
  });

  test('regras do cadastro: termos, maioridade, senha curta, usuário inválido', async () => {
    const c = new Client(app.base);
    const base = { username: uniq('v'), password: 'senha-forte-123', acceptTerms: true, confirmAdult: true };
    assert.equal((await c.api('POST', '/api/auth/register', { ...base, acceptTerms: false })).status, 400);
    assert.equal((await c.api('POST', '/api/auth/register', { ...base, confirmAdult: false })).status, 400);
    assert.equal((await c.api('POST', '/api/auth/register', { ...base, password: '123' })).status, 400);
    assert.equal((await c.api('POST', '/api/auth/register', { ...base, username: 'Nome Inválido!' })).status, 400);
  });

  test('login com senha errada falha sem revelar se o usuário existe', async () => {
    const a = await newUser('ana');
    const wrong = await new Client(app.base).api('POST', '/api/auth/login', { username: a.username, password: 'errada-errada' });
    const ghost = await new Client(app.base).api('POST', '/api/auth/login', { username: 'naoexiste_' + uniq(), password: 'errada-errada' });
    assert.equal(wrong.status, 401);
    assert.equal(ghost.status, 401);
    assert.equal(wrong.data.error, ghost.data.error);
  });

  test('mesma conta em dois dispositivos: sessões independentes; trocar senha derruba o outro', async () => {
    const pc = await newUser('pc');
    const celular = new Client(app.base, 'celular');
    await celular.login(pc.username, pc.password);
    assert.notEqual(pc.cookie, celular.cookie);
    assert.equal((await celular.api('GET', '/api/me')).status, 200);
    await pc.post('/api/me/password', { current: pc.password, next: 'outra-senha-forte-1' });
    assert.equal((await pc.api('GET', '/api/me')).status, 200, 'o aparelho que trocou continua logado');
    assert.equal((await celular.api('GET', '/api/me')).status, 401, 'o outro aparelho foi desconectado');
    await celular.login(pc.username, 'outra-senha-forte-1');
  });

  test('perfil: nome, bio, cores, presença e avatar sincronizam entre dispositivos', async () => {
    const pc = await newUser('perfil');
    const web = new Client(app.base, 'web');
    await web.login(pc.username, pc.password);
    const up = await pc.upload('avatar', PNG_1X1, 'a.png');
    assert.equal(up.status, 200, JSON.stringify(up.data));
    await pc.patch('/api/me', { displayName: 'Maria Souza', bio: 'oi, eu uso o Papo', accentColor: '#112233', presence: 'dnd', avatar: up.data.id });
    const seen = (await web.get('/api/me')).user;
    assert.equal(seen.displayName, 'Maria Souza');
    assert.equal(seen.bio, 'oi, eu uso o Papo');
    assert.equal(seen.accentColor, '#112233');
    assert.equal(seen.presenceSetting, 'dnd');
    assert.equal(seen.avatar, up.data.id);
    const img = await web.raw('GET', '/files/' + up.data.id);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal((await pc.api('PATCH', '/api/me', { accentColor: 'vermelho' })).status, 400);
    assert.equal((await pc.api('PATCH', '/api/me', { nameColor: '#ffffff' })).status, 403, 'cor de nome é do Plus');
  });

  test('exportação e exclusão de conta (LGPD)', async () => {
    const a = await newUser('lgpd');
    const exp = await a.get('/api/me/export');
    assert.equal(exp.conta.usuario, a.username);
    assert.equal((await a.api('DELETE', '/api/me', { confirm: 'EXCLUIR', password: 'errada' })).status, 403);
    await a.del('/api/me', { confirm: 'EXCLUIR', password: a.password });
    assert.equal((await a.api('GET', '/api/me')).status, 401);
    assert.equal((await new Client(app.base).api('POST', '/api/auth/login', { username: a.username, password: a.password })).status, 401);
  });
});

describe('servidores, convites e mensagens entre dois computadores', () => {
  test('A cria servidor, B entra pelo convite e as mensagens chegam em tempo real nos dois lados', async () => {
    const A = await newUser('alice');
    const B = await newUser('bruno');
    await A.connect();
    await B.connect();

    const { server } = await A.post('/api/servers', { name: 'Turma do Papo' });
    const geral = server.channels.find((c) => c.type === 'text');
    const voz = server.channels.find((c) => c.type === 'voice');
    assert.ok(geral && voz);

    // B ainda não vê nada do servidor
    assert.equal((await B.api('GET', `/api/servers/${server.id}`)).status, 404);
    assert.equal((await B.api('GET', `/api/channels/${geral.id}/messages`)).status, 404);

    const { invite } = await A.post(`/api/servers/${server.id}/invites`, {});
    const preview = await B.get(`/api/invites/${invite.code}`);
    assert.equal(preview.invite.server.name, 'Turma do Papo');
    const joined = await B.post(`/api/invites/${invite.code}`);
    assert.equal(joined.server.id, server.id);
    await A.waitFor('member_add', (d) => d.userId === B.me.id);

    // A -> B
    const sent = await A.post(`/api/channels/${geral.id}/messages`, { content: 'Olá, Bruno! 👋', nonce: 'n1' });
    const got = await B.waitFor('message_create', (d) => d.id === sent.message.id);
    assert.equal(got.content, 'Olá, Bruno! 👋');
    assert.equal(got.author.id, A.me.id);

    // B -> A (com menção e resposta)
    const reply = await B.post(`/api/channels/${geral.id}/messages`, { content: `oi @${A.username}!`, replyTo: sent.message.id });
    const gotA = await A.waitFor('message_create', (d) => d.id === reply.message.id);
    assert.deepEqual(gotA.mentions, [A.me.id]);
    assert.equal(gotA.replyTo.id, sent.message.id);

    // histórico paginado igual para os dois
    for (let i = 0; i < 5; i++) await A.post(`/api/channels/${geral.id}/messages`, { content: 'msg ' + i });
    const hA = await A.get(`/api/channels/${geral.id}/messages?limit=100`);
    const hB = await B.get(`/api/channels/${geral.id}/messages?limit=100`);
    assert.deepEqual(hA.messages.map((m) => m.id), hB.messages.map((m) => m.id));
    const older = await B.get(`/api/channels/${geral.id}/messages?limit=3&before=${hB.messages.at(-1).id}`);
    assert.equal(older.messages.length, 3);
    assert.ok(older.messages.every((m) => m.id < hB.messages.at(-1).id));

    A.disconnect(); B.disconnect();
  });

  test('editar, apagar, reagir, fixar e "não lidas"', async () => {
    const A = await newUser('edit');
    const B = await newUser('leitor');
    await A.connect();
    await B.connect();
    const { server } = await A.post('/api/servers', { name: 'Sala' });
    const ch = server.channels.find((c) => c.type === 'text');
    await B.post(`/api/invites/${(await A.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);

    const m = (await A.post(`/api/channels/${ch.id}/messages`, { content: 'primeira' })).message;
    await A.patch(`/api/messages/${m.id}`, { content: 'primeira (editada)' });
    const upd = await B.waitFor('message_update', (d) => d.id === m.id);
    assert.equal(upd.content, 'primeira (editada)');
    assert.ok(upd.editedAt);

    // B não pode editar nem apagar a mensagem da A (não é moderador)
    assert.equal((await B.api('PATCH', `/api/messages/${m.id}`, { content: 'hack' })).status, 403);
    assert.equal((await B.api('DELETE', `/api/messages/${m.id}`)).status, 403);
    assert.equal((await B.api('PUT', `/api/messages/${m.id}/pin`)).status, 403);

    await B.put(`/api/messages/${m.id}/reactions`, { emoji: '🔥' });
    await A.waitFor('reaction_add', (d) => d.messageId === m.id && d.userId === B.me.id);
    const list = (await A.get(`/api/channels/${ch.id}/messages`)).messages.find((x) => x.id === m.id);
    assert.deepEqual(list.reactions, [{ emoji: '🔥', count: 1, me: false }]);

    await A.put(`/api/messages/${m.id}/pin`);
    assert.equal((await A.get(`/api/channels/${ch.id}/pins`)).messages.length, 1);

    // não lidas: B ainda não leu a mensagem
    const boot = await B.get('/api/bootstrap');
    assert.ok(boot.lastMessageIds[ch.id] >= m.id);
    assert.ok(!boot.readStates[ch.id] || boot.readStates[ch.id].lastReadId < m.id);
    await B.post(`/api/channels/${ch.id}/ack`, { messageId: boot.lastMessageIds[ch.id] });
    assert.equal((await B.get('/api/bootstrap')).readStates[ch.id].lastReadId, boot.lastMessageIds[ch.id]);

    await A.del(`/api/messages/${m.id}`);
    await B.waitFor('message_delete', (d) => d.id === m.id);
    A.disconnect(); B.disconnect();
  });

  test('"digitando" chega só para os outros', async () => {
    const A = await newUser('dig');
    const B = await newUser('dig2');
    await A.connect(); await B.connect();
    const { server } = await A.post('/api/servers', { name: 'Digitando' });
    const ch = server.channels.find((c) => c.type === 'text');
    await B.post(`/api/invites/${(await A.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    await A.post(`/api/channels/${ch.id}/typing`);
    await B.waitFor('typing', (d) => d.channelId === ch.id && d.userId === A.me.id);
    assert.ok(!A.events.some((e) => e.t === 'typing'));
    A.disconnect(); B.disconnect();
  });

  test('busca de mensagens: sem acento, por prefixo, por autor e entre servidores diferentes não vaza', async () => {
    const A = await newUser('busca');
    const B = await newUser('busca2');
    const { server } = await A.post('/api/servers', { name: 'Busca' });
    const ch = server.channels.find((c) => c.type === 'text');
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'A coração do projeto é a organização' });
    await A.post(`/api/channels/${ch.id}/messages`, { content: 'nada a ver aqui' });
    const r1 = await A.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent('coracao organizacao')}`);
    assert.equal(r1.total, 1);
    const r2 = await A.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent('organi')}`);
    assert.equal(r2.total, 1);
    const r3 = await A.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent(`de:${A.username} nada`)}`);
    assert.equal(r3.total, 1);
    assert.equal((await B.api('GET', `/api/search?serverId=${server.id}&q=coracao`)).status, 404, 'B não é membro');
    // tentativa de injetar operadores da busca de texto é inofensiva
    const r4 = await A.api('GET', `/api/search?serverId=${server.id}&q=${encodeURIComponent("a' | !b & (c")}`);
    assert.equal(r4.status, 200);
  });

  test('moderação: expulsar, banir (não volta pelo convite), transferir propriedade', async () => {
    const owner = await newUser('dono');
    const mod = await newUser('mod');
    const alvo = await newUser('alvo');
    const { server } = await owner.post('/api/servers', { name: 'Moderação' });
    const code = (await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await mod.post(`/api/invites/${code}`);
    await alvo.post(`/api/invites/${code}`);
    await owner.patch(`/api/servers/${server.id}/members/${mod.me.id}`, { role: 'mod' });
    // membro comum não expulsa; moderador sim
    assert.equal((await alvo.api('DELETE', `/api/servers/${server.id}/members/${mod.me.id}`)).status, 403);
    assert.equal((await mod.api('DELETE', `/api/servers/${server.id}/members/${owner.me.id}`)).status, 403, 'não expulsa o dono');
    await mod.post(`/api/servers/${server.id}/bans`, { userId: alvo.me.id, reason: 'spam' });
    assert.equal((await alvo.api('GET', `/api/servers/${server.id}`)).status, 404);
    const again = await alvo.api('POST', `/api/invites/${code}`);
    assert.equal(again.status, 403);
    await mod.del(`/api/servers/${server.id}/bans/${alvo.me.id}`);
    await alvo.post(`/api/invites/${code}`);
    // transferir propriedade exige a senha
    assert.equal((await owner.api('POST', `/api/servers/${server.id}/transfer`, { userId: mod.me.id, password: 'x' })).status, 403);
    await owner.post(`/api/servers/${server.id}/transfer`, { userId: mod.me.id, password: owner.password });
    assert.equal((await mod.get(`/api/servers/${server.id}`)).server.myRole, 'owner');
    assert.equal((await owner.get(`/api/servers/${server.id}`)).server.myRole, 'mod');
  });

  test('canais e categorias: criar, renomear, reordenar, apagar — e permissões', async () => {
    const A = await newUser('canais');
    const B = await newUser('canais2');
    const { server } = await A.post('/api/servers', { name: 'Canais' });
    await B.post(`/api/invites/${(await A.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    assert.equal((await B.api('POST', `/api/servers/${server.id}/channels`, { name: 'x', type: 'text' })).status, 403);
    const { channel } = await A.post(`/api/servers/${server.id}/channels`, { name: 'Bate Papo Geral', type: 'text' });
    assert.equal(channel.name, 'bate-papo-geral');
    const { category } = await A.post(`/api/servers/${server.id}/categories`, { name: 'Extras' });
    await A.patch(`/api/channels/${channel.id}`, { name: 'novo-nome', categoryId: category.id });
    const s = (await A.get(`/api/servers/${server.id}`)).server;
    assert.equal(s.channels.find((c) => c.id === channel.id).categoryId, category.id);
    await A.put(`/api/servers/${server.id}/layout`, {
      categories: [category.id, ...s.categories.filter((c) => c.id !== category.id).map((c) => c.id)],
      channels: s.channels.map((c) => ({ id: c.id, categoryId: c.categoryId })).reverse(),
    });
    await A.del(`/api/channels/${channel.id}`);
    assert.equal((await A.get(`/api/servers/${server.id}`)).server.channels.some((c) => c.id === channel.id), false);
    // sair do servidor
    await B.post(`/api/servers/${server.id}/leave`);
    assert.equal((await B.api('GET', `/api/servers/${server.id}`)).status, 404);
  });
});

describe('amigos, bloqueios e mensagens diretas', () => {
  test('pedido de amizade, aceite, DM sem servidor em comum e perfil visível', async () => {
    const A = await newUser('amiga');
    const B = await newUser('amigo');
    await A.connect(); await B.connect();

    // estranhos: sem servidor em comum não há DM nem perfil
    assert.equal((await A.api('POST', '/api/dms', { userId: B.me.id })).status, 403);
    assert.equal((await A.api('GET', `/api/users/${B.me.id}`)).status, 404);

    // encontrar por nome
    const found = await A.get(`/api/users/search?q=${B.username.slice(0, 5)}`);
    assert.ok(found.users.some((u) => u.id === B.me.id));
    assert.equal((await A.api('GET', '/api/users/search?q=ab')).status, 400);

    await A.post('/api/friends/request', { username: B.username });
    const inc = await B.waitFor('friend_update', (d) => d.userId === A.me.id);
    assert.equal(inc.state, 'incoming');
    assert.equal((await B.get('/api/friends')).incoming.length, 1);
    assert.equal((await A.get('/api/friends')).outgoing.length, 1);
    // A não consegue se aceitar sozinha
    assert.equal((await A.api('POST', `/api/friends/${B.me.id}/accept`)).status, 404);

    await B.post(`/api/friends/${A.me.id}/accept`);
    assert.equal((await A.waitFor('friend_update', (d) => d.userId === B.me.id && d.state === 'friend')).state, 'friend');
    assert.equal((await A.get('/api/friends')).friends.length, 1);

    // agora amigos conversam e se enxergam
    assert.equal((await A.api('GET', `/api/users/${B.me.id}`)).status, 200);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    const m = (await A.post(`/api/channels/${dm.id}/messages`, { content: 'oi amigo' })).message;
    const got = await B.waitFor('message_create', (d) => d.id === m.id);
    assert.equal(got.content, 'oi amigo');
    const bDm = (await B.get('/api/bootstrap')).dms.find((d) => d.id === dm.id);
    assert.equal(bDm.recipient.id, A.me.id);

    // desfazer amizade
    await B.del(`/api/friends/${A.me.id}`);
    assert.equal((await A.get('/api/friends')).friends.length, 0);
    A.disconnect(); B.disconnect();
  });

  test('pedidos cruzados viram amizade; recusar remove o pedido', async () => {
    const A = await newUser('x1');
    const B = await newUser('x2');
    const C = await newUser('x3');
    await A.post('/api/friends/request', { userId: B.me.id });
    const r = await B.post('/api/friends/request', { userId: A.me.id });
    assert.equal(r.state, 'friend');
    await C.post('/api/friends/request', { userId: A.me.id });
    await A.del(`/api/friends/${C.me.id}`);
    assert.equal((await A.get('/api/friends')).incoming.length, 0);
    assert.equal((await C.api('POST', '/api/friends/request', { userId: C.me.id })).status, 400);
  });

  test('bloquear: desfaz amizade, impede DM, pedidos e chamadas — sem revelar quem bloqueou', async () => {
    const A = await newUser('blk1');
    const B = await newUser('blk2');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    await B.put(`/api/blocks/${A.me.id}`);
    assert.equal((await A.get('/api/friends')).friends.length, 0);
    assert.equal((await B.get('/api/friends')).blocked.length, 1);
    assert.equal((await A.api('POST', `/api/channels/${dm.id}/messages`, { content: 'ei' })).status, 403);
    assert.equal((await B.api('POST', `/api/channels/${dm.id}/messages`, { content: 'ei' })).status, 403);
    assert.equal((await A.api('POST', '/api/friends/request', { userId: B.me.id })).status, 403);
    assert.equal((await A.get(`/api/users/search?q=${B.username.slice(0, 5)}`)).users.some((u) => u.id === B.me.id), false);
    await B.del(`/api/blocks/${A.me.id}`);
    assert.equal((await A.api('POST', `/api/channels/${dm.id}/messages`, { content: 'voltei' })).status, 200);
  });

  test('DM: só participantes leem; terceiros recebem 404', async () => {
    const A = await newUser('dm1');
    const B = await newUser('dm2');
    const C = await newUser('dm3');
    const { server } = await A.post('/api/servers', { name: 'DMs' });
    const code = (await A.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await B.post(`/api/invites/${code}`);
    await C.post(`/api/invites/${code}`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    const again = await A.post('/api/dms', { userId: B.me.id });
    assert.equal(again.dm.id, dm.id, 'uma única conversa por par');
    const bSide = await B.post('/api/dms', { userId: A.me.id });
    assert.equal(bSide.dm.id, dm.id);
    await A.post(`/api/channels/${dm.id}/messages`, { content: 'segredo' });
    assert.equal((await C.api('GET', `/api/channels/${dm.id}/messages`)).status, 404);
    assert.equal((await C.api('POST', `/api/channels/${dm.id}/messages`, { content: 'intruso' })).status, 404);
  });
});

describe('concorrência', () => {
  test('convite de uso único: só 1 de 8 entradas simultâneas passa', async () => {
    const owner = await newUser('conc');
    const { server } = await owner.post('/api/servers', { name: 'Concorrência' });
    const { invite } = await owner.post(`/api/servers/${server.id}/invites`, { maxUses: 1 });
    const guests = await Promise.all(Array.from({ length: 8 }, (_, i) => newUser('g' + i)));
    const res = await Promise.all(guests.map((g) => g.api('POST', `/api/invites/${invite.code}`)));
    assert.equal(res.filter((r) => r.status === 200).length, 1, JSON.stringify(res.map((r) => r.status)));
    const members = (await owner.get(`/api/servers/${server.id}/members`)).members;
    assert.equal(members.length, 2);
  });

  test('mensagens simultâneas de vários usuários: todas gravadas, ids únicos e crescentes', async () => {
    const owner = await newUser('rajada');
    const { server } = await owner.post('/api/servers', { name: 'Rajada' });
    const ch = server.channels.find((c) => c.type === 'text');
    const code = (await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    const users = await Promise.all(Array.from({ length: 6 }, (_, i) => newUser('r' + i)));
    for (const u of users) await u.post(`/api/invites/${code}`);
    const sends = [];
    for (let i = 0; i < 5; i++) for (const u of users) sends.push(u.api('POST', `/api/channels/${ch.id}/messages`, { content: `m ${u.username} ${i}` }));
    const results = await Promise.all(sends);
    const okc = results.filter((r) => r.status === 200).length;
    const limited = results.filter((r) => r.status === 429).length;
    assert.equal(okc + limited, 30);
    const hist = (await owner.get(`/api/channels/${ch.id}/messages?limit=100`)).messages.filter((m) => m.type === 0);
    assert.equal(hist.length, okc);
    const ids = hist.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual([...ids].sort((a, b) => a - b), ids);
  });

  test('redefinições simultâneas do mesmo perfil não corrompem (última vence, nada quebra)', async () => {
    const A = await newUser('par');
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => A.api('PATCH', '/api/me', { bio: 'bio ' + i })));
    assert.ok(res.every((r) => r.status === 200));
    assert.match((await A.get('/api/me')).user.bio, /^bio \d$/);
  });
});

describe('saúde e arquivos estáticos', () => {
  test('/api/health, página inicial e rotas do app', async () => {
    const c = new Client(app.base);
    assert.deepEqual((await c.api('GET', '/api/health')).data.ok, true);
    for (const p of ['/', '/entrar', '/cadastro', '/esqueci-senha', '/redefinir-senha', '/convite/abcd1234', '/termos', '/privacidade']) {
      const r = await c.raw('GET', p);
      assert.equal(r.status, 200, p);
    }
    assert.equal((await c.raw('GET', '/../server/config.js')).status, 404);
    assert.equal((await c.raw('GET', '/server/config.js')).status, 404);
  });
});
