// Perfis (Etapa 6): o que os outros veem (sem dado privado), quem pode ver, quem pode mudar o quê, imagens do
// perfil (dono do arquivo, tipo, recorte em WebP, animação só com Plus), validação de campos e benefícios do Plus
// conferidos no servidor — nada disso depende da interface.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
let admin;
before(async () => {
  app = await startApp({ ADMIN_USER_IDS: '1' });
  admin = await new Client(app.base, 'admin').register(uniq('adm'));
});
after(async () => { await app?.stop(); });

const newUser = (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));
const givePlus = (c, days = 30) => admin.post(`/api/admin/users/${c.me.id}/plus`, { action: 'grant', days });
/** Duas pessoas no mesmo servidor: uma pode ver o perfil da outra. */
async function pair() {
  const a = await newUser('ana');
  const b = await newUser('bia');
  const { server } = await a.post('/api/servers', { name: 'Perfis ' + uniq() });
  const { invite } = await a.post(`/api/servers/${server.id}/invites`, {});
  await b.post(`/api/invites/${invite.code}`);
  return { a, b, server };
}

// WebP 1×1 sem perda (o formato que a janela de recorte gera) e WebP "animado" (VP8X com a marca de animação).
const WEBP_1X1 = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
function webpAnimated() {
  const vp8x = Buffer.alloc(18);
  vp8x.write('VP8X', 0, 'ascii'); vp8x.writeUInt32LE(10, 4); vp8x[8] = 0x02; // flags: animação
  const anim = Buffer.alloc(14);
  anim.write('ANIM', 0, 'ascii'); anim.writeUInt32LE(6, 4);
  const body = Buffer.concat([Buffer.from('WEBP', 'ascii'), vp8x, anim]);
  const head = Buffer.alloc(8); head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
// GIF de 2 quadros (animado).
function gifAnimated() {
  const parts = [Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0])];
  for (let i = 0; i < 2; i++) parts.push(Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 0x01, 0]));
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

const PRIVATE_FIELDS = ['email', 'emailVerified', 'settings', 'plusUntil', 'plusStatus', 'rawNameColor', 'rawAvatarFrame', 'presenceSetting', 'admin', 'owner'];

describe('perfis: o que os outros veem', () => {
  test('perfil de outra pessoa não traz nenhum dado privado (e-mail, preferências, validade do Plus, cargo de admin…)', async () => {
    const { a, b } = await pair();
    await a.patch('/api/me', { bio: 'Oi!', customStatus: 'Trabalhando', accentColor: '#13879b' });
    const { user, mutualServers } = await b.get(`/api/users/${a.me.id}`);
    for (const f of PRIVATE_FIELDS) assert.equal(f in user, false, `campo privado "${f}" não pode aparecer`);
    assert.equal(user.bio, 'Oi!');
    assert.equal(user.customStatus, 'Trabalhando');
    assert.equal(user.accentColor, '#13879b');
    assert.equal(typeof user.createdAt, 'number');
    assert.equal(mutualServers.length, 1);
    // e a própria pessoa continua vendo o que é dela
    const self = (await a.get('/api/me')).user;
    assert.ok('settings' in self && 'presenceSetting' in self);
  });

  test('sem servidor, conversa ou amizade em comum, o perfil não existe para a outra pessoa (404)', async () => {
    const a = await newUser('sol');
    const stranger = await newUser('est');
    const r = await stranger.api('GET', `/api/users/${a.me.id}`);
    assert.equal(r.status, 404);
    assert.equal(JSON.stringify(r.data).includes(a.me.username), false, 'a resposta não revela nada do perfil');
    // depois da amizade aceita, passa a ver
    await a.post('/api/friends/request', { userId: stranger.me.id });
    await stranger.post(`/api/friends/${a.me.id}/accept`);
    assert.equal((await stranger.get(`/api/users/${a.me.id}`)).user.id, a.me.id);
  });

  test('"Invisível" aparece como offline para os outros, e a atividade some', async () => {
    const { a, b } = await pair();
    await a.connect();
    await a.patch('/api/me', { presence: 'invisible' });
    const seen = (await b.get(`/api/users/${a.me.id}`)).user;
    assert.equal(seen.presence, 'offline');
    assert.equal(seen.activity, null);
    assert.equal((await a.get('/api/me')).user.presence, 'invisible');
    a.disconnect();
  });
});

