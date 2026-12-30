// Central de denúncias (Etapa 9). Antes as denúncias eram só gravadas (e consultadas pelo terminal); agora viram casos
// que a equipe do Papo analisa pelo aplicativo.
//
// Caso: todas as denúncias sobre a MESMA mensagem enquanto ele está aberto (índice único parcial no banco: duas
// denúncias simultâneas não abrem dois casos). A mesma pessoa não denuncia duas vezes no mesmo caso (índice único).
// Situações: aberta → em_analise (alguém assumiu) → resolvida | rejeitada. Uma decisão pode ser reaberta, com motivo.
//
// Quem analisa: administradores, o proprietário e os moderadores do Papo (reviewsReports). Quem não é recebe 404.
// Regras conferidas aqui (o aplicativo só esconde botões):
//  - ninguém decide uma denúncia sobre uma mensagem sua (conflito de interesse);
//  - caso em análise por outra pessoa: só ela ou um administrador decide;
//  - apagar a mensagem denunciada exige cargo maior que o do autor na equipe (moderador não apaga mensagem de
//    administrador; administrador não apaga a do proprietário);
//  - suspender a conta continua só com administradores, no painel (moderador não mexe em contas).
// Evidência: cópia do texto em cada denúncia (já existia) e os anexos guardados (report_files) enquanto o caso está
// aberto e por EVIDENCE_DAYS depois da decisão, mesmo que a mensagem ou a conta sejam apagadas. O conteúdo de outras
// mensagens da conversa NÃO é mostrado à equipe (só o que foi denunciado).
// Cada ação vai para o histórico administrativo (admin_actions, com case_id). Quem denunciou vê só a situação da sua
// denúncia (sem o nome de quem decidiu nem o texto da decisão).
import { get, all, run, tx, marks, isUnique } from './db.js';
import { fail } from './http.js';
import * as v from './validate.js';
import { config } from './config.js';
import { publicUser, channelAudience } from './model.js';
import { emitToUsers } from './realtime.js';
import { isAdmin, reviewsReports, staffRank, DAY } from './plus.js';
import { adminLog } from './moderation.js';
import { audit } from './audit.js';

export const EVIDENCE_DAYS = 180;
const OPEN = ['aberta', 'em_analise'];
const FILTERS = {
  pendentes: OPEN, aberta: ['aberta'], em_analise: ['em_analise'], resolvida: ['resolvida'], rejeitada: ['rejeitada'], todas: null,
};

/** Só para quem analisa denúncias; os outros recebem 404, como se a rota não existisse. */
export function requireReviewer(ctx) {
  if (!reviewsReports(ctx.user)) fail(404, 'Rota não encontrada.');
}

/** Arquivos guardados como evidência agora (caso aberto ou decidido há menos de EVIDENCE_DAYS). Para SQL. */
export const HELD_FILES_SQL = `SELECT f.upload_id FROM report_files f JOIN report_cases c ON c.id = f.case_id
  WHERE c.status IN ('aberta','em_analise') OR c.decided_at > ?`;
export const heldCutoff = (now = Date.now()) => now - EVIDENCE_DAYS * DAY;
export async function isHeldFile(uploadId) {
  return !!(await get(`SELECT 1 FROM (${HELD_FILES_SQL}) h WHERE h.upload_id = ? LIMIT 1`, heldCutoff(), uploadId));
}

async function placeLabel(channel) {
  if (!channel) return 'Canal removido';
  if (channel.type === 'dm') return 'Mensagem direta';
  const s = await get('SELECT name FROM servers WHERE id = ?', channel.server_id);
  return `${s?.name || 'Servidor'} › #${channel.name}`.slice(0, 300);
}

