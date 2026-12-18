// Imagens do Rich Presence (atividade atual):
//
// 1) Capas de jogos: catálogo próprio "nome do jogo -> ID da loja Steam". A capa é a imagem oficial da página do jogo
//    na loja (header.jpg), buscada PELO SERVIDOR e guardada em cache; os aparelhos só falam com o servidor do Papo.
//    Só os IDs do catálogo podem ser buscados (não é um proxy aberto). Cada ID foi conferido na API pública da loja
//    (store.steampowered.com/api/appdetails) para garantir que a capa é do jogo certo. Jogo fora do catálogo: sem
//    capa (o app mostra o ícone do programa ou um ícone do Papo) — nunca uma imagem "parecida".
//    ACTIVITY_ART=off desliga as capas.
// 2) Imagens enviadas pelo app do Windows: ícone do programa detectado e capa do álbum que está tocando (vinda do
//    próprio Windows, a mesma dos controles de mídia). Chegam como data URL pequena, são conferidas (tipo, tamanho,
//    assinatura do arquivo) e ficam SÓ na memória enquanto alguma atividade usar; o endereço é o hash do conteúdo.
import crypto from 'node:crypto';
import { config } from './config.js';
import { fail } from './http.js';

// Nome (normalizado) -> appid da Steam. Os nomes são os da lista de jogos do app do Windows (desktop/activity.js)
// e alguns apelidos comuns, para atividades definidas à mão ("Jogando CS2").
const STEAM_GAMES = [
  [730, 'Counter-Strike 2', 'cs2', 'counter strike 2'],
  [570, 'Dota 2'],
  [1172470, 'Apex Legends'],
  [2357570, 'Overwatch 2', 'overwatch'],
  [271590, 'Grand Theft Auto V', 'gta v', 'gta 5', 'gta5'],
  [1174180, 'Red Dead Redemption 2', 'rdr2'],
  [252950, 'Rocket League'],
  [1245620, 'Elden Ring'],
  [1091500, 'Cyberpunk 2077'],
  [292030, 'The Witcher 3', 'the witcher 3 wild hunt', 'witcher 3'],
  [359550, 'Rainbow Six Siege', 'tom clancy s rainbow six siege', 'r6 siege'],
  [578080, 'PUBG: Battlegrounds', 'pubg'],
  [1085660, 'Destiny 2'],
  [230410, 'Warframe'],
  [227300, 'Euro Truck Simulator 2', 'ets2'],
  [270880, 'American Truck Simulator'],
  [427520, 'Factorio'],
  [105600, 'Terraria'],
  [413150, 'Stardew Valley'],
  [367520, 'Hollow Knight'],
  [945360, 'Among Us'],
  [1097150, 'Fall Guys'],
  [252490, 'Rust'],
  [381210, 'Dead by Daylight'],
  [1938090, 'Call of Duty'],
  [1086940, "Baldur's Gate 3", 'bg3'],
  [553850, 'Helldivers 2'],
  [1623730, 'Palworld'],
  [1326470, 'Sons of the Forest'],
  [892970, 'Valheim'],
  [1716740, 'Starfield'],
  [489830, 'The Elder Scrolls V: Skyrim', 'skyrim', 'the elder scrolls v skyrim special edition'],
  [377160, 'Fallout 4'],
  [2669320, 'EA SPORTS FC 25', 'fc 25'],
  [2195250, 'EA SPORTS FC 24', 'fc 24'],
  [2344520, 'Diablo IV', 'diablo 4'],
  [2767030, 'Marvel Rivals'],
  [1599340, 'Lost Ark'],
  [238960, 'Path of Exile'],
  [291550, 'Brawlhalla'],
  [440, 'Team Fortress 2', 'tf2'],
  [550, 'Left 4 Dead 2'],
  [107410, 'Arma 3'],
  [739630, 'Phasmophobia'],
  [1966720, 'Lethal Company'],
  [221100, 'DayZ'],
  [1551360, 'Forza Horizon 5'],
  [814380, 'Sekiro: Shadows Die Twice', 'sekiro'],
  [374320, 'Dark Souls III', 'dark souls 3'],
  [990080, 'Hogwarts Legacy'],
  [949230, 'Cities: Skylines II'],
  [255710, 'Cities: Skylines'],
  [1222670, 'The Sims 4'],
  [2246340, 'Monster Hunter Wilds'],
  [582010, 'Monster Hunter: World'],
  [548430, 'Deep Rock Galactic'],
  [2399830, 'ARK: Survival Ascended'],
  [1145360, 'Hades'],
];

