// Inscrição em notificações push (Web Push).
import { get, run } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import { pushPublicKey, pushTest, pushEndpointAllowed } from '../push.js';

const MAX_SUBS_PER_USER = 10;
const b64url = /^[A-Za-z0-9_-]{16,256}={0,2}$/;

export default function register(r) {
  r.get('/api/push/key', async () => ({ key: await pushPublicKey() }));

  r.post('/api/push/subscribe', async (ctx) => {
    limit(limiters.social, 'push:' + ctx.user.id);
    const b = await ctx.body(8 * 1024);
    const sub = b.subscription || {};
    const endpoint = String(sub.endpoint || '');
    const p256dh = String(sub.keys?.p256dh || '');
    const auth = String(sub.keys?.auth || '');
    if (!/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !b64url.test(p256dh) || !b64url.test(auth)) fail(400, 'Inscrição de notificação inválida.');
    // Só serviços de push conhecidos: o servidor não envia nada para endereços escolhidos por quem se inscreve.
    if (!pushEndpointAllowed(endpoint)) fail(400, 'Inscrição de notificação inválida: serviço de push desconhecido.');
    const mode = b.mode === 'mentions' ? 'mentions' : 'all';
    const ua = String(ctx.req.headers['user-agent'] || '').slice(0, 200);
    const count = (await get('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ? AND endpoint <> ?', ctx.user.id, endpoint)).c;
    if (count >= MAX_SUBS_PER_USER) fail(400, 'Você já tem muitos aparelhos com notificações. Desative alguns em outro aparelho.');
    // Se o mesmo aparelho já estava inscrito em outra conta, passa para esta.
    await run(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, mode, user_agent, created_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, mode = EXCLUDED.mode, user_agent = EXCLUDED.user_agent`,
      ctx.user.id, endpoint, p256dh, auth, mode, ua, Date.now(),
    );
    return { ok: true };
  });

  r.post('/api/push/unsubscribe', async (ctx) => {
    const b = await ctx.body(2 * 1024);
    if (typeof b.endpoint === 'string') await run('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', b.endpoint, ctx.user.id);
    return { ok: true };
  });

  r.post('/api/push/test', async (ctx) => {
    limit(limiters.social, 'pusht:' + ctx.user.id);
    const sent = await pushTest(ctx.user.id);
    if (!sent) fail(400, 'Nenhum aparelho com notificações ativas nesta conta.');
    return { ok: true, sent };
  });
}
