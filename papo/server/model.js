// Permissões, checagens de acesso e "serializadores" (o que cada objeto revela ao navegador).
import { get, all, marks } from './db.js';
import { fail } from './http.js';
import { isOnline } from './realtime.js';
import { currentActivity } from './activity.js';
import { readSettings } from './settings.js';
import { isAdmin, isOwner, isModerator, plusStatus } from './plus.js';
import { visibleFrame } from './frames.js';

// ------------------------------------------------------------ Permissões
export const P = {
  MANAGE_SERVER: 1,     // editar nome, ícone, banner, descrição; ver/revogar convites
  MANAGE_CHANNELS: 2,   // criar, renomear, apagar e reordenar canais e categorias
  MANAGE_MESSAGES: 4,   // apagar mensagens de outros e fixar
  KICK: 8,              // expulsar membros
  BAN: 16,              // banir e desbanir
  CREATE_INVITE: 32,    // criar convites
};
export const ALL_PERMS = Object.values(P).reduce((a, b) => a | b, 0);
export const DEFAULT_MOD_PERMS = P.MANAGE_CHANNELS | P.MANAGE_MESSAGES | P.KICK | P.BAN | P.CREATE_INVITE;
export const DEFAULT_MEMBER_PERMS = P.CREATE_INVITE;
export const ROLE_RANK = { owner: 3, mod: 2, member: 1 };

export function permsOf(server, member) {
  if (!member) return 0;
  if (member.role === 'owner' || server.owner_id === member.user_id) return ALL_PERMS;
  if (member.role === 'mod') return server.perms_mod & ALL_PERMS;
  return server.perms_member & ALL_PERMS;
}

/** Usuário precisa ser membro do servidor. Não membro recebe 404 (não revelamos que existe). */
export async function requireMember(serverId, userId) {
  const server = await get('SELECT * FROM servers WHERE id = ?', serverId);
  const member = server && await get('SELECT * FROM members WHERE server_id = ? AND user_id = ?', serverId, userId);
  if (!server || !member) fail(404, 'Servidor não encontrado.');
  return { server, member, perms: permsOf(server, member) };
}

export async function requirePerm(serverId, userId, perm) {
  const ctx = await requireMember(serverId, userId);
  if ((ctx.perms & perm) !== perm) fail(403, 'Você não tem permissão para isso.');
  return ctx;
}


export const CHANNEL_PERM = {
  VIEW_CHANNEL: 1, SEND_MESSAGES: 2, CONNECT: 4, SPEAK: 8,
  VIDEO: 16, STREAM: 32, MANAGE_CHANNEL: 64, BYPASS_USER_LIMIT: 128,
};
export const ALL_CHANNEL_PERMS = 255;
const DM_CHANNEL_PERMS = ALL_CHANNEL_PERMS & ~(CHANNEL_PERM.BYPASS_USER_LIMIT | CHANNEL_PERM.MANAGE_CHANNEL);

/** Permissões de um membro num canal, a partir das sobrescritas já carregadas (sem consulta ao banco). */
export function channelPermsFromRows(rows, member, userId) {
  if (!member) return 0;
  if (member.role === 'owner') return ALL_CHANNEL_PERMS;
  let bits = ALL_CHANNEL_PERMS & ~(CHANNEL_PERM.BYPASS_USER_LIMIT | CHANNEL_PERM.MANAGE_CHANNEL);
  const apply = (row) => { bits = (bits & ~row.deny_bits) | row.allow_bits; };
  const role = rows.find((x) => x.target_type === 'role' && x.target_id === member.role);
  if (role) apply(role);
  const user = rows.find((x) => x.target_type === 'user' && x.target_id === String(userId));
  if (user) apply(user);
  return bits;
}

