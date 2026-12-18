// Preferências da conta que valem em todos os aparelhos (coluna users.settings, migration 005).
// Só campos conhecidos, com valores conferidos; qualquer outra coisa é descartada. Nunca vão para outras pessoas
// (aparecem só em selfUser).
import { fail } from './http.js';

const SECTIONS = {
  appearance: {
    theme: (v) => ['dark', 'darker', 'light'].includes(v) ? v : bad('Tema'),
    density: (v) => ['comfortable', 'compact'].includes(v) ? v : bad('Densidade'),
    scale: (v) => (Number.isInteger(v) && v >= 80 && v <= 130 && v % 5 === 0 ? v : bad('Escala')),
    fontSize: (v) => (Number.isInteger(v) && v >= 12 && v <= 20 ? v : bad('Tamanho da fonte')),
    motion: (v) => ['system', 'reduce', 'full'].includes(v) ? v : bad('Animações'),
    timeFormat: (v) => ['24h', '12h'].includes(v) ? v : bad('Formato de hora'),
  },
  activity: {
    share: (v) => bool(v, 'Mostrar atividade'),
    games: (v) => bool(v, 'Jogos'),
    music: (v) => bool(v, 'Música'),
    musicDetails: (v) => bool(v, 'Detalhes da música'),
    musicOthers: (v) => bool(v, 'Navegadores e outros apps'),
    apps: (v) => bool(v, 'Aplicativos'),
    images: (v) => bool(v, 'Imagens da atividade'),
    customGames: (v) => {
      if (!Array.isArray(v) || v.length > 50) bad('Jogos adicionados');
      return v.map((g) => {
        const exe = typeof g?.exe === 'string' ? g.exe.trim().toLowerCase() : '';
        const name = typeof g?.name === 'string' ? g.name.trim() : '';
        if (!/^[^\\/:*?"<>|\u0000-\u001f]{1,116}\.exe$/.test(exe) || !name || name.length > 80) bad('Jogos adicionados');
        return { exe, name };
      });
    },
  },
};
function bad(label) { fail(400, `${label}: valor inválido.`); }
function bool(v, label) { if (typeof v !== 'boolean') bad(label); return v; }

/** Lê o que está gravado (tolerante: o que não for reconhecido é ignorado). */
export function readSettings(raw) {
  let obj;
  try { obj = JSON.parse(raw || '{}'); } catch { return {}; }
  const out = {};
  for (const [sec, fields] of Object.entries(SECTIONS)) {
    const src = obj?.[sec];
    if (!src || typeof src !== 'object') continue;
    for (const [k, check] of Object.entries(fields)) {
      if (!(k in src)) continue;
      try { (out[sec] ??= {})[k] = check(src[k]); } catch { /* valor antigo inválido: ignora */ }
    }
  }
  return out;
}

/**
 * Junta uma alteração parcial ({ appearance: { theme: 'darker' } }) ao que já existe.
 * `null` num campo volta ao padrão (remove o campo). Retorna o texto JSON a gravar.
 */
export function mergeSettings(raw, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) bad('Configurações');
  const cur = readSettings(raw);
  for (const [sec, values] of Object.entries(patch)) {
    const fields = SECTIONS[sec];
    if (!fields) bad('Configurações');
    if (!values || typeof values !== 'object' || Array.isArray(values)) bad('Configurações');
    for (const [k, v] of Object.entries(values)) {
      if (!fields[k]) bad('Configurações');
      if (v === null) { if (cur[sec]) delete cur[sec][k]; continue; }
      (cur[sec] ??= {})[k] = fields[k](v);
    }
    if (cur[sec] && !Object.keys(cur[sec]).length) delete cur[sec];
  }
  const json = JSON.stringify(cur);
  if (json.length > 8000) fail(400, 'Configurações grandes demais.');
  return json;
}
