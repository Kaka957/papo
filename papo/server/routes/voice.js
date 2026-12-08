// Fluxo de eventos (SSE) e sinalização de voz/vídeo (WebRTC).
import { fail, limit, limiters } from '../http.js';
import { requireChannel, dmMemberIds, publicUser, blockedEitherWay } from '../model.js';
import { openStream, getConn, emitToUsers } from '../realtime.js';
import * as voice from '../voice.js';
import * as v from '../validate.js';
import { limitsFor } from './auth.js';

const ringing = new Map(); // channelId -> timeout

export default function register(r) {
  r.get('/api/events', async (ctx) => {
    openStream(ctx.req, ctx.res, ctx.user.id);
  });

  r.get('/api/rtc/config', async (ctx) => ({
    iceServers: voice.iceServers(ctx.user.id),
    screen: limitsFor(ctx.user).screen,
  }));

  function myConn(ctx) {
    const conn = ctx.connId && getConn(ctx.connId);
    if (!conn || conn.userId !== ctx.user.id) fail(409, 'Conexão em tempo real não encontrada. Recarregue a página.');
    return conn;
  }

  r.post('/api/voice/join', async (ctx) => {
    const b = await ctx.body();
    const conn = myConn(ctx);
    const { channel } = await requireChannel(v.id(b.channelId, 'Canal'), ctx.user.id);
    if (channel.type !== 'voice' && channel.type !== 'dm') fail(400, 'Este canal não é de voz.');
    if (channel.type === 'dm') {
      const other = (await dmMemberIds(channel.id)).find((id) => id !== ctx.user.id);
      if (other && await blockedEitherWay(ctx.user.id, other)) fail(403, 'Não é possível ligar para este usuário.');
    }
    const res = voice.join(channel, ctx.user.id, conn.id, { muted: b.muted === true, deafened: b.deafened === true });
    if (res.full) fail(409, channel.type === 'dm' ? 'A chamada já está cheia.' : 'Este canal de voz está cheio (máximo de participantes atingido).');
    // Chamada em DM: toca para quem ainda não entrou.
    if (channel.type === 'dm' && !res.rejoined) {
      const inRoom = new Set(res.participants.map((p) => p.userId));
      const toRing = (await dmMemberIds(channel.id)).filter((id) => !inRoom.has(id));
      if (toRing.length) {
        emitToUsers(toRing, 'call_ring', { channelId: channel.id, from: publicUser(ctx.user, 0) });
        clearTimeout(ringing.get(channel.id));
        ringing.set(channel.id, setTimeout(() => {
          ringing.delete(channel.id);
          emitToUsers(toRing, 'call_cancel', { channelId: channel.id });
        }, 45_000).unref());
      } else {
        clearTimeout(ringing.get(channel.id));
        ringing.delete(channel.id);
        emitToUsers(await dmMemberIds(channel.id), 'call_cancel', { channelId: channel.id, answered: true });
      }
    }
    return { channelId: channel.id, participants: res.participants, iceServers: voice.iceServers(ctx.user.id), screen: limitsFor(ctx.user).screen };
  });

  r.post('/api/voice/leave', async (ctx) => {
    const left = voice.leave(ctx.user.id);
    if (left && left.channel.type === 'dm' && left.remaining === 0) {
      clearTimeout(ringing.get(left.channelId));
      ringing.delete(left.channelId);
      emitToUsers(await dmMemberIds(left.channelId), 'call_cancel', { channelId: left.channelId });
    }
    return { ok: true };
  });

  r.post('/api/voice/decline', async (ctx) => {
    const b = await ctx.body();
    const { channel } = await requireChannel(v.id(b.channelId, 'Canal'), ctx.user.id);
    if (channel.type !== 'dm') fail(400, 'Só chamadas diretas podem ser recusadas.');
    emitToUsers(await dmMemberIds(channel.id), 'call_declined', { channelId: channel.id, userId: ctx.user.id });
    return { ok: true };
  });

  r.post('/api/voice/state', async (ctx) => {
    const b = await ctx.body();
    const s = voice.update(ctx.user.id, b);
    if (!s) fail(409, 'Você não está em um canal de voz.');
    return { state: s };
  });

  r.post('/api/voice/signal', async (ctx) => {
    limit(limiters.signal, 'sig:' + ctx.user.id, 'Sinalização em excesso.');
    const b = await ctx.body(96 * 1024);
    const to = v.id(b.to, 'Destino');
    const data = b.data;
    if (!data || typeof data !== 'object') fail(400, 'Sinal inválido.');
    // Só repassamos campos esperados do WebRTC.
    const clean = {};
    if (data.description) {
      const d = data.description;
      if (!['offer', 'answer', 'rollback'].includes(d.type) || (d.sdp != null && typeof d.sdp !== 'string')) fail(400, 'Sinal inválido.');
      clean.description = { type: d.type, sdp: d.sdp || '' };
    }
    if (data.candidate !== undefined) {
      const c = data.candidate;
      if (c !== null && (typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > 2048)) fail(400, 'Sinal inválido.');
      clean.candidate = c === null ? null : {
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
        usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 256) : null,
      };
    }
    if (!clean.description && clean.candidate === undefined) fail(400, 'Sinal inválido.');
    if (!voice.relaySignal(ctx.user.id, to, clean)) fail(409, 'O destinatário não está na mesma sala.');
    return { ok: true };
  });

  // Quem está numa sala (usado ao abrir um canal de voz/DM).
  r.get('/api/voice/:channelId', async (ctx) => {
    const { channel } = await requireChannel(ctx.params.channelId, ctx.user.id);
    return { participants: voice.roomUsers(channel.id) };
  });
}
