// Mensagens que não se perdem (Etapa 9): fila de envio e rascunhos guardados neste aparelho, por conta.
//
// Fila (papo.outbox.<id da conta>): cada mensagem enviada fica aqui até o servidor confirmar. Se a conexão cair, a
// página recarregar ou o app fechar no meio do envio, ela continua na conversa, marcada como não enviada, e o Papo
// tenta de novo sozinho quando a conexão volta (só para falhas de rede ou do servidor; uma recusa — sem permissão,
// bloqueio, mensagem longa demais — espera a pessoa decidir). Cada mensagem leva um identificador (nonce): se o
// servidor já tinha recebido, ele devolve a mesma mensagem em vez de criar outra, então tentar de novo nunca duplica.
// O servidor guarda o nonce por 3 dias; a fila guarda a mensagem por no máximo 2 dias (depois o texto vira rascunho).
//
// Rascunhos (papo.drafts.<id da conta>): o texto que ficou no campo de mensagem de cada conversa, para trocar de canal
// ou recarregar a página sem perder o que estava escrevendo.
//
// Fica só neste navegador/app (não vai para o servidor) e é apagado ao sair da conta neste aparelho.
import { S, emit } from './state.js';

const OUTBOX_MAX_AGE = 2 * 86400_000;
const DRAFT_MAX_AGE = 30 * 86400_000;
const MAX_DRAFTS = 100;
const MAX_OUTBOX = 50;
/** Falhas que valem tentar de novo sozinho: sem conexão, tempo esgotado, limite de envio, servidor fora do ar. */
export const RETRYABLE = new Set([0, 408, 429, 500, 502, 503, 504]);

let uid = null;
let queue = [];   // [{ nonce, channelId, payload, content, replyTo, localAtts, createdAt, failed, error, status }]
let drafts = {};  // { [channelId]: { text, at } }

const key = (kind) => `papo.${kind}.${uid}`;
function read(kind, fallback) {
  try { return JSON.parse(localStorage.getItem(key(kind)) || 'null') ?? fallback; } catch { return fallback; }
}
function write(kind, value) {
  try { localStorage.setItem(key(kind), JSON.stringify(value)); } catch { /* armazenamento cheio ou bloqueado: segue só na memória */ }
}

/** Carrega a fila e os rascunhos da conta. Mensagens com mais de 2 dias viram rascunho (se a conversa não tiver um). */
export function init(userId) {
  uid = userId;
  const now = Date.now();
  const saved = read('outbox', []);
  // O que ficou na fila de uma visita anterior não foi confirmado pelo servidor: aparece como não enviado.
  queue = (Array.isArray(saved) ? saved : []).filter((e) => e && typeof e.nonce === 'string' && Number.isFinite(e.channelId) && Number.isFinite(e.createdAt))
    .map((e) => ({ ...e, failed: true }));
  const raw = read('drafts', {});
  drafts = raw && typeof raw === 'object' ? raw : {};
  for (const [cid, d] of Object.entries(drafts)) if (!d || typeof d.text !== 'string' || now - (d.at || 0) > DRAFT_MAX_AGE) delete drafts[cid];
  const expired = queue.filter((e) => now - e.createdAt > OUTBOX_MAX_AGE);
  for (const e of expired) if (e.content && !drafts[e.channelId]) drafts[e.channelId] = { text: e.content, at: now };
  queue = queue.filter((e) => now - e.createdAt <= OUTBOX_MAX_AGE);
  write('outbox', queue);
  write('drafts', drafts);
}

// A barra lateral só é redesenhada quando muda o que ela mostra (uma conversa passa a ter, ou deixa de ter, mensagem
// não enviada) — não a cada mensagem que sai normalmente.
const save = (redraw) => { write('outbox', queue); if (redraw) emit('outbox'); };

