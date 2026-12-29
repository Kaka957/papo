// Canais privados e permissões por canal. Regra: quem não pode VER um canal não recebe NADA dele, por nenhuma rota
// (tempo real, busca, menções, carga inicial, anexos, voz), e as mudanças de permissão valem na hora, com o app aberto.
// Também cobre o limite real das chamadas (malha WebRTC), o cancelamento de ruído e os relatos de erro do app.
//
// Nomes usados: A = membro COM acesso ao canal privado; B = membro SEM acesso; C = membro que PERDE o acesso
// com o app aberto. Toda verificação negativa tem um controle positivo (um evento que precisa chegar), para que
// "não recebeu" não seja só uma conexão parada.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

const VIEW = 1, SEND = 2, SPEAK = 8, VIDEO = 16, STREAM = 32, MANAGE = 64, BYPASS = 128;
const PADRAO_MEMBRO = 63; // tudo, menos "gerenciar este canal" e "ignorar limite"

let app;
before(async () => { app = await startApp({ MAX_VOICE_PER_ROOM: '3' }); });
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));

/** Servidor com o dono e convidados (todos entram como "membro"). */
async function servidor(nomes) {
  const dono = await newUser('dono');
  const { server } = await dono.post('/api/servers', { name: 'Srv ' + uniq() });
  const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  const pessoas = {};
  for (const n of nomes) { const c = await newUser(n); await c.post(`/api/invites/${code}`); pessoas[n] = c; }
  return {
    dono, server, code, ...pessoas,
    geral: server.channels.find((c) => c.type === 'text'),
    voz: server.channels.find((c) => c.type === 'voice'),
  };
}

/** Regras de canal privado: membros comuns não veem; só as pessoas da lista (e o dono, que vê tudo). */
const privado = (...quem) => [
  { targetType: 'role', targetId: 'member', allow: 0, deny: VIEW },
  ...quem.map((c) => ({ targetType: 'user', targetId: String(c.me.id), allow: VIEW, deny: 0 })),
];

const criarCanal = async (dono, server, body) => (await dono.post(`/api/servers/${server.id}/channels`, body)).channel;

/** Manda uma mensagem pública e espera ela chegar: tudo o que foi emitido ANTES já chegou também (mesma conexão). */
async function controle(dono, canalPublico, ...quem) {
  const { message } = await dono.post(`/api/channels/${canalPublico.id}/messages`, { content: 'controle ' + uniq() });
  for (const c of quem) await c.waitFor('message_create', (d) => d.id === message.id);
}

/** Nenhum evento do canal chegou a esta pessoa (nem o id do canal, nem os textos dados). */
function nadaDoCanal(cli, channelId, ...textos) {
  const doCanal = cli.events.filter((e) => e.d && typeof e.d === 'object' && e.d.channelId === channelId);
  assert.deepEqual(doCanal.map((e) => e.t), [], `${cli.name} recebeu eventos do canal ${channelId}`);
  const tudo = JSON.stringify(cli.events);
  for (const t of textos) assert.ok(!tudo.includes(t), `${cli.name} recebeu "${t}" pelo tempo real`);
}

const linhasDeRegra = (channelId) => app.db.all(
  'SELECT target_type, target_id, allow_bits, deny_bits FROM channel_permission_overwrites WHERE channel_id = ? ORDER BY target_type, target_id', channelId);