describe('perfis: quem pode mudar o quê', () => {
  test('não existe forma de editar o perfil de outra pessoa', async () => {
    const { a, b } = await pair();
    for (const m of ['PATCH', 'PUT', 'POST']) {
      const r = await b.api(m, `/api/users/${a.me.id}`, { displayName: 'Invadido', bio: 'x' });
      assert.ok(r.status === 404 || r.status === 405, `${m} /api/users/:id -> ${r.status}`);
    }
    const seen = (await b.get(`/api/users/${a.me.id}`)).user;
    assert.notEqual(seen.displayName, 'Invadido');
  });

  test('imagem de outra pessoa não vira o meu avatar nem o meu banner', async () => {
    const { a, b } = await pair();
    const hers = (await a.upload('avatar', PNG_1X1, 'a.png')).data;
    const herBanner = (await a.upload('banner', PNG_1X1, 'b.png')).data;
    assert.equal((await b.api('PATCH', '/api/me', { avatar: hers.id })).status, 400);
    assert.equal((await b.api('PATCH', '/api/me', { banner: herBanner.id })).status, 400);
    // mesmo depois que ela usa a imagem, continua recusado
    await a.patch('/api/me', { avatar: hers.id });
    assert.equal((await b.api('PATCH', '/api/me', { avatar: hers.id })).status, 400);
    assert.equal((await b.get('/api/me')).user.avatar, null);
  });

  test('cada envio só serve para o seu tipo: anexo ou banner não viram avatar', async () => {
    const c = await newUser('tip');
    const att = (await c.upload('attachment', PNG_1X1, 'x.png')).data;
    const ban = (await c.upload('banner', PNG_1X1, 'b.png')).data;
    assert.equal((await c.api('PATCH', '/api/me', { avatar: att.id })).status, 400);
    assert.equal((await c.api('PATCH', '/api/me', { avatar: ban.id })).status, 400);
    assert.equal((await c.patch('/api/me', { banner: ban.id })).user.banner, ban.id);
  });

  test('a imagem recortada (WebP) é aceita como avatar e banner; tipo inválido é recusado', async () => {
    const c = await newUser('wbp');
    const av = await c.upload('avatar', WEBP_1X1, 'avatar.webp');
    assert.equal(av.status, 200, JSON.stringify(av.data));
    assert.equal(av.data.animated, false);
    const bn = await c.upload('banner', WEBP_1X1, 'banner.webp');
    assert.equal(bn.status, 200);
    const { user } = await c.patch('/api/me', { avatar: av.data.id, banner: bn.data.id });
    assert.equal(user.avatar, av.data.id);
    assert.equal(user.banner, bn.data.id);
    const file = await c.raw('GET', '/files/' + av.data.id);
    assert.equal(file.headers.get('content-type'), 'image/webp');
    assert.equal((await c.upload('banner', Buffer.from('%PDF-1.4 não é imagem'), 'x.pdf')).status, 415);
  });

  test('WebP e GIF animados: recusados sem Plus (no envio, no servidor), aceitos com Plus', async () => {
    const c = await newUser('ani');
    for (const [bytes, name] of [[webpAnimated(), 'a.webp'], [gifAnimated(), 'a.gif']]) {
      const r = await c.upload('avatar', bytes, name);
      assert.equal(r.status, 403, name);
      assert.match(r.data.error, /Papo Plus/);
      assert.equal((await c.upload('banner', bytes, name)).status, 403, 'banner ' + name);
    }
    await givePlus(c);
    const ok = await c.upload('banner', webpAnimated(), 'a.webp');
    assert.equal(ok.status, 200);
    assert.equal(ok.data.animated, true);
    assert.equal((await c.patch('/api/me', { banner: ok.data.id })).user.banner, ok.data.id);
  });
});