/** Guarda uma mensagem que acabou de ir para a tela (pendente). */
export function add(m) {
  if (!uid) return;
  queue = queue.filter((e) => e.nonce !== m.nonce);
  queue.push({
    nonce: m.nonce, channelId: m.channelId, payload: m.payload, content: m.content, replyTo: m.replyTo || null,
    localAtts: m.localAtts || [], createdAt: m.createdAt, failed: false, error: null, status: null,
  });
  if (queue.length > MAX_OUTBOX) queue = queue.slice(-MAX_OUTBOX);
  save(false);
}

/** O servidor confirmou (ou a pessoa descartou/editou): sai da fila. */
export function remove(nonce) {
  const e = nonce ? queue.find((x) => x.nonce === nonce) : null;
  if (!e) return;
  queue = queue.filter((x) => x !== e);
  save(e.failed);
}

/** Falhou: guarda o motivo e o código (decide se o Papo tenta de novo sozinho). */
export function fail(nonce, error, status) {
  const e = queue.find((x) => x.nonce === nonce);
  if (!e) return;
  const was = e.failed;
  e.failed = true;
  e.error = error || null;
  e.status = Number.isFinite(status) ? status : null;
  save(!was);
}

/** Vai tentar de novo: deixa de contar como não enviada até o resultado. */
export function sending(nonce) {
  const e = queue.find((x) => x.nonce === nonce);
  if (!e || !e.failed) return;
  e.failed = false;
  save(true);
}

/** De quem é a fila carregada (id da conta), ou null antes de entrar. */
export const owner = () => uid;
export const has = (nonce) => queue.some((e) => e.nonce === nonce);
export const entriesFor = (channelId) => queue.filter((e) => e.channelId === channelId);
/** Mensagens não enviadas (falharam ou ficaram de uma visita anterior) numa conversa. */
export const unsentCount = (channelId) => queue.filter((e) => e.failed && e.channelId === channelId).length;
/** Tudo o que ainda está na fila deste aparelho (inclui o que está saindo agora). */
export const queuedCount = () => queue.length;
/** Na ordem em que foram escritas: as que falharam por rede/servidor (ou que ficaram no meio do envio ao fechar). */
export const retryable = () => queue.filter((e) => e.status == null || RETRYABLE.has(e.status));

/** Mensagem da fila no formato da conversa (marcada como não enviada até a nova tentativa). */
export function toMessage(e) {
  return {
    id: 'p-' + e.nonce, nonce: e.nonce, failed: true, pending: false, error: e.error || 'a conexão caiu antes de o servidor confirmar.',
    channelId: e.channelId, type: 0, author: S.me, content: e.content, flags: 0, replyTo: e.replyTo,
    attachments: [], reactions: [], mentions: [], createdAt: e.createdAt, localAtts: e.localAtts, payload: e.payload,
  };
}

// ------------------------------------------------------------------ rascunhos
export const getDraft = (channelId) => drafts[channelId]?.text || '';
export const hasDraft = (channelId) => !!drafts[channelId]?.text?.trim();

export function setDraft(channelId, text) {
  if (!uid) return;
  const had = hasDraft(channelId);
  const t = String(text || '').slice(0, 8000);
  if (t.trim()) drafts[channelId] = { text: t, at: Date.now() };
  else delete drafts[channelId];
  const ids = Object.keys(drafts);
  if (ids.length > MAX_DRAFTS) {
    ids.sort((a, b) => drafts[a].at - drafts[b].at).slice(0, ids.length - MAX_DRAFTS).forEach((id) => delete drafts[id]);
  }
  write('drafts', drafts);
  if (had !== hasDraft(channelId)) emit('outbox'); // a barra lateral mostra/esconde o lápis
}

export const clearDraft = (channelId) => setDraft(channelId, '');

/** Sair da conta neste aparelho (ou sessão encerrada pelo servidor): apaga a fila e os rascunhos daqui. */
export function clearAll(userId = uid) {
  if (userId == null) return;
  try { localStorage.removeItem(`papo.outbox.${userId}`); localStorage.removeItem(`papo.drafts.${userId}`); } catch { /* ignora */ }
  if (userId === uid) { queue = []; drafts = {}; emit('outbox'); }
}
