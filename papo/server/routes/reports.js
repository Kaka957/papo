// Central de denúncias (Etapa 9): rotas da equipe do Papo (/api/mod/*) e "Minhas denúncias" (/api/me/reports).
// Toda rota /api/mod/* confere no servidor se quem chama analisa denúncias (administrador, proprietário ou moderador
// do Papo); quem não analisa recebe 404, como se a rota não existisse. As regras de cada ação estão em reports.js.
import { limit, limiters } from '../http.js';
import {
  requireReviewer, listCases, caseDetail, claimCase, releaseCase, decideCase, reopenCase, moderationHistory, myReports, pendingCount,
} from '../reports.js';

const modLimit = (ctx) => limit(limiters.admin, 'mod:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');

export default function register(r) {
  // ?filter=pendentes|aberta|em_analise|resolvida|rejeitada|todas &offset=0
  r.get('/api/mod/reports', async (ctx) => {
    requireReviewer(ctx);
    limit(limiters.api, 'mod-list:' + ctx.user.id);
    return listCases({ filter: ctx.query.get('filter') || 'pendentes', offset: ctx.query.get('offset') });
  });

  r.get('/api/mod/reports/count', async (ctx) => {
    requireReviewer(ctx);
    return { pending: await pendingCount() };
  });

  r.get('/api/mod/reports/:caseId', async (ctx) => {
    requireReviewer(ctx);
    return caseDetail(ctx.params.caseId, ctx.user);
  });

  r.post('/api/mod/reports/:caseId/claim', async (ctx) => {
    requireReviewer(ctx);
    modLimit(ctx);
    return claimCase(ctx.params.caseId, ctx.user);
  });

  r.post('/api/mod/reports/:caseId/release', async (ctx) => {
    requireReviewer(ctx);
    modLimit(ctx);
    return releaseCase(ctx.params.caseId, ctx.user);
  });

  // { decision: texto (3–500), removeMessage: true|false }
  r.post('/api/mod/reports/:caseId/resolve', async (ctx) => {
    requireReviewer(ctx);
    modLimit(ctx);
    const b = await ctx.body();
    return decideCase(ctx.params.caseId, ctx.user, { verdict: 'resolvida', decision: b.decision, removeMessage: b.removeMessage ?? false });
  });

  // { decision: texto (3–500) }
  r.post('/api/mod/reports/:caseId/reject', async (ctx) => {
    requireReviewer(ctx);
    modLimit(ctx);
    const b = await ctx.body();
    return decideCase(ctx.params.caseId, ctx.user, { verdict: 'rejeitada', decision: b.decision });
  });

  // { reason: texto (3–500) }
  r.post('/api/mod/reports/:caseId/reopen', async (ctx) => {
    requireReviewer(ctx);
    modLimit(ctx);
    const b = await ctx.body();
    return reopenCase(ctx.params.caseId, ctx.user, b.reason);
  });

  r.get('/api/mod/history', async (ctx) => {
    requireReviewer(ctx);
    return moderationHistory(ctx.query.get('offset'));
  });

  // As denúncias que a própria pessoa fez: só a situação de cada uma.
  r.get('/api/me/reports', async (ctx) => ({ reports: await myReports(ctx.user.id) }));
}
