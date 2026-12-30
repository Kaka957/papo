// Painel de administração do Papo: visão geral, contas, Papo Plus, suspensões (banimento), exclusão de contas,
// histórico administrativo e alertas de segurança.
// Toda rota confere, no servidor, se quem chama é administrador (isAdmin); quem não é recebe 404, como se a rota
// não existisse. A hierarquia (proprietário > administradores > contas) é conferida em moderation.js.
// Nenhuma senha, token ou chave fica no aplicativo: a autorização é a própria sessão da conta administradora.
import { config } from '../config.js';
import { get, all, run } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import { logAccess } from '../auth.js';
import * as v from '../validate.js';
import { publicUser } from '../model.js';
import { broadcastUser } from '../events.js';
import { isAdmin, isOwner, isEnvAdmin, isModerator, changePlus, plusStatus, plusOrigin, plusHistory, PERMANENT, DAY } from '../plus.js';
import { pendingCount, notifyStaff, actionRow } from '../reports.js'; // actionRow: o mesmo formato no painel e na central (com caseId)
import { billingFor } from '../billing.js';
import {
  assertCanModerate, adminLog, applyBan, liftBan, banInfo, banHistory, banDuration, banReason, requiredReason, isBanned,
} from '../moderation.js';
import { deleteAccount, disconnectSuspended } from '../accounts.js';

function requireAdmin(ctx) {
  if (!isAdmin(ctx.user)) fail(404, 'Rota não encontrada.');
}

/** Escapa % e _ para usar o texto da busca literalmente num LIKE. */
const likeText = (s) => '%' + s.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
const pageOffset = (ctx) => Math.max(0, Math.min(100_000, Number.parseInt(ctx.query.get('offset') || '0', 10) || 0));

function banState(u, now) {
  const until = Number(u.banned_until) || 0;
  if (until <= now) return null;
  return until >= PERMANENT ? { permanent: true, until: null } : { permanent: false, until };
}

function adminRow(u, now = Date.now()) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: publicUser(u, 0).avatar,
    createdAt: Number(u.created_at),
    admin: isAdmin(u),
    owner: isOwner(u),
    envAdmin: isEnvAdmin(u),
    moderator: isModerator(u),
    plus: { ...plusStatus(u.plus_until, now), ...plusOrigin(u, now) },
    banned: banState(u, now),
  };
}

async function targetUser(ctx) {
  const u = await get('SELECT * FROM users WHERE id = ?', v.id(ctx.params.userId, 'Usuário'));
  if (!u) fail(404, 'Usuário não encontrado.');
  return u;
}

/** Contas que usaram o mesmo aparelho / o mesmo IP (só HMAC). Sinal para o administrador avaliar, não prova. */
async function signals(userId, now) {
  const sameDevice = await all(
    `SELECT DISTINCT u.id, u.username, u.banned_until FROM device_links a JOIN device_links b ON b.device_hash = a.device_hash AND b.user_id != a.user_id
     JOIN users u ON u.id = b.user_id WHERE a.user_id = ? ORDER BY u.id LIMIT 20`, userId);
  const sameIp = await all(
    `SELECT DISTINCT u.id, u.username, u.banned_until FROM ip_signals a JOIN ip_signals b ON b.ip_hash = a.ip_hash AND b.user_id != a.user_id
     JOIN users u ON u.id = b.user_id WHERE a.user_id = ? AND b.last_seen > ? ORDER BY u.id LIMIT 20`, userId, now - 30 * DAY);
  const row = (x) => ({ id: x.id, username: x.username, banned: Number(x.banned_until) > now });
  return { sameDevice: sameDevice.map(row), sameIp: sameIp.map(row) };
}

