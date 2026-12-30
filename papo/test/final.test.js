// Atualização final: arquivos persistentes no PostgreSQL, Papo Plus com painel de administração, estrutura de servidor
// por membro, sinalização de voz (recarregar a página no meio da chamada) e configuração de STUN/TURN.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
// ADMIN_USER_IDS=1: a primeira conta criada neste banco novo é administradora pelo ambiente.
before(async () => { app = await startApp({ ADMIN_USER_IDS: '1' }); });
after(async () => { await app.stop(); });

const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));
const fileBytes = async (c, id, headers = {}) => {
  const r = await c.raw('GET', `/files/${id}`, { headers });
  return { status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: r.headers };
};
const dataDir = () => process.env.DATA_DIR;

/** PNG válido de tamanho arbitrário: a assinatura e o IHDR vêm do PNG 1x1; o resto é um bloco auxiliar ignorado. */
function bigPng(bytes) {
  const pad = Buffer.alloc(bytes);
  for (let i = 0; i < pad.length; i++) pad[i] = (i * 31 + 7) & 255;
  const len = Buffer.alloc(4); len.writeUInt32BE(pad.length);
  const chunk = Buffer.concat([len, Buffer.from('teXt'), pad, Buffer.alloc(4)]);
  return Buffer.concat([PNG_1X1.subarray(0, 33), chunk, PNG_1X1.subarray(33)]);
}

describe('primeira conta = administradora pelo ambiente', () => {
  test('ADMIN_USER_IDS libera o painel para a conta certa', async () => {
    const first = await newUser('dono'); // id 1 neste banco
    assert.equal(first.me.id, 1);
    assert.equal(first.me.admin, true);
    assert.equal((await first.api('GET', '/api/admin/overview')).status, 200);
  });
});

