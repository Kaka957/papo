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

  test('vídeo: quem só RECEBE (sem câmera) responde normalmente; só quem ENVIA vídeo precisa de câmera ou tela ligada', async () => {
    const { owner: A, guests: [B], voice } = await sala(2);
    await A.connect(); await B.connect();
    await A.post('/api/voice/join', { channelId: voice.id });
    await B.post('/api/voice/join', { channelId: voice.id });
    // SDP no formato do Chrome: áudio + vídeo; `dir` = direção da seção de vídeo (null = sem atributo).
    const sdp = (dir, { port = 9, session = null } = {}) => [
      'v=0', 'o=- 4611731400430051336 2 IN IP4 127.0.0.1', 's=-', 't=0 0', session && `a=${session}`, 'a=group:BUNDLE 0 1',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'c=IN IP4 0.0.0.0', 'a=mid:0', 'a=sendrecv', 'a=rtpmap:111 opus/48000/2',
      `m=video ${port} UDP/TLS/RTP/SAVPF 96`, 'c=IN IP4 0.0.0.0', 'a=mid:1', dir && `a=${dir}`, 'a=rtpmap:96 VP8/90000', '',
    ].filter((x) => x != null).join('\r\n');
    const send = (who, to, type, s) => who.api('POST', '/api/voice/signal', { to, data: { description: { type, sdp: s } } });

    // A liga a câmera e oferece vídeo (sendrecv): permitido
    await A.post('/api/voice/state', { video: true, camStream: 'cam-a' });
    assert.equal((await send(A, B.me.id, 'offer', sdp('sendrecv'))).status, 200);
    await B.waitFor('rtc_signal', (d) => d.from === A.me.id && d.data.description?.type === 'offer');
    // B, SEM câmera, responde só recebendo (recvonly): precisa passar — era isso que travava o vídeo
    assert.equal((await send(B, A.me.id, 'answer', sdp('recvonly'))).status, 200);
    const ans = await A.waitFor('rtc_signal', (d) => d.from === B.me.id && d.data.description?.type === 'answer');
    assert.match(ans.data.description.sdp, /a=mid:1\r\na=recvonly/, 'a resposta chega intacta do outro lado');
    // outras formas de "não enviar" também passam
    assert.equal((await send(B, A.me.id, 'answer', sdp('inactive'))).status, 200, 'inactive');
    assert.equal((await send(B, A.me.id, 'answer', sdp(null, { session: 'recvonly' }))).status, 200, 'direção na sessão');
    assert.equal((await send(B, A.me.id, 'offer', sdp('sendrecv', { port: 0 }))).status, 200, 'seção de vídeo desativada (porta 0)');
    // B tentando ENVIAR vídeo sem câmera nem tela: recusado (sendrecv, sendonly ou sem atributo = sendrecv)
    for (const dir of ['sendrecv', 'sendonly', null]) {
      const r = await send(B, A.me.id, 'offer', sdp(dir));
      assert.equal(r.status, 403, `B sem câmera enviando vídeo (${dir || 'sem atributo'})`);
    }
    assert.equal((await send(B, A.me.id, 'offer', sdp('recvonly', { session: 'sendrecv' }))).status, 200, 'a direção da seção vale mais que a da sessão');
    // B compartilha a tela (sem câmera): pode enviar vídeo
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b' });
    assert.equal((await send(B, A.me.id, 'offer', sdp('sendrecv'))).status, 200, 'tela ligada permite enviar');
    // B para a tela: volta a ser recusado
    await B.post('/api/voice/state', { screen: false });
    assert.equal((await send(B, A.me.id, 'offer', sdp('sendonly'))).status, 403);
    // A desliga a câmera e continua recebendo o vídeo de quem tiver (recvonly passa)
    await A.post('/api/voice/state', { video: false });
    assert.equal((await send(A, B.me.id, 'answer', sdp('recvonly'))).status, 200);
    await A.post('/api/voice/leave'); await B.post('/api/voice/leave');
    A.disconnect(); B.disconnect();
  });

  test('vídeo na chamada privada (DM): quem recebe sem câmera responde; quem envia precisa ligar a câmera', async () => {
    const A = await newUser('dmv');
    const B = await newUser('dmw');
    await A.post('/api/friends/request', { userId: B.me.id });
    await B.post(`/api/friends/${A.me.id}/accept`);
    const { dm } = await A.post('/api/dms', { userId: B.me.id });
    await A.connect(); await B.connect();
    await A.post('/api/voice/join', { channelId: dm.id });
    await B.post('/api/voice/join', { channelId: dm.id });
    const video = (dir) => `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:0\r\na=${dir}\r\n`;
    assert.equal((await A.api('POST', '/api/voice/signal', { to: B.me.id, data: { description: { type: 'offer', sdp: video('sendrecv') } } })).status, 403);
    await A.post('/api/voice/state', { video: true, camStream: 'cam-dm' });
    assert.equal((await A.api('POST', '/api/voice/signal', { to: B.me.id, data: { description: { type: 'offer', sdp: video('sendrecv') } } })).status, 200);
    assert.equal((await B.api('POST', '/api/voice/signal', { to: A.me.id, data: { description: { type: 'answer', sdp: video('recvonly') } } })).status, 200);
    await A.post('/api/voice/leave'); await B.post('/api/voice/leave');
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
    // compartilhar tela e reativar o microfone também funcionam na chamada privada
    await B.post('/api/voice/state', { screen: true, screenStream: 'tela-b' });
    assert.equal((await A.waitFor('voice_state', (d) => d.userId === B.me.id && d.state?.screen)).state.screenStream, 'tela-b');
    await A.post('/api/voice/state', { muted: true });
    await A.post('/api/voice/state', { muted: false });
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

describe('atividade atual (Rich Presence)', () => {
  const jogo = { type: 'playing', name: 'Xadrez Online', details: 'Partida ranqueada', source: 'auto', startedAt: Date.now() - 60_000 };

  test('definir: amigos e membros em comum veem em tempo real e no perfil; desconhecidos não; limpar some para todos', async () => {
    const { owner: A, guests: [B], server } = await sala(2);
    const amigo = await newUser('ami');
    const estranho = await newUser('est');
    await amigo.post('/api/friends/request', { userId: A.me.id });
    await A.post(`/api/friends/${amigo.me.id}/accept`);
    // sem conexão em tempo real não dá para definir (a atividade pertence ao app/aba aberto)
    assert.equal((await A.api('PUT', '/api/me/activity', jogo)).status, 409);
    for (const c of [A, B, amigo, estranho]) await c.connect();

    const r = await A.put('/api/me/activity', { ...jogo, lixo: '<script>' });
    assert.equal(r.activity.name, 'Xadrez Online');
    assert.equal(r.activity.lixo, undefined, 'campos desconhecidos são descartados');
    for (const c of [B, amigo]) {
      const ev = await c.waitFor('activity', (d) => d.userId === A.me.id && d.activity);
      assert.equal(ev.activity.type, 'playing');
      assert.equal(ev.activity.details, 'Partida ranqueada');
      assert.equal(ev.activity.startedAt, jogo.startedAt);
    }
    assert.equal((await A.waitFor('activity', (d) => d.userId === A.me.id)).activity.name, 'Xadrez Online', 'os outros aparelhos da pessoa também sabem');
    await sleep(300);
    assert.equal(estranho.events.some((e) => e.t === 'activity'), false, 'quem não tem relação não recebe');
    // aparece no perfil, na lista de membros e na carga inicial de quem pode ver
    assert.equal((await B.get(`/api/users/${A.me.id}`)).user.activity.name, 'Xadrez Online');
    assert.equal((await B.get(`/api/servers/${server.id}/members`)).members.find((m) => m.userId === A.me.id).user.activity.name, 'Xadrez Online');
    assert.equal((await A.get('/api/bootstrap')).user.activity.name, 'Xadrez Online');

    // validação
    for (const bad of [{ type: 'hackeando', name: 'x' }, { type: 'playing', name: '' }, { type: 'playing', name: 'x'.repeat(81) },
      { type: 'playing', name: 'x', startedAt: Date.now() + 3600_000 }, { type: 'listening', name: 'x', startedAt: 1, endsAt: 2 },
      { type: 'listening', name: 'x', endsAt: Date.now() + 1000 }, [1, 2]]) {
      assert.equal((await A.api('PUT', '/api/me/activity', bad)).status, 400, JSON.stringify(bad));
    }
    // limpar
    await A.del('/api/me/activity');
    assert.equal((await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity === null)).activity, null);
    assert.equal((await B.get(`/api/users/${A.me.id}`)).user.activity, null);
    for (const c of [A, B, amigo, estranho]) c.disconnect();
  });

  test('invisível esconde a atividade; voltar a mostra; fechar o app que a definiu apaga; vários aparelhos', async () => {
    const { owner: A, guests: [B] } = await sala(2);
    const celularA = new Client(app.base, 'celular');
    await celularA.login(A.username, A.password);
    await A.connect(); await B.connect(); await celularA.connect();

    await A.put('/api/me/activity', jogo);
    await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity?.name === 'Xadrez Online');
    // invisível: some para os outros (o evento de presença já vem sem atividade); a própria pessoa continua vendo
    await A.patch('/api/me', { presence: 'invisible' });
    const off = await B.waitFor('presence', (d) => d.userId === A.me.id && d.presence === 'offline');
    assert.equal(off.activity, null);
    assert.equal((await B.get(`/api/users/${A.me.id}`)).user.activity, null);
    assert.equal((await A.get(`/api/users/${A.me.id}`)).user.activity.name, 'Xadrez Online');
    // Só vale o aviso de "online" que vier DEPOIS desta mudança: o de quando A conectou (antes de definir a
    // atividade) também é "online" e chega de forma assíncrona; aceitá-lo deixava o teste instável.
    B.events = B.events.filter((e) => !(e.t === 'presence' && e.d.userId === A.me.id));
    await A.patch('/api/me', { presence: 'online' });
    const on = await B.waitFor('presence', (d) => d.userId === A.me.id && d.presence === 'online');
    assert.equal(on.activity.name, 'Xadrez Online');

    // o celular define música por último: ela passa a valer
    await celularA.put('/api/me/activity', { type: 'listening', name: 'Garota de Ipanema', details: 'Tom Jobim', app: 'Spotify', startedAt: Date.now() - 30_000, endsAt: Date.now() + 120_000 });
    assert.equal((await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity?.type === 'listening')).activity.app, 'Spotify');
    // fechou o celular: volta a valer a atividade do computador
    celularA.disconnect();
    assert.equal((await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity?.type === 'playing')).activity.name, 'Xadrez Online');
    // fechou o computador também: não sobra atividade
    A.disconnect();
    assert.equal((await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity === null)).activity, null);
    B.disconnect();
  });

  test('"parar de compartilhar em todos os aparelhos" (?all=1) apaga a atividade de todas as conexões', async () => {
    const { owner: A, guests: [B] } = await sala(2);
    const celularA = new Client(app.base, 'celular');
    await celularA.login(A.username, A.password);
    await A.connect(); await B.connect(); await celularA.connect();
    await A.put('/api/me/activity', jogo);
    await celularA.put('/api/me/activity', { type: 'custom', name: 'Estudando para a prova' });
    await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity?.type === 'custom');
    await celularA.del('/api/me/activity?all=1');
    assert.equal((await B.waitFor('activity', (d) => d.userId === A.me.id && d.activity === null)).activity, null);
    assert.equal((await B.get(`/api/users/${A.me.id}`)).user.activity, null);
    for (const c of [A, B, celularA]) c.disconnect();
  });
});

