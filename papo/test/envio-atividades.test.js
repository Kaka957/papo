// Etapa 9: envio de mensagens sem duplicar (identificador de envio, "nonce") e registro de atividades dos servidores.
//
// Envio: a mesma mensagem mandada de novo (resposta perdida, reconexão, página recarregada) volta como a que já existe —
// sem outra linha no banco, sem outro aviso em tempo real —, inclusive com anexos e com pedidos simultâneos.
// Registro: quem vê (dono e quem modera), o que entra (sem conteúdo de mensagem nem código de convite), canais privados
// escondidos de quem não os vê (também depois de apagados), filtros e prazo de guarda.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
before(async () => { app = await startApp({}); });
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));
async function servidor(...pessoas) {
  const dono = await newUser('dono');
  const { server } = await dono.post('/api/servers', { name: 'Srv ' + uniq() });
  const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  for (const c of pessoas) await c.post(`/api/invites/${code}`);
  return { dono, server, code, geral: server.channels.find((c) => c.type === 'text') };
}
const nonce = () => 'n' + Date.now() + Math.random().toString(36).slice(2, 8);
const count = async (sql, ...p) => Number((await app.db.get(sql, ...p)).c);

describe('envio sem duplicar', () => {
  test('mesmo identificador de novo: devolve a mesma mensagem, sem outra linha nem outro aviso', async () => {
    const [a, b] = [await newUser('na'), await newUser('nb')];
    const { geral } = await servidor(a, b);
    await b.connect();
    try {
      const n = nonce();
      const r1 = await a.api('POST', `/api/channels/${geral.id}/messages`, { content: 'oi uma vez', nonce: n });
      const r2 = await a.api('POST', `/api/channels/${geral.id}/messages`, { content: 'oi uma vez', nonce: n });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r2.data.message.id, r1.data.message.id);
      assert.equal(r2.data.duplicate, true);
      assert.equal(r1.data.message.nonce, n);
      assert.equal(r2.data.message.nonce, n);
      assert.equal(await count('SELECT COUNT(*) AS c FROM messages WHERE author_id = ? AND content = ?', a.me.id, 'oi uma vez'), 1);
      // controle: a próxima mensagem chega; antes dela, a primeira chegou uma vez só
      const ctl = (await a.post(`/api/channels/${geral.id}/messages`, { content: 'controle', nonce: nonce() })).message;
      await b.waitFor('message_create', (d) => d.id === ctl.id);
      assert.equal(b.events.filter((e) => e.t === 'message_create' && e.d.id === r1.data.message.id).length, 1);
    } finally { b.disconnect(); }
  });

  test('reenvio com anexo não falha ("anexo inválido") nem duplica; pedidos simultâneos viram uma mensagem só', async () => {
    const a = await newUser('anx');
    const { geral } = await servidor(a);
    const up = (await a.upload('attachment', PNG_1X1, 'foto.png')).data;
    const n = nonce();
    const body = { content: 'com anexo', attachments: [up.id], nonce: n };
    const first = await a.post(`/api/channels/${geral.id}/messages`, body);
    const again = await a.post(`/api/channels/${geral.id}/messages`, body);
    assert.equal(again.message.id, first.message.id);
    assert.deepEqual(again.message.attachments.map((x) => x.id), [up.id]);
    const n2 = nonce();
    const res = await Promise.all(Array.from({ length: 5 }, () => a.api('POST', `/api/channels/${geral.id}/messages`, { content: 'simultâneo', nonce: n2 })));
    assert.ok(res.every((r) => r.status === 200), JSON.stringify(res.map((r) => r.status)));
    assert.equal(new Set(res.map((r) => r.data.message.id)).size, 1);
    assert.equal(await count('SELECT COUNT(*) AS c FROM messages WHERE author_id = ? AND content = ?', a.me.id, 'simultâneo'), 1);
  });

  test('identificador em outra conversa: 409; outra pessoa com o mesmo texto de identificador: normal; formato inválido: envia sem proteção', async () => {
    const [a, b] = [await newUser('xa'), await newUser('xb')];
    const { dono, server, geral } = await servidor(a, b);
    const outro = (await dono.post(`/api/servers/${server.id}/channels`, { type: 'text', name: 'outro' })).channel;
    const n = nonce();
    await a.post(`/api/channels/${geral.id}/messages`, { content: 'aqui', nonce: n });
    const r = await a.api('POST', `/api/channels/${outro.id}/messages`, { content: 'aqui', nonce: n });
    assert.equal(r.status, 409);
    assert.equal(await count('SELECT COUNT(*) AS c FROM messages WHERE channel_id = ?', outro.id), 0);
    assert.equal((await b.api('POST', `/api/channels/${geral.id}/messages`, { content: 'eu também', nonce: n })).status, 200, 'é por pessoa');
    for (const bad of ['curto', 'tem espaço aqui', 'x'.repeat(65), 123, { a: 1 }]) {
      const ok = await a.api('POST', `/api/channels/${geral.id}/messages`, { content: 'sem proteção ' + String(bad).slice(0, 5), nonce: bad });
      assert.equal(ok.status, 200, JSON.stringify(bad));
      assert.equal(ok.data.message.nonce, undefined);
    }
  });

  test('a lista devolve o identificador só nas mensagens da própria pessoa; depois de 3 dias ele some', async () => {
    const [a, b] = [await newUser('la'), await newUser('lb')];
    const { geral } = await servidor(a, b);
    const n = nonce();
    const { message } = await a.post(`/api/channels/${geral.id}/messages`, { content: 'minha', nonce: n });
    const mineA = (await a.get(`/api/channels/${geral.id}/messages`)).messages.find((m) => m.id === message.id);
    const seenB = (await b.get(`/api/channels/${geral.id}/messages`)).messages.find((m) => m.id === message.id);
    assert.equal(mineA.nonce, n);
    assert.equal(seenB.nonce, undefined);
    const { housekeeping, NONCE_DAYS } = await import('../server/app.js');
    assert.equal(NONCE_DAYS, 3);
    await app.db.run('UPDATE messages SET created_at = ? WHERE id = ?', Date.now() - 4 * 86400_000, message.id);
    await housekeeping();
    assert.equal((await app.db.get('SELECT client_nonce FROM messages WHERE id = ?', message.id)).client_nonce, null);
    // sem o identificador guardado, um reenvio tão antigo seria outra mensagem — por isso o app não reenvia depois de 2 dias
  });

  test('bloqueio e permissão continuam valendo antes de tudo (reenvio não fura o bloqueio)', async () => {
    const [a, b] = [await newUser('ba'), await newUser('bb')];
    await servidor(a, b);
    const dm = (await a.post('/api/dms', { userId: b.me.id })).dm;
    const n = nonce();
    await a.post(`/api/channels/${dm.id}/messages`, { content: 'antes do bloqueio', nonce: n });
    await b.put(`/api/blocks/${a.me.id}`);
    assert.equal((await a.api('POST', `/api/channels/${dm.id}/messages`, { content: 'antes do bloqueio', nonce: n })).status, 403);
    assert.equal((await a.api('POST', `/api/channels/${dm.id}/messages`, { content: 'depois', nonce: nonce() })).status, 403);
  });
});