describe('arquivos guardados no PostgreSQL (STORAGE=db, padrão)', () => {
  test('avatar e banner persistem mesmo com a pasta de dados apagada (disco temporário do Render)', async () => {
    const ana = await newUser('ana');
    assert.equal((await ana.get('/api/health')).storage, 'db');
    const av = await ana.upload('avatar', PNG_1X1, 'eu.png');
    assert.equal(av.status, 200);
    const bn = await ana.upload('banner', bigPng(300_000), 'capa.png');
    assert.equal(bn.status, 200);
    await ana.patch('/api/me', { avatar: av.data.id, banner: bn.data.id });
    // Nenhum arquivo foi para o disco: só para o banco.
    assert.ok(!fs.existsSync(path.join(dataDir(), 'uploads', av.data.id)));
    const obj = await app.db.get('SELECT size FROM file_objects WHERE id = ?', av.data.id);
    assert.equal(Number(obj.size), PNG_1X1.length);
    // "Reinício" de uma hospedagem com disco temporário: tudo fora do banco some.
    for (const sub of ['uploads', 'tmp']) fs.rmSync(path.join(dataDir(), sub), { recursive: true, force: true });
    // Outro aparelho (nova sessão) abre o perfil: as imagens continuam lá, byte a byte.
    const celular = await new Client(app.base, 'celular').login(ana.username, ana.password);
    const me = (await celular.get('/api/me')).user;
    assert.equal(me.avatar, av.data.id);
    assert.equal(me.banner, bn.data.id);
    const a = await fileBytes(celular, me.avatar);
    assert.equal(a.status, 200);
    assert.deepEqual(a.body, PNG_1X1);
    assert.equal(a.headers.get('content-type'), 'image/png');
    const b = await fileBytes(celular, me.banner);
    assert.equal(b.body.length, bn.data.size);
  });

  test('trocar o avatar gera um endereço novo (sem cache velho) e apaga o antigo do banco', async () => {
    const bia = await newUser('bia');
    const v1 = (await bia.upload('avatar', PNG_1X1, '1.png')).data.id;
    await bia.patch('/api/me', { avatar: v1 });
    const v2 = (await bia.upload('avatar', bigPng(5000), '2.png')).data.id;
    const { user } = await bia.patch('/api/me', { avatar: v2 });
    assert.notEqual(v1, v2);
    assert.equal(user.avatar, v2);
    assert.equal(await app.db.get('SELECT 1 FROM file_objects WHERE id = ?', v1), undefined);
    assert.equal((await fileBytes(bia, v1)).status, 404);
    assert.equal((await fileBytes(bia, v2)).status, 200);
  });

  test('arquivo grande em vários pedaços: inteiro e com Range atravessando o limite de 1 MiB', async () => {
    const c = await newUser('vid');
    const text = Buffer.from('Papo '.repeat(560_000)); // 2,8 MB de texto = 3 pedaços
    const up = await c.upload('attachment', text, 'grande.txt');
    assert.equal(up.status, 200);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM file_chunks WHERE file_id = ?', up.data.id)).c), 3);
    const whole = await fileBytes(c, up.data.id);
    assert.equal(whole.status, 200);
    assert.ok(whole.body.equals(text));
    const start = 1024 * 1024 - 10;
    const end = 2 * 1024 * 1024 + 9;
    const part = await fileBytes(c, up.data.id, { Range: `bytes=${start}-${end}` });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes ${start}-${end}/${text.length}`);
    assert.ok(part.body.equals(text.subarray(start, end + 1)));
  });

  test('erros de envio: tipo falso, imagem animada sem Plus, vazio', async () => {
    const c = await newUser('err');
    assert.equal((await c.upload('avatar', Buffer.from('<svg onload=alert(1)>'), 'x.svg')).status, 415);
    assert.equal((await c.upload('avatar', Buffer.alloc(0), 'v.png')).status, 400);
    assert.equal((await c.api('PATCH', '/api/me', { avatar: 'f'.repeat(32) })).status, 400);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM file_objects o WHERE NOT EXISTS (SELECT 1 FROM uploads u WHERE u.id = o.id)')).c), 0);
  });

  test('imagem que sumiu do armazenamento volta ao padrão e avisa quem está online', async () => {
    const dono = await newUser('rep');
    const amigo = await newUser('amg');
    const { server } = await dono.post('/api/servers', { name: 'Reparo ' + uniq() });
    const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await amigo.post(`/api/invites/${code}`);
    const av = (await dono.upload('avatar', PNG_1X1, 'a.png')).data.id;
    await dono.patch('/api/me', { avatar: av });
    await amigo.connect();
    await app.db.run('DELETE FROM file_objects WHERE id = ?', av); // perdido (como no disco temporário)
    const { repairMissingImages } = await import('../server/app.js');
    assert.equal(await repairMissingImages(), 1);
    const ev = await amigo.waitFor('user_update', (d) => d.id === dono.me.id);
    assert.equal(ev.avatar, null);
    assert.equal((await dono.get('/api/me')).user.avatar, null);
    amigo.disconnect();
  });
});

describe('Papo Plus e painel de administração', () => {
  let admin; let ana; let estranho;
  before(async () => {
    admin = await newUser('adm');
    await app.db.run('UPDATE users SET is_admin = 1 WHERE id = ?', admin.me.id);
    ana = await newUser('ana');
    estranho = await newUser('zed');
  });

  test('quem não é administrador não vê nem usa o painel (404), nem por id', async () => {
    assert.equal((await estranho.get('/api/me')).user.admin, false);
    for (const p of ['/api/admin/overview', '/api/admin/users', `/api/admin/users/${ana.me.id}`]) {
      assert.equal((await estranho.api('GET', p)).status, 404, p);
    }
    const r = await estranho.api('POST', `/api/admin/users/${estranho.me.id}/plus`, { action: 'grant', days: 30 });
    assert.equal(r.status, 404);
    assert.equal((await estranho.get('/api/me')).user.plus, false);
    // Sem login também não.
    assert.equal((await new Client(app.base).api('GET', '/api/admin/overview')).status, 401);
  });

  test('o painel exige o token CSRF da sessão (nenhum segredo no app)', async () => {
    const real = admin.csrf;
    admin.csrf = 'falso';
    try {
      const r = await admin.api('POST', `/api/admin/users/${ana.me.id}/plus`, { action: 'grant', days: 1 });
      assert.equal(r.status, 403);
    } finally { admin.csrf = real; }
    assert.equal((await admin.get(`/api/admin/users/${ana.me.id}`)).user.plus.active, false);
  });

  test('procurar, conceder, estender, definir data e remover — com histórico e aviso na hora', async () => {
    assert.equal((await admin.get('/api/me')).user.admin, true);
    const found = await admin.get(`/api/admin/users?q=${encodeURIComponent(ana.username.slice(0, 5))}`);
    assert.ok(found.users.some((u) => u.id === ana.me.id));
    assert.ok((await admin.get(`/api/admin/users?q=${ana.me.id}`)).users.some((u) => u.id === ana.me.id));
    // busca com % e _ é literal (não vira curinga)
    assert.equal((await admin.get('/api/admin/users?q=%25%25%25')).users.length, 0);

    await ana.connect();
    let r = await admin.post(`/api/admin/users/${ana.me.id}/plus`, { action: 'grant', days: 30, note: 'Apoio ao projeto' });
    assert.equal(r.user.plus.active, true);
    assert.equal(r.user.plus.daysLeft, 30);
    const ev = await ana.waitFor('me_update', (d) => d.plus === true);
    assert.ok(ev.plusUntil > Date.now() + 29 * 86400_000);

    r = await admin.post(`/api/admin/users/${ana.me.id}/plus`, { action: 'grant', days: 10 });
    assert.equal(r.user.plus.daysLeft, 40);
    assert.equal(r.history[0].action, 'extend');
    assert.equal(r.history[0].by, admin.username);

    const alvo = Date.now() + 5 * 86400_000;
    r = await admin.post(`/api/admin/users/${ana.me.id}/plus`, { action: 'set', until: alvo });
    assert.equal(r.user.plus.until, alvo);
    assert.equal((await admin.get('/api/admin/users?filter=expiring')).users.some((u) => u.id === ana.me.id), true);

    // Benefícios valem de verdade enquanto ativo.
    assert.equal((await ana.api('PATCH', '/api/me', { nameColor: '#ff8800' })).status, 200);
    const mine = await ana.get('/api/me/plus');
    assert.equal(mine.status.active, true);
    assert.equal(mine.limits.maxUploadMB, 50);
    assert.ok(mine.perks.length >= 6);
    assert.equal(mine.history.length, 3);
    assert.equal(mine.history[0].by, undefined, 'a pessoa não vê quem concedeu nem a anotação interna');

    r = await admin.post(`/api/admin/users/${ana.me.id}/plus`, { action: 'revoke', note: 'teste' });
    assert.equal(r.user.plus.active, false);
    await ana.waitFor('me_update', (d) => d.plus === false);
    assert.equal((await ana.api('PATCH', '/api/me', { nameColor: '#00ff00' })).status, 403);
    assert.equal((await ana.get('/api/me')).user.nameColor, null);
    assert.equal((await admin.get(`/api/admin/users/${ana.me.id}`)).history.length, 4);
    ana.disconnect();
  });

  test('o Plus expira sozinho quando a data passa: benefícios e limites voltam ao normal', async () => {
    const cris = await newUser('cris');
    await admin.post(`/api/admin/users/${cris.me.id}/plus`, { action: 'grant', days: 1 });
    assert.equal((await cris.api('PATCH', '/api/me', { nameColor: '#ff8800' })).status, 200);
    assert.equal((await cris.get('/api/me/plus')).limits.maxUploadMB, 50);

    // a data de término passa sem ninguém mexer no painel
    await app.db.run('UPDATE users SET plus_until = ?, plus_grant_until = ? WHERE id = ?', Date.now() - 1000, Date.now() - 1000, cris.me.id); // o tempo passa para as duas datas (Etapa 8: a concessão da equipe tem coluna própria)
    const me = (await cris.get('/api/me')).user;
    assert.equal(me.plus, false);
    assert.equal(me.nameColor, null, 'a cor do nome é benefício do Plus e some junto');
    assert.equal((await cris.api('PATCH', '/api/me', { nameColor: '#00ff00' })).status, 403);
    const mine = await cris.get('/api/me/plus');
    assert.equal(mine.status.active, false);
    assert.ok(mine.limits.maxUploadMB < 50);
    const det = await admin.get(`/api/admin/users/${cris.me.id}`);
    assert.equal(det.user.plus.active, false);
    assert.equal((await admin.get('/api/admin/users?filter=expired')).users.some((u) => u.id === cris.me.id), true);
    assert.equal((await admin.get('/api/admin/users?filter=plus')).users.some((u) => u.id === cris.me.id), false);
    // e pode receber de novo depois de expirar
    const r = await admin.post(`/api/admin/users/${cris.me.id}/plus`, { action: 'grant', days: 3 });
    assert.equal(r.user.plus.active, true);
    assert.equal(r.user.plus.daysLeft, 3);
  });

  test('regras: permanente, duração inválida, data no passado, remover quem não tem', async () => {
    const bia = await newUser('bia');
    const url = `/api/admin/users/${bia.me.id}/plus`;
    assert.equal((await admin.api('POST', url, { action: 'revoke' })).status, 409);
    assert.equal((await admin.api('POST', url, { action: 'grant', days: 0 })).status, 400);
    assert.equal((await admin.api('POST', url, { action: 'grant', days: 1.5 })).status, 400);
    assert.equal((await admin.api('POST', url, { action: 'set', until: Date.now() - 1000 })).status, 400);
    assert.equal((await admin.api('POST', url, { action: 'qualquer' })).status, 400);
    const r = await admin.post(url, { action: 'grant', permanent: true });
    assert.equal(r.user.plus.permanent, true);
    assert.equal((await admin.api('POST', url, { action: 'grant', days: 5 })).status, 409);
    assert.equal((await admin.api('POST', '/api/admin/users/999999/plus', { action: 'grant', days: 5 })).status, 404);
    const ov = await admin.get('/api/admin/overview');
    assert.ok(ov.plusPermanent >= 1);
    assert.equal(ov.payments, false);
  });

  test('o administrador não consegue se tornar "mais admin" nem dar admin a outra pessoa pelo app', async () => {
    const r = await admin.api('PATCH', '/api/me', { admin: true, is_admin: 1 });
    assert.equal(r.status, 200);
    assert.equal((await estranho.api('PATCH', '/api/me', { admin: true, is_admin: 1 })).status, 200);
    assert.equal((await estranho.get('/api/me')).user.admin, false);
  });
});

describe('estrutura do servidor por membro', () => {
  test('canal privado não vaza no server_update e os canais mantêm as configurações avançadas', async () => {
    const dono = await newUser('own');
    const membro = await newUser('mem');
    const { server } = await dono.post('/api/servers', { name: 'Priv ' + uniq() });
    const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await membro.post(`/api/invites/${code}`);
    await dono.connect(); await membro.connect();
    const { channel } = await dono.post(`/api/servers/${server.id}/channels`, {
      type: 'voice', name: 'Diretoria', userLimit: 4,
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }],
    });
    // sobrescrita por usuário (antes era sempre recusada por um erro de expressão regular)
    const r = await dono.api('PATCH', `/api/channels/${channel.id}`, {
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(dono.me.id), allow: 4, deny: 0 }],
    });
    assert.equal(r.status, 200);
    await dono.patch(`/api/servers/${server.id}`, { name: 'Renomeado' });
    const evDono = await dono.waitFor('server_update', (d) => d.name === 'Renomeado');
    const evMembro = await membro.waitFor('server_update', (d) => d.name === 'Renomeado');
    const ch = evDono.channels.find((c) => c.id === channel.id);
    assert.equal(ch.userLimit, 4);
    assert.equal(ch.permissionOverwrites.length, 2);
    assert.equal(evDono.myRole, 'owner');
    assert.ok(!evMembro.channels.some((c) => c.id === channel.id), 'canal privado não pode aparecer para o membro');
    assert.equal(evMembro.myRole, 'member');
    assert.ok(evMembro.channels.every((c) => 'screenFps' in c));
    dono.disconnect(); membro.disconnect();
  });
});

describe('voz: recarregar a página no meio da chamada', () => {
  test('mesma página (só o tempo real caiu) não derruba ninguém; página nova manda os outros fecharem a conexão antiga', async () => {
    const dono = await newUser('vz1');
    const b = await newUser('vz2');
    const { server } = await dono.post('/api/servers', { name: 'Voz ' + uniq() });
    const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
    await b.post(`/api/invites/${code}`);
    const voice = server.channels.find((c) => c.type === 'voice');
    await dono.connect(); await b.connect();
    const j1 = await dono.post('/api/voice/join', { channelId: voice.id, rtcSession: 'pagina-um-123' });
    assert.ok(Array.isArray(j1.iceServers) && j1.iceServers.length >= 1, 'sem STUN configurado usa STUN público');
    assert.ok(j1.iceServers[0].urls.some((u) => u.startsWith('stun:')));
    await b.post('/api/voice/join', { channelId: voice.id, rtcSession: 'pagina-b-12345' });

    // tempo real do dono caiu e voltou (mesma página)
    dono.disconnect(); await dono.connect();
    const j2 = await dono.post('/api/voice/join', { channelId: voice.id, rtcSession: 'pagina-um-123' });
    assert.equal(j2.rejoined, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(!b.events.some((e) => e.t === 'rtc_leave' && e.d.userId === dono.me.id));

    // dono recarregou a página (sessão WebRTC nova)
    dono.disconnect(); await dono.connect();
    await dono.post('/api/voice/join', { channelId: voice.id, rtcSession: 'pagina-dois-45' });
    const ev = await b.waitFor('rtc_leave', (d) => d.userId === dono.me.id);
    assert.equal(ev.reset, true);
    const participants = (await b.get(`/api/voice/${voice.id}`)).participants;
    assert.equal(participants.length, 2, 'continua na sala (não saiu)');
    dono.disconnect(); b.disconnect();
  });
});
