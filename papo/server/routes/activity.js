// Atividade atual (Rich Presence): definir e limpar. Veja server/activity.js para as regras.
import { fail, limit, limiters } from '../http.js';
import { getConn } from '../realtime.js';
import { cleanActivity, setActivity, clearActivity, currentActivity } from '../activity.js';
import { broadcastActivity } from '../events.js';
import { steamArt, activityImage } from '../activityArt.js';

function sendImage(ctx, img, cache) {
  ctx.res.writeHead(200, {
    'Content-Type': img.type, 'Content-Length': img.buf.length, 'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  ctx.res.end(ctx.req.method === 'HEAD' ? undefined : img.buf);
}

export default function register(r) {
  /** A atividade pertence à conexão em tempo real deste app/aba (cabeçalho X-Papo-Conn). */
  function myConn(ctx) {
    const conn = ctx.connId && getConn(ctx.connId);
    if (!conn || conn.userId !== ctx.user.id) fail(409, 'Conexão em tempo real não encontrada. Recarregue a página.');
    return conn;
  }

  // Corpo: { type, name, details?, state?, app?, startedAt?, endsAt?, source?, image? (data URL pequena, só do app) }
  r.put('/api/me/activity', async (ctx) => {
    limit(limiters.activity, 'act:' + ctx.user.id, 'Muitas atualizações de atividade. Aguarde um pouco.');
    const conn = myConn(ctx);
    const activity = cleanActivity(await ctx.body(40 * 1024));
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

  // Capa oficial de um jogo do catálogo (buscada pelo servidor; os aparelhos não falam com a loja).
  r.get('/api/art/steam/:appId', async (ctx) => {
    const img = await steamArt(ctx.params.appId); // o roteador já garante que é um número; steamArt só aceita IDs do catálogo
    if (!img) fail(404, 'Imagem não encontrada.');
    sendImage(ctx, img, 'private, max-age=604800');
  });

  // Ícone do programa / capa do álbum enviados pelo app do Windows (endereço = hash do conteúdo: nunca muda).
  r.get('/api/activity-art/:file', async (ctx) => {
    const img = activityImage(ctx.params.file); // :file = 32 caracteres hexadecimais
    if (!img) fail(404, 'Imagem não encontrada.');
    sendImage(ctx, img, 'private, max-age=86400, immutable');
  });
}