describe('canal privado: quem não vê não recebe nada', () => {
  test('tempo real: A recebe mensagem, menção, edição, reação, "digitando", fixar e apagar; B (sem acesso) não recebe nada', async () => {
    const { dono, server, A, B, geral } = await servidor(['A', 'B']);
    await Promise.all([dono.connect(), A.connect(), B.connect()]);
    for (const c of [dono, A, B]) c.events.length = 0;

    const nome = 'secreto-' + uniq('s');
    const sec = await criarCanal(dono, server, { name: nome, type: 'text', permissionOverwrites: privado(A) });
    // estrutura do servidor: A recebe o canal (sem as regras: não pode gerenciar); B recebe a estrutura sem ele
    const visaoA = await A.waitFor('server_update', (d) => d.channels.some((c) => c.id === sec.id));
    const canalA = visaoA.channels.find((c) => c.id === sec.id);
    assert.equal(canalA.myPerms, PADRAO_MEMBRO);
    assert.deepEqual(canalA.permissionOverwrites, [], 'membro comum não recebe a lista de quem foi liberado/bloqueado');
    const visaoB = await B.waitFor('server_update', (d) => d.id === server.id);
    assert.ok(!visaoB.channels.some((c) => c.id === sec.id), 'B não recebe o canal privado na estrutura');

    await dono.post(`/api/channels/${sec.id}/typing`);
    await A.waitFor('typing', (d) => d.channelId === sec.id && d.userId === dono.me.id);

    const { message: m } = await dono.post(`/api/channels/${sec.id}/messages`, { content: `SEGREDO-1 para @${A.username} e @${B.username}` });
    const recebida = await A.waitFor('message_create', (d) => d.id === m.id);
    assert.match(recebida.content, /SEGREDO-1/);
    assert.deepEqual(recebida.mentions, [A.me.id], 'só quem vê o canal pode ser mencionado');
    assert.ok(recebida.content.includes(`<@${A.me.id}>`), 'menção de A virou menção de verdade');
    assert.ok(recebida.content.includes(`@${B.username}`) && !recebida.content.includes(`<@${B.me.id}>`), '"@B" fica só como texto');

    await dono.patch(`/api/messages/${m.id}`, { content: `SEGREDO-2 editado @${B.username}` });
    const editada = await A.waitFor('message_update', (d) => d.id === m.id && d.content.includes('SEGREDO-2'));
    assert.deepEqual(editada.mentions, []);

    await A.put(`/api/messages/${m.id}/reactions`, { emoji: '👍' });
    await dono.waitFor('reaction_add', (d) => d.messageId === m.id && d.userId === A.me.id);
    await A.del(`/api/messages/${m.id}/reactions`, { emoji: '👍' });
    await dono.waitFor('reaction_remove', (d) => d.messageId === m.id && d.userId === A.me.id);

    await dono.put(`/api/messages/${m.id}/pin`);
    await A.waitFor('message_update', (d) => d.id === m.id && d.pinned === true);
    await A.waitFor('message_create', (d) => d.channelId === sec.id && d.type === 1 && d.replyTo?.id === m.id);

    await dono.del(`/api/messages/${m.id}`);
    await A.waitFor('message_delete', (d) => d.id === m.id && d.channelId === sec.id);

    await controle(dono, geral, A, B);
    nadaDoCanal(B, sec.id, 'SEGREDO', nome);
    // e nada ficou guardado para B: nenhuma menção no banco, caixa de menções vazia
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM mentions WHERE user_id = ?', B.me.id)).c, 0);
    assert.deepEqual((await B.get('/api/mentions')).messages, []);
  });

  test('B não alcança o canal por nenhuma rota: histórico, envio, fixadas, reações, denúncia, "digitando", leitura, edição, exclusão, anexo, busca e carga inicial', async () => {
    const { dono, server, A, B } = await servidor(['A', 'B']);
    const sec = await criarCanal(dono, server, { name: 'cofre', type: 'text', permissionOverwrites: privado(A) });
    const up = (await dono.upload('attachment', PNG_1X1, 'planta.png')).data;
    const { message: m } = await dono.post(`/api/channels/${sec.id}/messages`, { content: 'SEGREDO-anexo', attachments: [up.id] });
    await dono.put(`/api/messages/${m.id}/pin`);

    const rotas = [
      ['GET', `/api/channels/${sec.id}/messages`],
      ['GET', `/api/channels/${sec.id}/messages?around=${m.id}`],
      ['POST', `/api/channels/${sec.id}/messages`, { content: 'oi' }],
      ['GET', `/api/channels/${sec.id}/pins`],
      ['POST', `/api/channels/${sec.id}/typing`, {}],
      ['POST', `/api/channels/${sec.id}/ack`, { messageId: m.id }],
      ['PUT', `/api/messages/${m.id}/reactions`, { emoji: '👍' }],
      ['GET', `/api/messages/${m.id}/reactions`],
      ['PATCH', `/api/messages/${m.id}`, { content: 'mudei' }],
      ['DELETE', `/api/messages/${m.id}`],
      ['PUT', `/api/messages/${m.id}/pin`],
      ['POST', `/api/messages/${m.id}/report`, { reason: 'teste de acesso' }],
      ['PATCH', `/api/channels/${sec.id}`, { name: 'invadido' }],
      ['DELETE', `/api/channels/${sec.id}`],
      ['GET', `/api/voice/${sec.id}`],
      ['GET', `/api/search?channelId=${sec.id}&q=SEGREDO`],
    ];
    for (const [method, url, body] of rotas) {
      const r = await B.api(method, url, body);
      assert.equal(r.status, 404, `${method} ${url} devolveu ${r.status} para quem não vê o canal`);
      assert.ok(!JSON.stringify(r.data).includes('SEGREDO'), `${method} ${url} devolveu conteúdo`);
    }
    // anexo do canal privado: B não abre nem tendo o link; A abre
    assert.equal((await B.raw('GET', '/files/' + up.id)).status, 404);
    assert.equal((await A.raw('GET', '/files/' + up.id)).status, 200);

    // busca do servidor: nem pelo texto, nem pelo nome do canal oculto ("em:"), nem pelo tipo de anexo
    for (const q of ['SEGREDO', 'em:cofre SEGREDO', 'em:#cofre anexo', 'tem:imagem']) {
      const r = await B.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent(q)}`);
      assert.deepEqual([r.total, r.messages.length], [0, 0], `busca "${q}" achou algo para B`);
    }
    // controle: A acha as mesmas mensagens
    assert.equal((await A.get(`/api/search?serverId=${server.id}&q=SEGREDO`)).total, 1);
    assert.equal((await A.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent('em:cofre SEGREDO')}`)).total, 1);
    assert.equal((await A.get(`/api/search?serverId=${server.id}&q=${encodeURIComponent('tem:imagem')}`)).total, 1);

    // carga inicial e visão do servidor: para B o canal não existe (nem última mensagem, nem não lidas)
    const boot = await B.get('/api/bootstrap');
    assert.ok(!boot.servers.find((s) => s.id === server.id).channels.some((c) => c.id === sec.id));
    assert.equal(boot.lastMessageIds[sec.id], undefined);
    assert.equal(boot.readStates[sec.id], undefined);
    assert.ok(!(await B.get(`/api/servers/${server.id}`)).server.channels.some((c) => c.id === sec.id));
    const bootA = await A.get('/api/bootstrap');
    assert.ok(bootA.lastMessageIds[sec.id] >= m.id, 'controle: A recebe o canal na carga inicial');
  });

  test('canal de voz privado: B não entra, não vê quem está na sala e não recebe os avisos dela; A entra normalmente', async () => {
    const { dono, server, A, B, geral } = await servidor(['A', 'B']);
    await Promise.all([dono.connect(), A.connect(), B.connect()]);
    const sala = await criarCanal(dono, server, { name: 'Reunião fechada', type: 'voice', permissionOverwrites: privado(A) });
    assert.equal((await B.api('POST', '/api/voice/join', { channelId: sala.id })).status, 404);

    const res = await A.post('/api/voice/join', { channelId: sala.id });
    assert.equal(res.myPerms, PADRAO_MEMBRO);
    await dono.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === A.me.id && d.state);
    await A.post('/api/voice/state', { muted: true });
    await dono.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === A.me.id && d.state?.muted === true);

    assert.equal((await B.api('GET', `/api/voice/${sala.id}`)).status, 404);
    assert.equal((await B.get('/api/bootstrap')).voiceStates[sala.id], undefined, 'B não sabe quem está na sala');
    assert.ok((await dono.get('/api/bootstrap')).voiceStates[sala.id].some((p) => p.userId === A.me.id), 'controle: o dono sabe');

    await A.post('/api/voice/leave');
    await dono.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === A.me.id && d.state === null);
    await controle(dono, geral, B);
    nadaDoCanal(B, sala.id, 'Reunião fechada');
  });

  test('aviso de "entrou no servidor" num canal de boas-vindas privado vai só para quem vê o canal', async () => {
    const { dono, server, code, B, geral } = await servidor(['B']);
    await dono.patch(`/api/channels/${geral.id}`, { permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }] });
    const publico = await criarCanal(dono, server, { name: 'publico', type: 'text' });
    await Promise.all([dono.connect(), B.connect()]);
    const novo = await newUser('novo');
    await novo.post(`/api/invites/${code}`);
    await dono.waitFor('message_create', (d) => d.channelId === geral.id && d.type === 2 && d.author?.id === novo.me.id);
    await controle(dono, publico, B);
    nadaDoCanal(B, geral.id);
  });

  test('banir apagando as mensagens recentes: o aviso de mensagem apagada num canal privado vai só para quem vê o canal', async () => {
    const { dono, server, A, B, X, geral } = await servidor(['A', 'B', 'X']);
    const sec = await criarCanal(dono, server, { name: 'restrito', type: 'text', permissionOverwrites: privado(A, X) });
    const { message: mx } = await X.post(`/api/channels/${sec.id}/messages`, { content: 'SEGREDO-do-x' });
    const { message: mpub } = await X.post(`/api/channels/${geral.id}/messages`, { content: 'pública do x' });
    await Promise.all([A.connect(), B.connect()]);
    await dono.post(`/api/servers/${server.id}/bans`, { userId: X.me.id, reason: 'teste', deleteHours: 1 });
    await A.waitFor('message_delete', (d) => d.id === mx.id && d.channelId === sec.id);
    await B.waitFor('message_delete', (d) => d.id === mpub.id && d.channelId === geral.id);
    await controle(dono, geral, B);
    nadaDoCanal(B, sec.id, 'SEGREDO');
  });
});

