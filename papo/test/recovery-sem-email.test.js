// Sem SMTP/PUBLIC_URL: a recuperação por e-mail NÃO é simulada.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';

describe('sem e-mail configurado (nada é simulado)', () => {
  let app;
  before(async () => { app = await startApp({ PUBLIC_URL: '' }, { mail: false }); });
  after(async () => { await app.stop(); });

  test('a recuperação responde 503 com explicação clara e a UI é avisada', async () => {
    const c = new Client(app.base);
    const r = await c.api('POST', '/api/auth/forgot', { email: 'a@example.com' });
    assert.equal(r.status, 503);
    assert.match(r.data.error, /não está disponível/);
    assert.equal((await c.api('GET', '/api/features')).data.emailRecovery, false);
    const u = await c.register(uniq('sm'));
    assert.equal((await u.api('POST', '/api/me/email', { email: 'a@example.com', password: u.password })).status, 503);
  });
});
