// Provedor de pagamento DE TESTE. Existe só nos testes: o servidor de verdade não o conhece (ninguém o registra fora
// daqui). Faz o papel de um provedor real, sem dinheiro, sem rede e sem credencial:
//  - avisos (webhooks) assinados com HMAC-SHA256 sobre "t.corpo", no cabeçalho x-teste-assinatura: t=...,v1=...,
//    com prazo de 5 minutos (aviso velho reenviado por terceiros é recusado) — a chave é aleatória a cada execução;
//  - uma "API" de consulta (fetchPayment/fetchSubscription) que devolve o estado guardado aqui e pode falhar de
//    propósito (provedor fora do ar), como a consulta que um provedor real exige antes de confiar no aviso;
//  - abrir pagamento e cancelar assinatura, também com falha forçada.
import crypto from 'node:crypto';

export function createTestProvider({ name = 'teste', secret = crypto.randomBytes(24).toString('hex') } = {}) {
  const payments = new Map(); // ref -> { ref, status, amountCents, currency, checkoutRef, subscriptionRef, approvedAt }
  const subs = new Map(); // ref -> { ref, status, checkoutRef, nextChargeAt }
  const checkouts = []; // o que o Papo mandou ao "provedor" ao abrir um pagamento
  const canceled = [];
  const down = { fetch: false, checkout: false, cancel: false };

  const provider = {
    name,
    async verifyWebhook({ headers, raw }) {
      const m = /^t=(\d{10,16}),v1=([a-f0-9]{64})$/.exec(String(headers['x-teste-assinatura'] || ''));
      if (!m) throw new Error('aviso sem assinatura');
      const t = Number(m[1]);
      if (Math.abs(Date.now() - t) > 5 * 60_000) throw new Error('aviso fora do prazo');
      const expected = crypto.createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
      const got = Buffer.from(m[2], 'hex');
      if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) throw new Error('assinatura não confere');
      const body = JSON.parse(raw.toString('utf8'));
      return { eventId: body.id, kind: body.type, ref: body.ref };
    },
    async fetchPayment(ref) {
      if (down.fetch) throw new Error('provedor fora do ar');
      const p = payments.get(ref);
      if (!p) throw new Error('pagamento não encontrado');
      return { ...p };
    },
    async fetchSubscription(ref) {
      if (down.fetch) throw new Error('provedor fora do ar');
      const s = subs.get(ref);
      if (!s) throw new Error('assinatura não encontrada');
      return { ...s };
    },
    async createCheckout({ checkoutId, plan, returnUrl }) {
      if (down.checkout) throw new Error('provedor fora do ar');
      checkouts.push({ checkoutId, plan, returnUrl });
      return { url: `https://pagamento.teste/pagar/${checkoutId}`, providerRef: 'pref_' + checkoutId.slice(0, 10) };
    },
    async cancelSubscription(ref) {
      if (down.cancel) throw new Error('provedor fora do ar');
      canceled.push(ref);
      const s = subs.get(ref);
      if (s) s.status = 'canceled';
    },
  };

  const sign = (raw, t = Date.now(), key = secret) => `t=${t},v1=${crypto.createHmac('sha256', key).update(`${t}.`).update(raw).digest('hex')}`;
  let seq = 0;
  /** Manda um aviso ao Papo como o provedor faria. opts.signature substitui a assinatura (para testar recusa). */
  async function notify(base, { id = `ev_${Date.now()}_${++seq}`, type = 'payment', ref }, opts = {}) {
    const raw = JSON.stringify({ id, type, ref, ...(opts.extra || {}) });
    const headers = { 'content-type': 'application/json' };
    const sig = 'signature' in opts ? opts.signature : sign(raw, opts.t);
    if (sig !== null) headers['x-teste-assinatura'] = sig;
    const res = await fetch(`${base}/api/billing/webhook/${opts.provider || name}`, { method: 'POST', headers, body: raw });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, id };
  }
  /** O "provedor" registra um pagamento (ou muda o estado dele). */
  function setPayment(ref, fields) {
    payments.set(ref, { ref, currency: 'BRL', subscriptionRef: null, approvedAt: null, ...payments.get(ref), ...fields });
  }
  function setSubscription(ref, fields) {
    subs.set(ref, { ref, nextChargeAt: null, ...subs.get(ref), ...fields });
  }
  return { provider, payments, subs, checkouts, canceled, down, sign, notify, setPayment, setSubscription, secret };
}