// ------------------------------------------------------------------ aviso para a equipe
async function staffIds() {
  const ids = new Set([...config.adminUserIds, config.ownerUserId].filter((x) => x > 0).map(Number));
  for (const r of await all('SELECT id FROM users WHERE is_admin = 1 OR is_owner = 1 OR is_moderator = 1')) ids.add(Number(r.id));
  return [...ids];
}
export async function pendingCount() {
  return Number((await get("SELECT COUNT(*) AS c FROM report_cases WHERE status IN ('aberta','em_analise')")).c);
}
/** Quem analisa e está com o app aberto vê o número de denúncias pendentes mudar na hora. */
export async function notifyStaff() {
  emitToUsers(await staffIds(), 'mod_reports', { pending: await pendingCount() });
}

// ------------------------------------------------------------------ denunciar
/**
 * Registra a denúncia de `reporter` sobre `msg` (já conferido: a pessoa vê a mensagem). Junta no caso aberto da
 * mensagem ou abre um. Repetir a denúncia não cria outra (devolve already: true).
 */
export async function fileReport({ reporter, msg, channel, reason }) {
  if (msg.type !== 0) fail(400, 'Mensagens do sistema não podem ser denunciadas.');
  if (msg.author_id === reporter.id) fail(400, 'Você não pode denunciar a sua própria mensagem.');
  const files = await all('SELECT id, name, mime, size FROM uploads WHERE message_id = ? ORDER BY created_at, id', msg.id);
  const snapshot = msg.content + (files.length ? `\n[anexos: ${files.map((f) => `${f.name} (${f.id})`).join(', ')}]` : '');
  const place = await placeLabel(channel);
  const t = Date.now();
  const res = await tx(async () => {
    let c = null;
    for (let i = 0; i < 3 && !c; i++) {
      await run(
        `INSERT INTO report_cases (message_id, channel_id, server_id, author_id, place, created_at, updated_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT (message_id) WHERE status IN ('aberta','em_analise') DO NOTHING`,
        msg.id, channel.id, channel.server_id || null, msg.author_id, place, t, t);
      // trava o caso: uma decisão ao mesmo tempo espera esta denúncia entrar (e passa a incluí-la)
      c = await get("SELECT * FROM report_cases WHERE message_id = ? AND status IN ('aberta','em_analise') FOR UPDATE", msg.id);
    }
    if (!c) fail(409, 'Não foi possível registrar a denúncia agora. Tente de novo.');
    const ins = await get(
      `INSERT INTO reports (reporter_id, message_id, channel_id, author_id, content_snapshot, reason, status, case_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (case_id, reporter_id) WHERE duplicate_of IS NULL AND case_id IS NOT NULL DO NOTHING RETURNING id`,
      reporter.id, msg.id, channel.id, msg.author_id, snapshot, reason, c.status, c.id, t);
    if (!ins) return { already: true, caseId: c.id };
    for (const f of files) {
      await run('INSERT INTO report_files (case_id, upload_id, name, mime, size) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', c.id, f.id, f.name, f.mime, f.size);
    }
    await run('UPDATE report_cases SET updated_at = ? WHERE id = ?', t, c.id);
    return { already: false, caseId: c.id };
  });
  if (!res.already) notifyStaff().catch(() => {});
  return res;
}

// ------------------------------------------------------------------ consultar
const userBrief = (u) => (u ? { id: u.id, username: u.username, displayName: u.display_name, avatar: publicUser(u, 0).avatar } : null);
async function usersById(ids) {
  const list = [...new Set(ids.filter(Boolean).map(Number))];
  if (!list.length) return new Map();
  return new Map((await all(`SELECT * FROM users WHERE id IN (${marks(list)})`, ...list)).map((u) => [Number(u.id), u]));
}
/** Só o texto da cópia (sem a linha final com a lista de anexos, que fica guardada na evidência). */
const textOf = (snapshot) => String(snapshot || '').replace(/\n\[anexos: [^\]]*\]$/, '');
const roleName = (u) => ({ 3: 'proprietario', 2: 'administrador', 1: 'moderador' })[staffRank(u)] || null;

