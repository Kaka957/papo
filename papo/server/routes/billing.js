// Papo Plus pago (Etapa 8): abrir o pagamento, cancelar a renovação e receber os avisos (webhooks) do provedor.
// Sem provedor configurado (BILLING_PROVIDER + PLUS_PLANS + provedor implementado), abrir pagamento responde 503
// e o webhook responde 404. Nada aqui concede Plus sozinho: só pagamento confirmado no provedor (server/billing.js).
import { fail, limit, limiters } from '../http.js';
import { activeProvider, startCheckout, cancelSubscription, handleWebhook } from '../billing.js';
import { broadcastUser } from '../events.js';

export default function registerBilling(r) {
  // { plan } → { url } da página de pagamento do provedor. O Plus só muda quando o provedor confirmar o pagamento.
  r.post('/api/billing/checkout', async (ctx) => {
    limit(limiters.billing, 'bill:' + ctx.user.id, 'Muitas tentativas seguidas. Aguarde alguns minutos.');
    const b = await ctx.body();
    return startCheckout(ctx.user, typeof b.plan === 'string' ? b.plan : '');
  });

  // Cancela a renovação automática. O período já pago continua até o fim.
  r.post('/api/billing/cancel', async (ctx) => {
    limit(limiters.billing, 'bill:' + ctx.user.id, 'Muitas tentativas seguidas. Aguarde alguns minutos.');
    const out = await cancelSubscription(ctx.user);
    await broadcastUser(ctx.user.id).catch(() => {});
    return out;
  });

  // Avisos do provedor. Sem sessão, sem cabeçalho do app e de outra origem (é o provedor quem chama): a proteção é a
  // assinatura do aviso, conferida pelo provedor registrado, e a consulta do pagamento na API do provedor.
  r.post('/api/billing/webhook/:provider', async (ctx) => {
    const p = activeProvider();
    if (!p || p.name !== ctx.params.provider) fail(404, 'Rota não encontrada.');
    limit(limiters.webhook, 'wh:' + p.name, 'Muitos avisos seguidos.');
    const raw = await ctx.raw(256 * 1024);
    return handleWebhook(p.name, { headers: ctx.req.headers, query: Object.fromEntries(ctx.query), raw });
  }, { auth: false, webhook: true });
}
