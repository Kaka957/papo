// Amizades, bloqueios e busca de pessoas.
import { get, all, run, tx } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import * as v from '../validate.js';
import { publicUser, pair, blockedEitherWay } from '../model.js';
import { emitToUsers } from '../realtime.js';
import { privacyOf } from '../settings.js';

const MAX_FRIENDS = 1000;
const MAX_PENDING = 100;

/** Estado da amizade do ponto de vista de `me` em relação a `other`. */
function stateFor(row, me) {
  if (!row) return 'none';
  if (row.status === 'accepted') return 'friend';
  return row.requested_by === me ? 'outgoing' : 'incoming';
}

async function friendRow(a, b) {
  const [x, y] = pair(a, b);
  return get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', x, y);
}

/** Avisa os dois lados (cada um recebe o estado visto do seu lado). */
async function notify(a, b) {
  const row = await friendRow(a, b);
  const [ua, ub] = await Promise.all([get('SELECT * FROM users WHERE id = ?', a), get('SELECT * FROM users WHERE id = ?', b)]);
  if (ua && ub) {
    emitToUsers([a], 'friend_update', { userId: b, state: stateFor(row, a), user: publicUser(ub, a) });
    emitToUsers([b], 'friend_update', { userId: a, state: stateFor(row, b), user: publicUser(ua, b) });
  }
}

async function resolveTarget(b, me) {
  let target;
  if (b.userId != null) target = await get('SELECT * FROM users WHERE id = ?', v.id(b.userId, 'Usuário'));
  else if (typeof b.username === 'string') target = await get('SELECT * FROM users WHERE username = ?', b.username.trim().replace(/^@/, '').toLowerCase());
  if (!target) fail(404, 'Usuário não encontrado.');
  if (target.id === me) fail(400, 'Você não pode fazer isso consigo mesmo.');
  return target;
}