export async function channelPermissions(channel, member, userId) {
  if (!member) return 0;
  if (member.role === 'owner') return ALL_CHANNEL_PERMS;
  const rows = await all(
    'SELECT target_type, target_id, allow_bits, deny_bits FROM channel_permission_overwrites WHERE channel_id = ?',
    channel.id,
  );
  return channelPermsFromRows(rows, member, userId);
}

/** Acesso a um canal (de servidor ou DM). Retorna { channel, server, member, perms }. */
export async function requireChannel(channelId, userId) {
  const channel = await get('SELECT * FROM channels WHERE id = ?', channelId);
  if (!channel) fail(404, 'Canal não encontrado.');
  if (channel.type === 'dm') {
    const ok = await get('SELECT 1 FROM dm_members WHERE channel_id = ? AND user_id = ?', channelId, userId);
    if (!ok) fail(404, 'Canal não encontrado.');
    // Conversa direta não tem cargos nem sobrescritas: os dois participantes podem tudo o que uma chamada
    // permite (falar, vídeo, tela). Sem isto, `channelPerms` ficava indefinido e as rotas de voz recusavam
    // câmera, tela e reativar o microfone nas chamadas privadas.
    return { channel, server: null, member: null, perms: 0, channelPerms: DM_CHANNEL_PERMS };
  }
  const { server, member, perms } = await requireMember(channel.server_id, userId);
  const channelPerms = await channelPermissions(channel, member, userId);
  if (!(channelPerms & CHANNEL_PERM.VIEW_CHANNEL)) fail(404, 'Canal não encontrado.');
  return { channel, server, member, perms, channelPerms };
}

export async function serverMemberIds(serverId) {
  return (await all('SELECT user_id FROM members WHERE server_id = ?', serverId)).map((r) => r.user_id);
}
export async function dmMemberIds(channelId) {
  return (await all('SELECT user_id FROM dm_members WHERE channel_id = ?', channelId)).map((r) => r.user_id);
}

/**
 * Membros do servidor cujas permissões EFETIVAS no canal (cargo + sobrescritas do canal; o dono tem todas)
 * incluem todos os bits pedidos. Calculado no servidor a cada chamada: muda na hora quando as permissões mudam.
 */
export async function channelMemberIdsWith(channel, bits) {
  if (channel.type === 'dm') return dmMemberIds(channel.id);
  const perms = await channelMemberPerms(channel);
  return [...perms].filter(([, p]) => (p & bits) === bits).map(([uid]) => uid);
}

/** Permissões efetivas de cada membro do servidor num canal: Map(userId -> bits). */
export async function channelMemberPerms(channel) {
  if (channel.type === 'dm') return new Map((await dmMemberIds(channel.id)).map((id) => [id, DM_CHANNEL_PERMS]));
  const members = await all('SELECT user_id, role FROM members WHERE server_id = ?', channel.server_id);
  const rows = await all(
    'SELECT target_type, target_id, allow_bits, deny_bits FROM channel_permission_overwrites WHERE channel_id = ?',
    channel.id,
  );
  return new Map(members.map((m) => [m.user_id, channelPermsFromRows(rows, m, m.user_id)]));
}

/**
 * Quem recebe o que acontece DENTRO de um canal (mensagens, edições, reações, "digitando", menções, push, voz):
 * só quem pode VER o canal. Conversa direta: os dois participantes. Antes eram todos os membros do servidor,
 * e o conteúdo de canais privados chegava, pelo tempo real, a quem não tinha acesso.
 */
export async function channelAudience(channel) {
  return channelMemberIdsWith(channel, CHANNEL_PERM.VIEW_CHANNEL);
}

