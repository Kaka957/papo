// Papo Plus pago (Etapa 8): pedidos, assinaturas, pagamentos e avisos (webhooks) do provedor de pagamento.
//
// NENHUM provedor está integrado ainda (não há conta nem credenciais). Este módulo é o núcleo que não depende de
// provedor; um provedor real é um objeto registrado com registerProvider() e só vale com BILLING_PROVIDER e PLUS_PLANS
// no ambiente. Sem isso, nada aqui é alcançável: a assinatura aparece como indisponível e o webhook responde 404.
// Os testes registram um provedor de teste (test/billing-provedor-teste.js), que não existe no servidor de verdade.
//
// Regras (docs/PAPO-PLUS.md):
//  - O servidor é a autoridade. O navegador nunca diz que pagou: o Plus pago só nasce de um pagamento APROVADO que o
//    servidor confirmou CONSULTANDO o provedor. O aviso só diz "o pagamento X mudou"; o corpo dele não é usado.
//  - Aviso sem assinatura válida: 401, nada muda. Aviso repetido (mesmo id de evento): processado uma vez só.
//  - Provedor fora do ar na consulta: 503, nada muda, o aviso fica pendente e é refeito quando o provedor reenviar.
//  - O estado de um pagamento só anda para a frente (pendente → recusado/cancelado → aprovado → reembolsado/contestado).
//  - Valor ou moeda diferentes do pedido: o pagamento fica "em análise", não dá Plus e vira alerta para a equipe.
//  - Período pago = pagamentos aprovados em fila (cada um começa quando o anterior termina). Reembolso ou contestação
//    tiram exatamente o período daquele pagamento. A concessão da equipe não é tocada (server/plus.js).
import crypto from 'node:crypto';
import { config } from './config.js';
import { get, all, run, tx } from './db.js';
import { HttpError, fail } from './http.js';
import { DAY, isPermanent, writeEffective } from './plus.js';
import { securityEvent } from './moderation.js';

// ------------------------------------------------------------------ provedores
const providers = new Map();
const METHODS = ['verifyWebhook', 'fetchPayment', 'fetchSubscription', 'createCheckout', 'cancelSubscription'];

/** Registra um provedor (objeto com name e os métodos de METHODS). Só vale se BILLING_PROVIDER tiver o mesmo nome. */
export function registerProvider(p) {
  if (!p || !/^[a-z0-9-]{2,32}$/.test(p.name || '')) throw new Error('provedor de pagamento sem nome válido');
  for (const m of METHODS) if (typeof p[m] !== 'function') throw new Error(`provedor ${p.name}: falta ${m}()`);
  providers.set(p.name, p);
}
export function unregisterProvider(name) { providers.delete(name); }

/** O provedor em uso, ou null (sem provedor registrado com o nome configurado, ou sem planos). */
export function activeProvider() {
  const p = providers.get(config.billingProvider);
  return p && config.plusPlans.length ? p : null;
}
export const billingAvailable = () => !!activeProvider();
export const plans = () => config.plusPlans.map((p) => ({ ...p }));

/** Erro ao falar com o provedor (rede, fora do ar, resposta inesperada): nada muda e a operação pode ser refeita. */
class ProviderError extends Error {}
async function callProvider(fn) {
  try { return await fn(); } catch (e) { throw new ProviderError(e?.message || 'falha no provedor'); }
}

// ------------------------------------------------------------------ estados
const PAYMENT_RANK = { pending: 0, declined: 1, canceled: 1, approved: 2, refunded: 3, chargeback: 3 };
const SUB_STATUSES = new Set(['pending', 'active', 'paused', 'canceled', 'ended']);
const SUB_FINAL = new Set(['canceled', 'ended']);
const OPEN_SUB = ['pending', 'active', 'paused'];
const refOk = (s) => typeof s === 'string' && s.length >= 1 && s.length <= 200 && !/[\u0000-\u001f]/.test(s);

