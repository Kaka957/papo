// Etapa 8: Papo Plus pago. Núcleo de cobrança (server/billing.js) com o provedor DE TESTE (billing-provedor-teste.js):
// nenhum dinheiro, nenhuma rede, nenhuma credencial. Cenários do pedido: aprovado, recusado, aviso repetido, aviso
// inválido, expiração, cancelamento, reembolso, contestação, falha de comunicação e manipulação pelo cliente — e a
// separação entre a concessão da equipe e o período pago.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';
import { createTestProvider } from './billing-provedor-teste.js';

const DAY = 86400_000;
let app;
let tp;
let billing;
let admin;
before(async () => {
  app = await startApp({ ADMIN_USER_IDS: '1', BILLING_PROVIDER: 'teste', PLUS_PLANS: 'mensal:30:1490,anual:365:14900:recorrente' });
  billing = await import('../server/billing.js');
  tp = createTestProvider();
  billing.registerProvider(tp.provider);
  admin = await new Client(app.base, 'admin').register(uniq('adm')); // id 1 = administradora pelo ambiente
});
after(async () => { await app.stop(); });

const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 3)));
let refSeq = 0;
const ref = (p) => `${p}_${Date.now().toString(36)}_${++refSeq}`;
/** A pessoa abre o pagamento; devolve a referência do pedido (o que o provedor manda de volta). */
async function checkout(c, plan = 'mensal') {
  const r = await c.post('/api/billing/checkout', { plan });
  const id = r.url.split('/').pop();
  return { url: r.url, id };
}
/** O provedor aprova (ou muda) um pagamento e avisa o Papo. */
async function pay(c, fields = {}, { plan = 'mensal', checkoutId } = {}) {
  const co = checkoutId || (await checkout(c, plan)).id;
  const pref = fields.ref || ref('pay');
  tp.setPayment(pref, { status: 'approved', amountCents: plan === 'anual' ? 14900 : 1490, checkoutRef: co, ...fields });
  const res = await tp.notify(app.base, { type: 'payment', ref: pref });
  return { pref, co, res };
}
const plusOf = async (c) => (await c.get('/api/me/plus'));
const userRow = (id) => app.db.get('SELECT plus_until, plus_grant_until, plus_paid_until FROM users WHERE id = ?', id);
const near = (a, b, tol = 60_000) => Math.abs(Number(a) - Number(b)) < tol;

