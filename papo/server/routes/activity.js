// Atividade atual (Rich Presence): definir e limpar. Veja server/activity.js para as regras.
import { fail, limit, limiters } from '../http.js';
import { getConn } from '../realtime.js';
import { cleanActivity, setActivity, clearActivity, currentActivity } from '../activity.js';
import { broadcastActivity } from '../events.js';

export default function register(r) {
  /** A atividade pertence à conexão em tempo real deste app/aba (cabeçalho X-Papo-Conn). */
  function myConn(ctx) {
    const conn = ctx.connId && getConn(ctx.connId);
    if (!conn || conn.userId !== ctx.user.id) fail(409, 'Conexão em tempo real não encontrada. Recarregue a página.');
    return conn;
  }

  // Corpo: { type, name, details?, state?, app?, startedAt?, endsAt?, source? }
  r.put('/api/me/activity', async (ctx) => {
    limit(limiters.activity, 'act:' + ctx.user.id, 'Muitas atualizações de atividade. Aguarde um pouco.');
    const conn = myConn(ctx);
    const activity = cleanActivity(await ctx.body(4096));
    if (setActivity(ctx.user.id, conn.id, activity)) await broadcastActivity(ctx.user.id);
    return { activity: currentActivity(ctx.user.id) };
  });

  // ?all=1 apaga a atividade de todos os aparelhos (ex.: "parar de compartilhar agora").
  r.delete('/api/me/activity', async (ctx) => {
    limit(limiters.activity, 'act:' + ctx.user.id, 'Muitas atualizações de atividade. Aguarde um pouco.');
    const all = ctx.query.get('all') === '1';
    const changed = all ? clearActivity(ctx.user.id) : clearActivity(ctx.user.id, myConn(ctx).id);
    if (changed) await broadcastActivity(ctx.user.id);
    return { activity: currentActivity(ctx.user.id) };
  });
}