/** Confere o que o provedor devolveu sobre um pagamento (nunca confiar no formato). */
function cleanPayment(r, ref) {
  if (!r || typeof r !== 'object' || r.ref !== ref || !(r.status in PAYMENT_RANK)) throw new ProviderError('pagamento: resposta inesperada do provedor');
  const amount = Number(r.amountCents);
  if (!Number.isInteger(amount) || amount < 0) throw new ProviderError('pagamento: valor inválido');
  return {
    status: r.status,
    amountCents: amount,
    currency: typeof r.currency === 'string' ? r.currency.toUpperCase().slice(0, 3) : '',
    checkoutRef: refOk(r.checkoutRef) ? r.checkoutRef : null,
    subscriptionRef: refOk(r.subscriptionRef) ? r.subscriptionRef : null,
    approvedAt: Number.isFinite(Number(r.approvedAt)) ? Number(r.approvedAt) : null,
  };
}
function cleanSubscription(r, ref) {
  if (!r || typeof r !== 'object' || r.ref !== ref || !SUB_STATUSES.has(r.status)) throw new ProviderError('assinatura: resposta inesperada do provedor');
  const next = Number(r.nextChargeAt);
  return { status: r.status, checkoutRef: refOk(r.checkoutRef) ? r.checkoutRef : null, nextChargeAt: Number.isFinite(next) && next > 0 ? next : null };
}

// ------------------------------------------------------------------ período pago
/**
 * Recalcula o período pago de uma conta a partir dos pagamentos aprovados (sem análise pendente), em fila pela data
 * de aprovação. Grava o período de cada um (para a pessoa ver) e devolve o fim. Chamar com a conta travada.
 */
async function recomputePaid(userId) {
  const rows = await all(
    `SELECT id, plan_days, approved_at, period_start, period_end FROM plus_payments
     WHERE user_id = ? AND status = 'approved' AND review IS NULL AND approved_at IS NOT NULL ORDER BY approved_at, id`, userId);
  let cursor = 0;
  for (const r of rows) {
    const start = Math.max(Number(r.approved_at), cursor);
    const end = start + Number(r.plan_days) * DAY;
    if (Number(r.period_start) !== start || Number(r.period_end) !== end) {
      await run('UPDATE plus_payments SET period_start = ?, period_end = ? WHERE id = ?', start, end, r.id);
    }
    cursor = end;
  }
  await run(
    `UPDATE plus_payments SET period_start = NULL, period_end = NULL
     WHERE user_id = ? AND period_end IS NOT NULL AND NOT (status = 'approved' AND review IS NULL)`, userId);
  return cursor;
}

// ------------------------------------------------------------------ avisos do provedor (webhook)
/**
 * Processa um aviso. headers/query/raw são da requisição como chegou (raw = corpo em Buffer, para a assinatura).
 * Devolve { ok, duplicate?, result }. Lança HttpError 404 (sem provedor), 401 (assinatura), 400 (aviso malformado)
 * ou 503 (provedor não respondeu à consulta: o provedor deve reenviar).
 */
export async function handleWebhook(name, { headers, query, raw }) {
  const p = activeProvider();
  if (!p || p.name !== name) fail(404, 'Rota não encontrada.');
  let note;
  try {
    note = await p.verifyWebhook({ headers, query, raw });
  } catch {
    fail(401, 'Assinatura do aviso inválida.');
  }
  if (!note || !refOk(note.eventId) || !refOk(note.ref) || !['payment', 'subscription'].includes(note.kind)) fail(400, 'Aviso malformado.');

  const now = Date.now();
  let ev = await get(
    'INSERT INTO billing_events (provider, event_id, kind, ref, received_at) VALUES (?,?,?,?,?) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id',
    p.name, note.eventId, note.kind, note.ref, now);
  if (!ev) {
    ev = await get('SELECT id, processed_at, result FROM billing_events WHERE provider = ? AND event_id = ?', p.name, note.eventId);
    if (ev.processed_at) return { ok: true, duplicate: true, result: ev.result };
    await run('UPDATE billing_events SET attempts = attempts + 1 WHERE id = ?', ev.id);
  }

  let out;
  try {
    out = note.kind === 'payment' ? await applyPayment(p, note.ref) : await applySubscription(p, note.ref);
  } catch (e) {
    if (e instanceof ProviderError) {
      await run('UPDATE billing_events SET result = ? WHERE id = ?', 'pendente: o provedor não respondeu à consulta', ev.id);
      fail(503, 'Não foi possível confirmar com o provedor. Reenvie o aviso mais tarde.');
    }
    throw e;
  }
  await run('UPDATE billing_events SET processed_at = ?, result = ? WHERE id = ?', Date.now(), out.result, ev.id);
  if (out.alert) await securityEvent('pagamento-em-analise', { userId: out.userId, detail: out.alert }).catch(() => {});
  if (out.changed && out.userId) {
    const { broadcastUser } = await import('./events.js');
    await broadcastUser(out.userId).catch(() => {});
  }
  return { ok: true, result: out.result };
}