export async function listCases({ filter = 'pendentes', offset = 0 }) {
  if (!Object.hasOwn(FILTERS, filter)) fail(400, 'Filtro inválido.');
  const st = FILTERS[filter];
  const closedOnly = st && !st.some((s) => OPEN.includes(s));
  const order = !st ? 'c.id DESC' : closedOnly ? 'c.decided_at DESC NULLS LAST, c.id DESC' : 'c.id ASC'; // fila: a mais antiga primeiro
  const rows = await all(
    `SELECT c.*,
       (SELECT COUNT(*) FROM reports r WHERE r.case_id = c.id AND r.duplicate_of IS NULL) AS reports_n,
       (SELECT r.content_snapshot FROM reports r WHERE r.case_id = c.id ORDER BY r.id LIMIT 1) AS snapshot,
       (SELECT r.reason FROM reports r WHERE r.case_id = c.id AND r.duplicate_of IS NULL ORDER BY r.id LIMIT 1) AS first_reason
     FROM report_cases c ${st ? `WHERE c.status IN (${marks(st)})` : ''} ORDER BY ${order} LIMIT 51 OFFSET ?`,
    ...(st || []), Math.max(0, Math.min(100_000, Number(offset) || 0)));
  const users = await usersById(rows.flatMap((c) => [c.author_id, c.assigned_to]));
  const counts = { aberta: 0, em_analise: 0, resolvida: 0, rejeitada: 0 };
  for (const r of await all('SELECT status, COUNT(*) AS n FROM report_cases GROUP BY status')) counts[r.status] = Number(r.n);
  return {
    cases: rows.slice(0, 50).map((c) => ({
      id: c.id, status: c.status, place: c.place, createdAt: Number(c.created_at), updatedAt: Number(c.updated_at),
      decidedAt: c.decided_at ? Number(c.decided_at) : null, outcome: c.outcome,
      reports: Number(c.reports_n),
      excerpt: textOf(c.snapshot).slice(0, 200), reason: (c.first_reason || '').slice(0, 200),
      author: userBrief(users.get(Number(c.author_id))) || (c.author_id ? { id: c.author_id, deleted: true } : null),
      assignee: c.assigned_to ? { id: c.assigned_to, username: users.get(Number(c.assigned_to))?.username || null } : null,
    })),
    hasMore: rows.length > 50,
    counts,
  };
}

async function loadCase(id) {
  const c = await get('SELECT * FROM report_cases WHERE id = ?', v.id(id, 'Denúncia'));
  if (!c) fail(404, 'Denúncia não encontrada.');
  return c;
}

/** O que `viewer` pode fazer com o caso (o mesmo que as ações conferem; aqui é para o app explicar). */
function permissions(c, viewer, author, msgExists) {
  const open = OPEN.includes(c.status);
  const conflict = Number(c.author_id) === viewer.id;
  const lockedByOther = c.status === 'em_analise' && c.assigned_to && Number(c.assigned_to) !== viewer.id && !isAdmin(viewer);
  const decide = open && !conflict && !lockedByOther;
  let removeWhy = null;
  if (!msgExists) removeWhy = 'A mensagem já foi apagada.';
  else if (author && staffRank(author) >= staffRank(viewer)) removeWhy = 'A mensagem é de alguém da equipe do Papo com cargo igual ou superior ao seu.';
  return {
    conflict: conflict ? 'Esta denúncia é sobre uma mensagem sua: outra pessoa da equipe precisa decidir.' : null,
    lockedBy: lockedByOther ? Number(c.assigned_to) : null,
    claim: c.status === 'aberta' && !conflict,
    release: c.status === 'em_analise' && (Number(c.assigned_to) === viewer.id || isAdmin(viewer)),
    decide,
    removeMessage: decide && !removeWhy,
    removeWhy,
    reopen: !open && !conflict,
    openAccount: isAdmin(viewer) && !!author, // só administradores abrem a conta no painel (suspensão etc.)
  };
}