describe('registro de atividades do servidor', () => {
  test('quem vê: dono e moderador (expulsar/banir) sim; membro comum 403; quem não é membro 404', async () => {
    const [m, c] = [await newUser('mod'), await newUser('com')];
    const out = await newUser('fora');
    const { dono, server } = await servidor(m, c);
    await dono.patch(`/api/servers/${server.id}/members/${m.me.id}`, { role: 'mod' });
    assert.equal((await dono.api('GET', `/api/servers/${server.id}/audit`)).status, 200);
    assert.equal((await m.api('GET', `/api/servers/${server.id}/audit`)).status, 200);
    assert.equal((await c.api('GET', `/api/servers/${server.id}/audit`)).status, 403);
    assert.equal((await out.api('GET', `/api/servers/${server.id}/audit`)).status, 404);
    assert.equal((await m.api('GET', `/api/servers/${server.id}/audit?type=nada`)).status, 400);
    const e = (await dono.get(`/api/servers/${server.id}/audit`)).entries[0];
    assert.equal(e.action, 'member-role');
    assert.equal(e.actor.label, '@' + dono.username);
    assert.equal(e.target.label, '@' + m.username);
    assert.equal(e.detail, 'moderador');
  });

  test('o que entra: expulsão, banimento (com motivo e mensagens apagadas), desbanimento, permissões, convites (sem o código), canais, categorias, mensagens', async () => {
    const [m, x, y] = [await newUser('m2'), await newUser('x2'), await newUser('y2')];
    const { dono, server, geral, code } = await servidor(m, x, y);
    await dono.patch(`/api/servers/${server.id}/members/${m.me.id}`, { role: 'mod' });
    const msgY = (await y.post(`/api/channels/${geral.id}/messages`, { content: 'conteúdo que não pode ir para o registro' })).message;
    await m.del(`/api/messages/${msgY.id}`);
    const msgX = (await x.post(`/api/channels/${geral.id}/messages`, { content: 'fixe isto' })).message;
    await m.put(`/api/messages/${msgX.id}/pin`);
    await m.del(`/api/messages/${msgX.id}/pin`);
    await x.post(`/api/channels/${geral.id}/messages`, { content: 'última de x' });
    await m.del(`/api/servers/${server.id}/members/${y.me.id}`);
    await m.post(`/api/servers/${server.id}/bans`, { userId: x.me.id, reason: 'spam repetido', deleteHours: 1 });
    await m.del(`/api/servers/${server.id}/bans/${x.me.id}`);
    await dono.patch(`/api/servers/${server.id}/roles`, { mod: 2 | 4 | 8 | 32, member: 32 });
    const inv = (await dono.post(`/api/servers/${server.id}/invites`, { maxUses: 5, expiresIn: 3600 })).invite;
    await dono.del(`/api/invites/${inv.code}`);
    const ch = (await dono.post(`/api/servers/${server.id}/channels`, { type: 'text', name: 'avisos' })).channel;
    await dono.patch(`/api/channels/${ch.id}`, { name: 'avisos-gerais', topic: 'tópico' });
    await dono.del(`/api/channels/${ch.id}`);
    const cat = (await dono.post(`/api/servers/${server.id}/categories`, { name: 'Jogos' })).category;
    await dono.patch(`/api/categories/${cat.id}`, { name: 'Games' });
    await dono.del(`/api/categories/${cat.id}`);
    await dono.patch(`/api/servers/${server.id}`, { name: 'Novo nome', description: 'desc' });
    const { entries } = await dono.get(`/api/servers/${server.id}/audit`);
    const by = {}; // a mais recente de cada ação (a lista vem da mais nova para a mais antiga)
    for (const e of entries) by[e.action] ||= e;
    for (const a of ['message-delete', 'message-pin', 'message-unpin', 'member-kick', 'member-ban', 'member-unban', 'roles-update', 'invite-create',
      'invite-delete', 'channel-create', 'channel-update', 'channel-delete', 'category-create', 'category-update', 'category-delete', 'server-update']) {
      assert.ok(by[a], 'falta ' + a);
    }
    assert.equal(by['message-delete'].target.label, '@' + y.username);
    assert.equal(by['message-delete'].channelId, geral.id, 'o app mostra "em #geral" (o canal vem só como id)');
    assert.equal(by['member-kick'].channelId, null);
    assert.equal(by['member-kick'].target.label, '@' + y.username);
    assert.match(by['member-ban'].detail, /^Motivo: spam repetido · \d+ mensagem\(ns\) apagada\(s\)$/);
    assert.equal(by['member-ban'].actor.label, '@' + m.username);
    assert.equal(by['roles-update'].detail, 'Moderadores: perdeu banir');
    assert.equal(by['invite-create'].detail, 'até 5 uso(s) · vale 1 hora');
    assert.equal(by['invite-delete'].detail, `convite criado por @${dono.username}`);
    assert.equal(by['channel-update'].detail, 'nome, tópico');
    assert.equal(by['channel-update'].target.label, '#avisos-gerais');
    assert.equal(by['category-update'].detail, 'antes: Jogos');
    assert.equal(by['server-update'].detail, 'nome, descrição');
    const all = JSON.stringify(entries);
    assert.ok(!all.includes('não pode ir para o registro'), 'sem conteúdo de mensagem');
    assert.ok(!all.includes(inv.code) && !all.includes(code), 'sem código de convite');
    // filtros
    const membros = (await dono.get(`/api/servers/${server.id}/audit?type=membros`)).entries.map((e) => e.action);
    assert.ok(membros.length && membros.every((a) => ['member-kick', 'member-ban', 'member-unban', 'member-role', 'owner-transfer'].includes(a)));
    const msgs = (await dono.get(`/api/servers/${server.id}/audit?type=mensagens`)).entries.map((e) => e.action);
    assert.deepEqual([...new Set(msgs)].sort(), ['message-delete', 'message-pin', 'message-unpin']);
    // apagar a própria mensagem não entra no registro
    const own = (await m.post(`/api/channels/${geral.id}/messages`, { content: 'minha' })).message;
    await m.del(`/api/messages/${own.id}`);
    assert.equal((await dono.get(`/api/servers/${server.id}/audit?type=mensagens`)).entries.length, msgs.length);
  });

  test('canal privado: o que acontece nele não aparece para o moderador que não o vê (nem depois de apagado); o dono vê', async () => {
    const [m, a] = [await newUser('pm'), await newUser('pa')];
    const { dono, server } = await servidor(m, a);
    await dono.patch(`/api/servers/${server.id}/members/${m.me.id}`, { role: 'mod' });
    const secreto = (await dono.post(`/api/servers/${server.id}/channels`, {
      type: 'text', name: 'diretoria',
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'role', targetId: 'mod', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(a.me.id), allow: 1, deny: 0 }],
    })).channel;
    const msg = (await a.post(`/api/channels/${secreto.id}/messages`, { content: 'segredo' })).message;
    await dono.put(`/api/messages/${msg.id}/pin`);
    await dono.patch(`/api/channels/${secreto.id}`, { topic: 'só diretoria' });
    const seenByMod = JSON.stringify((await m.get(`/api/servers/${server.id}/audit`)).entries);
    assert.ok(!seenByMod.includes('diretoria'), 'nome do canal privado não vaza');
    assert.ok(!(await m.get(`/api/servers/${server.id}/audit`)).entries.some((e) => ['message-pin', 'channel-create', 'channel-update'].includes(e.action)));
    assert.ok((await dono.get(`/api/servers/${server.id}/audit`)).entries.some((e) => e.action === 'channel-update' && e.target.label === '#diretoria'));
    await dono.del(`/api/channels/${secreto.id}`);
    assert.ok(!JSON.stringify((await m.get(`/api/servers/${server.id}/audit`)).entries).includes('diretoria'), 'apagado: continua escondido');
    assert.ok((await dono.get(`/api/servers/${server.id}/audit`)).entries.some((e) => e.action === 'channel-delete' && e.target.label === '#diretoria'));
    // canal público apagado continua aparecendo para o moderador
    const pub = (await dono.post(`/api/servers/${server.id}/channels`, { type: 'voice', name: 'Sala' })).channel;
    await dono.del(`/api/channels/${pub.id}`);
    assert.ok((await m.get(`/api/servers/${server.id}/audit`)).entries.some((e) => e.action === 'channel-delete' && e.target.label === 'Sala (voz)'));
  });

  test('guardado por 180 dias; não há rota para alterar ou apagar o registro', async () => {
    const { dono, server } = await servidor();
    await dono.post(`/api/servers/${server.id}/categories`, { name: 'Antiga' });
    await app.db.run('UPDATE server_audit SET created_at = ? WHERE server_id = ?', Date.now() - 181 * 86400_000, server.id);
    await dono.post(`/api/servers/${server.id}/categories`, { name: 'Recente' });
    const { housekeeping } = await import('../server/app.js');
    await housekeeping();
    const left = (await dono.get(`/api/servers/${server.id}/audit`)).entries.map((e) => e.target?.label);
    assert.deepEqual(left, ['Recente']);
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      assert.ok([404, 405].includes((await dono.api(method, `/api/servers/${server.id}/audit`, {})).status), method);
    }
  });
});
