// Dispositivos e sessões (Configurações > Dispositivos e sessões) e notificações por servidor.
// Sessões: cada uma é identificada por um id público aleatório (sessions.public_id). O token e o hash dele nunca
// saem do servidor. Só a dona da conta vê e encerra as próprias sessões; encerrar apaga a sessão no banco (o cookie
// daquele aparelho deixa de valer no próximo pedido) e fecha na hora o tempo real aberto por ela.
import { all, get, run } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import { requireMember } from '../model.js';
import { closeSessions } from '../realtime.js';
import { config } from '../config.js';

const LEVELS = ['all', 'mentions', 'none'];

function sessionOut(s, currentHash) {
  return {
    id: s.public_id,
    current: s.token_hash === currentHash,
    client: s.client || '',
    platform: s.platform || '',
    createdAt: Number(s.created_at),
    lastSeen: Number(s.last_seen),
    expiresAt: Number(s.expires_at),
  };
}

export default function register(r) {
  r.get('/api/me/sessions', async (ctx) => {
    const t = Date.now();
    // Sessões vencidas não aparecem (e são apagadas aqui mesmo, além da limpeza periódica).
    await run('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', ctx.user.id, t);
    const rows = await all('SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen DESC, created_at DESC', ctx.user.id);
    const sessions = rows.map((s) => sessionOut(s, ctx.session.hash));
    sessions.sort((a, b) => Number(b.current) - Number(a.current)); // a sessão deste aparelho primeiro
    return { sessions, maxAgeDays: config.sessionDays };
  });

  r.delete('/api/me/sessions/:sid', async (ctx) => {
    limit(limiters.social, 'ses:' + ctx.user.id, 'Muitas ações seguidas. Aguarde um pouco.');
    // Só encontra sessões da própria conta: o id de uma sessão de outra pessoa dá o mesmo 404 de um id inexistente.
    const s = await get('SELECT token_hash FROM sessions WHERE public_id = ? AND user_id = ? AND expires_at > ?', ctx.params.sid, ctx.user.id, Date.now());
    if (!s) fail(404, 'Sessão não encontrada. Ela pode já ter sido encerrada ou ter expirado.');
    if (s.token_hash === ctx.session.hash) fail(400, 'Esta é a sessão deste aparelho. Para encerrá-la, use "Sair".');
    await run('DELETE FROM sessions WHERE token_hash = ? AND user_id = ?', s.token_hash, ctx.user.id);
    closeSessions(ctx.user.id, (h) => h === s.token_hash);
    return { ok: true };
  });

  r.post('/api/me/sessions/revoke-others', async (ctx) => {
    limit(limiters.social, 'ses:' + ctx.user.id, 'Muitas ações seguidas. Aguarde um pouco.');
    // As vencidas saem antes, para a contagem ser só das sessões que a pessoa via na lista.
    await run('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?', ctx.user.id, Date.now());
    const { changes } = await run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', ctx.user.id, ctx.session.hash);
    closeSessions(ctx.user.id, (h) => h !== ctx.session.hash);
    return { revoked: changes };
  });

  // ------------------------------------------------------ notificações por servidor
  // level: 'all' | 'mentions' | 'none'; null volta a seguir o modo de cada aparelho. Precisa ser membro.
  r.put('/api/servers/:serverId/notifications', async (ctx) => {
    const { server } = await requireMember(ctx.params.serverId, ctx.user.id);
    const b = await ctx.body();
    if (b.level === null) {
      await run('DELETE FROM notify_prefs WHERE user_id = ? AND server_id = ?', ctx.user.id, server.id);
      return { level: null };
    }
    if (!LEVELS.includes(b.level)) fail(400, 'Notificações: valor inválido.');
    await run(
      'INSERT INTO notify_prefs (user_id, server_id, level) VALUES (?,?,?) ON CONFLICT (user_id, server_id) DO UPDATE SET level = EXCLUDED.level',
      ctx.user.id, server.id, b.level,
    );
    return { level: b.level };
  });
}