/** Tudo o que o painel mostra de uma conta. */
async function detail(u) {
  const now = Date.now();
  const pub = publicUser(u, 0);
  const counts = await get(
    `SELECT (SELECT COUNT(*) FROM members WHERE user_id = ?) AS servers, (SELECT COUNT(*) FROM servers WHERE owner_id = ?) AS owned,
            (SELECT COUNT(*) FROM messages WHERE author_id = ?) AS messages, (SELECT COUNT(*) FROM sessions WHERE user_id = ?) AS sessions`,
    u.id, u.id, u.id, u.id);
  return {
    user: {
      ...adminRow(u, now),
      banner: pub.banner, bio: pub.bio, accentColor: pub.accentColor, customStatus: pub.customStatus,
      hasEmail: !!u.email,
      counts: { servers: Number(counts.servers), owned: Number(counts.owned), messages: Number(counts.messages), sessions: Number(counts.sessions) },
    },
    history: await plusHistory(u.id, { withGranter: true }),
    // Assinatura e pagamentos: só leitura (o que o provedor confirmou). Pagamento não se altera pelo painel.
    billing: await billingFor(u.id, { admin: true }),
    ban: await banInfo(u, now),
    bans: await banHistory(u.id, now),
    signals: await signals(u.id, now),
    actions: (await all('SELECT * FROM admin_actions WHERE target_id = ? ORDER BY id DESC LIMIT 30', u.id)).map(actionRow),
  };
}

