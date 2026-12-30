// Registro de atividades de cada servidor (Etapa 9): quem fez o quê — expulsões, banimentos, cargos, permissões,
// canais, categorias, convites e mensagens apagadas ou fixadas por moderadores. Só o servidor escreve (não existe rota
// para alterar ou apagar); é guardado por AUDIT_DAYS e apagado sozinho depois (app.js, limpeza periódica).
//
// Privacidade:
//  - nunca guarda o conteúdo de mensagens, nem o código de convites;
//  - quem vê: o dono e quem tem "gerenciar o servidor", "expulsar" ou "banir" (as mesmas pessoas que abrem as
//    configurações do servidor);
//  - entradas de um canal que a pessoa não vê não aparecem para ela. Se o canal já foi apagado, vale o que ele era na
//    hora (channel_private): canal fechado aos membros só aparece para o dono.
// Uma falha ao registrar nunca desfaz a ação (que já aconteceu): só vai para o log do servidor.
import { all, get, run, marks } from './db.js';
import { fail } from './http.js';
import { P, CHANNEL_PERM, requireMember, visibleServerChannels } from './model.js';

export const AUDIT_DAYS = 180;
const VIEW_PERMS = P.MANAGE_SERVER | P.KICK | P.BAN;

/** Quem pode ver o registro do servidor. */
export const canViewAudit = (member, perms) => member?.role === 'owner' || (perms & VIEW_PERMS) !== 0;

/** O canal está fechado para os membros comuns (mesma regra do cadeado que o app mostra). */
export async function isPrivateChannel(channelId) {
  return !!(await get(
    "SELECT 1 FROM channel_permission_overwrites WHERE channel_id = ? AND target_type = 'role' AND target_id = 'member' AND (deny_bits & ?) <> 0",
    channelId, CHANNEL_PERM.VIEW_CHANNEL,
  ));
}

const userLabel = (u) => (u?.username ? '@' + u.username : u?.id ? `conta #${u.id}` : '—');

/**
 * Registra uma atividade.
 *  actor: a conta que fez (linha de users) ou { papo: true } para a moderação do Papo (sem revelar quem da equipe).
 *  target: { id, label } já pronto, ou uma conta ({ id, username }).
 *  channel: { id } do canal envolvido (para esconder de quem não vê o canal). channelPrivate força o valor (canal que
 *  está sendo apagado: calcule antes).
 */
export async function audit(serverId, actor, action, { target = null, channel = null, channelPrivate = null, detail = '' } = {}) {
  try {
    const priv = channel?.id ? (channelPrivate ?? (await isPrivateChannel(channel.id))) : false;
    const tLabel = target ? (target.label ?? userLabel(target)) : null;
    await run(
      `INSERT INTO server_audit (server_id, actor_id, actor_label, action, target_id, target_label, channel_id, channel_private, detail, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      serverId, actor?.papo ? null : actor?.id ?? null, actor?.papo ? 'Moderação do Papo' : userLabel(actor), action,
      target?.id ?? null, tLabel ? String(tLabel).slice(0, 120) : null, channel?.id ?? null, priv ? 1 : 0,
      String(detail || '').slice(0, 500), Date.now(),
    );
  } catch (e) {
    console.error('[registro de atividades]', action, e?.message || e);
  }
}

// Grupos do filtro do app.
export const AUDIT_GROUPS = {
  membros: ['member-kick', 'member-ban', 'member-unban', 'member-role', 'owner-transfer'],
  canais: ['channel-create', 'channel-update', 'channel-delete', 'category-create', 'category-update', 'category-delete'],
  mensagens: ['message-delete', 'message-pin', 'message-unpin', 'papo-message-delete'],
  convites: ['invite-create', 'invite-delete'],
  servidor: ['server-update', 'roles-update'],
};

/** Lista para quem pode ver, já sem o que é de canais que a pessoa não vê. ?type=<grupo>&offset= */
export async function listAudit(serverId, viewer, { type = '', offset = 0 } = {}) {
  const { member, perms } = await requireMember(serverId, viewer.id);
  if (!canViewAudit(member, perms)) fail(403, 'Você não tem permissão para ver o registro de atividades deste servidor.');
  if (type && !AUDIT_GROUPS[type]) fail(400, 'Filtro inválido.');
  const where = ['a.server_id = ?'];
  const p = [serverId];
  if (type) { where.push(`a.action IN (${marks(AUDIT_GROUPS[type])})`); p.push(...AUDIT_GROUPS[type]); }
  if (member.role !== 'owner') {
    const visible = (await visibleServerChannels(serverId, member)).map((c) => c.id);
    where.push(`(a.channel_id IS NULL${visible.length ? ` OR a.channel_id IN (${marks(visible)})` : ''}
      OR (a.channel_private = 0 AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.id = a.channel_id)))`);
    p.push(...visible);
  }
  const rows = await all(
    `SELECT a.* FROM server_audit a WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT 51 OFFSET ?`,
    ...p, Math.max(0, Math.min(100_000, Number(offset) || 0)),
  );
  return {
    entries: rows.slice(0, 50).map((a) => ({
      id: a.id,
      action: a.action,
      actor: { id: a.actor_id, label: a.actor_label },
      target: a.target_label ? { id: a.target_id, label: a.target_label } : null,
      channelId: a.channel_id ?? null, // o app mostra o nome se o canal ainda existe (e a pessoa o vê)
      detail: a.detail,
      createdAt: Number(a.created_at),
    })),
    hasMore: rows.length > 50,
  };
}

const PERM_NAMES = [
  [P.MANAGE_SERVER, 'gerenciar o servidor'], [P.MANAGE_CHANNELS, 'gerenciar canais'], [P.MANAGE_MESSAGES, 'gerenciar mensagens'],
  [P.KICK, 'expulsar'], [P.BAN, 'banir'], [P.CREATE_INVITE, 'criar convites'],
];
/** "ganhou expulsar; perdeu banir" (vazio se nada mudou). */
export function permDiff(before, after) {
  const gained = PERM_NAMES.filter(([b]) => !(before & b) && (after & b)).map(([, n]) => n);
  const lost = PERM_NAMES.filter(([b]) => (before & b) && !(after & b)).map(([, n]) => n);
  return [gained.length && 'ganhou ' + gained.join(', '), lost.length && 'perdeu ' + lost.join(', ')].filter(Boolean).join('; ');
}