/** "Counter-Strike™ 2" -> "counter strike 2": minúsculas, sem acentos, sem ™®©, pontuação vira espaço. */
export function normalizeGameName(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[™®©]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const BY_NAME = new Map();
for (const [id, ...names] of STEAM_GAMES) for (const n of names) BY_NAME.set(normalizeGameName(n), id);
export const STEAM_IDS = new Set(STEAM_GAMES.map(([id]) => id));

/** Endereço da capa oficial para a atividade (só "Jogando" e só jogos do catálogo), ou null. */
export function artFor(activity) {
  if (config.activityArt === 'off' || activity?.type !== 'playing') return null;
  const id = BY_NAME.get(normalizeGameName(activity.name));
  return id ? `/api/art/steam/${id}` : null;
}

// ------------------------------------------------------------------ capas (cache em memória)
const ART_MAX_BYTES = 512 * 1024;
const ART_TTL = 7 * 24 * 3600_000; // capa guardada por 7 dias
const ART_FAIL_TTL = 10 * 60_000; // falhou: espera 10 min antes de tentar de novo
const artCache = new Map(); // id -> { buf, type, at } | { fail: true, at }
const inflight = new Map();

/** Busca (ou devolve do cache) a capa de um jogo do catálogo. Devolve { buf, type } ou null. */
export async function steamArt(id) {
  if (config.activityArt === 'off' || !STEAM_IDS.has(id)) return null;
  const c = artCache.get(id);
  if (c && Date.now() - c.at < (c.fail ? ART_FAIL_TTL : ART_TTL)) return c.fail ? null : c;
  if (inflight.has(id)) return inflight.get(id);
  const p = (async () => {
    try {
      const res = await fetch(`${config.artCdn}/${id}/header.jpg`, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error('resposta inválida');
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > ART_MAX_BYTES || !imageKind(buf)) throw new Error('imagem inválida');
      const entry = { buf, type: imageKind(buf), at: Date.now() };
      artCache.set(id, entry);
      return entry;
    } catch {
      artCache.set(id, { fail: true, at: Date.now() });
      return null;
    } finally {
      inflight.delete(id);
    }
  })();
  inflight.set(id, p);
  return p;
}
export const clearArtCache = () => artCache.clear();

// ------------------------------------------------------------------ imagens enviadas pelo app (ícone / álbum)
export const IMAGE_MAX_BYTES = 24 * 1024;

/** Tipo real da imagem pela assinatura do arquivo (não pelo que foi declarado). */
function imageKind(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const images = new Map(); // hash -> { buf, type }

/** Confere uma data URL (png/jpeg/webp, até 24 KB, assinatura batendo com o tipo) e guarda. Devolve o endereço. */
export function storeActivityImage(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(typeof dataUrl === 'string' ? dataUrl : '');
  if (!m) fail(400, 'Imagem da atividade inválida.');
  if (m[2].length > Math.ceil(IMAGE_MAX_BYTES / 3) * 4) fail(400, 'Imagem da atividade grande demais.');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > IMAGE_MAX_BYTES) fail(400, 'Imagem da atividade grande demais.');
  if (imageKind(buf) !== m[1]) fail(400, 'Imagem da atividade inválida.');
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
  images.set(hash, { buf, type: m[1] });
  return `/api/activity-art/${hash}`;
}
export const activityImage = (hash) => images.get(hash) || null;

/** Apaga as imagens que nenhuma atividade usa mais. */
export function pruneActivityImages(usedUrls) {
  for (const hash of images.keys()) if (!usedUrls.has(`/api/activity-art/${hash}`)) images.delete(hash);
}
export const activityImageCount = () => images.size;