export default function register(r) {
  // ------------------------------------------------------------ visão geral
  r.get('/api/admin/overview', async (ctx) => {
    requireAdmin(ctx);
    const now = Date.now();
    const c = async (sql, ...p) => Number((await get(sql, ...p)).c);
    return {
      users: await c('SELECT COUNT(*) AS c FROM users'),
      newWeek: await c('SELECT COUNT(*) AS c FROM users WHERE created_at > ?', now - 7 * DAY),
      activeDay: await c('SELECT COUNT(DISTINCT user_id) AS c FROM sessions WHERE last_seen > ?', now - DAY),
      plusActive: await c('SELECT COUNT(*) AS c FROM users WHERE plus_until > ?', now),
      plusPermanent: await c('SELECT COUNT(*) AS c FROM users WHERE plus_until >= ?', PERMANENT),
      plusExpiringWeek: await c('SELECT COUNT(*) AS c FROM users WHERE plus_until > ? AND plus_until <= ?', now, now + 7 * DAY),
      banned: await c('SELECT COUNT(*) AS c FROM users WHERE banned_until > ?', now),
      securityOpen: await c('SELECT COUNT(*) AS c FROM security_events WHERE reviewed_at IS NULL'),
      reportsPending: await pendingCount(),
      recent: (await all('SELECT * FROM admin_actions ORDER BY id DESC LIMIT 8')).map(actionRow),
      me: { owner: isOwner(ctx.user), ownerConfigured: config.ownerUserId > 0 || !!(await get('SELECT 1 FROM users WHERE is_owner = 1 LIMIT 1')) },
      payments: false, // não há integração de pagamento: o Plus é concedido manualmente por aqui
    };
  });

  // ------------------------------------------------------------ contas
  // ?q=texto (nome de usuário, nome de exibição ou ID) &filter=all|plus|expiring|expired|banned|admins &offset=0
  r.get('/api/admin/users', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.api, 'adm:' + ctx.user.id);
    const q = String(ctx.query.get('q') || '').trim().replace(/^@/, '').slice(0, 64);
    const filter = ctx.query.get('filter') || 'all';
    const offset = pageOffset(ctx);
    const now = Date.now();
    let exactId = null; // busca por número: a conta com esse ID vem primeiro
    const where = [];
    const params = [];
    if (q) {
      if (/^\d{1,15}$/.test(q)) { exactId = Number(q); where.push('(id = ? OR username LIKE ? OR lower(display_name) LIKE ?)'); params.push(exactId, likeText(q), likeText(q)); }
      else { where.push("(username LIKE ? ESCAPE '\\' OR lower(display_name) LIKE ? ESCAPE '\\')"); params.push(likeText(q.toLowerCase()), likeText(q.toLowerCase())); }
    }
    if (filter === 'plus') { where.push('plus_until > ?'); params.push(now); }
    else if (filter === 'expiring') { where.push('plus_until > ? AND plus_until <= ?'); params.push(now, now + 7 * DAY); }
    else if (filter === 'expired') { where.push('plus_until > 0 AND plus_until <= ?'); params.push(now); }
    else if (filter === 'banned') { where.push('banned_until > ?'); params.push(now); }
    else if (filter === 'admins') {
      const ids = [...config.adminUserIds, config.ownerUserId].filter(Boolean);
      where.push(`(is_admin = 1 OR is_owner = 1${ids.length ? ` OR id IN (${ids.map(() => '?').join(',')})` : ''})`);
      params.push(...ids);
    } else if (filter === 'moderators') { where.push('is_moderator = 1 AND is_admin = 0 AND is_owner = 0'); }
    else if (filter !== 'all') fail(400, 'Filtro inválido.');
    const order = filter === 'plus' || filter === 'expiring' ? 'plus_until ASC, id' : filter === 'expired' ? 'plus_until DESC, id'
      : filter === 'banned' ? 'banned_until ASC, id' : 'id DESC';
    const rows = await all(
      `SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY ${exactId != null ? 'CASE WHEN id = ? THEN 0 ELSE 1 END, ' : ''}${order} LIMIT 51 OFFSET ?`,
      ...params, ...(exactId != null ? [exactId] : []), offset,
    );
    return { users: rows.slice(0, 50).map((u) => adminRow(u, now)), hasMore: rows.length > 50, offset };
  });

  r.get('/api/admin/users/:userId', async (ctx) => {
    requireAdmin(ctx);
    return detail(await targetUser(ctx));
  });

  // ------------------------------------------------------------ Papo Plus
  // { action: 'grant', days | permanent: true, note } · { action: 'set', until, note } · { action: 'revoke', note }
  r.post('/api/admin/users/:userId/plus', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admplus:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    const target = await targetUser(ctx);
    await assertCanModerate(ctx.user, target, 'plus');
    const note = typeof b.note === 'string' ? b.note : '';
    const res = await changePlus({
      userId: target.id, action: b.action, days: b.days, permanent: b.permanent === true, until: b.until,
      by: ctx.user.id, source: 'admin', note,
    });
    await logAccess(ctx.user, ctx.ip, `admin-plus-${res.action}:${target.id}`, true);
    await adminLog(ctx.user, 'plus-' + res.action, target, {
      reason: note.trim() || null,
      // o que a equipe mudou foi a CONCESSÃO; o período pago (se houver) aparece só como contexto
      detail: (res.grantUntil >= PERMANENT ? 'concessão permanente' : res.grantUntil > Date.now() ? 'concessão até ' + new Date(res.grantUntil).toISOString().slice(0, 10) : 'sem concessão da equipe')
        + (res.paidUntil > Date.now() ? ' · período pago até ' + new Date(res.paidUntil).toISOString().slice(0, 10) : ''),
    });
    await broadcastUser(target.id); // a pessoa vê na hora (selo, limites, página do Plus)
    const u = await get('SELECT * FROM users WHERE id = ?', target.id);
    return { user: adminRow(u), history: await plusHistory(target.id, { withGranter: true }) };
  });

  // ------------------------------------------------------------ suspensão (banimento)
  // { days: 1..36500 } ou { permanent: true }, e reason (obrigatório)
  r.post('/api/admin/users/:userId/ban', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admban:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    const target = await targetUser(ctx);
    const reason = banReason(b.reason);
    const { days, permanent } = banDuration(b);
    await assertCanModerate(ctx.user, target, 'ban');
    await applyBan({ target, actor: ctx.user, days, permanent, reason });
    const u = await get('SELECT * FROM users WHERE id = ?', target.id);
    disconnectSuspended(target.id, await banInfo(u)); // tela de suspensão na hora, em todos os aparelhos abertos
    await logAccess(ctx.user, ctx.ip, `admin-ban:${target.id}`, true);
    await adminLog(ctx.user, 'ban', target, { reason, detail: permanent ? 'permanente' : `${days} dia(s)` });
    return detail(u);
  });

  r.post('/api/admin/users/:userId/unban', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admban:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    const target = await targetUser(ctx);
    await assertCanModerate(ctx.user, target, 'unban');
    const reason = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim().slice(0, 500) : null;
    if (!(await liftBan({ target, actor: ctx.user, reason }))) fail(409, 'Esta conta não está suspensa.');
    await logAccess(ctx.user, ctx.ip, `admin-unban:${target.id}`, true);
    await adminLog(ctx.user, 'unban', target, { reason });
    return detail(await get('SELECT * FROM users WHERE id = ?', target.id));
  });

  // ------------------------------------------------------------ cargo de administrador (só o proprietário)
  r.post('/api/admin/users/:userId/admin', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admrole:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    if (typeof b.admin !== 'boolean') fail(400, 'Informe admin: true ou false.');
    const target = await targetUser(ctx);
    await assertCanModerate(ctx.user, target, 'admin');
    if (!b.admin && isEnvAdmin(target)) fail(409, 'Esta conta é administradora pela configuração do servidor (ADMIN_USER_IDS): mude lá.');
    if (b.admin && isBanned(target)) fail(409, 'Retire a suspensão antes de tornar esta conta administradora.');
    await run('UPDATE users SET is_admin = ? WHERE id = ?', b.admin ? 1 : 0, target.id);
    await adminLog(ctx.user, b.admin ? 'admin-add' : 'admin-remove', target);
    await broadcastUser(target.id); // aparece/some a aba de administração
    return detail(await get('SELECT * FROM users WHERE id = ?', target.id));
  });

  // ------------------------------------------------------------ moderador do Papo (Etapa 9)
  // { moderator: true|false }. Administradores (e o proprietário) nomeiam; o moderador só analisa denúncias.
  r.post('/api/admin/users/:userId/moderator', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admrole:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    if (typeof b.moderator !== 'boolean') fail(400, 'Informe moderator: true ou false.');
    const target = await targetUser(ctx);
    await assertCanModerate(ctx.user, target, 'moderator');
    if (isAdmin(target)) fail(409, 'Esta conta é administradora: administradores já analisam denúncias.');
    if (b.moderator && isBanned(target)) fail(409, 'Retire a suspensão antes de tornar esta conta moderadora.');
    if ((target.is_moderator === 1) === b.moderator) return detail(target);
    await run('UPDATE users SET is_moderator = ? WHERE id = ?', b.moderator ? 1 : 0, target.id);
    await adminLog(ctx.user, b.moderator ? 'moderator-add' : 'moderator-remove', target);
    await broadcastUser(target.id); // aparece/some a central de denúncias para a pessoa
    if (b.moderator) notifyStaff().catch(() => {});
    return detail(await get('SELECT * FROM users WHERE id = ?', target.id));
  });

  // ------------------------------------------------------------ exclusão definitiva
  // { confirm: '<nome de usuário exato>', reason } — a segunda confirmação também é conferida aqui.
  r.post('/api/admin/users/:userId/delete', async (ctx) => {
    requireAdmin(ctx);
    limit(limiters.admin, 'admdel:' + ctx.user.id, 'Muitas alterações seguidas. Aguarde um pouco.');
    const b = await ctx.body();
    const target = await targetUser(ctx);
    await assertCanModerate(ctx.user, target, 'delete');
    if (b.confirm !== target.username) fail(400, `Para confirmar, digite exatamente o nome de usuário: ${target.username}`);
    const reason = requiredReason(b.reason, 'da exclusão');
    const tid = target.id;
    await logAccess(ctx.user, ctx.ip, `admin-delete:${tid}`, true);
    await deleteAccount(tid);
    // Sem nome nem dados pessoais da conta excluída: só o número e o motivo.
    await adminLog(ctx.user, 'delete', { id: tid, username: null }, { reason });
    await run("UPDATE admin_actions SET target_label = 'conta excluída #' || target_id WHERE target_id = ?", tid);
    return { ok: true, deletedId: tid };
  });

  // ------------------------------------------------------------ listas
  // Suspensões. ?status=active|all
  r.get('/api/admin/bans', async (ctx) => {
    requireAdmin(ctx);
    const now = Date.now();
    const active = (ctx.query.get('status') || 'active') === 'active';
    const rows = await all(
      `SELECT b.*, u.username, u.display_name, a.username AS by_username FROM account_bans b
       JOIN users u ON u.id = b.user_id LEFT JOIN users a ON a.id = b.banned_by
       ${active ? 'WHERE b.lifted_at IS NULL AND b.until > ?' : ''} ORDER BY b.id DESC LIMIT 51 OFFSET ?`,
      ...(active ? [now] : []), pageOffset(ctx));
    return {
      bans: rows.slice(0, 50).map((b) => ({
        id: b.id, userId: b.user_id, username: b.username, displayName: b.display_name, reason: b.reason, days: b.days,
        permanent: b.days == null, createdAt: Number(b.created_at), until: Number(b.until) >= PERMANENT ? null : Number(b.until),
        by: b.by_username || null, status: b.lifted_at ? 'retirada' : Number(b.until) > now ? 'ativa' : 'expirada',
      })),
      hasMore: rows.length > 50,
    };
  });

  // Histórico administrativo (só leitura: não existe rota para alterar ou apagar). ?action=&target=&offset=
  r.get('/api/admin/actions', async (ctx) => {
    requireAdmin(ctx);
    const where = [];
    const p = [];
    const action = ctx.query.get('action');
    if (action) { if (!/^[a-z-]{2,30}$/.test(action)) fail(400, 'Filtro inválido.'); where.push('action LIKE ?'); p.push(action + '%'); }
    const target = ctx.query.get('target');
    if (target) { where.push('target_id = ?'); p.push(v.id(target, 'Usuário')); }
    const rows = await all(`SELECT * FROM admin_actions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 51 OFFSET ?`, ...p, pageOffset(ctx));
    return { actions: rows.slice(0, 50).map(actionRow), hasMore: rows.length > 50 };
  });

  // Alertas de segurança (contorno de banimento). ?status=open|all
  r.get('/api/admin/security', async (ctx) => {
    requireAdmin(ctx);
    const open = (ctx.query.get('status') || 'open') === 'open';
    const rows = await all(
      `SELECT e.*, u.username AS user_name, r.username AS related_name, rv.username AS reviewer FROM security_events e
       LEFT JOIN users u ON u.id = e.user_id LEFT JOIN users r ON r.id = e.related_user_id LEFT JOIN users rv ON rv.id = e.reviewed_by
       ${open ? 'WHERE e.reviewed_at IS NULL' : ''} ORDER BY e.id DESC LIMIT 51 OFFSET ?`, pageOffset(ctx));
    return {
      events: rows.slice(0, 50).map((e) => ({
        id: e.id, kind: e.kind, detail: e.detail, createdAt: Number(e.created_at),
        user: e.user_id ? { id: e.user_id, username: e.user_name } : null,
        related: e.related_user_id ? { id: e.related_user_id, username: e.related_name } : null,
        reviewedAt: e.reviewed_at ? Number(e.reviewed_at) : null, reviewer: e.reviewer || null,
      })),
      hasMore: rows.length > 50,
    };
  });

  r.post('/api/admin/security/:eventId/review', async (ctx) => {
    requireAdmin(ctx);
    const id = v.id(ctx.params.eventId, 'Alerta');
    const e = await get('SELECT e.*, u.username FROM security_events e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = ?', id);
    if (!e) fail(404, 'Alerta não encontrado.');
    if (!e.reviewed_at) {
      await run('UPDATE security_events SET reviewed_at = ?, reviewed_by = ? WHERE id = ?', Date.now(), ctx.user.id, id);
      await adminLog(ctx.user, 'alerta-revisado', e.user_id ? { id: e.user_id, username: e.username } : null, { detail: e.kind });
    }
    return { ok: true };
  });
}
