// Tempo real, reconexão, sincronização entre dispositivos, presença e chamadas (sinalização WebRTC + TURN).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startApp, Client, uniq } from './helpers.js';

let app;
before(async () => {
  app = await startApp({
    STUN_URLS: 'stun:turn.papo.test:3478',
    TURN_URLS: 'turn:turn.papo.test:3478?transport=udp,turns:turn.papo.test:5349?transport=tcp',
    TURN_SECRET: 'segredo-do-coturn-para-teste',
    TURN_TTL_SECONDS: '3600',
    MAX_VOICE_PER_ROOM: '3',
  });
});
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sala(n = 2) {
  const owner = await newUser('dono');
  const { server } = await owner.post('/api/servers', { name: 'Sala ' + uniq() });
  const code = (await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  const guests = [];
  for (let i = 1; i < n; i++) { const g = await newUser('gst' + i); await g.post(`/api/invites/${code}`); guests.push(g); }
  return { server, owner, guests, text: server.channels.find((c) => c.type === 'text'), voice: server.channels.find((c) => c.type === 'voice') };
}

describe('reconexão e sincronização', () => {
  test('quem ficou offline recupera tudo que perdeu ao reconectar (histórico, não lidas, estado)', async () => {
    const { owner, guests: [B], text } = await sala(2);
    await B.connect();
    await owner.connect();
    const m1 = (await owner.post(`/api/channels/${text.id}/messages`, { content: 'antes da queda' })).message;
    await B.waitFor('message_create', (d) => d.id === m1.id);
    await B.post(`/api/channels/${text.id}/ack`, { messageId: m1.id });

    B.disconnect(); // cai a internet do B
    await sleep(50);
    const perdidas = [];
    for (let i = 0; i < 4; i++) perdidas.push((await owner.post(`/api/channels/${text.id}/messages`, { content: 'enquanto offline ' + i, nonce: 'x' + i })).message.id);
    await owner.patch(`/api/messages/${perdidas[0]}`, { content: 'editada enquanto offline' });

    // volta a conexão: o cliente refaz bootstrap + histórico a partir da última mensagem que viu
    await B.connect();
    const boot = await B.get('/api/bootstrap');
    assert.equal(boot.lastMessageIds[text.id], perdidas.at(-1));
    assert.equal(boot.readStates[text.id].lastReadId, m1.id, 'não lidas calculadas pelo servidor');
    const novas = (await B.get(`/api/channels/${text.id}/messages?after=${m1.id}`)).messages;
    assert.deepEqual(novas.map((m) => m.id), perdidas);
    assert.equal(novas[0].content, 'editada enquanto offline');
    // e volta a receber em tempo real
    const m2 = (await owner.post(`/api/channels/${text.id}/messages`, { content: 'depois da volta' })).message;
    assert.equal((await B.waitFor('message_create', (d) => d.id === m2.id)).content, 'depois da volta');
    B.disconnect(); owner.disconnect();
  });

  test('mesma conta em dois dispositivos: perfil, leitura e mensagens sincronizam; logout geral encerra ambos', async () => {
    const { owner, guests: [pcB], text } = await sala(2);
    const celularB = new Client(app.base, 'celular');
    await celularB.login(pcB.username, pcB.password);
    await pcB.connect(); await celularB.connect(); await owner.connect();

    await pcB.patch('/api/me', { displayName: 'Nome Novo', customStatus: 'no PC' });
    for (const dev of [pcB, celularB]) {
      const me = await dev.waitFor('me_update', (d) => d.displayName === 'Nome Novo');
      assert.equal(me.customStatus, 'no PC');
    }
    const outros = await owner.waitFor('user_update', (d) => d.id === pcB.me.id && d.displayName === 'Nome Novo');
    assert.equal(outros.username, pcB.username);

    const m = (await owner.post(`/api/channels/${text.id}/messages`, { content: 'para os dois aparelhos' })).message;
    await pcB.waitFor('message_create', (d) => d.id === m.id);
    await celularB.waitFor('message_create', (d) => d.id === m.id);
    // ler no PC marca como lido no celular
    await pcB.post(`/api/channels/${text.id}/ack`, { messageId: m.id });
    assert.equal((await celularB.waitFor('read_state', (d) => d.channelId === text.id)).lastReadId, m.id);

    await pcB.post('/api/auth/logout-all');
    await celularB.waitFor('session_end', () => true);
    assert.equal((await celularB.api('GET', '/api/me')).status, 401);
    owner.disconnect();
  });

  test('presença: online → offline ao fechar; "invisível" aparece como offline para os outros', async () => {
    const { owner, guests: [B] } = await sala(2);
    await owner.connect();
    await B.connect();
    assert.equal((await owner.waitFor('presence', (d) => d.userId === B.me.id)).presence, 'online');
    await B.patch('/api/me', { presence: 'dnd' });
    assert.equal((await owner.waitFor('presence', (d) => d.userId === B.me.id && d.presence === 'dnd')).presence, 'dnd');
    await B.patch('/api/me', { presence: 'invisible' });
    assert.equal((await owner.waitFor('presence', (d) => d.userId === B.me.id && d.presence === 'offline')).presence, 'offline');
    assert.equal((await owner.get(`/api/servers/${B.me.id && owner.me && (await owner.get('/api/bootstrap')).servers[0].id}/members`)).members.find((m) => m.userId === B.me.id).user.presence, 'offline');
    B.disconnect();
    await sleep(3300);
    owner.disconnect();
  });

  test('conexão em tempo real exige login', async () => {
    const res = await fetch(app.base + '/api/events', { headers: { 'X-Papo': '1' } });
    assert.equal(res.status, 401);
  });

  test('perda de permissão corta o tempo real: ex-membro não recebe mais mensagens', async () => {
    const { owner, guests: [B], text, server } = await sala(2);
    await B.connect();
    await owner.post(`/api/servers/${server.id}/bans`, { userId: B.me.id, reason: 'teste' });
    await B.waitFor('server_delete', (d) => d.serverId === server.id);
    const before = B.events.length;
    await owner.post(`/api/channels/${text.id}/messages`, { content: 'secreto' });
    await sleep(300);
    assert.equal(B.events.slice(before).filter((e) => e.t === 'message_create').length, 0);
    B.disconnect();
  });
});

describe('chamadas de voz e vídeo (sinalização WebRTC)', () => {
  test('ICE: STUN + TURN com credencial temporária no padrão do coturn (use-auth-secret)', async () => {
    const a = await newUser('ice');
    const { iceServers } = await a.get('/api/rtc/config');
    assert.deepEqual(iceServers[0], { urls: ['stun:turn.papo.test:3478'] });
    const turn = iceServers[1];
    assert.deepEqual(turn.urls, ['turn:turn.papo.test:3478?transport=udp', 'turns:turn.papo.test:5349?transport=tcp']);
    const [exp, uid] = turn.username.split(':');
    assert.equal(Number(uid), a.me.id);
    const ttl = Number(exp) - Math.floor(Date.now() / 1000);
    assert.ok(ttl > 3500 && ttl <= 3600, `ttl=${ttl}`);
    assert.equal(turn.credential, crypto.createHmac('sha1', 'segredo-do-coturn-para-teste').update(turn.username).digest('base64'));
    assert.equal((await new Client(app.base).api('GET', '/api/rtc/config')).status, 401);
  });

  test('canal de voz: entrar/sair, estados (mudo, câmera, tela) e sinalização oferta/resposta/ICE entre dois computadores', async () => {
    const { owner: A, guests: [B], voice } = await sala(2);
    await A.connect(); await B.connect();

    const ja = await A.post('/api/voice/join', { channelId: voice.id });
    assert.deepEqual(ja.participants.map((p) => p.userId), [A.me.id]);
    assert.ok(ja.iceServers.length >= 2);
    await B.waitFor('voice_state', (d) => d.userId === A.me.id && d.state);
    const jb = await B.post('/api/voice/join', { channelId: voice.id, muted: true });
    assert.equal(jb.participants.length, 2);
    await A.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.muted === true);

    // câmera e compartilhamento de tela (estado visível para todos os membros do servidor)
    await B.post('/api/voice/state', { video: true, camStream: 'cam-1', screen: true, screenStream: 'tela-1', muted: false });
    const st = await A.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.screen === true);
    assert.equal(st.state.video, true);
    assert.equal(st.state.camStream, 'cam-1');
    assert.equal(st.state.screenStream, 'tela-1');

    // sinalização: oferta de A -> B, resposta de B -> A, candidatos ICE
    const sdp = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';
    await A.post('/api/voice/signal', { to: B.me.id, data: { description: { type: 'offer', sdp }, lixo: '<script>' } });
    const offer = await B.waitFor('rtc_signal', (d) => d.from === A.me.id && d.data.description);
    assert.equal(offer.data.description.type, 'offer');
    assert.equal(offer.data.description.sdp, sdp);
    assert.equal(offer.data.lixo, undefined, 'campos inesperados são descartados');
    await B.post('/api/voice/signal', { to: A.me.id, data: { description: { type: 'answer', sdp } } });
    assert.equal((await A.waitFor('rtc_signal', (d) => d.from === B.me.id && d.data.description)).data.description.type, 'answer');
    const cand = { candidate: 'candidate:1 1 udp 2122260223 192.168.0.2 54321 typ host', sdpMid: '0', sdpMLineIndex: 0 };
    await A.post('/api/voice/signal', { to: B.me.id, data: { candidate: cand } });
    assert.equal((await B.waitFor('rtc_signal', (d) => d.data.candidate)).data.candidate.candidate, cand.candidate);

    // sinal malformado ou para quem não está na sala é recusado
    assert.equal((await A.api('POST', '/api/voice/signal', { to: B.me.id, data: { description: { type: 'hack', sdp } } })).status, 400);
    assert.equal((await A.api('POST', '/api/voice/signal', { to: 999999, data: { candidate: null } })).status, 409);

    // B sai: A recebe aviso para fechar a conexão P2P
    await B.post('/api/voice/leave');
    await A.waitFor('rtc_leave', (d) => d.userId === B.me.id);
    assert.equal((await A.get(`/api/voice/${voice.id}`)).participants.length, 1);
    await A.post('/api/voice/leave');
    A.disconnect(); B.disconnect();
  });

  test('sala cheia (limite configurado = 3) e quem não é membro não entra', async () => {
    const { owner, guests, voice, server } = await sala(4);
    const [g1, g2, g3] = guests;
    for (const c of [owner, g1, g2, g3]) await c.connect();
    await owner.post('/api/voice/join', { channelId: voice.id });
    await g1.post('/api/voice/join', { channelId: voice.id });
    await g2.post('/api/voice/join', { channelId: voice.id });
    assert.equal((await g3.api('POST', '/api/voice/join', { channelId: voice.id })).status, 409);
    const intruso = await newUser('intruso');
    await intruso.connect();
    assert.equal((await intruso.api('POST', '/api/voice/join', { channelId: voice.id })).status, 404);
    // sem conexão em tempo real não há como sinalizar
    const semSse = await newUser('semsse');
    assert.equal((await semSse.api('POST', '/api/voice/join', { channelId: voice.id })).status, 409);
    for (const c of [owner, g1, g2, g3, intruso]) c.disconnect();
    void server;
  });

  test('chamada privada (DM): toca para o outro, atender, recusar, cancelar; bloqueio impede ligar', async () => {
    const A = await newUser('liga');
    const B = await newUser('atende');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    await A.connect(); await B.connect();

    // A liga: B recebe o toque
    await A.post('/api/voice/join', { channelId: dm.id });
    const ring = await B.waitFor('call_ring', (d) => d.channelId === dm.id);
    assert.equal(ring.from.id, A.me.id);
    // B recusa: A é avisado
    await B.post('/api/voice/decline', { channelId: dm.id });
    assert.equal((await A.waitFor('call_declined', (d) => d.channelId === dm.id)).userId, B.me.id);
    // A desiste: o toque de B é cancelado
    await A.post('/api/voice/leave');
    await B.waitFor('call_cancel', (d) => d.channelId === dm.id);

    // segunda tentativa: B atende → o toque é cancelado nos dois e a sala tem 2 pessoas
    B.events.length = 0;
    await A.post('/api/voice/join', { channelId: dm.id });
    await B.waitFor('call_ring', (d) => d.channelId === dm.id);
    const jb = await B.post('/api/voice/join', { channelId: dm.id });
    assert.equal(jb.participants.length, 2);
    await A.waitFor('call_cancel', (d) => d.answered === true);
    // vídeo na chamada privada
    await A.post('/api/voice/state', { video: true, camStream: 'cam-a' });
    assert.equal((await B.waitFor('voice_state', (d) => d.userId === A.me.id && d.state?.video)).state.camStream, 'cam-a');
    await A.post('/api/voice/leave'); await B.post('/api/voice/leave');

    // bloqueado não consegue ligar
    await B.put(`/api/blocks/${A.me.id}`);
    assert.equal((await A.api('POST', '/api/voice/join', { channelId: dm.id })).status, 403);
    A.disconnect(); B.disconnect();
  });

  test('banido/expulso é tirado da chamada na hora; fechar a aba tira da sala', async () => {
    const { owner, guests: [B], voice, server } = await sala(2);
    await owner.connect(); await B.connect();
    await B.post('/api/voice/join', { channelId: voice.id });
    await owner.post(`/api/servers/${server.id}/bans`, { userId: B.me.id, reason: 'x' });
    await B.waitFor('voice_kicked', (d) => d.channelId === voice.id);
    assert.deepEqual((await owner.get(`/api/voice/${voice.id}`)).participants, []);

    const C = await newUser('fecha');
    await C.post(`/api/invites/${(await owner.post(`/api/servers/${server.id}/invites`, {})).invite.code}`);
    await C.connect();
    await C.post('/api/voice/join', { channelId: voice.id });
    assert.equal((await owner.get(`/api/voice/${voice.id}`)).participants.length, 1);
    C.disconnect(); // fechou o app
    for (let i = 0; i < 30; i++) { // tolerância de 4 s para recarregar a página
      if ((await owner.get(`/api/voice/${voice.id}`)).participants.length === 0) break;
      await sleep(250);
    }
    assert.equal((await owner.get(`/api/voice/${voice.id}`)).participants.length, 0);
    owner.disconnect(); B.disconnect();
  });
});