async function checkoutFor(provider, ref) {
  if (!ref) return null;
  return get('SELECT * FROM plus_checkouts WHERE id = ? AND provider = ?', ref, provider);
}

async function applyPayment(p, ref) {
  const r = cleanPayment(await callProvider(() => p.fetchPayment(ref)), ref);
  const co = await checkoutFor(p.name, r.checkoutRef);
  if (!co) return { result: 'ignorado: pagamento sem pedido do Papo Plus' };
  if (!co.user_id) return { result: 'ignorado: a conta do pedido foi excluída' };
  const userId = Number(co.user_id);
  return tx(async () => {
    const u = await get('SELECT id, plus_until, plus_grant_until, plus_paid_until FROM users WHERE id = ? FOR UPDATE', userId);
    if (!u) return { result: 'ignorado: conta não encontrada' };
    const now = Date.now();
    const cur = await get('SELECT * FROM plus_payments WHERE provider = ? AND provider_ref = ? FOR UPDATE', p.name, ref);
    if (cur && Number(cur.user_id) !== userId) return { result: 'ignorado: pagamento já ligado a outra conta' };
    if (cur && PAYMENT_RANK[r.status] <= PAYMENT_RANK[cur.status]) return { userId, result: `sem mudança (${cur.status})` };

    // Só conta o que bate com o pedido: mesmo valor e mesma moeda.
    const counted = PAYMENT_RANK[r.status] >= PAYMENT_RANK.approved;
    const mismatch = counted && (r.amountCents !== Number(co.amount_cents) || r.currency !== co.currency);
    const review = cur?.review || (mismatch ? 'valor-divergente' : null);
    // Data de aprovação: a do provedor, se for plausível; senão, agora.
    let approvedAt = cur?.approved_at != null ? Number(cur.approved_at) : null;
    if (approvedAt == null && counted) {
      const a = r.approvedAt;
      approvedAt = a && a >= Number(co.created_at) - DAY && a <= now + 5 * 60_000 ? a : now;
    }
    let sub = null;
    if (r.subscriptionRef) {
      sub = await get('SELECT id FROM plus_subscriptions WHERE provider = ? AND provider_ref = ?', p.name, r.subscriptionRef);
      if (!sub) {
        sub = await get(
          `INSERT INTO plus_subscriptions (user_id, provider, provider_ref, checkout_id, plan, status, created_at, updated_at)
           VALUES (?,?,?,?,?,'pending',?,?) RETURNING id`, userId, p.name, r.subscriptionRef, co.id, co.plan, now, now);
      }
    }
    let paymentId;
    if (!cur) {
      paymentId = (await get(
        `INSERT INTO plus_payments (user_id, provider, provider_ref, checkout_id, subscription_id, plan, plan_days, status, amount_cents, currency, review, approved_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        userId, p.name, ref, co.id, sub?.id ?? null, co.plan, co.plan_days, r.status, r.amountCents, r.currency, review, approvedAt, now, now)).id;
    } else {
      paymentId = Number(cur.id);
      await run('UPDATE plus_payments SET status = ?, review = ?, approved_at = ?, subscription_id = COALESCE(subscription_id, ?), updated_at = ? WHERE id = ?',
        r.status, review, approvedAt, sub?.id ?? null, now, paymentId);
    }
    const prevPaid = Number(u.plus_paid_until) || 0;
    const paid = await recomputePaid(userId);
    const effective = await writeEffective(userId, Number(u.plus_grant_until) || 0, paid);
    if (paid !== prevPaid) {
      const action = r.status === 'approved' ? 'paid' : r.status === 'chargeback' ? 'chargeback' : 'refund';
      await run(
        `INSERT INTO plus_grants (user_id, action, previous_until, new_until, granted_by, source, note, payment_id, created_at)
         VALUES (?,?,?,?,NULL,'payment',?,?,?)`,
        userId, action, prevPaid, paid, `pagamento #${paymentId} (${co.plan})`, paymentId, now);
    }
    return {
      userId,
      changed: effective !== Number(u.plus_until) || paid !== prevPaid,
      result: `pagamento ${r.status}${review ? ' (em análise: ' + review + ')' : ''}`,
      alert: mismatch && !cur?.review
        ? `pagamento #${paymentId}: o pedido era ${co.amount_cents} ${co.currency}, o provedor confirmou ${r.amountCents} ${r.currency || '?'}`
        : null,
    };
  });
}

async function applySubscription(p, ref) {
  const s = cleanSubscription(await callProvider(() => p.fetchSubscription(ref)), ref);
  const co = await checkoutFor(p.name, s.checkoutRef);
  if (!co) return { result: 'ignorado: assinatura sem pedido do Papo Plus' };
  if (!co.user_id) return { result: 'ignorado: a conta do pedido foi excluída' };
  const userId = Number(co.user_id);
  const now = Date.now();
  const cur = await get('SELECT * FROM plus_subscriptions WHERE provider = ? AND provider_ref = ?', p.name, ref);
  if (!cur) {
    await run(
      `INSERT INTO plus_subscriptions (user_id, provider, provider_ref, checkout_id, plan, status, next_charge_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`, userId, p.name, ref, co.id, co.plan, s.status, s.nextChargeAt, now, now);
    return { userId, changed: true, result: `assinatura ${s.status}` };
  }
  if (Number(cur.user_id) !== userId) return { result: 'ignorado: assinatura ligada a outra conta' };
  if (SUB_FINAL.has(cur.status) && !SUB_FINAL.has(s.status)) return { userId, result: `sem mudança (${cur.status})` };
  if (cur.status === s.status && Number(cur.next_charge_at || 0) === Number(s.nextChargeAt || 0)) return { userId, result: `sem mudança (${cur.status})` };
  await run('UPDATE plus_subscriptions SET status = ?, next_charge_at = ?, updated_at = ? WHERE id = ?',
    s.status, SUB_FINAL.has(s.status) ? null : s.nextChargeAt, now, cur.id);
  return { userId, changed: true, result: `assinatura ${s.status}` };
}

// ------------------------------------------------------------------ ações da própria pessoa
/** Abre o pagamento de um plano. Devolve { url } da página de pagamento do provedor. */
export async function startCheckout(user, planId) {
  const p = activeProvider();
  if (!p) fail(503, 'A assinatura pelo aplicativo ainda não está disponível.');
  const plan = config.plusPlans.find((x) => x.id === planId);
  if (!plan) fail(400, 'Plano inválido.');
  if (isPermanent(Number(user.plus_grant_until) || 0)) fail(409, 'Seu Papo Plus já é permanente: não há nada a pagar.');
  if (plan.recurring && await get(`SELECT 1 FROM plus_subscriptions WHERE user_id = ? AND status IN ('pending','active','paused') LIMIT 1`, user.id)) {
    fail(409, 'Você já tem uma assinatura do Papo Plus. Para trocar de plano, cancele a atual primeiro.');
  }
  const now = Date.now();
  // Clique duplo ou volta rápida: reaproveita o pedido aberto há pouco para o mesmo plano (não cria outro pagamento).
  const open = await get(
    `SELECT checkout_url FROM plus_checkouts WHERE user_id = ? AND provider = ? AND plan = ? AND status = 'open'
     AND checkout_url IS NOT NULL AND created_at > ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1`,
    user.id, p.name, plan.id, now - 10 * 60_000, now);
  if (open) return { url: open.checkout_url, reused: true };

  const id = crypto.randomBytes(18).toString('base64url');
  await run(
    `INSERT INTO plus_checkouts (id, user_id, provider, plan, plan_days, amount_cents, currency, recurring, status, created_at, expires_at)
     VALUES (?,?,?,?,?,?,?,?,'open',?,?)`,
    id, user.id, p.name, plan.id, plan.days, plan.priceCents, plan.currency, plan.recurring ? 1 : 0, now, now + DAY);
  let out;
  try {
    // Ao provedor vai só o necessário: a referência do pedido, o plano, o valor e o endereço de volta.
    out = await p.createCheckout({ checkoutId: id, plan: { ...plan }, returnUrl: `${config.publicUrl}/app?plus=retorno` });
    if (!out || typeof out.url !== 'string' || !/^https:\/\/[^\s]+$/.test(out.url)) throw new Error('endereço de pagamento inválido');
  } catch {
    await run("UPDATE plus_checkouts SET status = 'error' WHERE id = ?", id);
    fail(502, 'Não foi possível abrir o pagamento agora. Nada foi cobrado; tente de novo em instantes.');
  }
  await run('UPDATE plus_checkouts SET provider_ref = ?, checkout_url = ? WHERE id = ?', refOk(out.providerRef) ? out.providerRef : null, out.url, id);
  return { url: out.url };
}

/** Cancela a renovação da assinatura. O período já pago continua até o fim. */
export async function cancelSubscription(user) {
  const s = await get(
    `SELECT * FROM plus_subscriptions WHERE user_id = ? AND status IN ('pending','active','paused') ORDER BY id DESC LIMIT 1`, user.id);
  if (!s) fail(409, 'Não há assinatura para cancelar.');
  const p = providers.get(s.provider);
  if (!p) fail(503, 'Não foi possível falar com o provedor de pagamento agora. Fale com o suporte do Papo.');
  try {
    await p.cancelSubscription(s.provider_ref);
  } catch {
    fail(502, 'Não foi possível cancelar agora. Nada mudou; tente de novo em instantes.');
  }
  const now = Date.now();
  await run("UPDATE plus_subscriptions SET status = 'canceled', cancel_requested_at = ?, next_charge_at = NULL, updated_at = ? WHERE id = ?", now, now, s.id);
  return { ok: true };
}

/**
 * Antes de excluir uma conta: uma assinatura em andamento precisa ser cancelada no provedor, senão a pessoa
 * continuaria sendo cobrada por uma conta que não existe mais. Se não der para cancelar, a exclusão é recusada.
 */
export async function cancelBeforeDelete(userId) {
  const subs = await all(`SELECT * FROM plus_subscriptions WHERE user_id = ? AND status IN ('pending','active','paused')`, userId);
  for (const s of subs) {
    const p = providers.get(s.provider);
    try {
      if (!p) throw new Error('provedor indisponível');
      await p.cancelSubscription(s.provider_ref);
    } catch {
      fail(409, 'Há uma assinatura do Papo Plus em andamento e não foi possível cancelá-la agora. Tente de novo em instantes; nada foi excluído.');
    }
    const now = Date.now();
    await run("UPDATE plus_subscriptions SET status = 'canceled', cancel_requested_at = ?, next_charge_at = NULL, updated_at = ? WHERE id = ?", now, now, s.id);
  }
}

// ------------------------------------------------------------------ leitura
const paymentView = (r, admin) => ({
  id: Number(r.id),
  plan: r.plan,
  status: r.status,
  inReview: !!r.review,
  amountCents: Number(r.amount_cents),
  currency: r.currency,
  createdAt: Number(r.created_at),
  approvedAt: r.approved_at == null ? null : Number(r.approved_at),
  periodStart: r.period_start == null ? null : Number(r.period_start),
  periodEnd: r.period_end == null ? null : Number(r.period_end),
  ...(admin ? { provider: r.provider, providerRef: r.provider_ref, review: r.review } : {}),
});

/** Assinatura e pagamentos de uma conta, só com o que o provedor confirmou. admin: inclui as referências do provedor. */
export async function billingFor(userId, { admin = false } = {}) {
  const sub = await get('SELECT * FROM plus_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId);
  const payments = await all('SELECT * FROM plus_payments WHERE user_id = ? ORDER BY id DESC LIMIT 24', userId);
  return {
    available: billingAvailable(),
    plans: billingAvailable() ? plans() : [],
    subscription: sub ? {
      plan: sub.plan,
      status: sub.status,
      open: OPEN_SUB.includes(sub.status),
      nextChargeAt: sub.next_charge_at == null ? null : Number(sub.next_charge_at),
      canceledAt: sub.cancel_requested_at == null ? null : Number(sub.cancel_requested_at),
      ...(admin ? { provider: sub.provider, providerRef: sub.provider_ref } : {}),
    } : null,
    payments: payments.map((r) => paymentView(r, admin)),
  };
}