export const actionRow = (a) => ({
  id: a.id, admin: a.admin_label, adminId: a.admin_id, action: a.action, targetId: a.target_id, target: a.target_label,
  reason: a.reason, detail: a.detail, result: a.result, caseId: a.case_id ?? null, createdAt: Number(a.created_at),
});

export async function caseDetail(id, viewer) {
  const c = await loadCase(id);
  const reports = await all('SELECT * FROM reports WHERE case_id = ? ORDER BY id', c.id);
  const users = await usersById([c.author_id, c.assigned_to, c.decided_by, ...reports.map((r) => r.reporter_id)]);
  const author = users.get(Number(c.author_id)) || null;
  const msg = c.message_id ? await get('SELECT id, content, edited_at FROM messages WHERE id = ?', c.message_id) : null;
  const first = reports[0];
  const editedAfter = !!(msg && msg.edited_at && first && Number(msg.edited_at) > Number(first.created_at));
  const files = await all(
    'SELECT f.*, (SELECT 1 FROM uploads u WHERE u.id = f.upload_id) AS present FROM report_files f WHERE f.case_id = ? ORDER BY f.name, f.upload_id', c.id);
  const prior = { resolvida: 0, rejeitada: 0, abertas: 0 };
  if (c.author_id) {
    for (const r of await all('SELECT status, COUNT(*) AS n FROM report_cases WHERE author_id = ? AND id <> ? GROUP BY status', c.author_id, c.id)) {
      if (OPEN.includes(r.status)) prior.abertas += Number(r.n); else prior[r.status] = Number(r.n);
    }
  }
  const events = (await all('SELECT * FROM admin_actions WHERE case_id = ? ORDER BY id', c.id)).map(actionRow);
  const label = (uid) => (uid ? users.get(Number(uid))?.username || null : null);
  return {
    case: {
      id: c.id, status: c.status, place: c.place, messageId: c.message_id, channelId: c.channel_id, serverId: c.server_id,
      createdAt: Number(c.created_at), updatedAt: Number(c.updated_at),
      assignee: c.assigned_to ? { id: c.assigned_to, username: label(c.assigned_to) } : null,
      outcome: c.outcome, decision: c.decision, decidedAt: c.decided_at ? Number(c.decided_at) : null,
      decidedBy: c.decided_by ? { id: c.decided_by, username: label(c.decided_by) } : null,
    },
    author: author
      ? { ...userBrief(author), role: roleName(author), banned: Number(author.banned_until) > Date.now(), prior }
      : (c.author_id ? { id: c.author_id, deleted: true, prior } : null),
    reports: reports.map((r) => ({
      id: r.id, createdAt: Number(r.created_at), reason: r.reason, snapshot: r.content_snapshot, duplicate: r.duplicate_of != null,
      reporter: r.reporter_id ? { id: r.reporter_id, username: label(r.reporter_id) } : null,
    })),
    message: { exists: !!msg, editedAfter, current: editedAfter ? msg.content : null },
    files: files.map((f) => ({ id: f.upload_id, name: f.name, mime: f.mime, size: Number(f.size), available: !!f.present })),
    events,
    can: permissions(c, viewer, author, !!msg),
  };
}

// ------------------------------------------------------------------ decidir
async function authorTarget(c) {
  if (!c.author_id) return null;
  const u = await get('SELECT id, username FROM users WHERE id = ?', c.author_id);
  return u || null;
}

/** Conflito de interesse: recusado e registrado (fora da transação, para o registro ficar). */
async function denyIfConflict(c, actor, action) {
  if (Number(c.author_id) !== actor.id) return;
  const why = 'Esta denúncia é sobre uma mensagem sua: outra pessoa da equipe precisa decidir.';
  await adminLog(actor, action, null, { result: 'negado', detail: why, caseId: c.id });
  fail(403, why);
}

async function lockCase(id) {
  const c = await get('SELECT * FROM report_cases WHERE id = ? FOR UPDATE', id);
  if (!c) fail(404, 'Denúncia não encontrada.');
  return c;
}