/** Canais de um servidor que este membro pode ver (opcionalmente só de um tipo). */
export async function visibleServerChannels(serverId, member, type = null) {
  const channels = type
    ? await all('SELECT id, type, name, category_id FROM channels WHERE server_id = ? AND type = ? ORDER BY position, id', serverId, type)
    : await all("SELECT id, type, name, category_id FROM channels WHERE server_id = ? AND type != 'dm' ORDER BY position, id", serverId);
  if (!member) return [];
  if (member.role === 'owner') return channels;
  const rows = await all(
    `SELECT o.channel_id, o.target_type, o.target_id, o.allow_bits, o.deny_bits
     FROM channel_permission_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = ?`,
    serverId,
  );
  const byChannel = new Map();
  for (const o of rows) {
    if (!byChannel.has(o.channel_id)) byChannel.set(o.channel_id, []);
    byChannel.get(o.channel_id).push(o);
  }
  return channels.filter((c) => channelPermsFromRows(byChannel.get(c.id) || [], member, member.user_id) & CHANNEL_PERM.VIEW_CHANNEL);
}

/** Todos que compartilham algum servidor ou conversa direta com o usuário (incluindo ele). */
export async function relatedUserIds(userId) {
  return (await all(`
    SELECT m2.user_id AS id FROM members m1 JOIN members m2 ON m1.server_id = m2.server_id WHERE m1.user_id = ?
    UNION
    SELECT d2.user_id AS id FROM dm_members d1 JOIN dm_members d2 ON d1.channel_id = d2.channel_id WHERE d1.user_id = ?
    UNION
    SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS id FROM friendships WHERE status = 'accepted' AND (user_a = ? OR user_b = ?)
    UNION SELECT ?::bigint AS id
  `, userId, userId, userId, userId, userId, userId)).map((r) => r.id);
}

export async function canSeeUser(viewerId, targetId) {
  if (viewerId === targetId) return true;
  return !!(await get(`
    SELECT 1 FROM members m1 JOIN members m2 ON m1.server_id = m2.server_id WHERE m1.user_id = ? AND m2.user_id = ?
    UNION ALL
    SELECT 1 FROM dm_members d1 JOIN dm_members d2 ON d1.channel_id = d2.channel_id WHERE d1.user_id = ? AND d2.user_id = ?
    UNION ALL
    SELECT 1 FROM friendships f WHERE f.status = 'accepted' AND f.user_a = LEAST(?::bigint, ?::bigint) AND f.user_b = GREATEST(?::bigint, ?::bigint)
    LIMIT 1
  `, viewerId, targetId, viewerId, targetId, viewerId, targetId, viewerId, targetId));
}

// --------------------------------------------------------- Serializadores
export const isPlus = (u) => !!u && u.plus_until > Date.now();

export function presenceFor(u, viewerId) {
  if (!isOnline(u.id)) return 'offline';
  if (u.presence === 'invisible') return viewerId === u.id ? 'invisible' : 'offline';
  return u.presence;
}

/** Atividade atual que `viewerId` pode ver: nenhuma se a pessoa está offline ou invisível (para os outros). */
export function activityFor(u, viewerId) {
  return presenceFor(u, viewerId) === 'offline' ? null : currentActivity(u.id);
}

/** Perfil público. Avatar/banner animados só aparecem enquanto o Papo Plus estiver ativo. */
export function publicUser(u, viewerId) {
  const plus = isPlus(u);
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: u.avatar && (plus || !u.avatar_animated) ? u.avatar : null,
    banner: u.banner && (plus || !u.banner_animated) ? u.banner : null,
    accentColor: u.accent_color,
    bio: u.bio,
    customStatus: u.custom_status,
    presence: presenceFor(u, viewerId),
    activity: activityFor(u, viewerId),
    plus,
    nameColor: plus ? u.name_color : null,
    avatarFrame: visibleFrame(u.avatar_frame, plus),
    createdAt: u.created_at,
  };
}

