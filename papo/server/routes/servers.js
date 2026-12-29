// Servidores, membros, cargos, convites, banimentos, canais e categorias.
import crypto from 'node:crypto';
import { get, all, run, insert, tx, marks } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import { verifyPassword } from '../auth.js';
import * as v from '../validate.js';
import {
  P, ALL_PERMS, DEFAULT_MOD_PERMS, DEFAULT_MEMBER_PERMS, ROLE_RANK, CHANNEL_PERM, ALL_CHANNEL_PERMS, channelPermissions, requireMember, requirePerm,
  serializeServer, serializeMember, publicUser, serializeMessage, serverMemberIds, channelAudience, visibleServerChannels, channelConfigView,
  visibleServerImages,
} from '../model.js';
import { config } from '../config.js';
import { emitToUsers } from '../realtime.js';
import { emitServer, broadcastServerUpdate, sendServerView } from '../events.js';
import { claimUpload, releaseUpload } from './auth.js';
import * as voice from '../voice.js';
import { audit, listAudit, isPrivateChannel, permDiff } from '../audit.js';

const MAX_SERVERS_PER_USER = 100;
const MAX_CHANNELS = 200;
const MAX_CATEGORIES = 50;
/** Nome do canal no registro de atividades: #geral ou "Sala (voz)". */
const chanLabel = (type, name) => (type === 'voice' ? name + ' (voz)' : '#' + name);

function channelName(raw, type) {
  if (type === 'text') {
    const s = v.line(raw, 'Nome do canal', { min: 1, max: 100 })
      .toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
    if (!s) fail(400, 'Nome do canal inválido. Use letras, números, "-" e "_".');
    return s;
  }
  return v.line(raw, 'Nome do canal', { min: 1, max: 100 });
}

function inviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars[crypto.randomInt(chars.length)];
  return s;
}

async function ensureCanJoinMore(userId) {
  const n = (await get('SELECT COUNT(*) AS c FROM members WHERE user_id = ?', userId)).c;
  if (n >= MAX_SERVERS_PER_USER) fail(400, `Você pode participar de no máximo ${MAX_SERVERS_PER_USER} servidores.`);
}

/** Mensagem de sistema "fulano entrou no servidor" no canal de boas-vindas. */
async function systemJoinMessage(serverId, userId) {
  const s = await get('SELECT system_channel_id FROM servers WHERE id = ?', serverId);
  if (!s?.system_channel_id) return;
  const ch = await get("SELECT id, type, server_id FROM channels WHERE id = ? AND type = 'text'", s.system_channel_id);
  if (!ch) return;
  const id = await insert('INSERT INTO messages (channel_id, author_id, type, content, created_at) VALUES (?,?,2,?,?)', ch.id, userId, '', Date.now());
  // O canal de boas-vindas pode ser privado: o aviso vai só para quem vê o canal.
  emitToUsers(await channelAudience(ch), 'message_create', await serializeMessage(await get('SELECT * FROM messages WHERE id = ?', id), 0));
}