export default function register(r) {
  // ------------------------------------------------------------ lista
  r.get('/api/friends', async (ctx) => {
    const me = ctx.user.id;
    const rows = await all(
      `SELECT f.status, f.requested_by, f.created_at, u.*
       FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE f.user_a = ? OR f.user_b = ? ORDER BY u.display_name`,
      me, me, me,
    );
    const out = { friends: [], incoming: [], outgoing: [], blocked: [] };
    for (const row of rows) {
      const u = publicUser(row, me);
      if (row.status === 'accepted') out.friends.push(u);
      else if (row.requested_by === me) out.outgoing.push(u);
      else out.incoming.push(u);
    }
    const blocked = await all('SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? ORDER BY b.created_at DESC', me);
    out.blocked = blocked.map((u) => publicUser(u, me));
    return out;
  });

  // ------------------------------------------------- enviar / aceitar pedido
  r.post('/api/friends/request', async (ctx) => {
    limit(limiters.social, 'fr:' + ctx.user.id, 'Muitas solicitações. Aguarde um pouco.');
    const me = ctx.user.id;
    const target = await resolveTarget(await ctx.body(), me);
    // Quem pode enviar pedidos (Configurações > Privacidade e segurança). Vale só para pedido novo: se a pessoa já
    // tinha pedido você, aceitar continua possível. Conferido antes do bloqueio, para a resposta não revelar se
    // ela bloqueou você.
    if (!(await friendRow(me, target.id))) {
      const who = privacyOf(target.settings).friendRequests;
      if (who === 'none') fail(403, 'Esta pessoa não está recebendo pedidos de amizade.');
      if (who === 'servers' && !(await get('SELECT 1 FROM members x JOIN members y ON x.server_id = y.server_id WHERE x.user_id = ? AND y.user_id = ? LIMIT 1', me, target.id))) {
        fail(403, 'Esta pessoa só recebe pedidos de amizade de quem participa de um servidor em comum.');
      }
    }
    // Mesma resposta para "bloqueado" e "não encontrado": não revela quem bloqueou quem.
    if (await blockedEitherWay(me, target.id)) fail(403, 'Não foi possível enviar a solicitação para este usuário.');
    const [x, y] = pair(me, target.id);
    let result = 'outgoing';
    await tx(async () => {
      const row = await get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ? FOR UPDATE', x, y);
      if (row?.status === 'accepted') { result = 'friend'; return; }
      if (row && row.requested_by === me) { result = 'outgoing'; return; } // já enviou
      if (row) { // a outra pessoa já tinha pedido: vira amizade
        await run("UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE user_a = ? AND user_b = ?", Date.now(), x, y);
        result = 'friend';
        return;
      }
      const mine = await get("SELECT COUNT(*) AS c FROM friendships WHERE requested_by = ? AND status = 'pending'", me);
      if (mine.c >= MAX_PENDING) fail(400, 'Você tem solicitações demais pendentes. Cancele algumas.');
      await run("INSERT INTO friendships (user_a, user_b, status, requested_by, created_at) VALUES (?,?,'pending',?,?)", x, y, me, Date.now());
    });
    await notify(me, target.id);
    return { state: result };
  });

  r.post('/api/friends/:userId/accept', async (ctx) => {
    const me = ctx.user.id;
    const other = ctx.params.userId;
    const [x, y] = pair(me, other);
    const n = await tx(async () => {
      const row = await get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ? FOR UPDATE', x, y);
      if (!row || row.status !== 'pending' || row.requested_by === me) return 0;
      const mineCount = await get("SELECT COUNT(*) AS c FROM friendships WHERE status = 'accepted' AND (user_a = ? OR user_b = ?)", me, me);
      if (mineCount.c >= MAX_FRIENDS) fail(400, `Limite de ${MAX_FRIENDS} amigos atingido.`);
      return (await run("UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE user_a = ? AND user_b = ?", Date.now(), x, y)).changes;
    });
    if (!n) fail(404, 'Solicitação não encontrada.');
    await notify(me, other);
    return { ok: true };
  });

  // Recusar pedido recebido, cancelar pedido enviado ou desfazer amizade.
  r.delete('/api/friends/:userId', async (ctx) => {
    const me = ctx.user.id;
    const other = ctx.params.userId;
    const [x, y] = pair(me, other);
    const { changes } = await run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', x, y);
    if (changes) await notify(me, other);
    return { ok: true };
  });

  // ------------------------------------------------------------ bloqueios
  r.put('/api/blocks/:userId', async (ctx) => {
    limit(limiters.social, 'bl:' + ctx.user.id, 'Muitas ações. Aguarde um pouco.');
    const me = ctx.user.id;
    const other = ctx.params.userId;
    if (other === me) fail(400, 'Você não pode bloquear a si mesmo.');
    if (!(await get('SELECT 1 FROM users WHERE id = ?', other))) fail(404, 'Usuário não encontrado.');
    const [x, y] = pair(me, other);
    await tx(async () => {
      await run('INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING', me, other, Date.now());
      await run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', x, y);
    });
    await notify(me, other);
    emitToUsers([me], 'block_update', { userId: other, blocked: true });
    return { ok: true };
  });

  r.delete('/api/blocks/:userId', async (ctx) => {
    await run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', ctx.user.id, ctx.params.userId);
    emitToUsers([ctx.user.id], 'block_update', { userId: ctx.params.userId, blocked: false });
    return { ok: true };
  });

  // ----------------------------------------------------------- encontrar pessoas
  // ?q=nome  — por nome de usuário (prefixo) ou nome de exibição. Mínimo 3 letras; não lista ninguém "no escuro".
  r.get('/api/users/search', async (ctx) => {
    limit(limiters.userSearch, 'us:' + ctx.user.id, 'Muitas buscas. Aguarde um pouco.');
    const q = String(ctx.query.get('q') || '').trim().replace(/^@/, '').toLowerCase().slice(0, 40);
    if (q.length < 3) fail(400, 'Digite pelo menos 3 letras.');
    const esc = q.replace(/[\\%_]/g, (c) => '\\' + c);
    const me = ctx.user.id;
    const rows = await all(
      `SELECT u.* FROM users u
       WHERE u.id != ? AND (u.username LIKE ? ESCAPE '\\' OR lower(u.display_name) LIKE ? ESCAPE '\\')
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = ?) OR (b.blocker_id = ? AND b.blocked_id = u.id))
       ORDER BY (u.username = ?) DESC, u.username LIMIT 10`,
      me, esc + '%', '%' + esc + '%', me, me, q,
    );
    const out = [];
    for (const u of rows) {
      const fr = await friendRow(me, u.id);
      // Resultado de busca mostra só o essencial (sem banner, bio ou status).
      const p = publicUser(u, me);
      out.push({ id: p.id, username: p.username, displayName: p.displayName, avatar: p.avatar, plus: p.plus, nameColor: p.nameColor, friendState: stateFor(fr, me) });
    }
    return { users: out };
  });
}