export function selfUser(u) {
  return {
    ...publicUser(u, u.id),
    presenceSetting: u.presence,
    plusUntil: u.plus_until,
    plusStatus: plusStatus(u.plus_until),
    // Só para a própria pessoa: mostra o painel de administração. Cada rota de administração confere de novo no servidor.
    admin: isAdmin(u),
    owner: isOwner(u),
    moderator: isModerator(u), // moderador do Papo: só a central de denúncias (conferido de novo em cada rota)
    rawNameColor: u.name_color,
    rawAvatarFrame: u.avatar_frame || null, // a escolha salva (pode estar pausada se for exclusiva e o Plus venceu)
    termsVersion: u.terms_version,
    // Dados da própria conta (nunca vão para outras pessoas: publicUser não os inclui).
    email: u.email || null,
    emailVerified: !!u.email_verified_at,
    // Preferências que valem em todos os aparelhos da pessoa (aparência, privacidade da atividade).
    settings: readSettings(u.settings),
  };
}

export async function usersByIds(ids, viewerId) {
  const uniq = [...new Set(ids)].filter((x) => x != null);
  if (!uniq.length) return new Map();
  const rows = await all(`SELECT * FROM users WHERE id IN (${marks(uniq)})`, ...uniq);
  return new Map(rows.map((u) => [u.id, publicUser(u, viewerId)]));
}

// noiseCancellation sai como verdadeiro/falso (a coluna guarda 0/1). Antes saía o número 0, e o navegador, que
// esperava `false`, mantinha a supressão de ruído ligada num canal em que ela estava desligada.
const CHANNEL_COLUMNS = 'id, category_id AS "categoryId", type, name, topic, position, user_limit AS "userLimit", audio_bitrate AS "audioBitrate", audio_codec AS "audioCodec", (noise_cancellation <> 0) AS "noiseCancellation", screen_resolution AS "screenResolution", screen_fps AS "screenFps", screen_bitrate AS "screenBitrate", screen_user_limit AS "screenUserLimit"';

/** Um canal de servidor no mesmo formato da estrutura do servidor (sem as permissões). */
export async function channelConfigView(channelId) {
  return (await get(`SELECT ${CHANNEL_COLUMNS} FROM channels WHERE id = ?`, channelId)) || null;
}

/** Tudo o que descreve a estrutura de um servidor (lido uma vez; serve para montar a visão de cada membro). */
export async function loadServerParts(serverId) {
  const categories = await all('SELECT id, name, position FROM categories WHERE server_id = ? ORDER BY position, id', serverId);
  const channels = await all(`SELECT ${CHANNEL_COLUMNS} FROM channels WHERE server_id = ? ORDER BY position, id`, serverId);
  const overwrites = await all(
    `SELECT o.channel_id, o.target_type, o.target_id, o.allow_bits, o.deny_bits
     FROM channel_permission_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id = ?`,
    serverId,
  );
  const memberCount = (await get('SELECT COUNT(*) AS c FROM members WHERE server_id = ?', serverId)).c;
  return { categories, channels, overwrites, memberCount, paused: await pausedServerImages([serverId]) };
}

/**
 * Ícone e banner ANIMADOS de servidor são benefício do Papo Plus de quem os enviou: quando esse Plus termina, deixam de
 * aparecer (o arquivo fica guardado e volta quando o Plus voltar), como o avatar e o banner animados do perfil. Antes
 * continuavam animados para sempre depois do vencimento. Devolve os ids pausados entre os ícones/banners desses servidores.
 */
export async function pausedServerImages(serverIds) {
  const ids = [...new Set(serverIds)];
  if (!ids.length) return new Set();
  const rows = await all(
    `SELECT up.id FROM servers s JOIN uploads up ON up.id = s.icon OR up.id = s.banner
     LEFT JOIN users u ON u.id = up.owner_id
     WHERE s.id IN (${marks(ids)}) AND up.animated = 1 AND COALESCE(u.plus_until, 0) <= ?`,
    ...ids, Date.now(),
  );
  return new Set(rows.map((r) => r.id));
}

/** Ícone e banner de um servidor como os outros devem ver (sem os animados pausados). */
export async function visibleServerImages(server) {
  const paused = await pausedServerImages([server.id]);
  return { icon: paused.has(server.icon) ? null : server.icon, banner: paused.has(server.banner) ? null : server.banner };
}

