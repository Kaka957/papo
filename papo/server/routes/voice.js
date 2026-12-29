// Fluxo de eventos (SSE) e sinalização de voz/vídeo (WebRTC).
import { fail, limit, limiters } from '../http.js';
import { requireChannel, dmMemberIds, publicUser, blockedEitherWay, CHANNEL_PERM } from '../model.js';
import { openStream, getConn, emitToUsers } from '../realtime.js';
import * as voice from '../voice.js';
import * as v from '../validate.js';
import { limitsFor } from './auth.js';

const ringing = new Map(); // channelId -> timeout

export default function register(r) {
  r.get('/api/events', async (ctx) => {
    openStream(ctx.req, ctx.res, ctx.user.id, ctx.session.hash);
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
    const { channel, channelPerms } = await requireChannel(v.id(b.channelId, 'Canal'), ctx.user.id);
    if (channel.type !== 'voice' && channel.type !== 'dm') fail(400, 'Este canal não é de voz.');
    if (channel.type === 'voice' && !(channelPerms & CHANNEL_PERM.CONNECT)) fail(403, 'Você não tem permissão para entrar neste canal.');
    if (channel.type === 'dm') {
      const other = (await dmMemberIds(channel.id)).find((id) => id !== ctx.user.id);
      if (other && await blockedEitherWay(ctx.user.id, other)) fail(403, 'Não é possível ligar para este usuário.');
    }
    // Sem "Falar" a pessoa entra muda (antes entrava com o microfone ligado mesmo sem a permissão).
    const canSpeak = !!(channelPerms & CHANNEL_PERM.SPEAK);
    const res = voice.join(channel, ctx.user.id, conn.id, { muted: b.muted === true || !canSpeak, deafened: b.deafened === true, rtcSession: b.rtcSession, bypassLimit: !!(channelPerms & CHANNEL_PERM.BYPASS_USER_LIMIT) });
    if (res.full) {
      if (channel.type === 'dm') fail(409, 'A chamada já está cheia.');
      fail(409, res.hardLimit
        ? `Este canal de voz está cheio: as chamadas do Papo aceitam no máximo ${res.hardLimit} pessoas ao mesmo tempo.`
        : 'Este canal de voz está cheio (limite de pessoas do canal atingido).');
    }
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
    const tierScreen = limitsFor(ctx.user).screen;
    const requestedHeight = ({'720p':720,'1080p':1080,'1440p':1440,'4k':2160})[channel.screen_resolution || '1080p'];
    const height = Math.min(requestedHeight, tierScreen.height || requestedHeight);
    const screen = {
      width: Math.round(height * 16 / 9), height,
      fps: Math.min(channel.screen_fps || 30, tierScreen.fps || 60),
      bitrate: Math.min(channel.screen_bitrate || 6000000, tierScreen.bitrate || 50000000),
    };
    return {
      channelId: channel.id, participants: res.participants, rejoined: !!res.rejoined, iceServers: voice.iceServers(ctx.user.id), screen,
      audio: { bitrate: channel.audio_bitrate || 64000, codec: channel.audio_codec || 'auto', noiseCancellation: !!channel.noise_cancellation },
      myPerms: channelPerms, // o app usa para saber se pode falar, ligar a câmera e compartilhar a tela
    };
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
    const current = voice.stateOf(ctx.user.id);
    if (!current) fail(409, 'Você não está em um canal de voz.');
    const { channel, channelPerms } = await requireChannel(current.channelId, ctx.user.id);
    if (b.screen === true) {
      if (!(channelPerms & CHANNEL_PERM.STREAM)) fail(403, 'Você não tem permissão para compartilhar a tela.');
      const active = voice.roomUsers(channel.id).filter((p) => p.screen && p.userId !== ctx.user.id).length;
      if (active >= (channel.screen_user_limit || 2)) fail(409, 'Este canal atingiu o limite de transmissões simultâneas.');
    }
    // Friend-PC: som do computador e interação só existem DENTRO de uma transmissão da própria pessoa. Ninguém liga
    // (ou desliga) essas opções na transmissão de outra pessoa: esta rota só mexe no estado de quem chama.
    const sharing = b.screen === true || (b.screen !== false && current.screen);
    if ((b.screenAudio === true || b.screenInteract === true) && !sharing) fail(409, 'Comece a compartilhar a tela primeiro.');
    if (b.screenAudio === true && !(channelPerms & CHANNEL_PERM.STREAM)) fail(403, 'Você não tem permissão para compartilhar a tela.');
    if ('screenBlocked' in b && (!Array.isArray(b.screenBlocked) || b.screenBlocked.length > voice.MAX_SCREEN_BLOCKED)) fail(400, 'Lista de bloqueios inválida.');
    if (b.video === true && !(channelPerms & CHANNEL_PERM.VIDEO)) fail(403, 'Você não tem permissão para ativar vídeo.');
    if (b.muted === false && !(channelPerms & CHANNEL_PERM.SPEAK)) fail(403, 'Você não tem permissão para falar neste canal.');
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
    // Só quem ENVIA vídeo precisa estar com câmera/tela ligada. Quem só recebe também responde com uma seção
    // m=video (marcada "recvonly"); recusar essa resposta travava a negociação e ninguém via câmera nem tela.
    if (typeof data.description?.sdp === 'string' && sdpSendsVideo(data.description.sdp)) {
      const current = voice.stateOf(ctx.user.id);
      if (!current?.video && !current?.screen) fail(403, 'Ative câmera ou compartilhamento autorizado antes de enviar vídeo.');
    }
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
    // "reset": a conexão com esta pessoa travou; quem envia vai recriá-la e o destino descarta a antiga.
    if (data.reset === true) { clean.reset = true; if (data.request === true) clean.request = true; }
    // "gen": geração da conexão com esta pessoa (sobe a cada recriação; sinais de gerações antigas são ignorados).
    if (Number.isSafeInteger(data.gen) && data.gen >= 0) clean.gen = data.gen;
    if (!clean.description && clean.candidate === undefined && !clean.reset) fail(400, 'Sinal inválido.');
    if (!voice.relaySignal(ctx.user.id, to, clean)) fail(409, 'O destinatário não está na mesma sala.');
    return { ok: true };
  });

  // Quem está numa sala (usado ao abrir um canal de voz/DM).
  r.get('/api/voice/:channelId', async (ctx) => {
    const { channel } = await requireChannel(ctx.params.channelId, ctx.user.id);
    return { participants: voice.roomUsers(channel.id) };
  });
}

/**
 * true se a descrição SDP ENVIA vídeo: alguma seção m=video ativa (porta ≠ 0) com direção "sendrecv" ou "sendonly".
 * A direção da seção vale mais que a da sessão; sem nenhuma, o padrão do SDP é "sendrecv" (RFC 4566/8866).
 */
export function sdpSendsVideo(sdp) {
  const parts = String(sdp).split(/\r?\n(?=m=)/);
  const dirOf = (block) => /^a=(sendrecv|sendonly|recvonly|inactive)[ \t]*\r?$/im.exec(block)?.[1];
  const sessionDir = (/^m=/i.test(parts[0]) ? null : dirOf(parts[0])) || 'sendrecv';
  return parts.some((sec) => {
    if (!/^m=video\s/i.test(sec) || /^m=video\s+0\s/i.test(sec)) return false;
    const dir = dirOf(sec) || sessionDir;
    return dir === 'sendrecv' || dir === 'sendonly';
  });
}
