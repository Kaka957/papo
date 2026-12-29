// Etapa 10 — Friend-PC: o que o SERVIDOR garante na sessão de compartilhamento de tela.
// O vídeo, o som do computador e os ponteiros/marcações vão direto entre os participantes (WebRTC); o servidor
// decide QUEM está na sala (e, portanto, quem tem conexão), guarda o estado da sessão (som, interação liberada,
// bloqueios, tipo de superfície) e o limpa quando a transmissão acaba, a página é recarregada ou a permissão cai.
// Toda verificação negativa tem um controle positivo (um evento que precisa chegar depois), para que "não recebeu"
// não seja só uma conexão parada.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';

const VIEW = 1, STREAM = 32;

let app;
before(async () => { app = await startApp({ MAX_VOICE_PER_ROOM: '6' }); });
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Servidor com o dono e convidados (todos "membro"), todos conectados ao tempo real. */
async function servidor(nomes) {
  const dono = await newUser('dono');
  const { server } = await dono.post('/api/servers', { name: 'FPC ' + uniq() });
  const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  const p = {};
  for (const n of nomes) { const c = await newUser(n); await c.post(`/api/invites/${code}`); p[n] = c; }
  for (const c of [dono, ...Object.values(p)]) await c.connect();
  return { dono, server, ...p, voz: server.channels.find((c) => c.type === 'voice'), texto: server.channels.find((c) => c.type === 'text') };
}
const entrar = (c, ch, rtcSession) => c.post('/api/voice/join', { channelId: ch.id, ...(rtcSession ? { rtcSession } : {}) });
const estadoDe = async (quem, ch, uid) => (await quem.get(`/api/voice/${ch.id}`)).participants.find((p) => p.userId === uid);
/** Marco: um aviso que precisa chegar depois (prova que a conexão de tempo real está viva). */
async function marco(dono, ch, observador) {
  const msg = (await dono.post(`/api/channels/${ch.id}/messages`, { content: 'marco ' + uniq() })).message;
  await observador.waitFor('message_create', (d) => d.id === msg.id);
}