/**
 * O mesmo que loadServerParts para vários servidores de uma vez: 4 consultas no total, e não 4 por servidor
 * (a carga inicial do app de quem está em 100 servidores fazia 400 consultas). Devolve Map(serverId -> partes).
 */
export async function loadServerPartsMany(serverIds) {
  const ids = [...new Set(serverIds)];
  const paused = await pausedServerImages(ids);
  const out = new Map(ids.map((id) => [id, { categories: [], channels: [], overwrites: [], memberCount: 0, paused }]));
  if (!ids.length) return out;
  const m = marks(ids);
  for (const { sid, ...c } of await all(`SELECT server_id AS sid, id, name, position FROM categories WHERE server_id IN (${m}) ORDER BY position, id`, ...ids)) {
    out.get(sid).categories.push(c);
  }
  for (const { sid, ...c } of await all(`SELECT server_id AS sid, ${CHANNEL_COLUMNS} FROM channels WHERE server_id IN (${m}) ORDER BY position, id`, ...ids)) {
    out.get(sid).channels.push(c);
  }
  for (const { sid, ...o } of await all(
    `SELECT c.server_id AS sid, o.channel_id, o.target_type, o.target_id, o.allow_bits, o.deny_bits
     FROM channel_permission_overwrites o JOIN channels c ON c.id = o.channel_id WHERE c.server_id IN (${m})`,
    ...ids,
  )) out.get(sid).overwrites.push(o);
  for (const r of await all(`SELECT server_id, COUNT(*) AS c FROM members WHERE server_id IN (${m}) GROUP BY server_id`, ...ids)) {
    out.get(r.server_id).memberCount = r.c;
  }
  return out;
}

/** Visão do servidor para UM membro: só os canais que ele pode ver, com as permissões dele. */
export function serializeServerWith(server, member, parts) {
  const byChannel = new Map();
  for (const o of parts.overwrites) {
    if (!byChannel.has(o.channel_id)) byChannel.set(o.channel_id, []);
    byChannel.get(o.channel_id).push(o);
  }
  const channels = [];
  const managesAll = (permsOf(server, member) & P.MANAGE_CHANNELS) === P.MANAGE_CHANNELS;
  for (const c of parts.channels) {
    const rows = byChannel.get(c.id) || [];
    const myPerms = channelPermsFromRows(rows, member, member.user_id);
    if (!(myPerms & CHANNEL_PERM.VIEW_CHANNEL)) continue;
    // As regras de permissão (quem foi liberado ou bloqueado) só vão para quem pode editá-las.
    const canManage = managesAll || !!(myPerms & CHANNEL_PERM.MANAGE_CHANNEL);
    channels.push({
      ...c,
      myPerms,
      // Só leitura, para o app mostrar o cadeado: o canal está fechado para os membros comuns (regra do cargo
      // "member" nega "ver o canal"). Vai só para quem já vê o canal e não diz quem foi liberado.
      private: rows.some((o) => o.target_type === 'role' && o.target_id === 'member' && (o.deny_bits & CHANNEL_PERM.VIEW_CHANNEL) !== 0),
      permissionOverwrites: canManage
        ? rows.map((o) => ({ channelId: o.channel_id, targetType: o.target_type, targetId: o.target_id, allow: o.allow_bits, deny: o.deny_bits }))
        : [],
    });
  }
  return {
    id: server.id,
    name: server.name,
    icon: parts.paused?.has(server.icon) ? null : server.icon,
    banner: parts.paused?.has(server.banner) ? null : server.banner,
    description: server.description,
    ownerId: server.owner_id,
    systemChannelId: server.system_channel_id,
    permsConfig: { mod: server.perms_mod, member: server.perms_member },
    memberCount: parts.memberCount,
    myRole: member.role,
    myNickname: member.nickname,
    perms: permsOf(server, member),
    categories: parts.categories,
    channels,
  };
}

