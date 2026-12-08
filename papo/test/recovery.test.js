// Recuperação de senha e verificação de e-mail (fluxo completo, com o e-mail capturado em memória).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';

describe('com e-mail configurado', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.stop(); });

  const tokenFrom = (mail) => /token=([A-Za-z0-9_-]{43})/.exec(mail.text)[1];
  const lastMail = () => app.mails.at(-1);

  test('fluxo completo: confirmar e-mail → "esqueci a senha" → nova senha → sessões antigas caem', async () => {
    const pc = await new Client(app.base, 'pc').register(uniq('rec'), 'senha-antiga-123');
    const celular = new Client(app.base, 'celular');
    await celular.login(pc.username, 'senha-antiga-123');
    const email = `${uniq('p')}@example.com`;

    // 1) e-mail ainda não confirmado: pedido de recuperação responde igual, mas NÃO envia nada
    await pc.post('/api/me/email', { email, password: pc.password });
    const verify = lastMail();
    assert.equal(verify.to, email);
    const before = app.mails.length;
    const anon = new Client(app.base, 'anon');
    assert.equal((await anon.api('POST', '/api/auth/forgot', { email })).status, 200);
    assert.equal(app.mails.length, before, 'e-mail não confirmado não recebe link de recuperação');

    // 2) confirma o e-mail pelo link
    assert.match(verify.text, /verificar-email\?token=/);
    assert.equal((await anon.api('POST', '/api/auth/verify-email', { token: tokenFrom(verify) })).status, 200);
    assert.equal((await anon.api('POST', '/api/auth/verify-email', { token: tokenFrom(verify) })).status, 400, 'link de uso único');

    // 3) esqueci a senha
    assert.equal((await anon.api('POST', '/api/auth/forgot', { email })).status, 200);
    const reset = lastMail();
    assert.equal(reset.to, email);
    assert.match(reset.text, /^Redefinir sua senha/);
    assert.match(reset.html, /Escolher nova senha/);
    const token = tokenFrom(reset);
    assert.match(reset.text, new RegExp('http://papo.test/redefinir-senha\\?token='));

    // 4) senha fraca é recusada SEM gastar o token
    assert.equal((await anon.api('POST', '/api/auth/reset', { token, password: '123' })).status, 400);
    assert.equal((await anon.api('POST', '/api/auth/reset', { token: 'x'.repeat(43), password: 'nova-senha-forte-1' })).status, 400);
    assert.equal((await anon.api('POST', '/api/auth/reset', { token, password: 'nova-senha-forte-1' })).status, 200);

    // 5) o token não pode ser reutilizado; senha antiga não vale; sessões antigas caíram
    assert.equal((await anon.api('POST', '/api/auth/reset', { token, password: 'outra-senha-forte-2' })).status, 400);
    assert.equal((await new Client(app.base).api('POST', '/api/auth/login', { username: pc.username, password: 'senha-antiga-123' })).status, 401);
    assert.equal((await pc.api('GET', '/api/me')).status, 401);
    assert.equal((await celular.api('GET', '/api/me')).status, 401);
    await new Client(app.base).login(pc.username, 'nova-senha-forte-1');
  });

  test('resposta idêntica para e-mail existente e inexistente (não revela contas)', async () => {
    const c = new Client(app.base);
    const a = await c.api('POST', '/api/auth/forgot', { email: 'ninguem-' + uniq() + '@example.com' });
    assert.equal(a.status, 200);
    assert.deepEqual(a.data, { ok: true });
    assert.equal((await c.api('POST', '/api/auth/forgot', { email: 'invalido' })).status, 400);
  });

  test('limite de pedidos por e-mail (3/hora)', async () => {
    const email = `${uniq('lim')}@example.com`;
    const r = [];
    for (let i = 0; i < 4; i++) r.push((await new Client(app.base).api('POST', '/api/auth/forgot', { email })).status);
    assert.deepEqual(r, [200, 200, 200, 429]);
  });

  test('link expirado não funciona', async () => {
    const u = await new Client(app.base).register(uniq('exp'));
    const email = `${uniq('e')}@example.com`;
    await u.post('/api/me/email', { email, password: u.password });
    await new Client(app.base).api('POST', '/api/auth/verify-email', { token: tokenFrom(lastMail()) });
    await new Client(app.base).api('POST', '/api/auth/forgot', { email });
    const token = tokenFrom(lastMail());
    await app.db.run("UPDATE email_tokens SET expires_at = ? WHERE purpose = 'reset'", Date.now() - 1);
    assert.equal((await new Client(app.base).api('POST', '/api/auth/reset', { token, password: 'nova-senha-forte-1' })).status, 400);
  });

  test('e-mail confirmado numa conta não pode ser usado em outra', async () => {
    const a = await new Client(app.base).register(uniq('dupa'));
    const b = await new Client(app.base).register(uniq('dupb'));
    const email = `${uniq('d')}@example.com`;
    await a.post('/api/me/email', { email, password: a.password });
    await new Client(app.base).api('POST', '/api/auth/verify-email', { token: tokenFrom(lastMail()) });
    assert.equal((await b.api('POST', '/api/me/email', { email, password: b.password })).status, 409);
    assert.equal((await b.api('POST', '/api/me/email', { email: 'x@example.com', password: 'senha-errada' })).status, 403);
  });

  test('e-mail informado no cadastro dispara a confirmação', async () => {
    const before = app.mails.length;
    const email = `${uniq('reg')}@example.com`;
    await new Client(app.base).register(uniq('reg'), 'senha-forte-123', { email });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(app.mails.length, before + 1);
    assert.equal(lastMail().to, email);
  });

  test('remover o e-mail (LGPD): exige a senha, apaga o endereço e invalida links pendentes', async () => {
    const u = await new Client(app.base).register(uniq('rm'));
    const email = `${uniq('rm')}@example.com`;
    await u.post('/api/me/email', { email, password: u.password });
    const pendingToken = tokenFrom(lastMail());
    assert.equal((await u.api('DELETE', '/api/me/email', { password: 'senha-errada' })).status, 403);
    assert.equal((await u.api('GET', '/api/me')).data.user.email, email, 'senha errada não remove');
    assert.equal((await u.api('DELETE', '/api/me/email', { password: u.password })).status, 200);
    const me = (await u.api('GET', '/api/me')).data.user;
    assert.equal(me.email, null);
    assert.equal(me.emailVerified, false);
    // o link de confirmação que estava pendente não funciona mais
    assert.equal((await new Client(app.base).api('POST', '/api/auth/verify-email', { token: pendingToken })).status, 400);
    const row = await app.db.get('SELECT email FROM users WHERE id = ?', me.id);
    assert.equal(row.email, null);
    // a exportação LGPD não traz mais o e-mail
    const exp = await u.api('GET', '/api/me/export');
    assert.equal(JSON.parse(typeof exp.data === 'string' ? exp.data : JSON.stringify(exp.data)).conta.email, null);
  });

  test('/api/features informa que a recuperação por e-mail está ativa', async () => {
    assert.equal((await new Client(app.base).api('GET', '/api/features')).data.emailRecovery, true);
  });
});