async function busyMessage(c) {
  if (c.status === 'em_analise') {
    const who = c.assigned_to ? (await get('SELECT username FROM users WHERE id = ?', c.assigned_to))?.username : null;
    return `Esta denúncia já está em análise${who ? ' por @' + who : ''}.`;
  }
  return 'Esta denúncia já foi decidida.';
}

export async function claimCase(id, actor) {
  const pre = await loadCase(id);
  await denyIfConflict(pre, actor, 'denuncia-analise');
  const changed = await tx(async () => {
    const c = await lockCase(pre.id);
    if (c.status === 'em_analise' && Number(c.assigned_to) === actor.id) return false; // já é desta pessoa
    if (c.status !== 'aberta') fail(409, await busyMessage(c));
    await run("UPDATE report_cases SET status = 'em_analise', assigned_to = ?, updated_at = ? WHERE id = ?", actor.id, Date.now(), c.id);
    await run("UPDATE reports SET status = 'em_analise' WHERE case_id = ?", c.id);
    return true;
  });
  if (changed) {
    await adminLog(actor, 'denuncia-analise', await authorTarget(pre), { caseId: pre.id });
    notifyStaff().catch(() => {});
  }
  return caseDetail(pre.id, actor);
}

export async function releaseCase(id, actor) {
  const pre = await loadCase(id);
  await tx(async () => {
    const c = await lockCase(pre.id);
    if (c.status !== 'em_analise') fail(409, c.status === 'aberta' ? 'Esta denúncia já está na fila.' : 'Esta denúncia já foi decidida.');
    if (Number(c.assigned_to) !== actor.id && !isAdmin(actor)) fail(403, 'Só quem está analisando (ou um administrador) pode devolver esta denúncia à fila.');
    await run("UPDATE report_cases SET status = 'aberta', assigned_to = NULL, updated_at = ? WHERE id = ?", Date.now(), c.id);
    await run("UPDATE reports SET status = 'aberta' WHERE case_id = ?", c.id);
  });
  await adminLog(actor, 'denuncia-devolvida', await authorTarget(pre), { caseId: pre.id });
  notifyStaff().catch(() => {});
  return caseDetail(pre.id, actor);
}