export async function serializeServer(server, member) {
  return serializeServerWith(server, member, await loadServerParts(server.id));
}

export function serializeMember(m, u, viewerId) {
  return { userId: m.user_id, role: m.role, nickname: m.nickname, joinedAt: m.joined_at, user: publicUser(u, viewerId) };
}

/** Monta mensagens completas (autor, anexos, reações, resposta, menções) com poucas consultas. */
export async function serializeMessages(rows, viewerId) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const replyIds = rows.map((r) => r.reply_to).filter(Boolean);
  const replies = replyIds.length
    ? await all(`SELECT id, author_id, content, type, flags FROM messages WHERE id IN (${marks(replyIds)})`, ...replyIds)
    : [];
  const replyMap = new Map(replies.map((r) => [r.id, r]));
  const users = await usersByIds([...rows.map((r) => r.author_id), ...replies.map((r) => r.author_id)], viewerId);

  const atts = await all(
    `SELECT id, message_id, name, mime, size, width, height FROM uploads WHERE message_id IN (${marks(ids)}) ORDER BY created_at, id`,
    ...ids,
  );
  const reacts = await all(
    `SELECT message_id, emoji, COUNT(*) AS c, MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS me, MIN(created_at) AS first_at
     FROM reactions WHERE message_id IN (${marks(ids)}) GROUP BY message_id, emoji ORDER BY first_at`,
    viewerId, ...ids,
  );
  const ments = await all(`SELECT message_id, user_id FROM mentions WHERE message_id IN (${marks(ids)})`, ...ids);

  const by = (arr) => {
    const m = new Map();
    for (const x of arr) {
      if (!m.has(x.message_id)) m.set(x.message_id, []);
      m.get(x.message_id).push(x);
    }
    return m;
  };
  const attBy = by(atts);
  const reactBy = by(reacts);
  const mentBy = by(ments);

  return rows.map((r) => {
    let replyTo = null;
    if (r.reply_to) {
      const ref = replyMap.get(r.reply_to);
      replyTo = ref
        ? { id: ref.id, author: users.get(ref.author_id) || null, content: ref.content.slice(0, 300), type: ref.type, flags: ref.flags }
        : { id: r.reply_to, deleted: true };
    }
    return {
      id: r.id,
      channelId: r.channel_id,
      type: r.type,
      author: users.get(r.author_id) || null,
      content: r.content,
      flags: r.flags,
      replyTo,
      attachments: (attBy.get(r.id) || []).map((a) => ({
        id: a.id, name: a.name, mime: a.mime, size: a.size, width: a.width, height: a.height,
      })),
      reactions: (reactBy.get(r.id) || []).map((x) => ({ emoji: x.emoji, count: x.c, me: !!x.me })),
      mentions: (mentBy.get(r.id) || []).map((x) => x.user_id),
      pinned: !!r.pinned_at,
      editedAt: r.edited_at,
      createdAt: r.created_at,
      // Só nas mensagens da própria pessoa (e só nos 3 dias em que o servidor guarda): o aplicativo reconhece o que
      // já foi entregue e tira da fila de envio, sem mandar de novo.
      ...(viewerId && r.author_id === viewerId && r.client_nonce ? { nonce: r.client_nonce } : {}),
    };
  });
}

export async function serializeMessage(row, viewerId) {
  return (await serializeMessages([row], viewerId))[0];
}

// ------------------------------------------------------- amizades e bloqueios
export const pair = (a, b) => [Math.min(a, b), Math.max(a, b)];

export async function areFriends(a, b) {
  if (a === b) return false;
  const [x, y] = pair(a, b);
  return !!(await get("SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ? AND status = 'accepted'", x, y));
}

/** Verdadeiro se um dos dois bloqueou o outro. */
export async function blockedEitherWay(a, b) {
  return !!(await get('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a));
}