describe('quem perde o acesso com o app aberto (C)', () => {
  test('C perde o canal de texto e a sala de voz: recebe a estrutura sem o canal, sai da chamada e para de receber na hora; ao recuperar, volta a receber', async () => {
    const { dono, server, A, C, geral } = await servidor(['A', 'C']);
    await Promise.all([dono.connect(), A.connect(), C.connect()]);
    const sec = await criarCanal(dono, server, { name: 'equipe', type: 'text', permissionOverwrites: privado(A, C) });
    const sala = await criarCanal(dono, server, { name: 'Sala da equipe', type: 'voice', permissionOverwrites: privado(A, C) });
    const { message: m1 } = await dono.post(`/api/channels/${sec.id}/messages`, { content: `antes @${C.username}` });
    await C.waitFor('message_create', (d) => d.id === m1.id);
    const { message: m2 } = await dono.post(`/api/channels/${sec.id}/messages`, { content: 'vai ser apagada' });
    await C.post('/api/voice/join', { channelId: sala.id });
    await A.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === C.me.id && d.state);

    C.events.length = 0;
    await dono.patch(`/api/channels/${sec.id}`, { permissionOverwrites: privado(A) });
    const visao = await C.waitFor('server_update', (d) => d.id === server.id && !d.channels.some((c) => c.id === sec.id));
    assert.ok(visao.channels.some((c) => c.id === sala.id), 'a sala de voz ainda aparece (o acesso a ela ainda não mudou)');
    await dono.patch(`/api/channels/${sala.id}`, { permissionOverwrites: privado(A) });
    const kick = await C.waitFor('voice_kicked', (d) => d.channelId === sala.id);
    assert.equal(kick.reason, 'perms');
    await A.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === C.me.id && d.state === null);
    assert.ok(!(await dono.get(`/api/voice/${sala.id}`)).participants.some((p) => p.userId === C.me.id), 'C saiu da sala no servidor');
    assert.equal((await C.api('POST', '/api/voice/join', { channelId: sala.id })).status, 404);
    const depoisDoKick = C.events.length;

    // tudo o que acontece depois nos dois canais não chega mais ao C
    await dono.post(`/api/channels/${sec.id}/typing`);
    const { message: m3 } = await dono.post(`/api/channels/${sec.id}/messages`, { content: `SEGREDO-depois @${C.username}` });
    await A.waitFor('message_create', (d) => d.id === m3.id);
    await dono.patch(`/api/messages/${m3.id}`, { content: `SEGREDO-editada @${C.username}` });
    await A.put(`/api/messages/${m1.id}/reactions`, { emoji: '👍' });
    await dono.del(`/api/messages/${m2.id}`);
    await A.waitFor('message_delete', (d) => d.id === m2.id);
    await A.post('/api/voice/join', { channelId: sala.id });
    await dono.waitFor('voice_state', (d) => d.channelId === sala.id && d.userId === A.me.id && d.state);
    await controle(dono, geral, C);
    nadaDoCanal(C, sec.id, 'SEGREDO');
    assert.deepEqual(C.events.slice(depoisDoKick).filter((e) => e.d?.channelId === sala.id).map((e) => e.t), [], 'avisos da sala depois de sair');

    // nada do canal por outras rotas: histórico, menções (a antiga e a nova) e contadores da carga inicial
    assert.equal((await C.api('GET', `/api/channels/${sec.id}/messages`)).status, 404);
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM mentions WHERE message_id = ? AND user_id = ?', m3.id, C.me.id)).c, 0);
    assert.deepEqual((await C.get('/api/mentions')).messages.filter((x) => x.channelId === sec.id), []);
    const boot = await C.get('/api/bootstrap');
    assert.equal(boot.readStates[sec.id], undefined, 'a menção antiga (não lida) não aparece como contador de um canal oculto');
    assert.equal(boot.lastMessageIds[sec.id], undefined);

    // o dono devolve o acesso: C volta a ver e a receber, sem recarregar
    await dono.patch(`/api/channels/${sec.id}`, { permissionOverwrites: privado(A, C) });
    await C.waitFor('server_update', (d) => d.channels.some((c) => c.id === sec.id));
    const { message: m4 } = await dono.post(`/api/channels/${sec.id}/messages`, { content: 'de volta' });
    await C.waitFor('message_create', (d) => d.id === m4.id);
  });

  test('cargo muda com o app aberto: ao virar moderador passa a ver o canal da moderação; ao voltar a membro deixa de ver, de receber e sai da sala', async () => {
    const { dono, server, D, geral } = await servidor(['D']);
    await Promise.all([dono.connect(), D.connect()]);
    const soMods = [{ targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }];
    const mods = await criarCanal(dono, server, { name: 'moderacao', type: 'text', permissionOverwrites: soMods });
    const salaMods = await criarCanal(dono, server, { name: 'Sala mods', type: 'voice', permissionOverwrites: soMods });
    assert.equal((await D.api('GET', `/api/channels/${mods.id}/messages`)).status, 404);

    D.events.length = 0;
    await dono.patch(`/api/servers/${server.id}/members/${D.me.id}`, { role: 'mod' });
    await D.waitFor('server_update', (d) => d.channels.some((c) => c.id === mods.id));
    const { message: m1 } = await dono.post(`/api/channels/${mods.id}/messages`, { content: 'só moderação' });
    await D.waitFor('message_create', (d) => d.id === m1.id);
    await D.post('/api/voice/join', { channelId: salaMods.id });

    D.events.length = 0;
    await dono.patch(`/api/servers/${server.id}/members/${D.me.id}`, { role: 'member' });
    await D.waitFor('server_update', (d) => d.id === server.id && !d.channels.some((c) => c.id === mods.id));
    assert.equal((await D.waitFor('voice_kicked', (d) => d.channelId === salaMods.id)).reason, 'perms');
    await dono.post(`/api/channels/${mods.id}/messages`, { content: 'SEGREDO-mods' });
    await controle(dono, geral, D);
    nadaDoCanal(D, mods.id, 'SEGREDO');
    assert.equal((await D.api('GET', `/api/channels/${mods.id}/messages`)).status, 404);
  });

  test('expulso e readmitido: as liberações de canal feitas para a pessoa caem; os bloqueios continuam', async () => {
    const { dono, server, code, E, geral } = await servidor(['E']);
    const vip = await criarCanal(dono, server, { name: 'vip', type: 'text', permissionOverwrites: privado(E) });
    await dono.patch(`/api/channels/${geral.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(E.me.id), allow: 0, deny: SEND }] });
    assert.equal((await E.api('GET', `/api/channels/${vip.id}/messages`)).status, 200);
    assert.equal((await E.api('POST', `/api/channels/${geral.id}/messages`, { content: 'x' })).status, 403);

    await dono.del(`/api/servers/${server.id}/members/${E.me.id}`);
    const sobras = await app.db.all("SELECT channel_id, allow_bits, deny_bits FROM channel_permission_overwrites WHERE target_type = 'user' AND target_id = ?", String(E.me.id));
    assert.deepEqual(sobras.map((r) => [r.channel_id, r.allow_bits, r.deny_bits]), [[geral.id, 0, SEND]]);

    await E.post(`/api/invites/${code}`);
    assert.equal((await E.api('GET', `/api/channels/${vip.id}/messages`)).status, 404, 'não recupera sozinho o acesso ao canal privado');
    assert.equal((await E.api('POST', `/api/channels/${geral.id}/messages`, { content: 'x' })).status, 403, 'o bloqueio continua');
  });
});

describe('permissões dentro da chamada (falar, câmera, tela)', () => {
  test('sem "falar" entra mudo e não se desmuta; ao perder falar/câmera/tela durante a chamada, o servidor corrige o estado da sala na hora', async () => {
    const { dono, server, B } = await servidor(['B']);
    await Promise.all([dono.connect(), B.connect()]);
    const palco = await criarCanal(dono, server, { name: 'Palco', type: 'voice', permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: SPEAK }] });
    const res = await B.post('/api/voice/join', { channelId: palco.id, muted: false });
    assert.equal(res.myPerms & SPEAK, 0);
    assert.equal(res.participants.find((p) => p.userId === B.me.id).muted, true, 'pediu para entrar falando, mas entra mudo');
    assert.equal((await B.api('POST', '/api/voice/state', { muted: false })).status, 403);

    // o dono libera: B fala, liga a câmera e compartilha a tela
    await dono.patch(`/api/channels/${palco.id}`, { permissionOverwrites: [] });
    await B.post('/api/voice/state', { muted: false });
    await B.post('/api/voice/state', { video: true, camStream: 'cam-1' });
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-1' });
    await dono.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.screen === true && d.state.video === true && d.state.muted === false);

    // e tira de novo, com a chamada em andamento
    dono.events.length = 0;
    await dono.patch(`/api/channels/${palco.id}`, { permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: SPEAK | VIDEO | STREAM }] });
    await dono.waitFor('voice_state', (d) => d.userId === B.me.id && d.state && d.state.muted === true && d.state.video === false && d.state.screen === false);
    const naSala = (await dono.get(`/api/voice/${palco.id}`)).participants.find((p) => p.userId === B.me.id);
    assert.ok(naSala, 'B continua na sala (ainda pode ouvir)');
    assert.deepEqual([naSala.muted, naSala.video, naSala.screen, naSala.camStream, naSala.screenStream], [true, false, false, null, null]);
    for (const patch of [{ muted: false }, { video: true }, { screen: true }]) {
      assert.equal((await B.api('POST', '/api/voice/state', patch)).status, 403, JSON.stringify(patch));
    }
  });
});

describe('limite de pessoas nas chamadas (malha WebRTC, teto = MAX_VOICE_PER_ROOM = 3 neste teste)', () => {
  test('o limite do canal não passa do teto das chamadas; o app recebe o teto; canal antigo acima do teto é ajustado ao ser editado', async () => {
    const { dono, server } = await servidor([]);
    assert.equal((await dono.get('/api/bootstrap')).limits.maxVoicePerRoom, 3);
    const grande = await dono.api('POST', `/api/servers/${server.id}/channels`, { name: 'Grande', type: 'voice', userLimit: 4 });
    assert.equal(grande.status, 400);
    assert.match(grande.data.error, /no máximo 3/);
    const sala = await criarCanal(dono, server, { name: 'Cabe', type: 'voice', userLimit: 3 });
    assert.equal(sala.userLimit, 3);
    for (const userLimit of [5, -1, 2.5]) assert.equal((await dono.api('PATCH', `/api/channels/${sala.id}`, { userLimit })).status, 400, `userLimit ${userLimit}`);
    await dono.patch(`/api/channels/${sala.id}`, { userLimit: 0 });
    assert.equal((await app.db.get('SELECT user_limit FROM channels WHERE id = ?', sala.id)).user_limit, 0);
    // canal gravado por uma versão antiga com limite acima do teto: editar qualquer coisa já o deixa no teto
    await app.db.run('UPDATE channels SET user_limit = 10 WHERE id = ?', sala.id);
    await dono.patch(`/api/channels/${sala.id}`, { name: 'Renomeada' });
    assert.equal((await app.db.get('SELECT user_limit FROM channels WHERE id = ?', sala.id)).user_limit, 3);
  });

  test('"ignorar limite" passa só do limite escolhido para o canal, nunca do teto técnico da chamada', async () => {
    const { dono, server, M1, M2, VIP, VIP2 } = await servidor(['M1', 'M2', 'VIP', 'VIP2']);
    await Promise.all([dono, M1, M2, VIP, VIP2].map((c) => c.connect()));
    const libera = (c) => ({ targetType: 'user', targetId: String(c.me.id), allow: BYPASS, deny: 0 });
    const sala = await criarCanal(dono, server, { name: 'Pequena', type: 'voice', userLimit: 1, permissionOverwrites: [libera(VIP), libera(VIP2)] });

    await M1.post('/api/voice/join', { channelId: sala.id });
    const cheia = await M2.api('POST', '/api/voice/join', { channelId: sala.id });
    assert.equal(cheia.status, 409);
    assert.match(cheia.data.error, /limite de pessoas do canal/);
    await VIP.post('/api/voice/join', { channelId: sala.id }); // ignora o limite do canal (1): entra, 2 na sala
    await dono.post('/api/voice/join', { channelId: sala.id }); // o dono tem todas as permissões: entra, 3 na sala
    const teto = await VIP2.api('POST', '/api/voice/join', { channelId: sala.id });
    assert.equal(teto.status, 409, 'nem quem ignora o limite passa do teto da chamada');
    assert.match(teto.data.error, /no máximo 3 pessoas/);
    assert.equal((await dono.get(`/api/voice/${sala.id}`)).participants.length, 3);
  });
});

describe('cancelamento de ruído do canal (0 e false)', () => {
  test('desligado (false ou 0) fica desligado e sai como booleano em todas as rotas; ligado (true ou 1) idem; valor inválido é recusado', async () => {
    const { dono, server, B } = await servidor(['B']);
    await B.connect();
    const doCanal = async (cli, id) => (await cli.get(`/api/servers/${server.id}`)).server.channels.find((c) => c.id === id);

    const sala = await criarCanal(dono, server, { name: 'Sem filtro', type: 'voice', noiseCancellation: false });
    assert.equal(sala.noiseCancellation, false);
    assert.equal((await doCanal(B, sala.id)).noiseCancellation, false, 'estrutura do servidor: false, não 0');
    assert.equal((await B.get('/api/bootstrap')).servers.find((s) => s.id === server.id).channels.find((c) => c.id === sala.id).noiseCancellation, false);
    const join = await B.post('/api/voice/join', { channelId: sala.id });
    assert.equal(join.audio.noiseCancellation, false, 'ao entrar na chamada');
    await B.post('/api/voice/leave');

    await dono.patch(`/api/channels/${sala.id}`, { noiseCancellation: 1 });
    assert.equal((await doCanal(B, sala.id)).noiseCancellation, true);
    await dono.patch(`/api/channels/${sala.id}`, { noiseCancellation: 0 });
    assert.equal((await doCanal(B, sala.id)).noiseCancellation, false);
    await dono.patch(`/api/channels/${sala.id}`, { noiseCancellation: true });
    assert.equal((await doCanal(B, sala.id)).noiseCancellation, true);
    for (const valor of ['sim', 2, 'true']) {
      assert.equal((await dono.api('PATCH', `/api/channels/${sala.id}`, { noiseCancellation: valor })).status, 400, `valor ${JSON.stringify(valor)}`);
    }
    assert.equal((await criarCanal(dono, server, { name: 'Padrão', type: 'voice' })).noiseCancellation, true, 'sem dizer nada: ligado');
  });
});

describe('regras de permissão gravadas de uma vez', () => {
  test('lista com um item inválido é recusada inteira: o canal privado continua privado e o nome não muda', async () => {
    const { dono, server, A, B } = await servidor(['A', 'B']);
    const sec = await criarCanal(dono, server, { name: 'privado', type: 'text', permissionOverwrites: privado(A) });
    const antes = await linhasDeRegra(sec.id);
    // antes: as regras antigas eram apagadas e as novas gravadas uma a uma; o item inválido parava no meio e o
    // canal ficava sem o bloqueio de "membro" (público)
    const r = await dono.api('PATCH', `/api/channels/${sec.id}`, {
      name: 'novo-nome',
      permissionOverwrites: [{ targetType: 'role', targetId: 'mod', allow: 0, deny: VIEW }, { targetType: 'user', targetId: 'abc', allow: VIEW, deny: 0 }],
    });
    assert.equal(r.status, 400);
    assert.deepEqual(await linhasDeRegra(sec.id), antes);
    assert.equal((await app.db.get('SELECT name FROM channels WHERE id = ?', sec.id)).name, 'privado');
    assert.equal((await B.api('GET', `/api/channels/${sec.id}/messages`)).status, 404, 'continua privado');
    const ruins = [
      [{ targetType: 'role', targetId: 'owner', allow: 0, deny: VIEW }],
      [{ targetType: 'user', targetId: String(B.me.id), allow: VIEW, deny: VIEW }],
      [{ targetType: 'role', targetId: 'member', allow: 0, deny: 256 }],
      [{ targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }, { targetType: 'role', targetId: 'member', allow: 0, deny: SEND }],
      [{ targetType: 'user', targetId: String(A.me.id), allow: VIEW }, { targetType: 'user', targetId: '0' + A.me.id, allow: VIEW }],
      'não é uma lista',
    ];
    for (const lista of ruins) {
      assert.equal((await dono.api('PATCH', `/api/channels/${sec.id}`, { permissionOverwrites: lista })).status, 400, JSON.stringify(lista));
    }
    assert.deepEqual(await linhasDeRegra(sec.id), antes);
  });

  test('criar canal com regras inválidas não cria nada (antes o canal nascia público); liberar para quem não é membro é recusado, bloquear é aceito', async () => {
    const { dono, server } = await servidor([]);
    const fora = await newUser('fora');
    const contar = async () => (await app.db.get('SELECT COUNT(*) AS c FROM channels WHERE server_id = ?', server.id)).c;
    const n = await contar();
    const r = await dono.api('POST', `/api/servers/${server.id}/channels`, {
      name: 'quase', type: 'text',
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }, { targetType: 'user', targetId: String(fora.me.id), allow: VIEW, deny: 0 }],
    });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /não pertence/);
    assert.equal(await contar(), n, 'nenhum canal criado');
    const ok = await criarCanal(dono, server, { name: 'bloqueio', type: 'text', permissionOverwrites: [{ targetType: 'user', targetId: String(fora.me.id), allow: 0, deny: VIEW }] });
    assert.deepEqual(ok.permissionOverwrites.map((o) => [o.targetType, o.targetId, o.allow, o.deny]), [['user', String(fora.me.id), 0, VIEW]]);
    assert.equal(await contar(), n + 1);
  });
});

describe('estrutura do servidor e gestão de canais', () => {
  test('moderador que não vê um canal privado reordena os que vê; o oculto continua no lugar e na categoria e não pode ser citado', async () => {
    const { dono, server, Mod } = await servidor(['Mod']);
    await dono.patch(`/api/servers/${server.id}/members/${Mod.me.id}`, { role: 'mod' });
    const { category } = await dono.post(`/api/servers/${server.id}/categories`, { name: 'Diretoria' });
    const oculto = await criarCanal(dono, server, {
      name: 'diretoria', type: 'text', categoryId: category.id,
      permissionOverwrites: [{ targetType: 'role', targetId: 'mod', allow: 0, deny: VIEW }, { targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }],
    });
    const visao = (await Mod.get(`/api/servers/${server.id}`)).server;
    assert.ok(!visao.channels.some((c) => c.id === oculto.id));
    const cats = visao.categories.map((c) => c.id);
    const nova = [...visao.channels].reverse().map((c) => ({ id: c.id, categoryId: c.categoryId }));
    await Mod.put(`/api/servers/${server.id}/layout`, { categories: cats, channels: nova });
    const depois = (await dono.get(`/api/servers/${server.id}`)).server.channels;
    assert.deepEqual(depois.filter((c) => c.id !== oculto.id).map((c) => c.id), nova.map((c) => c.id), 'a nova ordem valeu');
    assert.equal(depois.find((c) => c.id === oculto.id).categoryId, category.id, 'o oculto continua na categoria');
    assert.equal(depois.at(-1).id, oculto.id, 'e no mesmo lugar');
    assert.equal((await Mod.api('PUT', `/api/servers/${server.id}/layout`, { categories: cats, channels: [...nova, { id: oculto.id, categoryId: null }] })).status, 400);
    assert.equal((await Mod.api('PUT', `/api/servers/${server.id}/layout`, { categories: cats, channels: nova.slice(1) })).status, 400);
  });

  test('"gerenciar este canal" dado a um membro: edita só aquele canal e recebe só as regras dele', async () => {
    const { dono, server, G, H, geral, voz } = await servidor(['G', 'H']);
    await dono.patch(`/api/channels/${geral.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(G.me.id), allow: MANAGE, deny: 0 }] });
    // a sala de voz tem uma regra (H não pode falar): quem não gerencia a sala não fica sabendo quem foi bloqueado
    await dono.patch(`/api/channels/${voz.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(H.me.id), allow: 0, deny: SPEAK }] });
    const visao = (await G.get(`/api/servers/${server.id}`)).server;
    const g = visao.channels.find((c) => c.id === geral.id);
    assert.equal(g.myPerms & MANAGE, MANAGE);
    assert.equal(g.permissionOverwrites.length, 1, 'vê as regras do canal que gerencia');
    assert.deepEqual(visao.channels.find((c) => c.id === voz.id).permissionOverwrites, [], 'mas não as dos outros');
    assert.equal((await dono.get(`/api/servers/${server.id}`)).server.channels.find((c) => c.id === voz.id).permissionOverwrites.length, 1, 'controle: o dono vê a regra');
    await G.patch(`/api/channels/${geral.id}`, { name: 'renomeado-pelo-g', topic: 'novo tópico' });
    assert.equal((await app.db.get('SELECT name FROM channels WHERE id = ?', geral.id)).name, 'renomeado-pelo-g');
    assert.equal((await G.api('PATCH', `/api/channels/${voz.id}`, { name: 'x' })).status, 403);
    assert.equal((await G.api('POST', `/api/servers/${server.id}/channels`, { name: 'novo', type: 'text' })).status, 403);
  });

  test('selo "privado" (cadeado do app): só leitura, vem para quem vê o canal, não revela quem foi liberado e acompanha a mudança das regras', async () => {
    const { dono, server, A, B, geral } = await servidor(['A', 'B']);
    const sala = await criarCanal(dono, server, { name: 'sala-fechada', type: 'text', permissionOverwrites: privado(A) });
    const deA = (await A.get(`/api/servers/${server.id}`)).server.channels;
    assert.equal(deA.find((c) => c.id === sala.id).private, true, 'A (liberado) vê o canal marcado como privado');
    assert.deepEqual(deA.find((c) => c.id === sala.id).permissionOverwrites, [], 'mas não recebe a lista de quem foi liberado');
    assert.equal(deA.find((c) => c.id === geral.id).private, false, 'canal aberto não é privado');
    assert.equal((await dono.get(`/api/servers/${server.id}`)).server.channels.find((c) => c.id === sala.id).private, true, 'o dono também vê o selo');
    assert.ok(!(await B.get(`/api/servers/${server.id}`)).server.channels.some((c) => c.id === sala.id), 'B (sem acesso) continua sem o canal');
    // o selo não muda permissão nenhuma: mandar "private" na edição é ignorado (só as regras valem)
    await dono.patch(`/api/channels/${geral.id}`, { private: true, name: 'geral' });
    assert.equal((await B.get(`/api/servers/${server.id}`)).server.channels.find((c) => c.id === geral.id).private, false);
    assert.ok((await B.get(`/api/channels/${geral.id}/messages`)).messages, 'B continua lendo o canal aberto');
    // abrir o canal (tirar a regra) tira o selo
    await dono.patch(`/api/channels/${sala.id}`, { permissionOverwrites: [] });
    const deB = (await B.get(`/api/servers/${server.id}`)).server.channels;
    assert.equal(deB.find((c) => c.id === sala.id)?.private, false, 'aberto: B passa a ver, sem selo');
  });
});

describe('relatos de erro do app (diagnóstico)', () => {
  test('limpeza do texto: tira e-mail, token, endereço completo, números longos e o que estava entre aspas', async () => {
    const { scrub, scrubStack } = await import('../server/routes/diagnostics.js');
    const msg = scrub('Falha "minha senha é 123" de ana@exemplo.com em https://papo.test/app/55/77?token=abc com eyJhbGciOiJIUzI1NiJ9abcdefghijklmnop id 1234567');
    for (const vazou of ['senha', 'ana@exemplo.com', 'token=abc', 'eyJhbGci', '1234567', 'papo.test']) assert.ok(!msg.includes(vazou), `"${vazou}" em: ${msg}`);
    assert.match(msg, /\[email\]/);
    assert.match(msg, /\/app\/:id\/:id/);
    assert.equal(scrub('Cannot read properties of undefined (reading "length")'), 'Cannot read properties of undefined (reading "length")', 'nomes curtos entre aspas ficam');
    assert.equal(scrubStack('TypeError: x\n    at renderX (https://papo.test/js/chat.js:12:5)\n    at https://papo.test/js/main.js:3:1\n    at <anonymous>'),
      'at renderX (/js/chat.js:12:5) | at /js/main.js:3:1');
    assert.equal(scrubStack('Error: y\n    at carregar (https://papo.test/js/app.js?v=20261223:7:9)'), 'at carregar (/js/app.js:7:9)', 'parâmetros do endereço do arquivo saem, a linha fica');
  });

  test('rota de relatos: exige login, registra só o diagnóstico limpo e tem limite de envios e de tamanho', async () => {
    assert.equal((await new Client(app.base).api('POST', '/api/client-errors', { message: 'x' })).status, 401);
    const c = await newUser('err');
    const linhas = [];
    const original = console.warn;
    console.warn = (...a) => { linhas.push(a.join(' ')); };
    try {
      const r = await c.api('POST', '/api/client-errors', {
        kind: 'error', name: 'TypeError',
        message: 'Falha "minha senha é 123456" de ana@exemplo.com',
        source: 'https://papo.test/js/chat.js', page: '/app/987654',
        stack: 'TypeError: x\n    at renderX (https://papo.test/js/chat.js:12:5)',
      });
      assert.equal(r.status, 200);
      const log = linhas.find((l) => l.startsWith('[erro no app]'));
      assert.ok(log, 'registrou o diagnóstico');
      for (const vazou of ['senha', '123456', 'ana@exemplo.com', '987654']) assert.ok(!log.includes(vazou), `"${vazou}" no registro: ${log}`);
      assert.match(log, /nome=TypeError/);
      assert.match(log, /renderX \(\/js\/chat\.js:12:5\)/);
      for (let i = 0; i < 19; i++) assert.equal((await c.api('POST', '/api/client-errors', { message: 'erro ' + i })).status, 200);
      assert.equal((await c.api('POST', '/api/client-errors', { message: 'demais' })).status, 429, 'limite de relatos por pessoa');
      const c2 = await newUser('err2');
      assert.equal((await c2.api('POST', '/api/client-errors', { message: 'x'.repeat(9000) })).status, 413);
    } finally {
      console.warn = original;
    }
  });
});