/** verdict: 'resolvida' | 'rejeitada'. removeMessage só ao resolver. */
export async function decideCase(id, actor, { verdict, decision, removeMessage = false }) {
  if (!['resolvida', 'rejeitada'].includes(verdict)) fail(400, 'Decisão inválida.');
  const text = v.text(decision, 'Decisão', { min: 3, max: 500 });
  if (typeof removeMessage !== 'boolean') fail(400, 'removeMessage: true ou false.');
  if (removeMessage && verdict !== 'resolvida') fail(400, 'Só dá para apagar a mensagem ao resolver a denúncia.');
  const pre = await loadCase(id);
  const action = verdict === 'resolvida' ? 'denuncia-resolvida' : 'denuncia-rejeitada';
  await denyIfConflict(pre, actor, action);
  const author = pre.author_id ? await get('SELECT * FROM users WHERE id = ?', pre.author_id) : null;
  if (removeMessage && author && staffRank(author) >= staffRank(actor)) {
    const why = 'A mensagem é de alguém da equipe do Papo com cargo igual ou superior ao seu: você não pode apagá-la.';
    await adminLog(actor, action, author, { result: 'negado', detail: why, caseId: pre.id });
    fail(403, why);
  }
  let removed = null;
  await tx(async () => {
    const c = await lockCase(pre.id);
    if (!OPEN.includes(c.status)) fail(409, 'Esta denúncia já foi decidida.');
    if (c.status === 'em_analise' && c.assigned_to && Number(c.assigned_to) !== actor.id && !isAdmin(actor)) fail(409, await busyMessage(c));
    if (removeMessage) {
      removed = c.message_id ? await get('SELECT * FROM messages WHERE id = ?', c.message_id) : null;
      if (!removed) fail(409, 'A mensagem já foi apagada. Resolva sem marcar "apagar a mensagem".');
      await run('DELETE FROM messages WHERE id = ?', removed.id); // anexos ficam guardados como evidência (report_files)
    }
    const t = Date.now();
    await run(
      `UPDATE report_cases SET status = ?, outcome = ?, decision = ?, decided_by = ?, decided_at = ?, assigned_to = COALESCE(assigned_to, ?), updated_at = ?
       WHERE id = ?`,
      verdict, verdict === 'resolvida' ? (removed ? 'mensagem_removida' : 'nenhuma') : null, text, actor.id, t, actor.id, t, c.id);
    await run('UPDATE reports SET status = ? WHERE case_id = ?', verdict, c.id);
  });
  if (removed) {
    const channel = await get('SELECT * FROM channels WHERE id = ?', removed.channel_id);
    if (channel) {
      emitToUsers(await channelAudience(channel), 'message_delete', { id: removed.id, channelId: channel.id });
      // O servidor fica sabendo (sem saber quem da equipe): aparece no registro de atividades dele.
      if (channel.server_id) await audit(channel.server_id, { papo: true }, 'papo-message-delete', { target: author, channel, detail: 'Mensagem denunciada removida pela moderação do Papo.' });
    }
  }
  await adminLog(actor, action, author, {
    reason: text, caseId: pre.id,
    detail: verdict === 'rejeitada' ? 'nenhuma violação' : removed ? 'mensagem apagada' : 'sem apagar a mensagem',
  });
  notifyStaff().catch(() => {});
  return caseDetail(pre.id, actor);
}

export async function reopenCase(id, actor, reason) {
  const text = v.text(reason, 'Motivo', { min: 3, max: 500 });
  const pre = await loadCase(id);
  await denyIfConflict(pre, actor, 'denuncia-reaberta');
  try {
    await tx(async () => {
      const c = await lockCase(pre.id);
      if (OPEN.includes(c.status)) fail(409, 'Esta denúncia já está aberta.');
      await run(
        `UPDATE report_cases SET status = 'aberta', assigned_to = NULL, outcome = NULL, decision = NULL, decided_by = NULL, decided_at = NULL, updated_at = ?
         WHERE id = ?`, Date.now(), c.id);
      await run("UPDATE reports SET status = 'aberta' WHERE case_id = ?", c.id);
    });
  } catch (e) {
    if (isUnique(e)) fail(409, 'Já existe outra denúncia aberta sobre esta mensagem: continue por ela.');
    throw e;
  }
  await adminLog(actor, 'denuncia-reaberta', await authorTarget(pre), { reason: text, caseId: pre.id });
  notifyStaff().catch(() => {});
  return caseDetail(pre.id, actor);
}

/** Histórico de moderação: só as ações sobre denúncias (o resto do histórico administrativo é dos administradores). */
export async function moderationHistory(offset = 0) {
  const rows = await all('SELECT * FROM admin_actions WHERE case_id IS NOT NULL ORDER BY id DESC LIMIT 51 OFFSET ?',
    Math.max(0, Math.min(100_000, Number(offset) || 0)));
  return { actions: rows.slice(0, 50).map(actionRow), hasMore: rows.length > 50 };
}

// ------------------------------------------------------------------ para quem denunciou
/** As denúncias da própria pessoa: só a situação (nada de quem decidiu nem do texto da decisão). */
export async function myReports(userId) {
  const rows = await all(
    `SELECT r.id, r.reason, r.content_snapshot, r.created_at, c.status, c.outcome, c.place, c.decided_at, c.author_id
     FROM reports r JOIN report_cases c ON c.id = r.case_id WHERE r.reporter_id = ? AND r.duplicate_of IS NULL ORDER BY r.id DESC LIMIT 50`,
    userId);
  const users = await usersById(rows.map((r) => r.author_id));
  return rows.map((r) => ({
    id: r.id, createdAt: Number(r.created_at), reason: r.reason, excerpt: textOf(r.content_snapshot).slice(0, 160), place: r.place,
    author: users.get(Number(r.author_id))?.username || null,
    status: r.status === 'aberta' ? 'recebida' : r.status, // recebida | em_analise | resolvida | rejeitada
    messageRemoved: r.outcome === 'mensagem_removida',
    decidedAt: r.decided_at ? Number(r.decided_at) : null,
  }));
}

