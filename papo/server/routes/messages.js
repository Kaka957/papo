// Mensagens, DMs, reações, fixadas, menções, "digitando", leitura, busca e denúncias.
import { get, all, run, insert, tx, marks, foldText } from '../db.js';
import { fail, limit, limiters } from '../http.js';
import * as v from '../validate.js';
import {
  P, CHANNEL_PERM, requireChannel, channelAudience, dmMemberIds, areFriends, blockedEitherWay, serializeMessages, serializeMessage, publicUser, isPlus, requireMember,
  visibleServerChannels,
} from '../model.js';
import { emitToUsers } from '../realtime.js';
import { privacyOf } from '../settings.js';
import { pushMessage } from '../push.js';
import { limitsFor } from './auth.js';
import { PLUS_EMOJI_NAMES, FLAG_PLUS_EMOJI, PLUS_TOKEN_RE } from '../plusEmoji.js';
import { fileReport } from '../reports.js';
import { audit } from '../audit.js';

const MAX_ATTACHMENTS = 10;
const MAX_PINS = 50;
const MAX_REACTIONS_PER_MESSAGE = 20;
// Identificador de envio gerado pelo aplicativo (ver migração 012). Outro formato é ignorado (o envio continua,
// só sem a proteção contra repetição).
const NONCE_RE = /^[A-Za-z0-9_-]{6,64}$/;

async function textChannel(channelId, userId) {
  const ctx = await requireChannel(channelId, userId);
  if (ctx.channel.type === 'voice') fail(400, 'Canais de voz não têm mensagens.');
  return ctx;
}

/**
 * Quem pode ser mencionado: quem VÊ o canal (participantes da DM, ou membros com acesso ao canal). Mencionar
 * alguém sem acesso a um canal privado não o notifica nem mostra a mensagem a ele: o "@nome" fica como texto.
 */
async function audienceUsers(audienceIds) {
  if (!audienceIds.length) return [];
  return await all(`SELECT id, username FROM users WHERE id IN (${marks(audienceIds)})`, ...audienceIds);
}

/** Troca "@usuario" por "<@id>" e devolve a lista de mencionados (só entre `audienceIds`). */
async function processMentions(content, audienceIds) {
  if (!content.includes('@')) return { content, ids: [] };
  const people = await audienceUsers(audienceIds);
  const byName = new Map(people.map((p) => [p.username.toLowerCase(), p.id]));
  const validIds = new Set(people.map((p) => p.id));
  const ids = new Set();
  // Não mexe no que está dentro de blocos de código.
  const parts = content.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const out = parts.map((part, i) => {
    if (i % 2 === 1) return part;
    return part
      .replace(/<@(\d{1,15})>/g, (m, id) => {
        const n = Number(id);
        if (validIds.has(n)) { ids.add(n); return m; }
        return m;
      })
      .replace(/(^|[^\w<@])@([a-z0-9_.]{2,32})/gi, (m, pre, name) => {
        let key = name.toLowerCase();
        let id = byName.get(key);
        // permite pontuação final: "@ana." ou "@ana,"
        while (id == null && /[.]$/.test(key)) { key = key.slice(0, -1); id = byName.get(key); name = name.slice(0, -1); }
        if (id == null) return m;
        ids.add(id);
        return `${pre}<@${id}>${m.slice(pre.length + 1 + name.length)}`;
      });
  });
  return { content: out.join(''), ids: [...ids] };
}

function flagsFor(content, user) {
  if (!isPlus(user)) return 0;
  PLUS_TOKEN_RE.lastIndex = 0;
  for (const m of content.matchAll(PLUS_TOKEN_RE)) if (PLUS_EMOJI_NAMES.has(m[1])) return FLAG_PLUS_EMOJI;
  return 0;
}

async function messageForUpdate(row) {
  const ments = (await all('SELECT user_id FROM mentions WHERE message_id = ?', row.id)).map((m) => m.user_id);
  return {
    id: row.id, channelId: row.channel_id, content: row.content, flags: row.flags,
    editedAt: row.edited_at, pinned: !!row.pinned_at, mentions: ments,
  };
}