async function removeMember(serverId, userId, reason) {
  await run('DELETE FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
  await run(`DELETE FROM read_states WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE server_id = ?)`, userId, serverId);
  // Regras de canal feitas para esta pessoa: as LIBERAÇÕES deixam de valer (se ela voltar com um convite, não
  // recupera sozinha o acesso a canais privados); os BLOQUEIOS continuam (sair e voltar não desfaz um bloqueio).
  const inServer = 'channel_id IN (SELECT id FROM channels WHERE server_id = ?)';
  await run(`UPDATE channel_permission_overwrites SET allow_bits = 0 WHERE target_type = 'user' AND target_id = ? AND ${inServer}`, String(userId), serverId);
  await run(`DELETE FROM channel_permission_overwrites WHERE target_type = 'user' AND target_id = ? AND deny_bits = 0 AND ${inServer}`, String(userId), serverId);
  voice.kickUserFromServer(userId, serverId);
  await emitServer(serverId, 'member_remove', { serverId, userId });
  emitToUsers([userId], 'server_delete', { serverId, reason });
  await broadcastServerUpdate(serverId);
}

async function memberPayload(serverId, userId) {
  const m = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
  const u = await get('SELECT * FROM users WHERE id = ?', userId);
  return m && u ? { serverId, ...serializeMember(m, u, 0) } : null;
}


function channelSettings(body, type, current = null) {
  const out = {};
  const int = (key, fallback, min, max) => {
    const value = body[key] == null ? fallback : Number(body[key]);
    if (!Number.isInteger(value) || value < min || value > max) fail(400, `Configuração ${key} inválida.`);
    return value;
  };
  if (type === 'voice') {
    // As chamadas são em malha: acima de config.maxVoicePerRoom pessoas a chamada não se sustenta. O limite do
    // canal pode ser menor, nunca maior (canais antigos com valor maior continuam valendo pelo teto técnico).
    const cap = config.maxVoicePerRoom;
    if (body.userLimit != null && Number.isInteger(Number(body.userLimit)) && Number(body.userLimit) > cap) {
      fail(400, `O limite de pessoas do canal pode ser no máximo ${cap}: é o máximo que uma chamada do Papo suporta.`);
    }
    out.userLimit = int('userLimit', Math.min(current?.user_limit ?? 0, cap), 0, cap);
    out.audioBitrate = int('audioBitrate', current?.audio_bitrate ?? 64000, 32000, 256000);
    out.audioCodec = body.audioCodec ?? current?.audio_codec ?? 'auto';
    if (!['auto','opus'].includes(out.audioCodec)) fail(400, 'Codec de áudio inválido.');
    out.noiseCancellation = body.noiseCancellation == null ? (current?.noise_cancellation ?? 1) : (body.noiseCancellation === true || body.noiseCancellation === 1 ? 1 : body.noiseCancellation === false || body.noiseCancellation === 0 ? 0 : -1);
    if (out.noiseCancellation < 0) fail(400, 'Cancelamento de ruído inválido.');
    out.screenResolution = body.screenResolution ?? current?.screen_resolution ?? '1080p';
    if (!['720p','1080p','1440p','4k'].includes(out.screenResolution)) fail(400, 'Resolução inválida.');
    out.screenFps = int('screenFps', current?.screen_fps ?? 30, 15, 60);
    if (![15,30,60].includes(out.screenFps)) fail(400, 'FPS inválido.');
    out.screenBitrate = int('screenBitrate', current?.screen_bitrate ?? 6000000, 500000, 50000000);
    out.screenUserLimit = int('screenUserLimit', current?.screen_user_limit ?? 2, 1, 10);
  }
  return out;
}

/**
 * Confere a lista INTEIRA de regras de permissão antes de gravar qualquer coisa. Devolve a lista limpa (sem regras
 * vazias) ou recusa com 400. Antes a lista era gravada item por item depois de apagar a anterior: um item inválido
 * no meio deixava o canal com regras pela metade — um canal privado podia virar público por causa de um erro.
 */
async function parseOverwrites(serverId, raw) {
  if (raw == null) return null;
  if (!Array.isArray(raw) || raw.length > 100) fail(400, 'Lista de permissões inválida.');
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || !['role', 'user'].includes(item.targetType)) fail(400, 'Alvo de permissão inválido.');
    let targetId = String(item.targetId ?? '');
    if (item.targetType === 'role' && !['member', 'mod'].includes(targetId)) fail(400, 'Cargo inválido.');
    if (item.targetType === 'user') {
      if (!/^\d{1,15}$/.test(targetId)) fail(400, 'Usuário inválido.');
      targetId = String(Number(targetId)); // "007" e "7" são a mesma pessoa
    }
    const key = item.targetType + ':' + targetId;
    if (seen.has(key)) fail(400, 'Alvo de permissão duplicado.');
    seen.add(key);
    const allow = Number(item.allow ?? 0), deny = Number(item.deny ?? 0);
    if (!Number.isInteger(allow) || !Number.isInteger(deny) || allow < 0 || deny < 0 || allow > ALL_CHANNEL_PERMS || deny > ALL_CHANNEL_PERMS || (allow & deny)) fail(400, 'Bits de permissão inválidos.');
    // Liberar algo só para quem é membro. Um bloqueio pode continuar valendo para quem saiu do servidor
    // (sair e voltar com um convite não desfaz o bloqueio).
    if (item.targetType === 'user' && allow && !await get('SELECT 1 FROM members WHERE server_id = ? AND user_id = ?', serverId, Number(targetId))) {
      fail(400, 'O usuário não pertence ao servidor.');
    }
    if (allow || deny) out.push({ targetType: item.targetType, targetId, allow, deny });
  }
  return out;
}

/** Troca as regras de um canal pelas da lista já conferida (use dentro de uma transação). */
async function replaceOverwrites(channelId, list) {
  if (list == null) return;
  await run('DELETE FROM channel_permission_overwrites WHERE channel_id = ?', channelId);
  for (const o of list) {
    await run('INSERT INTO channel_permission_overwrites (channel_id,target_type,target_id,allow_bits,deny_bits) VALUES (?,?,?,?,?)', channelId, o.targetType, o.targetId, o.allow, o.deny);
  }
}