describe('perfis: validação dos campos (no servidor)', () => {
  test('nome vazio ou longo, bio e status acima do limite e cor inválida são recusados sem mudar nada', async () => {
    const c = await newUser('val');
    await c.patch('/api/me', { displayName: 'Nome Bom', bio: 'bio boa', customStatus: 'ok' });
    const bad = [
      { displayName: '' }, { displayName: '   ' }, { displayName: 'x'.repeat(33) },
      { bio: 'x'.repeat(191) }, { customStatus: 'x'.repeat(129) },
      { accentColor: 'vermelho' }, { accentColor: '#12345' }, { accentColor: 'url(javascript:alert(1))' },
    ];
    for (const body of bad) {
      const r = await c.api('PATCH', '/api/me', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(r.data.error, 'mensagem de erro');
    }
    const me = (await c.get('/api/me')).user;
    assert.equal(me.displayName, 'Nome Bom');
    assert.equal(me.bio, 'bio boa');
    assert.equal(me.customStatus, 'ok');
    // limites exatos passam; bio guarda quebras de linha; status e cor podem ser limpos
    const { user } = await c.patch('/api/me', { displayName: 'x'.repeat(32), bio: 'linha 1\nlinha 2' + 'y'.repeat(175), customStatus: '', accentColor: null });
    assert.equal(user.displayName.length, 32);
    assert.ok(user.bio.startsWith('linha 1\nlinha 2'));
    assert.equal(user.bio.length, 190);
    assert.ok(!user.customStatus);
    assert.equal(user.accentColor, null);
  });

  test('bio com HTML é guardada como texto (a interface nunca a interpreta)', async () => {
    const { a, b } = await pair();
    await a.patch('/api/me', { bio: '<img src=x onerror=alert(1)> **negrito**' });
    assert.equal((await b.get(`/api/users/${a.me.id}`)).user.bio, '<img src=x onerror=alert(1)> **negrito**');
  });
});

describe('perfis: Papo Plus conferido no servidor', () => {
  test('cor do nome: conta gratuita é recusada (403); com Plus, todos veem; sem Plus de novo, some para os outros', async () => {
    const { a, b } = await pair();
    const r = await a.api('PATCH', '/api/me', { nameColor: '#ffa94d' });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /Papo Plus/);
    assert.equal((await b.get(`/api/users/${a.me.id}`)).user.nameColor, null);
    // limpar a cor é sempre permitido (não é benefício)
    assert.equal((await a.api('PATCH', '/api/me', { nameColor: null })).status, 200);
    await givePlus(a);
    await a.patch('/api/me', { nameColor: '#ffa94d' });
    assert.equal((await b.get(`/api/users/${a.me.id}`)).user.nameColor, '#ffa94d');
    assert.equal((await b.get(`/api/users/${a.me.id}`)).user.plus, true);
    await admin.post(`/api/admin/users/${a.me.id}/plus`, { action: 'revoke' });
    const after = (await b.get(`/api/users/${a.me.id}`)).user;
    assert.equal(after.plus, false);
    assert.equal(after.nameColor, null, 'sem Plus, a cor do nome não aparece para ninguém');
  });

  test('o que é gratuito continua gratuito: avatar, banner, cor do perfil, bio, status e molduras gratuitas', async () => {
    const c = await newUser('gra');
    const av = (await c.upload('avatar', PNG_1X1, 'a.png')).data;
    const bn = (await c.upload('banner', PNG_1X1, 'b.png')).data;
    const { user } = await c.patch('/api/me', { avatar: av.id, banner: bn.id, accentColor: '#c2417f', bio: 'Grátis', customStatus: 'De boa', avatarFrame: 'sakura' });
    assert.equal(user.plus, false);
    assert.equal(user.avatar, av.id);
    assert.equal(user.banner, bn.id);
    assert.equal(user.accentColor, '#c2417f');
    assert.equal(user.avatarFrame, 'sakura');
  });

  test('limite de tamanho das imagens do perfil continua o mesmo (8 MB sem Plus, 16 MB com Plus)', async () => {
    const c = await newUser('lim');
    const big = Buffer.concat([PNG_1X1, Buffer.alloc(8 * 1048576 + 10)]);
    assert.equal((await c.upload('avatar', big, 'g.png')).status, 413);
    await givePlus(c);
    assert.equal((await c.upload('avatar', big, 'g.png')).status, 200, 'com Plus, 8 MB e pouco passa');
    const huge = Buffer.concat([PNG_1X1, Buffer.alloc(16 * 1048576 + 10)]);
    assert.equal((await c.upload('banner', huge, 'h.png')).status, 413, 'mesmo com Plus, o perfil para em 16 MB');
  });
});
