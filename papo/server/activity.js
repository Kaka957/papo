// Atividade atual (Rich Presence): o que a pessoa está fazendo agora — jogando, ouvindo música, assistindo…
//
// - Fica SÓ na memória do servidor (nada vai para o banco).
// - Cada atividade pertence à conexão em tempo real que a definiu (o app do Windows, uma aba do navegador).
//   Fechou o app/aba, a atividade daquela conexão some. Com várias conexões, vale a atualizada por último.
// - Quem pode ver é decidido em model.js (activityFor): as mesmas pessoas que veem a presença; quem está
//   invisível ou offline não mostra atividade para ninguém.
// - O QUE é compartilhado é decidido no aparelho da pessoa (configurações de privacidade de atividade):
//   o servidor só recebe o que ela escolheu mostrar.
// - Imagens: capa oficial de jogos do catálogo (calculada AQUI, não aceita do aparelho) e, do app do Windows, o ícone
//   do programa ou a capa do álbum (conferidos em activityArt.js). Veja activityArt.js.
import { fail } from './http.js';
import * as v from './validate.js';
import { artFor, storeActivityImage, pruneActivityImages } from './activityArt.js';

// using = um programa reconhecido está aberto (app do Windows), ex.: "Usando Blender".
export const ACTIVITY_TYPES = ['playing', 'listening', 'watching', 'streaming', 'developing', 'using', 'custom'];
const MAX_AGE = 7 * 24 * 3600_000; // início no máximo 7 dias atrás
const MAX_LENGTH = 24 * 3600_000; // duração (endsAt) de no máximo 24 h

const byUser = new Map(); // userId -> Map(connId -> atividade)
let seq = 0; // ordem das atualizações (desempata duas no mesmo milissegundo)

/** Confere e limpa a atividade enviada pelo navegador/app. Só os campos conhecidos passam. */
export function cleanActivity(b, now = Date.now()) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail(400, 'Atividade inválida.');
  if (!ACTIVITY_TYPES.includes(b.type)) fail(400, 'Tipo de atividade inválido.');
  const out = {
    type: b.type,
    name: v.line(b.name, 'Nome da atividade', { min: 1, max: 80 }),
    details: v.line(b.details, 'Detalhes', { max: 128 }) || null,
    state: v.line(b.state, 'Estado', { max: 128 }) || null,
    app: v.line(b.app, 'Aplicativo', { max: 40 }) || null,
    source: b.source === 'auto' ? 'auto' : 'manual',
    startedAt: null,
    endsAt: null,
    art: null,
    image: null,
  };
  if (b.startedAt != null) {
    if (!Number.isSafeInteger(b.startedAt) || b.startedAt > now + 60_000 || b.startedAt < now - MAX_AGE) fail(400, 'Início da atividade inválido.');
    out.startedAt = b.startedAt;
  }
  if (b.endsAt != null) {
    if (!out.startedAt || !Number.isSafeInteger(b.endsAt) || b.endsAt <= out.startedAt || b.endsAt > out.startedAt + MAX_LENGTH) fail(400, 'Fim da atividade inválido.');
    out.endsAt = b.endsAt;
  }
  out.art = artFor(out);
  if (b.image != null && b.image !== '') out.image = storeActivityImage(b.image);
  return out;
}

/** Libera da memória as imagens que nenhuma atividade usa mais. */
function prune() {
  const used = new Set();
  for (const m of byUser.values()) for (const a of m.values()) if (a.image) used.add(a.image);
  pruneActivityImages(used);
}

/** Atividade que vale para a pessoa agora (a atualizada por último entre as conexões abertas), ou null. */
export function currentActivity(userId) {
  const m = byUser.get(userId);
  if (!m?.size) return null;
  let best = null;
  for (const a of m.values()) if (!best || a.updatedAt > best.updatedAt) best = a;
  const { updatedAt, ...pub } = best;
  return pub;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Define a atividade de uma conexão. Retorna true se a atividade VISÍVEL da pessoa mudou. */
export function setActivity(userId, connId, activity) {
  const before = currentActivity(userId);
  if (!byUser.has(userId)) byUser.set(userId, new Map());
  byUser.get(userId).set(connId, { ...activity, updatedAt: ++seq });
  prune();
  return !same(before, currentActivity(userId));
}

/** Apaga a atividade de uma conexão (ou de todas, se connId for null). Retorna true se a visível mudou. */
export function clearActivity(userId, connId = null) {
  const m = byUser.get(userId);
  if (!m) return false;
  const before = currentActivity(userId);
  if (connId == null) m.clear(); else m.delete(connId);
  if (!m.size) byUser.delete(userId);
  prune();
  return !same(before, currentActivity(userId));
}
