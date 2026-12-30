// Molduras de perfil: catálogo igual no servidor e no app, permissão conferida no servidor (gratuitas x Papo Plus),
// persistência, como os outros veem, expiração do Plus (some para todos e volta ao renovar) e aviso em tempo real.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';
import { FRAMES as SERVER_FRAMES } from '../server/frames.js';
import { FRAMES as APP_FRAMES } from '../public/js/frames.js';

let app;
let admin;
before(async () => {
  app = await startApp({ ADMIN_USER_IDS: '1' });
  admin = await new Client(app.base, 'admin').register(uniq('adm'));
});
after(async () => { await app?.stop(); });

const newUser = (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));
/** Duas pessoas no mesmo servidor (para uma poder ver o perfil da outra). */
async function pair() {
  const a = await newUser('ana');
  const b = await newUser('bia');
  const { server } = await a.post('/api/servers', { name: 'Molduras ' + uniq() });
  const { invite } = await a.post(`/api/servers/${server.id}/invites`, {});
  await b.post(`/api/invites/${invite.code}`);
  return { a, b };
}
const seenBy = async (viewer, target) => (await viewer.get(`/api/users/${target.me.id}`)).user.avatarFrame;
const givePlus = (c, days = 30) => admin.post(`/api/admin/users/${c.me.id}/plus`, { action: 'grant', days });