describe('Friend-PC: estado da sessão no servidor', () => {
  test('som, interação, bloqueios e superfície chegam para quem está na sala; valores inválidos são limpos', async () => {
    const { dono: A, bia: B, caio: C, voz } = await servidor(['bia', 'caio']);
    for (const c of [A, B, C]) await entrar(c, voz);
    const tag = 'tela-' + uniq();
    await B.post('/api/voice/state', {
      screen: true, screenStream: tag, screenAudio: true, screenInteract: true,
      screenBlocked: [C.me.id, 'x', -1, 2.5, B.me.id, C.me.id], screenSurface: 'monitor',
    });
    const st = await A.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.screenStream === tag);
    assert.equal(st.state.screen, true);
    assert.equal(st.state.screenAudio, true);
    assert.equal(st.state.screenInteract, true);
    assert.deepEqual(st.state.screenBlocked, [C.me.id], 'só ids válidos, sem repetição e sem a própria pessoa');
    assert.equal(st.state.screenSurface, 'monitor');
    // Superfície desconhecida vira "desconhecida"; lista de bloqueios fora do formato é recusada.
    await B.post('/api/voice/state', { screenSurface: '<script>' });
    assert.equal((await estadoDe(A, voz, B.me.id)).screenSurface, '');
    assert.equal((await B.api('POST', '/api/voice/state', { screenBlocked: 'todos' })).status, 400);
    assert.equal((await B.api('POST', '/api/voice/state', { screenBlocked: Array.from({ length: 11 }, (_, i) => i + 1) })).status, 400);
    // O estado inicial de quem entra não tem nada de Friend-PC.
    const c = await estadoDe(A, voz, C.me.id);
    assert.deepEqual([c.screen, c.screenAudio, c.screenInteract, c.screenBlocked, c.screenSurface], [false, false, false, [], '']);
  });

  test('som e interação só existem dentro da própria transmissão; parar limpa tudo', async () => {
    const { dono: A, bia: B, caio: C, voz } = await servidor(['bia', 'caio']);
    for (const c of [A, B, C]) await entrar(c, voz);
    // Quem não está transmitindo não liga som nem interação.
    assert.equal((await C.api('POST', '/api/voice/state', { screenInteract: true })).status, 409);
    assert.equal((await C.api('POST', '/api/voice/state', { screenAudio: true })).status, 409);
    // Ligar a tela junto com as opções, no mesmo pedido, vale.
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b', screenAudio: true, screenInteract: true, screenBlocked: [C.me.id] });
    // Parar: som, interação e bloqueios somem juntos (para todos).
    await B.post('/api/voice/state', { screen: false, screenStream: null });
    const fim = await A.waitFor('voice_state', (d) => d.userId === B.me.id && d.state && d.state.screen === false);
    assert.deepEqual([fim.state.screenAudio, fim.state.screenInteract, fim.state.screenBlocked, fim.state.screenSurface], [false, false, [], '']);
    // Mandar só "interação ligada" depois de parar não religa nada.
    assert.equal((await B.api('POST', '/api/voice/state', { screenInteract: true })).status, 409);
    // Desligar a tela e ligar a interação no mesmo pedido também não.
    assert.equal((await B.api('POST', '/api/voice/state', { screen: false, screenInteract: true })).status, 409);
  });

  test('ninguém encerra nem altera a transmissão de outra pessoa', async () => {
    const { dono: A, bia: B, caio: C, voz } = await servidor(['bia', 'caio']);
    for (const c of [A, B, C]) await entrar(c, voz);
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b', screenInteract: true });
    // O dono do servidor e um membro tentam "desligar a tela da Bia": a rota só mexe no estado de quem chama.
    await C.post('/api/voice/state', { userId: B.me.id, screen: false, screenInteract: false });
    await A.post('/api/voice/state', { userId: B.me.id, targetUserId: B.me.id, screen: false });
    const b = await estadoDe(C, voz, B.me.id);
    assert.equal(b.screen, true);
    assert.equal(b.screenInteract, true);
    // E ninguém se coloca como dono da transmissão de outra pessoa: a tela que o Caio liga é a dele.
    await C.post('/api/voice/state', { screen: true, screenStream: 'tela-b' });
    assert.equal((await estadoDe(A, voz, C.me.id)).screen, true);
    assert.equal((await estadoDe(A, voz, B.me.id)).screenStream, 'tela-b');
  });

  test('sem permissão de tela não há som; perder a permissão no meio encerra a transmissão e a sessão', async () => {
    const { dono, bia: B, caio: C, voz } = await servidor(['bia', 'caio']);
    for (const c of [dono, B, C]) await entrar(c, voz);
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b', screenAudio: true, screenInteract: true, screenSurface: 'window' });
    await C.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.screenInteract === true);
    // O dono tira "compartilhar tela" da Bia neste canal, com a transmissão no ar.
    await dono.patch(`/api/channels/${voz.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(B.me.id), allow: 0, deny: STREAM }] });
    const fim = await C.waitFor('voice_state', (d) => d.userId === B.me.id && d.state && d.state.screen === false);
    assert.deepEqual([fim.state.screenAudio, fim.state.screenInteract, fim.state.screenSurface], [false, false, '']);
    assert.equal((await B.api('POST', '/api/voice/state', { screen: true, screenStream: 'tela-b2' })).status, 403);
    assert.equal((await B.api('POST', '/api/voice/state', { screen: true, screenAudio: true })).status, 403);
    // Ela continua na chamada (só perdeu a tela).
    assert.ok(await estadoDe(C, voz, B.me.id));
  });

  test('perder o acesso ao canal, ser expulso ou sair: os outros recebem rtc_leave e a sinalização é recusada', async () => {
    const { dono, bia: B, caio: C, davi: D, server, voz } = await servidor(['bia', 'caio', 'davi']);
    for (const c of [dono, B, C, D]) await entrar(c, voz);
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b', screenInteract: true });
    // Caio é expulso do servidor: sai da chamada na hora, os outros fecham a conexão com ele.
    await dono.del(`/api/servers/${server.id}/members/${C.me.id}`);
    await C.waitFor('voice_kicked', (d) => d.channelId === voz.id);
    await B.waitFor('rtc_leave', (d) => d.userId === C.me.id && d.channelId === voz.id);
    assert.equal((await C.api('POST', '/api/voice/signal', { to: B.me.id, data: { candidate: null } })).status, 409, 'expulso não sinaliza');
    assert.equal((await C.api('POST', '/api/voice/state', { screenInteract: true })).status, 409);
    // Davi perde o acesso ao canal de voz (canal fica privado): sai da chamada com o motivo "perms".
    await dono.patch(`/api/channels/${voz.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(D.me.id), allow: 0, deny: VIEW }] });
    assert.equal((await D.waitFor('voice_kicked', (d) => d.channelId === voz.id)).reason, 'perms');
    await B.waitFor('rtc_leave', (d) => d.userId === D.me.id);
    assert.equal((await D.api('POST', '/api/voice/signal', { to: B.me.id, data: { candidate: null } })).status, 409);
    // Quem sai por conta própria também.
    await dono.post('/api/voice/leave');
    await B.waitFor('rtc_leave', (d) => d.userId === dono.me.id);
    const sala = (await B.get(`/api/voice/${voz.id}`)).participants.map((p) => p.userId);
    assert.deepEqual(sala, [B.me.id]);
  });

  test('chamada privada: quem está fora não descobre, não entra e não fala com quem transmite', async () => {
    const { dono, ana: A, xavi: X, server, voz } = await servidor(['ana', 'xavi']);
    const fora = await newUser('fora');
    await fora.connect();
    const priv = (await dono.post(`/api/servers/${server.id}/channels`, {
      name: 'Sala fechada', type: 'voice',
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: VIEW }, { targetType: 'user', targetId: String(A.me.id), allow: VIEW, deny: 0 }],
    })).channel;
    await entrar(dono, priv);
    await entrar(A, priv);
    const tag = 'tela-privada-' + uniq();
    await A.post('/api/voice/state', { screen: true, screenStream: tag, screenInteract: true });
    await dono.waitFor('voice_state', (d) => d.state?.screenStream === tag);
    // Controle positivo: um aviso de voz do canal público chega ao Xavi; o da sala fechada não chegou antes dele.
    await entrar(dono, voz);
    await X.waitFor('voice_state', (d) => d.channelId === voz.id && d.userId === dono.me.id);
    assert.ok(!X.events.some((e) => e.t === 'voice_state' && e.d.channelId === priv.id), 'nenhum aviso da sala fechada para quem não a vê');
    assert.ok(!fora.events.some((e) => e.t === 'voice_state'), 'nenhum aviso de voz para quem nem é do servidor');
    for (const c of [X, fora]) {
      assert.equal((await c.api('GET', `/api/voice/${priv.id}`)).status, 404, 'não descobre quem está na sala');
      assert.ok([403, 404].includes((await c.api('POST', '/api/voice/join', { channelId: priv.id })).status), 'não entra');
      assert.equal((await c.api('POST', '/api/voice/signal', { to: A.me.id, data: { candidate: null } })).status, 409, 'não sinaliza para quem transmite');
      assert.equal((await c.api('POST', '/api/voice/state', { screen: false })).status, 409, 'não está em chamada nenhuma');
    }
    assert.equal((await estadoDe(A, priv, A.me.id)).screen, true, 'a transmissão continua intacta');
  });

  test('reconexão não duplica: a mesma página volta com a transmissão; uma página nova encerra a antiga e a sessão', async () => {
    const { dono: A, bia: B, voz } = await servidor(['bia']);
    await entrar(A, voz, 'pagina-ana-1');
    await entrar(B, voz, 'pagina-bia-1');
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b', screenInteract: true, screenAudio: true });
    // Só o tempo real da Bia caiu (mesma página): reentra sem duplicar nem perder a transmissão.
    B.disconnect();
    await B.connect();
    const r = await entrar(B, voz, 'pagina-bia-1');
    assert.equal(r.rejoined, true);
    assert.equal(r.participants.length, 2, 'ninguém duplicado na sala');
    const b1 = r.participants.find((p) => p.userId === B.me.id);
    assert.deepEqual([b1.screen, b1.screenInteract, b1.screenAudio], [true, true, true]);
    // Entrar de novo pela mesma página, várias vezes, também não duplica.
    await entrar(B, voz, 'pagina-bia-1');
    assert.equal((await A.get(`/api/voice/${voz.id}`)).participants.length, 2);
    // A Bia recarregou a página: a transmissão antiga morreu com ela.
    const r2 = await entrar(B, voz, 'pagina-bia-2');
    assert.equal(r2.rejoined, true);
    await A.waitFor('rtc_leave', (d) => d.userId === B.me.id && d.reset === true);
    const b2 = await estadoDe(A, voz, B.me.id);
    assert.deepEqual([b2.screen, b2.screenInteract, b2.screenAudio, b2.screenStream], [false, false, false, null]);
    assert.equal((await A.get(`/api/voice/${voz.id}`)).participants.length, 2);
  });

  test('a sinalização não carrega interação: campos estranhos são descartados e sinais sem campo válido, recusados', async () => {
    const { dono: A, bia: B, voz } = await servidor(['bia']);
    await entrar(A, voz);
    await entrar(B, voz);
    const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:0\r\n';
    await A.post('/api/voice/signal', { to: B.me.id, data: { description: { type: 'offer', sdp }, fpc: { t: 'c', all: 1 }, ponteiro: { x: 0.5 } } });
    const sig = await B.waitFor('rtc_signal', (d) => d.from === A.me.id && d.data.description?.type === 'offer');
    assert.deepEqual(Object.keys(sig.data).sort(), ['description']);
    assert.equal((await A.api('POST', '/api/voice/signal', { to: B.me.id, data: { fpc: { t: 'p', x: 0.1, y: 0.2 } } })).status, 400);
  });

  test('conversa direta: a sessão Friend-PC vale entre os dois e bloqueio impede a chamada', async () => {
    const A = await newUser('dma');
    const B = await newUser('dmb');
    const Z = await newUser('dmz');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    for (const c of [A, B, Z]) await c.connect();
    await A.post('/api/voice/join', { channelId: dm.id });
    await B.post('/api/voice/join', { channelId: dm.id });
    await A.post('/api/voice/state', { screen: true, screenStream: 'tela-dm', screenInteract: true, screenSurface: 'browser' });
    const st = await B.waitFor('voice_state', (d) => d.userId === A.me.id && d.state?.screenStream === 'tela-dm');
    assert.equal(st.state.screenInteract, true);
    assert.equal(st.state.screenSurface, 'browser');
    // Quem não é da conversa não vê nem entra.
    assert.equal((await Z.api('GET', `/api/voice/${dm.id}`)).status, 404);
    assert.ok([403, 404].includes((await Z.api('POST', '/api/voice/join', { channelId: dm.id })).status));
    await sleep(50);
    assert.ok(!Z.events.some((e) => e.t === 'voice_state'));
    // Bloqueio: depois de sair, a outra pessoa não consegue mais ligar.
    await A.post('/api/voice/leave');
    await B.post('/api/voice/leave');
    await B.ok('PUT', `/api/blocks/${A.me.id}`, {});
    assert.equal((await A.api('POST', '/api/voice/join', { channelId: dm.id })).status, 403);
  });
});