describe('preferências da conta (todos os aparelhos)', () => {
  test('gravar, sincronizar com os outros aparelhos em tempo real, validar e voltar ao padrão', async () => {
    const { owner: A, guests: [B] } = await sala(2);
    const celularA = new Client(app.base, 'celular');
    await celularA.login(A.username, A.password);
    await A.connect(); await celularA.connect(); await B.connect();
    assert.deepEqual((await A.get('/api/me')).user.settings, {}, 'conta nova começa sem preferências (padrões do app)');

    const r = await A.patch('/api/me', { settings: { appearance: { theme: 'darker', density: 'compact', scale: 110, fontSize: 16, motion: 'reduce', timeFormat: '12h' } } });
    assert.deepEqual(r.user.settings.appearance, { theme: 'darker', density: 'compact', scale: 110, fontSize: 16, motion: 'reduce', timeFormat: '12h' });
    // o outro aparelho recebe na hora
    const ev = await celularA.waitFor('me_update', (d) => d.settings?.appearance?.theme === 'darker');
    assert.equal(ev.settings.appearance.scale, 110);
    // alteração parcial não apaga o resto; null volta ao padrão
    await A.patch('/api/me', { settings: { appearance: { theme: 'light', fontSize: null } } });
    const s = (await celularA.get('/api/me')).user.settings.appearance;
    assert.equal(s.theme, 'light');
    assert.equal(s.density, 'compact');
    assert.equal('fontSize' in s, false);
    // privacidade da atividade também sincroniza
    await A.patch('/api/me', { settings: { activity: { share: false, customGames: [{ exe: 'MeuJogo.EXE', name: 'Meu Jogo' }] } } });
    assert.deepEqual((await A.get('/api/me')).user.settings.activity, { share: false, customGames: [{ exe: 'meujogo.exe', name: 'Meu Jogo' }] });
    // ninguém mais fica sabendo (preferências são privadas e não geram aviso para os outros)
    await sleep(300);
    assert.equal(B.events.some((e) => e.t === 'user_update' && e.d.id === A.me.id), false);
    assert.equal(JSON.stringify((await B.get(`/api/users/${A.me.id}`)).user).includes('settings'), false);
    // validação: só valores conhecidos
    for (const bad of [
      { appearance: { theme: 'neon' } }, { appearance: { scale: 83 } }, { appearance: { scale: 200 } }, { appearance: { fontSize: 30 } },
      { appearance: { density: 'enorme' } }, { appearance: { inventado: 1 } }, { secaoNova: { x: 1 } }, { activity: { share: 'sim' } },
      { activity: { customGames: [{ exe: '../../windows/system32/cmd', name: 'x' }] } }, { activity: { customGames: [{ exe: 'a.exe', name: '' }] } },
      [1, 2], 'tema escuro',
    ]) {
      assert.equal((await A.api('PATCH', '/api/me', { settings: bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await A.get('/api/me')).user.settings.appearance.theme, 'light', 'nada mudou depois das tentativas inválidas');
    // exportação de dados (LGPD) inclui as preferências
    assert.equal((await A.get('/api/me/export')).conta.configuracoes.appearance.theme, 'light');
    for (const c of [A, B, celularA]) c.disconnect();
  });
});