describe('Papo Plus pago (Etapa 8)', () => {
  test('sem provedor ativo: nada de assinatura — página diz "manual", abrir pagamento 503, webhook 404', async () => {
    const c = await newUser('sem');
    billing.unregisterProvider('teste');
    try {
      const p = await plusOf(c);
      assert.equal(p.billing.available, false);
      assert.deepEqual(p.billing.plans, []);
      assert.equal(p.howToGet, 'manual');
      assert.equal((await c.api('POST', '/api/billing/checkout', { plan: 'mensal' })).status, 503);
      assert.equal((await tp.notify(app.base, { type: 'payment', ref: 'x' })).status, 404);
      assert.equal((await c.get('/api/me')).user.plus, false);
    } finally {
      billing.registerProvider(tp.provider);
    }
    const p = await plusOf(c);
    assert.equal(p.billing.available, true);
    assert.deepEqual(p.billing.plans.map((x) => [x.id, x.days, x.priceCents, x.recurring]), [['mensal', 30, 1490, false], ['anual', 365, 14900, true]]);
    assert.equal(p.howToGet, 'assinatura');
    assert.equal((await c.get('/api/me')).billing, undefined, 'a disponibilidade vem na inicialização e na página do Plus');
  });

  test('abrir pagamento: ao provedor vão só a referência, o plano e o valor; clique duplo reaproveita; nada de Plus ainda', async () => {
    const c = await newUser('abre');
    const before = tp.checkouts.length;
    const a = await c.post('/api/billing/checkout', { plan: 'mensal' });
    assert.match(a.url, /^https:\/\/pagamento\.teste\/pagar\/[A-Za-z0-9_-]{24}$/);
    const sent = tp.checkouts.at(-1);
    assert.equal(tp.checkouts.length, before + 1);
    assert.deepEqual(Object.keys(sent).sort(), ['checkoutId', 'plan', 'returnUrl']);
    assert.deepEqual(sent.plan, { id: 'mensal', days: 30, priceCents: 1490, currency: 'BRL', recurring: false });
    assert.ok(!JSON.stringify(sent).includes(c.username), 'nome de usuário não vai ao provedor');
    const again = await c.post('/api/billing/checkout', { plan: 'mensal' });
    assert.equal(again.url, a.url);
    assert.equal(again.reused, true);
    assert.equal(tp.checkouts.length, before + 1, 'não abriu outro pagamento');
    assert.equal((await c.api('POST', '/api/billing/checkout', { plan: 'gratis' })).status, 400);
    assert.equal((await c.api('POST', '/api/billing/checkout', { plan: { id: 'mensal' } })).status, 400);
    assert.equal((await c.get('/api/me')).user.plus, false, 'abrir o pagamento não dá Plus');
    tp.down.checkout = true;
    try {
      const r = await c.api('POST', '/api/billing/checkout', { plan: 'anual' });
      assert.equal(r.status, 502);
      assert.match(r.data.error, /Nada foi cobrado/);
    } finally { tp.down.checkout = false; }
  });

  test('pagamento aprovado (confirmado na consulta ao provedor): Plus por 30 dias, histórico e tempo real', async () => {
    const c = await newUser('paga');
    await c.connect();
    const { pref, res } = await pay(c);
    assert.equal(res.status, 200);
    assert.match(res.data.result, /pagamento approved/);
    const ev = await c.waitFor('me_update', (d) => d.plus === true);
    assert.equal(ev.plus, true);
    const p = await plusOf(c);
    assert.equal(p.status.active, true);
    assert.equal(p.origin.source, 'pagamento');
    assert.ok(near(p.origin.paidUntil, Date.now() + 30 * DAY));
    assert.equal(p.history[0].action, 'paid');
    assert.equal(p.history[0].source, 'payment');
    assert.equal(p.billing.payments.length, 1);
    const pmt = p.billing.payments[0];
    assert.equal(pmt.status, 'approved');
    assert.equal(pmt.amountCents, 1490);
    assert.ok(near(pmt.periodEnd, Date.now() + 30 * DAY));
    assert.equal(pmt.providerRef, undefined, 'a referência do provedor fica só para a equipe');
    assert.ok(!JSON.stringify(p).includes(pref));
    // os benefícios valem de verdade (conferidos no servidor)
    assert.equal((await c.api('PATCH', '/api/me', { nameColor: '#33aaff' })).status, 200);
    // quem vê o perfil (servidor em comum) vê o selo, e nada do pagamento nem de onde vem o Plus
    const other = await newUser('ver');
    const { server } = await c.post('/api/servers', { name: 'Sala' });
    const { invite } = await c.post(`/api/servers/${server.id}/invites`, {});
    await other.post(`/api/invites/${invite.code}`, {});
    const seen = (await other.get(`/api/users/${c.me.id}`)).user;
    assert.equal(seen.plus, true);
    assert.ok(!/paid|grant|amount|payment|until|origin|billing/i.test(Object.keys(seen).join(',')), Object.keys(seen).join(','));
  });

  test('aviso repetido (mesmo evento) é processado uma vez; outro evento do mesmo pagamento não muda nada', async () => {
    const c = await newUser('rep');
    const { pref, res } = await pay(c);
    const row1 = await userRow(c.me.id);
    const grants = async () => Number((await app.db.get('SELECT COUNT(*) AS c FROM plus_grants WHERE user_id = ?', c.me.id)).c);
    const n = await grants();
    const evId = (await app.db.get('SELECT event_id FROM billing_events WHERE ref = ?', pref)).event_id;
    const dup = await tp.notify(app.base, { id: evId, type: 'payment', ref: pref });
    assert.equal(dup.status, 200);
    assert.equal(dup.data.duplicate, true);
    const other = await tp.notify(app.base, { type: 'payment', ref: pref });
    assert.equal(other.status, 200);
    assert.match(other.data.result, /sem mudança/);
    const row2 = await userRow(c.me.id);
    assert.equal(Number(row2.plus_paid_until), Number(row1.plus_paid_until), 'o mesmo pagamento não soma duas vezes');
    assert.equal(await grants(), n);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS c FROM plus_payments WHERE provider_ref = ?', pref)).c), 1);
    assert.equal(res.status, 200);
  });

  test('aviso inválido é recusado (401) e nada muda: sem assinatura, chave errada, corpo adulterado, fora do prazo', async () => {
    const c = await newUser('inv');
    const { id } = await checkout(c);
    const pref = ref('pay');
    tp.setPayment(pref, { status: 'approved', amountCents: 1490, checkoutRef: id });
    const body = { id: 'ev_forjado', type: 'payment', ref: pref };
    const raw = JSON.stringify(body);
    const cases = [
      ['sem assinatura', { signature: null }],
      ['assinatura qualquer', { signature: 't=1,v1=abc' }],
      ['chave errada', { signature: tp.sign(raw, Date.now(), 'outra-chave') }],
      ['corpo adulterado (assinado outro corpo)', { signature: tp.sign(JSON.stringify({ ...body, ref: 'outro' })) }],
      ['fora do prazo (aviso velho reenviado)', { t: Date.now() - 10 * 60_000 }],
    ];
    for (const [label, opts] of cases) {
      const r = await tp.notify(app.base, body, opts);
      assert.equal(r.status, 401, label);
    }
    assert.equal(await app.db.get("SELECT 1 FROM billing_events WHERE event_id = 'ev_forjado'"), undefined, 'aviso recusado nem é registrado');
    assert.equal((await c.get('/api/me')).user.plus, false);
    // provedor errado no endereço
    assert.equal((await tp.notify(app.base, body, { provider: 'outro' })).status, 404);
    // aviso assinado mas malformado
    assert.equal((await tp.notify(app.base, { type: 'reembolso', ref: pref })).status, 400);
  });

  test('o corpo do aviso não vale: só a consulta ao provedor (aviso dizendo "aprovado" de um pagamento pendente)', async () => {
    const c = await newUser('corpo');
    const { id } = await checkout(c);
    const pref = ref('pay');
    tp.setPayment(pref, { status: 'pending', amountCents: 1490, checkoutRef: id });
    const r = await tp.notify(app.base, { type: 'payment', ref: pref }, { extra: { status: 'approved', amountCents: 1490 } });
    assert.equal(r.status, 200);
    assert.equal((await c.get('/api/me')).user.plus, false);
    assert.equal((await plusOf(c)).billing.payments[0].status, 'pending');
  });

  test('pagamento recusado ou pendente não dá Plus; aprovado depois (mesmo pedido, outro pagamento) dá', async () => {
    const c = await newUser('recusa');
    const { id } = await checkout(c);
    await pay(c, { status: 'declined' }, { checkoutId: id });
    assert.equal((await c.get('/api/me')).user.plus, false);
    const p = await plusOf(c);
    assert.equal(p.billing.payments[0].status, 'declined');
    assert.equal(p.history.length, 0, 'recusa não entra no histórico do Plus');
    await pay(c, {}, { checkoutId: id });
    assert.equal((await c.get('/api/me')).user.plus, true);
  });

  test('falha de comunicação com o provedor: 503, nada muda; o reenvio do mesmo aviso depois funciona', async () => {
    const c = await newUser('falha');
    const { id } = await checkout(c);
    const pref = ref('pay');
    tp.setPayment(pref, { status: 'approved', amountCents: 1490, checkoutRef: id });
    tp.down.fetch = true;
    let r;
    try {
      r = await tp.notify(app.base, { id: 'ev_falha_' + pref, type: 'payment', ref: pref });
    } finally { tp.down.fetch = false; }
    assert.equal(r.status, 503);
    assert.equal((await c.get('/api/me')).user.plus, false);
    const ev = await app.db.get('SELECT processed_at, attempts FROM billing_events WHERE event_id = ?', 'ev_falha_' + pref);
    assert.equal(ev.processed_at, null);
    const again = await tp.notify(app.base, { id: 'ev_falha_' + pref, type: 'payment', ref: pref });
    assert.equal(again.status, 200);
    assert.equal((await c.get('/api/me')).user.plus, true);
    assert.equal(Number((await app.db.get('SELECT attempts FROM billing_events WHERE event_id = ?', 'ev_falha_' + pref)).attempts), 2);
  });

  test('valor ou moeda diferentes do pedido: pagamento em análise, sem Plus, alerta para a equipe', async () => {
    const c = await newUser('valor');
    await pay(c, { amountCents: 100 });
    assert.equal((await c.get('/api/me')).user.plus, false);
    assert.equal((await plusOf(c)).billing.payments[0].inReview, true);
    const alert = await app.db.get("SELECT detail FROM security_events WHERE kind = 'pagamento-em-analise' AND user_id = ?", c.me.id);
    assert.match(alert.detail, /1490 BRL.*100 BRL/);
    const c2 = await newUser('moeda');
    await pay(c2, { currency: 'USD' });
    assert.equal((await c2.get('/api/me')).user.plus, false);
  });

  test('dois pagamentos ficam em fila; reembolso tira exatamente o período daquele pagamento; a concessão da equipe fica', async () => {
    const c = await newUser('reemb');
    await admin.post(`/api/admin/users/${c.me.id}/plus`, { action: 'grant', days: 10, note: 'presente' });
    const first = await pay(c);
    const second = await pay(c);
    let row = await userRow(c.me.id);
    assert.ok(near(row.plus_paid_until, Date.now() + 60 * DAY), 'o segundo começa quando o primeiro termina');
    assert.ok(near(row.plus_grant_until, Date.now() + 10 * DAY));
    assert.equal(Number(row.plus_until), Number(row.plus_paid_until));
    assert.equal((await plusOf(c)).origin.source, 'ambos');

    tp.setPayment(first.pref, { status: 'refunded' });
    await tp.notify(app.base, { type: 'payment', ref: first.pref });
    row = await userRow(c.me.id);
    assert.ok(near(row.plus_paid_until, Date.now() + 30 * DAY), 'sobraram só os 30 dias do segundo');
    const hist = (await plusOf(c)).history;
    assert.equal(hist[0].action, 'refund');
    assert.equal(hist[0].source, 'payment');

    tp.setPayment(second.pref, { status: 'chargeback' });
    await tp.notify(app.base, { type: 'payment', ref: second.pref });
    row = await userRow(c.me.id);
    assert.equal(Number(row.plus_paid_until), 0);
    assert.ok(near(row.plus_until, Date.now() + 10 * DAY), 'a concessão da equipe continua valendo');
    assert.equal((await c.get('/api/me')).user.plus, true);
    assert.equal((await plusOf(c)).history[0].action, 'chargeback');
  });

  test('o estado só anda para a frente: "aprovado" que chega depois de "reembolsado" é ignorado', async () => {
    const c = await newUser('ordem');
    const { id } = await checkout(c);
    const pref = ref('pay');
    tp.setPayment(pref, { status: 'refunded', amountCents: 1490, checkoutRef: id });
    await tp.notify(app.base, { type: 'payment', ref: pref });
    tp.setPayment(pref, { status: 'approved' });
    const r = await tp.notify(app.base, { type: 'payment', ref: pref });
    assert.match(r.data.result, /sem mudança \(refunded\)/);
    assert.equal((await c.get('/api/me')).user.plus, false);
  });

  test('o Plus pago vence sozinho quando o período acaba (sem aviso nenhum)', async () => {
    const c = await newUser('vence');
    await pay(c);
    assert.equal((await c.get('/api/me')).user.plus, true);
    // o tempo passa
    await app.db.run('UPDATE users SET plus_until = ?, plus_paid_until = ? WHERE id = ?', Date.now() - 1000, Date.now() - 1000, c.me.id);
    const me = (await c.get('/api/me')).user;
    assert.equal(me.plus, false);
    assert.equal((await c.api('PATCH', '/api/me', { nameColor: '#ff0000' })).status, 403);
    const p = await plusOf(c);
    assert.equal(p.status.expired, true);
    assert.equal(p.origin.source, null);
  });

  test('assinatura recorrente: renovações em fila; cancelar chama o provedor e mantém o período pago; falha → 502 e nada muda', async () => {
    const c = await newUser('rec');
    const { id } = await checkout(c, 'anual');
    const sref = ref('sub');
    tp.setSubscription(sref, { status: 'active', checkoutRef: id, nextChargeAt: Date.now() + 365 * DAY });
    assert.equal((await tp.notify(app.base, { type: 'subscription', ref: sref })).status, 200);
    let p = await plusOf(c);
    assert.equal(p.billing.subscription.status, 'active');
    assert.equal(p.billing.subscription.plan, 'anual');
    assert.ok(near(p.billing.subscription.nextChargeAt, Date.now() + 365 * DAY));
    await pay(c, { subscriptionRef: sref }, { plan: 'anual', checkoutId: id });
    await pay(c, { subscriptionRef: sref }, { plan: 'anual', checkoutId: id }); // renovação
    let row = await userRow(c.me.id);
    assert.ok(near(row.plus_paid_until, Date.now() + 730 * DAY));
    // não abre outra assinatura recorrente por cima
    assert.equal((await c.api('POST', '/api/billing/checkout', { plan: 'anual' })).status, 409);

    tp.down.cancel = true;
    try {
      const r = await c.api('POST', '/api/billing/cancel', {});
      assert.equal(r.status, 502);
      assert.match(r.data.error, /Nada mudou/);
    } finally { tp.down.cancel = false; }
    assert.equal((await plusOf(c)).billing.subscription.status, 'active');

    assert.equal((await c.api('POST', '/api/billing/cancel', {})).status, 200);
    assert.ok(tp.canceled.includes(sref));
    p = await plusOf(c);
    assert.equal(p.billing.subscription.status, 'canceled');
    assert.equal(p.billing.subscription.nextChargeAt, null);
    assert.ok(p.billing.subscription.canceledAt);
    assert.equal(p.status.active, true, 'o período já pago continua');
    row = await userRow(c.me.id);
    assert.ok(near(row.plus_paid_until, Date.now() + 730 * DAY));
    // aviso atrasado dizendo "ativa" não ressuscita a assinatura cancelada
    tp.setSubscription(sref, { status: 'active' });
    await tp.notify(app.base, { type: 'subscription', ref: sref });
    assert.equal((await plusOf(c)).billing.subscription.status, 'canceled');
    assert.equal((await c.api('POST', '/api/billing/cancel', {})).status, 409, 'nada mais para cancelar');
  });

  test('excluir a conta cancela a assinatura antes; se o provedor falhar, nada é excluído; os pagamentos ficam sem a conta', async () => {
    const c = await newUser('exc');
    const { id } = await checkout(c, 'anual');
    const sref = ref('sub');
    tp.setSubscription(sref, { status: 'active', checkoutRef: id });
    await tp.notify(app.base, { type: 'subscription', ref: sref });
    await pay(c, { subscriptionRef: sref }, { plan: 'anual', checkoutId: id });
    tp.down.cancel = true;
    let r;
    try {
      r = await c.api('DELETE', '/api/me', { confirm: 'EXCLUIR', password: c.password });
    } finally { tp.down.cancel = false; }
    assert.equal(r.status, 409);
    assert.ok(await app.db.get('SELECT 1 FROM users WHERE id = ?', c.me.id), 'a conta continua');
    r = await c.api('DELETE', '/api/me', { confirm: 'EXCLUIR', password: c.password });
    assert.equal(r.status, 200);
    assert.ok(tp.canceled.includes(sref));
    const rows = await app.db.all('SELECT user_id, status FROM plus_payments WHERE checkout_id = ?', id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, null);
  });

  test('manipulação pelo cliente não dá Plus: campos de Plus no PATCH, painel sem ser admin, referência forjada', async () => {
    const c = await newUser('hack');
    await c.api('PATCH', '/api/me', { plus: true, plusUntil: 9e15, plus_until: 9e15, plusGrantUntil: 9e15, plus_paid_until: 9e15, plusStatus: { active: true } });
    assert.equal((await c.get('/api/me')).user.plus, false);
    const row = await userRow(c.me.id);
    assert.equal(Number(row.plus_until) + Number(row.plus_grant_until) + Number(row.plus_paid_until), 0);
    assert.equal((await c.api('POST', `/api/admin/users/${c.me.id}/plus`, { action: 'grant', permanent: true })).status, 404);
    // pagamento real de OUTRA coisa no mesmo provedor (sem pedido do Papo Plus) não vira Plus
    const pref = ref('pay');
    tp.setPayment(pref, { status: 'approved', amountCents: 1490, checkoutRef: 'pedido-que-nao-existe-123' });
    const r = await tp.notify(app.base, { type: 'payment', ref: pref });
    assert.equal(r.status, 200);
    assert.match(r.data.result, /ignorado/);
    assert.equal((await c.get('/api/me')).user.plus, false);
    // webhook sem assinatura, mesmo com o cabeçalho do app e a sessão da pessoa
    assert.equal((await c.api('POST', '/api/billing/webhook/teste', { id: 'x', type: 'payment', ref: pref })).status, 401);
    // benefícios recusados no servidor mesmo se a tela achar que tem Plus
    assert.equal((await c.api('PATCH', '/api/me', { avatarFrame: 'realeza' })).status, 403);
  });

  test('concessão da equipe e período pago são separados: remover no painel não tira o pago; permanente não precisa pagar', async () => {
    const c = await newUser('sep');
    await pay(c);
    let r = await admin.api('POST', `/api/admin/users/${c.me.id}/plus`, { action: 'revoke' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /é pago/);
    await admin.post(`/api/admin/users/${c.me.id}/plus`, { action: 'grant', days: 5, note: 'compensação' });
    let det = await admin.get(`/api/admin/users/${c.me.id}`);
    assert.equal(det.user.plus.source, 'ambos');
    assert.ok(near(det.user.plus.grantUntil, Date.now() + 5 * DAY));
    assert.ok(near(det.user.plus.paidUntil, Date.now() + 30 * DAY));
    // a equipe vê a assinatura/pagamentos com as referências do provedor (para achar no painel dele)
    assert.equal(det.billing.payments.length, 1);
    assert.match(det.billing.payments[0].providerRef, /^pay_/);
    assert.equal(det.history.find((h) => h.source === 'admin').note, 'compensação');
    r = await admin.post(`/api/admin/users/${c.me.id}/plus`, { action: 'revoke', note: 'fim da compensação' });
    assert.equal(r.user.plus.active, true, 'continua com o período pago');
    assert.equal(r.user.plus.source, 'pagamento');
    // permanente pela equipe: o app não deixa pagar
    const perm = await newUser('perm');
    await admin.post(`/api/admin/users/${perm.me.id}/plus`, { action: 'grant', permanent: true });
    assert.equal((await perm.api('POST', '/api/billing/checkout', { plan: 'mensal' })).status, 409);
    // o registro administrativo guarda quem fez e o motivo
    const log = await app.db.get("SELECT * FROM admin_actions WHERE target_id = ? AND action = 'plus-revoke' ORDER BY id DESC LIMIT 1", c.me.id);
    assert.equal(log.reason, 'fim da compensação');
    assert.equal(Number(log.admin_id), admin.me.id);
    // o detalhe descreve a CONCESSÃO (o que a equipe mudou), com o período pago só como contexto
    assert.match(log.detail, /^sem concessão da equipe · período pago até \d{4}-\d{2}-\d{2}$/);
    const g5 = await app.db.get("SELECT detail FROM admin_actions WHERE target_id = ? AND action = 'plus-grant' ORDER BY id DESC LIMIT 1", c.me.id);
    assert.equal(g5.detail, 'concessão até ' + new Date(det.user.plus.grantUntil).toISOString().slice(0, 10) + ' · período pago até ' + new Date(det.user.plus.paidUntil).toISOString().slice(0, 10));
  });

  test('moderador de servidor e conta comum não mexem no Plus de ninguém (a rota responde 404)', async () => {
    const dono = await newUser('dono');
    const mod = await newUser('mod');
    const alvo = await newUser('alvo');
    const { server } = await dono.post('/api/servers', { name: 'Clube' });
    const { invite } = await dono.post(`/api/servers/${server.id}/invites`, {});
    for (const p of [mod, alvo]) await p.post(`/api/invites/${invite.code}`, {});
    await dono.patch(`/api/servers/${server.id}/members/${mod.me.id}`, { role: 'mod' });
    for (const who of [mod, dono, alvo]) {
      assert.equal((await who.api('POST', `/api/admin/users/${alvo.me.id}/plus`, { action: 'grant', days: 30 })).status, 404);
      assert.equal((await who.api('GET', `/api/admin/users/${alvo.me.id}`)).status, 404);
    }
    assert.equal((await alvo.get('/api/me')).user.plus, false);
  });

  test('exportação dos dados (LGPD) inclui o histórico e os pagamentos do Plus', async () => {
    const c = await newUser('lgpd');
    await pay(c);
    const r = await c.raw('GET', '/api/me/export');
    const data = JSON.parse(await r.text());
    assert.equal(data.papoPlusPagamentos.length, 1);
    assert.equal(data.papoPlusPagamentos[0].situacao, 'approved');
    assert.equal(data.papoPlusHistorico[0].acao, 'paid');
    assert.ok(data.conta.papoPlusPagoAte);
  });
});