describe('molduras de perfil', () => {
  test('o catálogo do app é o mesmo do servidor: 8 molduras, 3 gratuitas e 5 do Plus', () => {
    assert.equal(SERVER_FRAMES.length, 8);
    assert.deepEqual(APP_FRAMES.map((f) => [f.id, f.plus]), SERVER_FRAMES.map((f) => [f.id, f.plus]));
    assert.equal(SERVER_FRAMES.filter((f) => !f.plus).length, 3);
    assert.equal(SERVER_FRAMES.filter((f) => f.plus).length, 5);
  });

  test('conta gratuita: equipa as 3 gratuitas; as 5 do Plus são recusadas pelo servidor; moldura inventada é recusada', async () => {
    const { a, b } = await pair();
    for (const f of SERVER_FRAMES.filter((x) => !x.plus)) {
      const r = await a.patch('/api/me', { avatarFrame: f.id });
      assert.equal(r.user.avatarFrame, f.id);
      assert.equal(await seenBy(b, a), f.id, `a outra pessoa vê ${f.id}`);
    }
    for (const f of SERVER_FRAMES.filter((x) => x.plus)) {
      const r = await a.api('PATCH', '/api/me', { avatarFrame: f.id });
      assert.equal(r.status, 403, f.id);
      assert.match(r.data.error, /Papo Plus/);
    }
    assert.equal((await a.api('PATCH', '/api/me', { avatarFrame: 'dourada-falsa' })).status, 400);
    assert.equal((await a.api('PATCH', '/api/me', { avatarFrame: { id: 'aurora' } })).status, 400);
    // a recusa não mexeu na moldura que já estava salva
    assert.equal((await a.get('/api/me')).user.avatarFrame, 'sakura');
    // tirar a moldura
    assert.equal((await a.patch('/api/me', { avatarFrame: null })).user.avatarFrame, null);
    assert.equal(await seenBy(b, a), null);
  });

  test('com Plus: equipa e remove todas as 8; os outros veem cada uma', async () => {
    const { a, b } = await pair();
    await givePlus(a);
    for (const f of SERVER_FRAMES) {
      assert.equal((await a.patch('/api/me', { avatarFrame: f.id })).user.avatarFrame, f.id);
      assert.equal(await seenBy(b, a), f.id);
    }
    assert.equal((await a.patch('/api/me', { avatarFrame: '' })).user.avatarFrame, null);
  });

  test('a moldura fica salva: sair e entrar de novo (outro aparelho) mantém a escolha', async () => {
    const a = await newUser('per');
    await a.patch('/api/me', { avatarFrame: 'orbita' });
    await a.post('/api/auth/logout');
    assert.equal((await a.api('GET', '/api/me')).status, 401);
    await a.login();
    assert.equal((await a.get('/api/me')).user.avatarFrame, 'orbita');
    const outro = new Client(app.base, 'outro-aparelho');
    await outro.login(a.username, a.password);
    assert.equal((await outro.get('/api/me')).user.avatarFrame, 'orbita');
    // e entra na exportação de dados da própria pessoa
    const exp = await a.api('GET', '/api/me/export');
    assert.equal(exp.status, 200);
    assert.equal(JSON.parse(typeof exp.data === 'string' ? exp.data : JSON.stringify(exp.data)).conta.moldura, 'orbita');
  });

  test('Plus vencido: a moldura exclusiva some para todos (o servidor não a devolve), não dá para equipar outra e volta ao renovar', async () => {
    const { a, b } = await pair();
    await givePlus(a);
    await a.patch('/api/me', { avatarFrame: 'realeza' });
    assert.equal(await seenBy(b, a), 'realeza');

    await app.db.run('UPDATE users SET plus_until = ?, plus_grant_until = ? WHERE id = ?', Date.now() - 1000, Date.now() - 1000, a.me.id); // o tempo passa para as duas datas (Etapa 8: a concessão da equipe tem coluna própria)
    const me = (await a.get('/api/me')).user;
    assert.equal(me.plus, false);
    assert.equal(me.avatarFrame, null, 'a própria pessoa também não aparece com ela');
    assert.equal(me.rawAvatarFrame, 'realeza', 'a escolha continua guardada (para voltar se renovar)');
    assert.equal(await seenBy(b, a), null, 'os outros não veem mais');
    assert.equal((await a.api('PATCH', '/api/me', { avatarFrame: 'neon' })).status, 403);
    assert.equal((await a.patch('/api/me', { avatarFrame: 'aurora' })).user.avatarFrame, 'aurora', 'gratuita continua liberada');
    await a.patch('/api/me', { avatarFrame: null });

    // renovou: pode equipar de novo
    await givePlus(a, 5);
    assert.equal((await a.patch('/api/me', { avatarFrame: 'realeza' })).user.avatarFrame, 'realeza');
    assert.equal(await seenBy(b, a), 'realeza');
  });

  test('quando o Plus vence sozinho, quem está com o app aberto recebe o perfil atualizado (sem a moldura)', async () => {
    const { a, b } = await pair();
    await givePlus(a);
    await a.patch('/api/me', { avatarFrame: 'nebulosa' });
    await b.connect();
    await a.connect();
    const { announcePlusExpirations } = await import('../server/app.js');
    await app.db.run('UPDATE users SET plus_until = ?, plus_grant_until = ? WHERE id = ?', Date.now() - 500, Date.now() - 500, a.me.id); // o tempo passa para as duas datas (Etapa 8: a concessão da equipe tem coluna própria)
    const ids = await announcePlusExpirations();
    assert.ok(ids.includes(a.me.id));
    const ev = await b.waitFor('user_update', (d) => d.id === a.me.id);
    assert.equal(ev.avatarFrame, null);
    assert.equal(ev.plus, false);
    const mine = await a.waitFor('me_update', (d) => d.id === a.me.id);
    assert.equal(mine.avatarFrame, null);
    assert.equal(mine.rawAvatarFrame, 'nebulosa');
    // não avisa de novo a mesma expiração
    assert.ok(!(await announcePlusExpirations()).includes(a.me.id));
    a.disconnect(); b.disconnect();
  });

  test('a lista de benefícios do Plus mostra as molduras exclusivas', async () => {
    const a = await newUser('ben');
    const { perks } = await a.get('/api/me/plus');
    assert.ok(perks.some((p) => p.key === 'frames' && /5 molduras/.test(p.text)));
  });
});