async function getMessage(messageId, userId) {
  const msg = await get('SELECT * FROM messages WHERE id = ?', messageId);
  if (!msg) fail(404, 'Mensagem não encontrada.');
  const ctx = await requireChannel(msg.channel_id, userId);
  return { msg, ...ctx };
}

async function insertSystemPin(channel, actorId, pinnedId) {
  const id = await insert('INSERT INTO messages (channel_id, author_id, type, content, reply_to, created_at) VALUES (?,?,1,?,?,?)',
    channel.id, actorId, '', pinnedId, Date.now());
  emitToUsers(await channelAudience(channel), 'message_create', await serializeMessage(await get('SELECT * FROM messages WHERE id = ?', id), 0));
}

export default function register(r) {
  // -------------------------------------------------------------- listar
  r.get('/api/channels/:channelId/messages', async (ctx) => {
    const { channel } = await textChannel(ctx.params.channelId, ctx.user.id);
    const lim = Math.min(Math.max(Number(ctx.query.get('limit')) || 50, 1), 100);
    const before = Number(ctx.query.get('before')) || 0;
    const after = Number(ctx.query.get('after')) || 0;
    const around = Number(ctx.query.get('around')) || 0;
    let rows;
    if (around) {
      const half = Math.floor(lim / 2);
      const older = await all('SELECT * FROM messages WHERE channel_id = ? AND id <= ? ORDER BY id DESC LIMIT ?', channel.id, around, half + 1);
      const newer = await all('SELECT * FROM messages WHERE channel_id = ? AND id > ? ORDER BY id ASC LIMIT ?', channel.id, around, half);
      rows = [...older.reverse(), ...newer];
    } else if (after) {
      rows = await all('SELECT * FROM messages WHERE channel_id = ? AND id > ? ORDER BY id ASC LIMIT ?', channel.id, after, lim);
    } else if (before) {
      rows = (await all('SELECT * FROM messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?', channel.id, before, lim)).reverse();
    } else {
      rows = (await all('SELECT * FROM messages WHERE channel_id = ? ORDER BY id DESC LIMIT ?', channel.id, lim)).reverse();
    }
    return { messages: await serializeMessages(rows, ctx.user.id) };
  });

  // -------------------------------------------------------------- enviar
  r.post('/api/channels/:channelId/messages', async (ctx) => {
    const { channel, channelPerms } = await textChannel(ctx.params.channelId, ctx.user.id);
    if (channel.type !== 'dm' && !(channelPerms & CHANNEL_PERM.SEND_MESSAGES)) fail(403, 'Você não tem permissão para enviar mensagens neste canal.');
    limit(limiters.message, 'msg:' + ctx.user.id, 'Você está enviando mensagens rápido demais.');
    if (channel.type === 'dm') {
      const other = (await dmMemberIds(channel.id)).find((id) => id !== ctx.user.id);
      if (other && await blockedEitherWay(ctx.user.id, other)) fail(403, 'Não é possível enviar mensagens a este usuário.');
    }
    const b = await ctx.body(64 * 1024);
    // Envio repetido (a resposta anterior se perdeu e o aplicativo tentou de novo): devolve a mensagem que já existe,
    // sem criar outra e sem avisar ninguém de novo. Vem antes de conferir os anexos (eles já estão na mensagem).
    const nonce = typeof b.nonce === 'string' && NONCE_RE.test(b.nonce) ? b.nonce : null;
    if (nonce) {
      const prev = await get('SELECT * FROM messages WHERE author_id = ? AND client_nonce = ?', ctx.user.id, nonce);
      if (prev) {
        if (prev.channel_id !== channel.id) fail(409, 'Esta mensagem já foi enviada em outra conversa.');
        const again = await serializeMessage(prev, ctx.user.id);
        again.nonce = nonce;
        return { message: again, duplicate: true };
      }
    }
    const lims = limitsFor(ctx.user);
    const raw = v.text(b.content, 'Mensagem', { max: lims.maxMessage });
    const attIds = Array.isArray(b.attachments) ? b.attachments : [];
    if (attIds.length > MAX_ATTACHMENTS) fail(400, `No máximo ${MAX_ATTACHMENTS} anexos por mensagem.`);
    if (!raw && !attIds.length) fail(400, 'A mensagem está vazia.');
    const atts = [];
    for (const id of attIds) {
      const fid = v.fileId(id, 'Anexo');
      const row = await get("SELECT * FROM uploads WHERE id = ? AND owner_id = ? AND kind = 'attachment' AND message_id IS NULL", fid, ctx.user.id);
      if (!row) fail(400, 'Anexo inválido. Envie o arquivo novamente.');
      atts.push(row);
    }
    if (new Set(atts.map((a) => a.id)).size !== atts.length) fail(400, 'Anexo repetido.');
    let replyTo = null;
    let replyAuthor = null;
    if (b.replyTo != null) {
      const ref = await get('SELECT id, author_id, type FROM messages WHERE id = ? AND channel_id = ?', v.id(b.replyTo, 'Resposta'), channel.id);
      if (!ref || ref.type !== 0) fail(400, 'A mensagem respondida não existe mais.');
      replyTo = ref.id;
      replyAuthor = ref.author_id;
    }
    // Público do canal calculado uma vez, no servidor, pelas permissões efetivas: recebe a mensagem, as menções e o push.
    const audience = await channelAudience(channel);
    const { content, ids } = await processMentions(raw, audience);
    // Responder a alguém também o notifica (como no estilo clássico), a menos que mention:false — se ainda vê o canal.
    if (replyAuthor && replyAuthor !== ctx.user.id && b.mentionReply !== false && !ids.includes(replyAuthor) && audience.includes(replyAuthor)) ids.push(replyAuthor);
    const mentionIds = ids.filter((id) => id !== ctx.user.id);
    const flags = flagsFor(content, ctx.user);
    const id = await tx(async () => {
      // Dois envios iguais ao mesmo tempo: o índice único (autor + nonce) deixa só um entrar; o outro devolve o primeiro.
      const row = await get(
        `INSERT INTO messages (channel_id, author_id, content, reply_to, flags, client_nonce, created_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT (author_id, client_nonce) WHERE client_nonce IS NOT NULL DO NOTHING RETURNING id`,
        channel.id, ctx.user.id, content, replyTo, flags, nonce, Date.now());
      if (!row) return null;
      const mid = row.id;
      for (const a of atts) await run('UPDATE uploads SET message_id = ? WHERE id = ?', mid, a.id);
      for (const uid of mentionIds) await run('INSERT INTO mentions (message_id, user_id, channel_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', mid, uid, channel.id);
      await run(`INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES (?,?,?)
           ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`, ctx.user.id, channel.id, mid);
      return mid;
    });
    if (id == null) {
      const prev = await get('SELECT * FROM messages WHERE author_id = ? AND client_nonce = ?', ctx.user.id, nonce);
      if (!prev || prev.channel_id !== channel.id) fail(409, 'Esta mensagem já foi enviada em outra conversa.');
      const again = await serializeMessage(prev, ctx.user.id);
      again.nonce = nonce;
      return { message: again, duplicate: true };
    }
    const msg = await serializeMessage(await get('SELECT * FROM messages WHERE id = ?', id), 0);
    if (nonce) msg.nonce = nonce;
    emitToUsers(audience, 'message_create', msg);
    // Notificação push para celulares/Mac/navegadores (em segundo plano: não atrasa a resposta).
    (async () => {
      const serverName = channel.server_id ? (await get('SELECT name FROM servers WHERE id = ?', channel.server_id))?.name || '' : '';
      await pushMessage({ channel, serverName, author: msg.author, msg, audienceIds: audience });
    })().catch(() => {});
    return { message: msg };
  });

  // -------------------------------------------------------------- editar
  r.patch('/api/messages/:messageId', async (ctx) => {
    const { msg, channel } = await getMessage(ctx.params.messageId, ctx.user.id);
    if (msg.author_id !== ctx.user.id || msg.type !== 0) fail(403, 'Você só pode editar suas próprias mensagens.');
    limit(limiters.message, 'msg:' + ctx.user.id, 'Você está editando rápido demais.');
    const b = await ctx.body(64 * 1024);
    const raw = v.text(b.content, 'Mensagem', { max: limitsFor(ctx.user).maxMessage });
    const hasAtt = await get('SELECT 1 FROM uploads WHERE message_id = ?', msg.id);
    if (!raw && !hasAtt) fail(400, 'A mensagem não pode ficar vazia. Para remover, apague a mensagem.');
    const audience = await channelAudience(channel);
    const { content, ids } = await processMentions(raw, audience);
    const flags = flagsFor(content, ctx.user);
    await tx(async () => {
      await run('UPDATE messages SET content = ?, flags = ?, edited_at = ? WHERE id = ?', content, flags, Date.now(), msg.id);
      await run('DELETE FROM mentions WHERE message_id = ?', msg.id);
      for (const uid of ids) if (uid !== ctx.user.id) await run('INSERT INTO mentions (message_id, user_id, channel_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', msg.id, uid, channel.id);
    });
    const row = await get('SELECT * FROM messages WHERE id = ?', msg.id);
    emitToUsers(audience, 'message_update', await messageForUpdate(row));
    return { message: await serializeMessage(row, ctx.user.id) };
  });

  // -------------------------------------------------------------- apagar
  r.delete('/api/messages/:messageId', async (ctx) => {
    const { msg, channel, perms } = await getMessage(ctx.params.messageId, ctx.user.id);
    const own = msg.author_id === ctx.user.id;
    if (!own && !(channel.type !== 'dm' && (perms & P.MANAGE_MESSAGES))) fail(403, 'Você não tem permissão para apagar esta mensagem.');
    await run('DELETE FROM messages WHERE id = ?', msg.id); // anexos ficam órfãos e a limpeza apaga (menos os de denúncias)
    emitToUsers(await channelAudience(channel), 'message_delete', { id: msg.id, channelId: channel.id });
    // Moderador apagando a mensagem de outra pessoa: vai para o registro de atividades do servidor (sem o conteúdo).
    if (!own && channel.server_id) {
      await audit(channel.server_id, ctx.user, 'message-delete', { target: await get('SELECT id, username FROM users WHERE id = ?', msg.author_id), channel });
    }
    return { ok: true };
  });

  // -------------------------------------------------------------- fixar
  r.get('/api/channels/:channelId/pins', async (ctx) => {
    const { channel } = await textChannel(ctx.params.channelId, ctx.user.id);
    const rows = await all('SELECT * FROM messages WHERE channel_id = ? AND pinned_at IS NOT NULL ORDER BY pinned_at DESC', channel.id);
    return { messages: await serializeMessages(rows, ctx.user.id) };
  });

  function canPin(channel, perms) {
    if (channel.type !== 'dm' && !(perms & P.MANAGE_MESSAGES)) fail(403, 'Você não tem permissão para fixar mensagens.');
  }

  r.put('/api/messages/:messageId/pin', async (ctx) => {
    const { msg, channel, perms } = await getMessage(ctx.params.messageId, ctx.user.id);
    canPin(channel, perms);
    if (msg.type !== 0) fail(400, 'Mensagens do sistema não podem ser fixadas.');
    if (msg.pinned_at) return { ok: true };
    if ((await get('SELECT COUNT(*) AS c FROM messages WHERE channel_id = ? AND pinned_at IS NOT NULL', channel.id)).c >= MAX_PINS) {
      fail(400, `Limite de ${MAX_PINS} mensagens fixadas neste canal.`);
    }
    await run('UPDATE messages SET pinned_at = ? WHERE id = ?', Date.now(), msg.id);
    emitToUsers(await channelAudience(channel), 'message_update', await messageForUpdate(await get('SELECT * FROM messages WHERE id = ?', msg.id)));
    await insertSystemPin(channel, ctx.user.id, msg.id);
    if (channel.server_id) await audit(channel.server_id, ctx.user, 'message-pin', { target: await get('SELECT id, username FROM users WHERE id = ?', msg.author_id), channel });
    return { ok: true };
  });

  r.delete('/api/messages/:messageId/pin', async (ctx) => {
    const { msg, channel, perms } = await getMessage(ctx.params.messageId, ctx.user.id);
    canPin(channel, perms);
    if (!msg.pinned_at) return { ok: true };
    await run('UPDATE messages SET pinned_at = NULL WHERE id = ?', msg.id);
    emitToUsers(await channelAudience(channel), 'message_update', await messageForUpdate(await get('SELECT * FROM messages WHERE id = ?', msg.id)));
    if (channel.server_id) await audit(channel.server_id, ctx.user, 'message-unpin', { target: await get('SELECT id, username FROM users WHERE id = ?', msg.author_id), channel });
    return { ok: true };
  });

  // -------------------------------------------------------------- reações
  r.put('/api/messages/:messageId/reactions', async (ctx) => {
    const { msg, channel } = await getMessage(ctx.params.messageId, ctx.user.id);
    const b = await ctx.body();
    const emoji = v.emoji(b.emoji, PLUS_EMOJI_NAMES);
    if (emoji.startsWith('px:') && !isPlus(ctx.user)) fail(403, 'Emojis extras são um benefício do Papo Plus.');
    const exists = await get('SELECT 1 FROM reactions WHERE message_id = ? AND emoji = ? LIMIT 1', msg.id, emoji);
    if (!exists && (await get('SELECT COUNT(DISTINCT emoji) AS c FROM reactions WHERE message_id = ?', msg.id)).c >= MAX_REACTIONS_PER_MESSAGE) {
      fail(400, 'Esta mensagem já tem reações demais.');
    }
    const res = await run('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', msg.id, ctx.user.id, emoji, Date.now());
    if (res.changes) emitToUsers(await channelAudience(channel), 'reaction_add', { messageId: msg.id, channelId: channel.id, emoji, userId: ctx.user.id });
    return { ok: true };
  });

  r.delete('/api/messages/:messageId/reactions', async (ctx) => {
    const { msg, channel } = await getMessage(ctx.params.messageId, ctx.user.id);
    const b = await ctx.body();
    const emoji = v.emoji(b.emoji, PLUS_EMOJI_NAMES);
    const res = await run('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', msg.id, ctx.user.id, emoji);
    if (res.changes) emitToUsers(await channelAudience(channel), 'reaction_remove', { messageId: msg.id, channelId: channel.id, emoji, userId: ctx.user.id });
    return { ok: true };
  });

  r.get('/api/messages/:messageId/reactions', async (ctx) => {
    const { msg } = await getMessage(ctx.params.messageId, ctx.user.id);
    const rows = await all(
      'SELECT r.emoji, u.id, u.username, u.display_name FROM reactions r JOIN users u ON u.id = r.user_id WHERE r.message_id = ? ORDER BY r.created_at LIMIT 500',
      msg.id,
    );
    return { reactions: rows.map((x) => ({ emoji: x.emoji, user: { id: x.id, username: x.username, displayName: x.display_name } })) };
  });

  // ---------------------------------------------------- digitando / lido
  const lastTyping = new Map();
  r.post('/api/channels/:channelId/typing', async (ctx) => {
    const { channel } = await textChannel(ctx.params.channelId, ctx.user.id);
    const key = ctx.user.id + ':' + channel.id;
    const t = Date.now();
    if (t - (lastTyping.get(key) || 0) < 2500) return { ok: true };
    lastTyping.set(key, t);
    if (lastTyping.size > 5000) lastTyping.clear();
    emitToUsers((await channelAudience(channel)).filter((id) => id !== ctx.user.id), 'typing', { channelId: channel.id, userId: ctx.user.id });
    return { ok: true };
  });

  r.post('/api/channels/:channelId/ack', async (ctx) => {
    const { channel } = await textChannel(ctx.params.channelId, ctx.user.id);
    const b = await ctx.body();
    const mid = v.id(b.messageId, 'Mensagem');
    await run(`INSERT INTO read_states (user_id, channel_id, last_read_id) VALUES (?,?,?)
         ON CONFLICT(user_id, channel_id) DO UPDATE SET last_read_id = GREATEST(read_states.last_read_id, EXCLUDED.last_read_id)`, ctx.user.id, channel.id, mid);
    const rs = await get('SELECT last_read_id FROM read_states WHERE user_id = ? AND channel_id = ?', ctx.user.id, channel.id);
    emitToUsers([ctx.user.id], 'read_state', { channelId: channel.id, lastReadId: rs.last_read_id });
    return { ok: true };
  });

  // Menções recentes (caixa de entrada de menções).
  r.get('/api/mentions', async (ctx) => {
    const rows = await all(
      `SELECT m.* FROM mentions x JOIN messages m ON m.id = x.message_id WHERE x.user_id = ? ORDER BY x.message_id DESC LIMIT 30`,
      ctx.user.id,
    );
    // Só o que o usuário ainda pode ver.
    const visible = [];
    for (const row of rows) {
      try { await requireChannel(row.channel_id, ctx.user.id); visible.push(row); } catch { /* sem acesso */ }
    }
    return { messages: await serializeMessages(visible, ctx.user.id) };
  });

  // -------------------------------------------------------------- busca
  // ?q=texto&serverId=1  ou  ?q=texto&channelId=5   (q aceita "de:usuario", "tem:arquivo|imagem|link")
  r.get('/api/search', async (ctx) => {
    limit(limiters.search, 'search:' + ctx.user.id, 'Muitas buscas. Aguarde um pouco.');
    const serverId = Number(ctx.query.get('serverId')) || 0;
    const channelId = Number(ctx.query.get('channelId')) || 0;
    let q = String(ctx.query.get('q') || '').slice(0, 200);
    const offset = Math.min(Math.max(Number(ctx.query.get('offset')) || 0, 0), 5000);
    let channelIds;
    let searchable = []; // canais de texto do servidor que ESTA pessoa pode ver (a busca e o "em:" só olham estes)
    if (serverId) {
      const { member } = await requireMember(serverId, ctx.user.id);
      searchable = await visibleServerChannels(serverId, member, 'text');
      channelIds = searchable.map((c) => c.id);
    } else if (channelId) {
      const { channel } = await textChannel(channelId, ctx.user.id);
      channelIds = [channel.id];
    } else fail(400, 'Informe onde buscar.');

    let authorId = null;
    let has = null;
    let inChannel = null;
    const filters = [...q.matchAll(/\b(de|tem|em):(\S+)/gi)];
    q = q.replace(/\b(de|tem|em):(\S+)/gi, ' ').trim();
    for (const [, key0, val] of filters) {
      const key = key0.toLowerCase();
      if (key === 'de') {
        const u = await get('SELECT id FROM users WHERE username = ?', val.replace(/^@/, '').toLowerCase());
        authorId = u ? u.id : -1;
      } else if (key === 'tem') {
        has = { arquivo: 'file', imagem: 'image', link: 'link' }[val.toLowerCase()] || null;
      } else if (key === 'em' && serverId) {
        // Canal oculto para quem busca se comporta como canal inexistente (nenhum resultado, nada revelado).
        const name = val.replace(/^#/, '').toLowerCase();
        const c = searchable.find((x) => x.name === name);
        inChannel = c ? c.id : -1;
      }
    }
    if (inChannel) channelIds = channelIds.filter((id) => id === inChannel);
    if (!channelIds.length) return { total: 0, messages: [] };

    const where = [`m.channel_id IN (${marks(channelIds)})`, 'm.type = 0'];
    const params = [...channelIds];
    const from = 'messages m';
    const words = foldText(q).match(/[\p{L}\p{N}_]+/gu)?.slice(0, 8) || [];
    if (words.length) {
      // Busca de texto completo do PostgreSQL (sem acento, sem diferenciar maiúsculas, por prefixo).
      // As palavras só têm letras/números/"_": o usuário não consegue injetar operadores da tsquery.
      where.push("m.search_tsv @@ to_tsquery('simple', ?)");
      params.push(words.map((w) => w + ':*').join(' & '));
    }
    if (authorId) { where.push('m.author_id = ?'); params.push(authorId); }
    if (has === 'file') where.push('EXISTS (SELECT 1 FROM uploads x WHERE x.message_id = m.id)');
    if (has === 'image') where.push("EXISTS (SELECT 1 FROM uploads x WHERE x.message_id = m.id AND x.mime LIKE 'image/%')");
    if (has === 'link') where.push("(m.content LIKE '%http://%' OR m.content LIKE '%https://%')");
    if (!words.length && !authorId && !has) fail(400, 'Digite algo para buscar.');

    const sqlWhere = where.join(' AND ');
    const total = (await get(`SELECT COUNT(*) AS c FROM ${from} WHERE ${sqlWhere}`, ...params)).c;
    const rows = await all(`SELECT m.* FROM ${from} WHERE ${sqlWhere} ORDER BY m.id DESC LIMIT 25 OFFSET ?`, ...params, offset);
    return { total, messages: await serializeMessages(rows, ctx.user.id) };
  });

  // -------------------------------------------------------------- DMs
  async function dmPayload(channelId, viewerId) {
    const other = await get('SELECT u.* FROM dm_members d JOIN users u ON u.id = d.user_id WHERE d.channel_id = ? AND d.user_id != ?', channelId, viewerId);
    const last = (await get('SELECT MAX(id) AS m FROM messages WHERE channel_id = ?', channelId)).m || 0;
    return { id: channelId, recipient: other ? publicUser(other, viewerId) : null, lastMessageId: last };
  }

  r.post('/api/dms', async (ctx) => {
    const b = await ctx.body();
    let target;
    if (b.userId != null) target = await get('SELECT * FROM users WHERE id = ?', v.id(b.userId, 'Usuário'));
    else if (typeof b.username === 'string') target = await get('SELECT * FROM users WHERE username = ?', b.username.trim().replace(/^@/, '').toLowerCase());
    if (!target) fail(404, 'Usuário não encontrado.');
    if (target.id === ctx.user.id) fail(400, 'Você não pode abrir uma conversa consigo mesmo.');
    const a = Math.min(ctx.user.id, target.id);
    const z = Math.max(ctx.user.id, target.id);
    const pair = await get('SELECT channel_id FROM dm_pairs WHERE user_a = ? AND user_b = ?', a, z);
    if (pair) return { dm: await dmPayload(pair.channel_id, ctx.user.id) };
    // "Só amigos" (Configurações > Privacidade e segurança): vale para conversas novas. Conferido antes do bloqueio,
    // para a resposta não revelar se a pessoa bloqueou você.
    if (privacyOf(target.settings).dms === 'friends' && !(await areFriends(ctx.user.id, target.id))) {
      fail(403, 'Esta pessoa só aceita conversas novas de amigos.');
    }
    // Contra spam: só abre conversa nova com quem divide pelo menos um servidor.
    if (await blockedEitherWay(ctx.user.id, target.id)) fail(403, 'Não é possível iniciar uma conversa com este usuário.');
    const shares = await get('SELECT 1 FROM members x JOIN members y ON x.server_id = y.server_id WHERE x.user_id = ? AND y.user_id = ? LIMIT 1', ctx.user.id, target.id);
    if (!shares && !(await areFriends(ctx.user.id, target.id))) fail(403, 'Você só pode iniciar conversa com amigos ou com quem participa de um servidor em comum.');
    const cid = await tx(async () => {
      const id = await insert("INSERT INTO channels (server_id, type, created_at) VALUES (NULL, 'dm', ?)", Date.now());
      await run('INSERT INTO dm_members (channel_id, user_id) VALUES (?,?), (?,?)', id, ctx.user.id, id, target.id);
      await run('INSERT INTO dm_pairs (user_a, user_b, channel_id) VALUES (?,?,?)', a, z, id);
      return id;
    });
    emitToUsers([ctx.user.id], 'dm_create', await dmPayload(cid, ctx.user.id));
    emitToUsers([target.id], 'dm_create', await dmPayload(cid, target.id));
    return { dm: await dmPayload(cid, ctx.user.id) };
  });

  // ------------------------------------------------------------ denúncias
  // Vai para a central de denúncias (server/reports.js): junta no caso aberto da mensagem; repetir não cria outra.
  r.post('/api/messages/:messageId/report', async (ctx) => {
    limit(limiters.report, 'rep:' + ctx.user.id, 'Muitas denúncias em pouco tempo.');
    const { msg, channel } = await getMessage(ctx.params.messageId, ctx.user.id);
    const b = await ctx.body();
    const reason = v.text(b.reason, 'Motivo', { min: 3, max: 1000 });
    const res = await fileReport({ reporter: ctx.user, msg, channel, reason });
    return { ok: true, already: res.already };
  });
}