export default function register(r) {
  // ------------------------------------------------------------ servidores
  r.post('/api/servers', async (ctx) => {
    const b = await ctx.body();
    const name = v.line(b.name, 'Nome do servidor', { min: 2, max: 100 });
    const icon = v.fileId(b.icon, 'Ícone');
    await ensureCanJoinMore(ctx.user.id);
    if (icon) await claimUpload(icon, ctx.user.id, ['icon']);
    const t = Date.now();
    const sid = await tx(async () => {
      const id = await insert(
        'INSERT INTO servers (name, icon, owner_id, perms_mod, perms_member, created_at) VALUES (?,?,?,?,?,?)',
        name, icon, ctx.user.id, DEFAULT_MOD_PERMS, DEFAULT_MEMBER_PERMS, t,
      );
      await run("INSERT INTO members (server_id, user_id, role, joined_at) VALUES (?,?,'owner',?)", id, ctx.user.id, t);
      const catText = await insert('INSERT INTO categories (server_id, name, position) VALUES (?,?,0)', id, 'Canais de texto');
      const catVoice = await insert('INSERT INTO categories (server_id, name, position) VALUES (?,?,1)', id, 'Canais de voz');
      const geral = await insert("INSERT INTO channels (server_id, category_id, type, name, position, created_at) VALUES (?,?,'text','geral',0,?)", id, catText, t);
      await run("INSERT INTO channels (server_id, category_id, type, name, position, created_at) VALUES (?,?,'voice','Geral',1,?)", id, catVoice, t);
      await run('UPDATE servers SET system_channel_id = ? WHERE id = ?', geral, id);
      return id;
    });
    const s = await get('SELECT * FROM servers WHERE id = ?', sid);
    const payload = await serializeServer(s, { role: 'owner', user_id: ctx.user.id, nickname: null });
    emitToUsers([ctx.user.id], 'server_create', payload);
    return { server: payload };
  });

  r.get('/api/servers/:serverId', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    return { server: await serializeServer(server, member) };
  });

  r.patch('/api/servers/:serverId', async (ctx) => {
    const { server } = await requirePerm(ctx.params.serverId, ctx.user.id, P.MANAGE_SERVER);
    const b = await ctx.body();
    const sets = [];
    const vals = [];
    const old = [];
    if ('name' in b) { sets.push('name = ?'); vals.push(v.line(b.name, 'Nome do servidor', { min: 2, max: 100 })); }
    if ('description' in b) { sets.push('description = ?'); vals.push(v.text(b.description, 'Descrição', { max: 300 })); }
    if ('systemChannelId' in b) {
      const cid = v.optId(b.systemChannelId, 'Canal do sistema');
      if (cid && !await get("SELECT 1 FROM channels WHERE id = ? AND server_id = ? AND type = 'text'", cid, server.id)) fail(400, 'Canal inválido.');
      sets.push('system_channel_id = ?'); vals.push(cid);
    }
    for (const [field, kind, label] of [['icon', 'icon', 'Ícone'], ['banner', 'banner', 'Banner']]) {
      if (!(field in b)) continue;
      const fid = v.fileId(b[field], label);
      if (fid === server[field]) continue;
      if (fid) await claimUpload(fid, ctx.user.id, [kind]);
      sets.push(`${field} = ?`); vals.push(fid);
      old.push(server[field]);
    }
    if (sets.length) {
      await run(`UPDATE servers SET ${sets.join(', ')} WHERE id = ?`, ...vals, server.id);
      for (const f of old) await releaseUpload(f);
      await broadcastServerUpdate(server.id);
      const FIELD = { name: 'nome', description: 'descrição', system_channel_id: 'canal de boas-vindas', icon: 'ícone', banner: 'banner' };
      await audit(server.id, ctx.user, 'server-update', { detail: sets.map((s) => FIELD[s.split(' ')[0]]).filter(Boolean).join(', ') });
    }
    return { ok: true };
  });

  r.delete('/api/servers/:serverId', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    if (member.role !== 'owner') fail(403, 'Só o dono pode excluir o servidor.');
    const b = await ctx.body();
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    const audience = await serverMemberIds(server.id);
    for (const c of await all("SELECT id FROM channels WHERE server_id = ? AND type = 'voice'", server.id)) voice.kickFromChannel(c.id);
    await run('DELETE FROM servers WHERE id = ?', server.id);
    await releaseUpload(server.icon);
    await releaseUpload(server.banner);
    emitToUsers(audience, 'server_delete', { serverId: server.id, reason: 'deleted' });
    return { ok: true };
  });

  r.post('/api/servers/:serverId/leave', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    if (member.role === 'owner') fail(400, 'Você é o dono. Transfira a propriedade ou exclua o servidor.');
    await removeMember(server.id, ctx.user.id, 'left');
    return { ok: true };
  });

  r.post('/api/servers/:serverId/transfer', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    if (member.role !== 'owner') fail(403, 'Só o dono pode transferir o servidor.');
    const b = await ctx.body();
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, ctx.user.pass_hash))) fail(403, 'Senha incorreta.');
    const target = v.id(b.userId, 'Membro');
    if (target === ctx.user.id) fail(400, 'Você já é o dono.');
    if (!await get('SELECT 1 FROM members WHERE server_id = ? AND user_id = ?', server.id, target)) fail(404, 'Membro não encontrado.');
    await tx(async () => {
      await run('UPDATE servers SET owner_id = ? WHERE id = ?', target, server.id);
      await run("UPDATE members SET role = 'owner' WHERE server_id = ? AND user_id = ?", server.id, target);
      await run("UPDATE members SET role = 'mod' WHERE server_id = ? AND user_id = ?", server.id, ctx.user.id);
    });
    await emitServer(server.id, 'member_update', await memberPayload(server.id, target));
    await emitServer(server.id, 'member_update', await memberPayload(server.id, ctx.user.id));
    await broadcastServerUpdate(server.id);
    // O antigo dono vira moderador: se as regras de algum canal bloqueiam moderadores, ele sai da chamada de lá.
    await voice.enforceServerAccess(server.id);
    await audit(server.id, ctx.user, 'owner-transfer', { target: await get('SELECT id, username FROM users WHERE id = ?', target) });
    return { ok: true };
  });

  // ---------------------------------------------------------------- membros
  r.get('/api/servers/:serverId/members', async (ctx) => {
    await requireMember(ctx.params.serverId, ctx.user.id);
    const rows = await all(
      'SELECT m.user_id, m.role, m.nickname, m.joined_at, u.* FROM members m JOIN users u ON u.id = m.user_id WHERE m.server_id = ?',
      ctx.params.serverId,
    );
    return {
      members: rows.map((row) => serializeMember(
        { user_id: row.user_id, role: row.role, nickname: row.nickname, joined_at: row.joined_at },
        row, ctx.user.id,
      )),
    };
  });

  r.patch('/api/servers/:serverId/members/me', async (ctx) => {
    const { server } = await requireMember(ctx.params.serverId, ctx.user.id);
    const b = await ctx.body();
    const nick = v.line(b.nickname, 'Apelido', { max: 32 }) || null;
    await run('UPDATE members SET nickname = ? WHERE server_id = ? AND user_id = ?', nick, server.id, ctx.user.id);
    await emitServer(server.id, 'member_update', await memberPayload(server.id, ctx.user.id));
    return { ok: true };
  });

  // Alterar cargo (só o dono). role: 'mod' | 'member'
  r.patch('/api/servers/:serverId/members/:userId', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    if (member.role !== 'owner') fail(403, 'Só o dono pode alterar cargos.');
    const b = await ctx.body();
    if (!['mod', 'member'].includes(b.role)) fail(400, 'Cargo inválido.');
    const target = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', server.id, ctx.params.userId);
    if (!target) fail(404, 'Membro não encontrado.');
    if (target.role === 'owner') fail(400, 'Não é possível alterar o cargo do dono.');
    if (target.role === b.role) return { ok: true };
    await run('UPDATE members SET role = ? WHERE server_id = ? AND user_id = ?', b.role, server.id, target.user_id);
    await audit(server.id, ctx.user, 'member-role', { target: await get('SELECT id, username FROM users WHERE id = ?', target.user_id), detail: b.role === 'mod' ? 'moderador' : 'membro' });
    await emitServer(server.id, 'member_update', await memberPayload(server.id, target.user_id));
    // As regras dos canais valem por cargo: a lista de canais que a pessoa vê muda junto com o cargo. Antes ela
    // só mudava ao recarregar a página (e quem perdia o acesso continuava recebendo o canal até lá).
    await sendServerView(server.id, target.user_id);
    await voice.enforceServerAccess(server.id);
    return { ok: true };
  });

  // Expulsar
  r.delete('/api/servers/:serverId/members/:userId', async (ctx) => {
    const { server, member } = await requirePerm(ctx.params.serverId, ctx.user.id, P.KICK);
    const target = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', server.id, ctx.params.userId);
    if (!target) fail(404, 'Membro não encontrado.');
    if (target.user_id === ctx.user.id) fail(400, 'Use "Sair do servidor".');
    if (ROLE_RANK[target.role] >= ROLE_RANK[member.role]) fail(403, 'Você não pode expulsar alguém com cargo igual ou superior ao seu.');
    await removeMember(server.id, target.user_id, 'kick');
    await audit(server.id, ctx.user, 'member-kick', { target: await get('SELECT id, username FROM users WHERE id = ?', target.user_id) });
    return { ok: true };
  });

  // ------------------------------------------------------------ banimentos
  r.get('/api/servers/:serverId/bans', async (ctx) => {
    await requirePerm(ctx.params.serverId, ctx.user.id, P.BAN);
    const rows = await all(
      'SELECT b.user_id, b.reason, b.created_at AS ban_at, u.* FROM bans b JOIN users u ON u.id = b.user_id WHERE b.server_id = ? ORDER BY b.created_at DESC',
      ctx.params.serverId,
    );
    return { bans: rows.map((row) => ({ userId: row.user_id, reason: row.reason, createdAt: row.ban_at, user: publicUser(row, ctx.user.id) })) };
  });

  r.post('/api/servers/:serverId/bans', async (ctx) => {
    const { server, member } = await requirePerm(ctx.params.serverId, ctx.user.id, P.BAN);
    const b = await ctx.body();
    const targetId = v.id(b.userId, 'Usuário');
    const reason = v.line(b.reason, 'Motivo', { max: 300 });
    const deleteHours = [0, 1, 24, 168].includes(b.deleteHours) ? b.deleteHours : 0;
    if (targetId === ctx.user.id) fail(400, 'Você não pode banir a si mesmo.');
    if (!await get('SELECT 1 FROM users WHERE id = ?', targetId)) fail(404, 'Usuário não encontrado.');
    const target = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', server.id, targetId);
    if (!target) fail(404, 'Membro não encontrado.');
    if (ROLE_RANK[target.role] >= ROLE_RANK[member.role]) fail(403, 'Você não pode banir alguém com cargo igual ou superior ao seu.');
    let deleted = [];
    await tx(async () => {
      await run(`INSERT INTO bans (server_id, user_id, reason, banned_by, created_at) VALUES (?,?,?,?,?)
        ON CONFLICT (server_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, banned_by = EXCLUDED.banned_by, created_at = EXCLUDED.created_at`,
        server.id, targetId, reason, ctx.user.id, Date.now());
      if (deleteHours) {
        deleted = await all(
          `SELECT id, channel_id FROM messages WHERE author_id = ? AND created_at > ? AND channel_id IN (SELECT id FROM channels WHERE server_id = ?)`,
          targetId, Date.now() - deleteHours * 3600_000, server.id,
        );
        if (deleted.length) await run(`DELETE FROM messages WHERE id IN (${marks(deleted)})`, ...deleted.map((m) => m.id));
      }
    });
    await removeMember(server.id, targetId, 'ban');
    // Cada canal avisa só quem pode vê-lo (nem os números das mensagens de canais privados vazam).
    const byChannel = new Map();
    for (const m of deleted) { if (!byChannel.has(m.channel_id)) byChannel.set(m.channel_id, []); byChannel.get(m.channel_id).push(m.id); }
    for (const [cid, ids] of byChannel) {
      const audience = await channelAudience({ id: cid, type: 'text', server_id: server.id });
      for (const id of ids) emitToUsers(audience, 'message_delete', { id, channelId: cid });
    }
    await audit(server.id, ctx.user, 'member-ban', {
      target: await get('SELECT id, username FROM users WHERE id = ?', targetId),
      detail: [reason && 'Motivo: ' + reason, deleted.length && `${deleted.length} mensagem(ns) apagada(s)`].filter(Boolean).join(' · '),
    });
    return { ok: true };
  });

  r.delete('/api/servers/:serverId/bans/:userId', async (ctx) => {
    const { server } = await requirePerm(ctx.params.serverId, ctx.user.id, P.BAN);
    const res = await run('DELETE FROM bans WHERE server_id = ? AND user_id = ?', server.id, ctx.params.userId);
    if (res.changes) await audit(server.id, ctx.user, 'member-unban', { target: await get('SELECT id, username FROM users WHERE id = ?', ctx.params.userId) || { id: ctx.params.userId } });
    return { ok: true };
  });

  // ---------------------------------------------------------------- cargos
  r.patch('/api/servers/:serverId/roles', async (ctx) => {
    const { server, member } = await requireMember(ctx.params.serverId, ctx.user.id);
    if (member.role !== 'owner') fail(403, 'Só o dono pode alterar as permissões dos cargos.');
    const b = await ctx.body();
    const mod = Number.isInteger(b.mod) ? b.mod & ALL_PERMS : server.perms_mod;
    const mem = Number.isInteger(b.member) ? b.member & ALL_PERMS : server.perms_member;
    await run('UPDATE servers SET perms_mod = ?, perms_member = ? WHERE id = ?', mod, mem, server.id);
    await broadcastServerUpdate(server.id);
    const diff = [['Moderadores', server.perms_mod, mod], ['Membros', server.perms_member, mem]]
      .map(([who, a, z]) => { const d = permDiff(a, z); return d && `${who}: ${d}`; }).filter(Boolean).join(' · ');
    if (diff) await audit(server.id, ctx.user, 'roles-update', { detail: diff });
    return { ok: true };
  });

  // --------------------------------------------------------------- convites
  r.post('/api/servers/:serverId/invites', async (ctx) => {
    const { server } = await requirePerm(ctx.params.serverId, ctx.user.id, P.CREATE_INVITE);
    limit(limiters.invite, 'inv:' + ctx.user.id);
    const b = await ctx.body();
    const maxUses = [0, 1, 5, 10, 25, 50, 100].includes(b.maxUses) ? b.maxUses : 0;
    const expiresIn = [0, 1800, 3600, 21600, 43200, 86400, 604800].includes(b.expiresIn) ? b.expiresIn : 604800;
    const count = (await get('SELECT COUNT(*) AS c FROM invites WHERE server_id = ?', server.id)).c;
    if (count >= 500) fail(400, 'Limite de convites atingido. Revogue alguns antigos.');
    const t = Date.now();
    let code;
    for (let i = 0; i < 5; i++) {
      code = inviteCode();
      if (!await get('SELECT 1 FROM invites WHERE code = ?', code)) break;
    }
    await run('INSERT INTO invites (code, server_id, creator_id, created_at, expires_at, max_uses) VALUES (?,?,?,?,?,?)',
      code, server.id, ctx.user.id, t, expiresIn ? t + expiresIn * 1000 : 0, maxUses);
    // O código não vai para o registro (quem só pode expulsar ou banir não vê os convites).
    const VALID = { 1800: '30 minutos', 3600: '1 hora', 21600: '6 horas', 43200: '12 horas', 86400: '1 dia', 604800: '7 dias' };
    await audit(server.id, ctx.user, 'invite-create', { detail: `${maxUses ? `até ${maxUses} uso(s)` : 'usos ilimitados'} · ${expiresIn ? 'vale ' + VALID[expiresIn] : 'não expira'}` });
    return { invite: { code, expiresAt: expiresIn ? t + expiresIn * 1000 : 0, maxUses, uses: 0 } };
  });

  r.get('/api/servers/:serverId/invites', async (ctx) => {
    await requirePerm(ctx.params.serverId, ctx.user.id, P.MANAGE_SERVER);
    const t = Date.now();
    await run('DELETE FROM invites WHERE server_id = ? AND expires_at != 0 AND expires_at < ?', ctx.params.serverId, t);
    const rows = await all(
      'SELECT i.*, u.username, u.display_name FROM invites i LEFT JOIN users u ON u.id = i.creator_id WHERE i.server_id = ? ORDER BY i.created_at DESC',
      ctx.params.serverId,
    );
    return {
      invites: rows.map((i) => ({
        code: i.code, uses: i.uses, maxUses: i.max_uses, expiresAt: i.expires_at, createdAt: i.created_at,
        creator: i.creator_id ? { id: i.creator_id, username: i.username, displayName: i.display_name } : null,
      })),
    };
  });

  r.delete('/api/invites/:code', async (ctx) => {
    const inv = await get('SELECT * FROM invites WHERE code = ?', ctx.params.code);
    if (!inv) fail(404, 'Convite não encontrado.');
    const ctxm = await requireMember(inv.server_id, ctx.user.id);
    if (!(ctxm.perms & P.MANAGE_SERVER) && inv.creator_id !== ctx.user.id) fail(403, 'Você não tem permissão para isso.');
    await run('DELETE FROM invites WHERE code = ?', inv.code);
    const creator = inv.creator_id ? await get('SELECT username FROM users WHERE id = ?', inv.creator_id) : null;
    await audit(inv.server_id, ctx.user, 'invite-delete', { detail: creator ? `convite criado por @${creator.username}` : '' });
    return { ok: true };
  });

  async function validInvite(code) {
    const inv = await get('SELECT * FROM invites WHERE code = ?', code);
    const t = Date.now();
    if (!inv || (inv.expires_at && inv.expires_at < t) || (inv.max_uses && inv.uses >= inv.max_uses)) {
      fail(404, 'Convite inválido ou expirado.');
    }
    return inv;
  }

  r.get('/api/invites/:code', async (ctx) => {
    limit(limiters.invite, 'invlook:' + ctx.user.id, 'Muitas consultas de convite. Aguarde.');
    const inv = await validInvite(ctx.params.code);
    const s = await get('SELECT * FROM servers WHERE id = ?', inv.server_id);
    const memberCount = (await get('SELECT COUNT(*) AS c FROM members WHERE server_id = ?', s.id)).c;
    const onlineHint = null;
    const { icon, banner } = await visibleServerImages(s); // animado de quem não tem mais Plus: pausado
    return {
      invite: {
        code: inv.code, expiresAt: inv.expires_at,
        server: { id: s.id, name: s.name, icon, banner, description: s.description, memberCount, onlineHint },
        alreadyMember: !!await get('SELECT 1 FROM members WHERE server_id = ? AND user_id = ?', s.id, ctx.user.id),
      },
    };
  });

  r.post('/api/invites/:code', async (ctx) => {
    limit(limiters.invite, 'invjoin:' + ctx.user.id, 'Muitas tentativas. Aguarde.');
    const inv = await validInvite(ctx.params.code);
    const sid = inv.server_id;
    const existing = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', sid, ctx.user.id);
    if (!existing) {
      if (await get('SELECT 1 FROM bans WHERE server_id = ? AND user_id = ?', sid, ctx.user.id)) fail(403, 'Você foi banido deste servidor.');
      await ensureCanJoinMore(ctx.user.id);
      // Atômico: o limite de usos/validade é conferido no próprio UPDATE, então dois pedidos
      // simultâneos não passam do limite; se algo falhar, a entrada no servidor é desfeita.
      const joined = await tx(async () => {
        const ins = await run("INSERT INTO members (server_id, user_id, role, joined_at) VALUES (?,?,'member',?) ON CONFLICT DO NOTHING", sid, ctx.user.id, Date.now());
        if (!ins.changes) return false; // já era membro (pedido duplicado)
        const claimed = await get(
          'UPDATE invites SET uses = uses + 1 WHERE code = ? AND (max_uses = 0 OR uses < max_uses) AND (expires_at = 0 OR expires_at > ?) RETURNING code',
          inv.code, Date.now(),
        );
        if (!claimed) fail(404, 'Convite inválido ou expirado.');
        return true;
      });
      if (joined) {
        await emitServer(sid, 'member_add', await memberPayload(sid, ctx.user.id));
        await broadcastServerUpdate(sid);
        await systemJoinMessage(sid, ctx.user.id);
      }
    }
    const s = await get('SELECT * FROM servers WHERE id = ?', sid);
    const m = await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', sid, ctx.user.id);
    const payload = await serializeServer(s, m);
    if (!existing) emitToUsers([ctx.user.id], 'server_create', payload);
    return { server: payload };
  });

  // ------------------------------------------------------- canais e categorias
  r.post('/api/servers/:serverId/channels', async (ctx) => {
    const { server } = await requirePerm(ctx.params.serverId, ctx.user.id, P.MANAGE_CHANNELS);
    const b = await ctx.body();
    const type = b.type === 'voice' ? 'voice' : b.type === 'text' ? 'text' : fail(400, 'Tipo de canal inválido.');
    const name = channelName(b.name, type);
    const topic = type === 'text' ? v.text(b.topic, 'Tópico', { max: 1024 }) : '';
    const categoryId = v.optId(b.categoryId, 'Categoria');
    if (categoryId && !await get('SELECT 1 FROM categories WHERE id = ? AND server_id = ?', categoryId, server.id)) fail(400, 'Categoria inválida.');
    if ((await get('SELECT COUNT(*) AS c FROM channels WHERE server_id = ?', server.id)).c >= MAX_CHANNELS) fail(400, 'Limite de canais atingido.');
    const pos = (await get('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM channels WHERE server_id = ?', server.id)).p;
    const cfg = channelSettings(b, type);
    // Tudo é conferido ANTES de gravar, e canal + regras entram juntos: ou o canal nasce com as regras pedidas
    // (ex.: privado), ou não é criado. Antes um erro nas regras deixava o canal criado — e público.
    const overwrites = await parseOverwrites(server.id, b.permissionOverwrites);
    const id = await tx(async () => {
      const cid = await insert(
        `INSERT INTO channels (server_id, category_id, type, name, topic, position, created_at,
         user_limit,audio_bitrate,audio_codec,noise_cancellation,screen_resolution,screen_fps,screen_bitrate,screen_user_limit)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        server.id, categoryId, type, name, topic, pos, Date.now(),
        cfg.userLimit ?? 0, cfg.audioBitrate ?? 64000, cfg.audioCodec ?? 'auto', cfg.noiseCancellation ?? 1,
        cfg.screenResolution ?? '1080p', cfg.screenFps ?? 30, cfg.screenBitrate ?? 6000000, cfg.screenUserLimit ?? 2,
      );
      await replaceOverwrites(cid, overwrites);
      return cid;
    });
    await broadcastServerUpdate(server.id);
    await audit(server.id, ctx.user, 'channel-create', { target: { id, label: chanLabel(type, name) }, channel: { id }, detail: type === 'voice' ? 'canal de voz' : 'canal de texto' });
    return { channel: { ...(await channelConfigView(id)), permissionOverwrites: (overwrites || []).map((o) => ({ channelId: id, ...o })) } };
  });

  /**
   * Canal que a pessoa pode gerenciar: precisa VER o canal (quem não vê recebe 404, como se ele não existisse) e
   * ter "Gerenciar canais" no servidor ou "Gerenciar este canal" nas regras do canal.
   */
  async function serverChannel(channelId, userId) {
    const ch = await get("SELECT * FROM channels WHERE id = ? AND type != 'dm'", channelId);
    if (!ch) fail(404, 'Canal não encontrado.');
    const { member, perms } = await requireMember(ch.server_id, userId);
    const channelPerms = await channelPermissions(ch, member, userId);
    if (!(channelPerms & CHANNEL_PERM.VIEW_CHANNEL)) fail(404, 'Canal não encontrado.');
    if (!(perms & P.MANAGE_CHANNELS) && !(channelPerms & CHANNEL_PERM.MANAGE_CHANNEL)) fail(403, 'Você não tem permissão para gerenciar este canal.');
    return ch;
  }

  r.patch('/api/channels/:channelId', async (ctx) => {
    const ch = await serverChannel(ctx.params.channelId, ctx.user.id);
    const b = await ctx.body();
    const sets = [];
    const vals = [];
    if ('name' in b) { sets.push('name = ?'); vals.push(channelName(b.name, ch.type)); }
    if ('topic' in b && ch.type === 'text') { sets.push('topic = ?'); vals.push(v.text(b.topic, 'Tópico', { max: 1024 })); }
    if ('categoryId' in b) {
      const cid = v.optId(b.categoryId, 'Categoria');
      if (cid && !await get('SELECT 1 FROM categories WHERE id = ? AND server_id = ?', cid, ch.server_id)) fail(400, 'Categoria inválida.');
      sets.push('category_id = ?'); vals.push(cid);
    }
    const cfg = channelSettings(b, ch.type, ch);
    const cfgCols = { userLimit:'user_limit', audioBitrate:'audio_bitrate', audioCodec:'audio_codec', noiseCancellation:'noise_cancellation', screenResolution:'screen_resolution', screenFps:'screen_fps', screenBitrate:'screen_bitrate', screenUserLimit:'screen_user_limit' };
    for (const [key, col] of Object.entries(cfgCols)) if (key in cfg) { sets.push(`${col} = ?`); vals.push(cfg[key]); }
    // Tudo conferido antes; nome, configurações e regras mudam juntos (ou nada muda).
    const overwrites = 'permissionOverwrites' in b ? await parseOverwrites(ch.server_id, b.permissionOverwrites) : null;
    if (!sets.length && overwrites == null) return { ok: true };
    await tx(async () => {
      if (sets.length) await run(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`, ...vals, ch.id);
      await replaceOverwrites(ch.id, overwrites);
    });
    await broadcastServerUpdate(ch.server_id);
    {
      const COL = { name: 'nome', topic: 'tópico', category_id: 'categoria' };
      const what = [...new Set(sets.map((s) => COL[s.split(' ')[0]] || 'configurações'))];
      if (overwrites != null) what.push('permissões');
      const label = chanLabel(ch.type, (await get('SELECT name FROM channels WHERE id = ?', ch.id))?.name || ch.name);
      await audit(ch.server_id, ctx.user, 'channel-update', { target: { id: ch.id, label }, channel: ch, detail: what.join(', ') });
    }
    // Quem perdeu o acesso (ou a permissão de entrar) sai da chamada deste canal na hora.
    if (overwrites != null) await voice.enforceServerAccess(ch.server_id);
    return { ok: true };
  });

  r.delete('/api/channels/:channelId', async (ctx) => {
    const ch = await serverChannel(ctx.params.channelId, ctx.user.id);
    if (ch.type === 'voice') voice.kickFromChannel(ch.id);
    const wasPrivate = await isPrivateChannel(ch.id); // calculado antes: as regras do canal somem com ele
    await tx(async () => {
      await run('UPDATE servers SET system_channel_id = NULL WHERE id = ? AND system_channel_id = ?', ch.server_id, ch.id);
      await run('DELETE FROM channels WHERE id = ?', ch.id);
    });
    await broadcastServerUpdate(ch.server_id);
    await audit(ch.server_id, ctx.user, 'channel-delete', { target: { id: ch.id, label: chanLabel(ch.type, ch.name) }, channel: ch, channelPrivate: wasPrivate });
    return { ok: true };
  });

  r.post('/api/servers/:serverId/categories', async (ctx) => {
    const { server } = await requirePerm(ctx.params.serverId, ctx.user.id, P.MANAGE_CHANNELS);
    const b = await ctx.body();
    const name = v.line(b.name, 'Nome da categoria', { min: 1, max: 100 });
    if ((await get('SELECT COUNT(*) AS c FROM categories WHERE server_id = ?', server.id)).c >= MAX_CATEGORIES) fail(400, 'Limite de categorias atingido.');
    const pos = (await get('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM categories WHERE server_id = ?', server.id)).p;
    const id = await insert('INSERT INTO categories (server_id, name, position) VALUES (?,?,?)', server.id, name, pos);
    await broadcastServerUpdate(server.id);
    await audit(server.id, ctx.user, 'category-create', { target: { id, label: name } });
    return { category: { id, name, position: pos } };
  });

  async function serverCategory(categoryId, userId) {
    const c = await get('SELECT * FROM categories WHERE id = ?', categoryId);
    if (!c) fail(404, 'Categoria não encontrada.');
    await requirePerm(c.server_id, userId, P.MANAGE_CHANNELS);
    return c;
  }

  r.patch('/api/categories/:categoryId', async (ctx) => {
    const c = await serverCategory(ctx.params.categoryId, ctx.user.id);
    const b = await ctx.body();
    const name = v.line(b.name, 'Nome da categoria', { min: 1, max: 100 });
    await run('UPDATE categories SET name = ? WHERE id = ?', name, c.id);
    await broadcastServerUpdate(c.server_id);
    if (name !== c.name) await audit(c.server_id, ctx.user, 'category-update', { target: { id: c.id, label: name }, detail: `antes: ${c.name}` });
    return { ok: true };
  });

  r.delete('/api/categories/:categoryId', async (ctx) => {
    const c = await serverCategory(ctx.params.categoryId, ctx.user.id);
    await run('DELETE FROM categories WHERE id = ?', c.id); // canais ficam "sem categoria"
    await broadcastServerUpdate(c.server_id);
    await audit(c.server_id, ctx.user, 'category-delete', { target: { id: c.id, label: c.name } });
    return { ok: true };
  });

  // Registro de atividades (Etapa 9): ?type=membros|canais|mensagens|convites|servidor &offset=. Quem vê e o que
  // aparece (sem canais que a pessoa não vê) está em server/audit.js.
  r.get('/api/servers/:serverId/audit', async (ctx) => {
    limit(limiters.search, 'audit:' + ctx.user.id, 'Muitas consultas. Aguarde um pouco.');
    return listAudit(ctx.params.serverId, ctx.user, { type: ctx.query.get('type') || '', offset: ctx.query.get('offset') });
  });

  // Reordenar: { categories: [id, ...], channels: [{ id, categoryId }, ...] } na ordem desejada.
  // A lista de canais é a dos canais que a pessoa VÊ: um moderador que não vê um canal privado não sabe que ele
  // existe (antes a lista tinha de incluir todos os canais e a reordenação falhava para ele). Os canais que ela
  // não vê continuam no mesmo lugar e na mesma categoria.
  r.put('/api/servers/:serverId/layout', async (ctx) => {
    const { server, member } = await requirePerm(ctx.params.serverId, ctx.user.id, P.MANAGE_CHANNELS);
    const b = await ctx.body();
    const cats = (await all('SELECT id FROM categories WHERE server_id = ?', server.id)).map((c) => c.id);
    const current = await all('SELECT id, category_id FROM channels WHERE server_id = ? ORDER BY position, id', server.id);
    const visible = new Set((await visibleServerChannels(server.id, member)).map((c) => c.id));
    const catSet = new Set(cats);
    const catOrder = Array.isArray(b.categories) ? b.categories : [];
    const chanOrder = Array.isArray(b.channels) ? b.channels : [];
    if (catOrder.length !== cats.length || new Set(catOrder).size !== cats.length || !catOrder.every((id) => catSet.has(id))) {
      fail(400, 'Lista de categorias inválida.');
    }
    if (chanOrder.length !== visible.size || new Set(chanOrder.map((c) => c?.id)).size !== visible.size
      || !chanOrder.every((c) => c && visible.has(c.id) && (c.categoryId == null || catSet.has(c.categoryId)))) {
      fail(400, 'Lista de canais inválida.');
    }
    const queue = [...chanOrder];
    const finalOrder = current.map((c) => (visible.has(c.id) ? queue.shift() : { id: c.id, categoryId: c.category_id }));
    await tx(async () => {
      for (const [i, id] of catOrder.entries()) await run('UPDATE categories SET position = ? WHERE id = ?', i, id);
      for (const [i, c] of finalOrder.entries()) await run('UPDATE channels SET position = ?, category_id = ? WHERE id = ?', i, c.categoryId ?? null, c.id);
    });
    await broadcastServerUpdate(server.id);
    return { ok: true };
  });
}