// ------------------------------------------------------------------ denúncias antigas
/**
 * Denúncias feitas antes da central (sem caso): agrupa em casos. Idempotente e em lotes; roda na limpeza periódica
 * (app.js) e depois de migrar um banco SQLite. "resolvida" pelo terminal antigo vira um caso já decidido.
 * Repetições da mesma pessoa no mesmo caso ficam guardadas, marcadas como duplicate_of (não contam).
 */
export async function adoptLegacyReports(batch = 500) {
  const rows = await all('SELECT * FROM reports WHERE case_id IS NULL ORDER BY id LIMIT ?', batch);
  const LEGACY_DECISION = 'Marcada como resolvida antes da central de denúncias (pelo terminal).';
  for (const r of rows) {
    await tx(async () => {
      const t = Number(r.created_at) || Date.now();
      const channel = r.channel_id ? await get('SELECT * FROM channels WHERE id = ?', r.channel_id) : null;
      const closed = r.status === 'resolvida';
      let c = null;
      if (closed) {
        c = await get("SELECT * FROM report_cases WHERE message_id IS NOT DISTINCT FROM ? AND status = 'resolvida' AND decided_by IS NULL AND decision = ?",
          r.message_id, LEGACY_DECISION);
        if (!c) {
          c = await get(
            `INSERT INTO report_cases (message_id, channel_id, server_id, author_id, place, status, outcome, decision, decided_at, created_at, updated_at)
             VALUES (?,?,?,?,?,'resolvida','nenhuma',?,?,?,?) RETURNING *`,
            r.message_id, r.channel_id, channel?.server_id ?? null, r.author_id, await placeLabel(channel), LEGACY_DECISION, t, t, t);
        }
      } else if (r.message_id) {
        await run(
          `INSERT INTO report_cases (message_id, channel_id, server_id, author_id, place, created_at, updated_at) VALUES (?,?,?,?,?,?,?)
           ON CONFLICT (message_id) WHERE status IN ('aberta','em_analise') DO NOTHING`,
          r.message_id, r.channel_id, channel?.server_id ?? null, r.author_id, await placeLabel(channel), t, t);
        c = await get("SELECT * FROM report_cases WHERE message_id = ? AND status IN ('aberta','em_analise') FOR UPDATE", r.message_id);
      } else {
        c = await get(
          'INSERT INTO report_cases (message_id, channel_id, server_id, author_id, place, created_at, updated_at) VALUES (NULL,?,?,?,?,?,?) RETURNING *',
          r.channel_id, channel?.server_id ?? null, r.author_id, await placeLabel(channel), t, t);
      }
      const dup = r.reporter_id
        ? await get('SELECT id FROM reports WHERE case_id = ? AND reporter_id = ? AND duplicate_of IS NULL AND id <> ?', c.id, r.reporter_id, r.id)
        : null;
      await run('UPDATE reports SET case_id = ?, duplicate_of = ?, status = ? WHERE id = ?', c.id, dup?.id ?? null, c.status, r.id);
      if (!closed && r.message_id) {
        for (const f of await all('SELECT id, name, mime, size FROM uploads WHERE message_id = ?', r.message_id)) {
          await run('INSERT INTO report_files (case_id, upload_id, name, mime, size) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', c.id, f.id, f.name, f.mime, f.size);
        }
      }
    });
  }
  return rows.length;
}
