// Molduras de perfil: o catálogo que vale (o desenho de cada uma está em public/js/frames.js).
// O servidor decide quem pode usar cada moldura: as gratuitas valem para todos; as exclusivas só com o Papo Plus ativo.
// Se o Plus vencer, a moldura exclusiva salva deixa de aparecer para todo mundo (e volta se o Plus for renovado).
export const FRAMES = [
  { id: 'aurora', name: 'Aurora', plus: false },
  { id: 'orbita', name: 'Órbita', plus: false },
  { id: 'sakura', name: 'Sakura', plus: false },
  { id: 'nebulosa', name: 'Nebulosa', plus: true },
  { id: 'fenix', name: 'Fênix', plus: true },
  { id: 'cristal', name: 'Cristal', plus: true },
  { id: 'neon', name: 'Neon', plus: true },
  { id: 'realeza', name: 'Realeza', plus: true },
];
const BY_ID = new Map(FRAMES.map((f) => [f.id, f]));

export const frameInfo = (id) => BY_ID.get(id) || null;

/** Moldura que aparece para os outros: nenhuma se não existir mais ou se for exclusiva e o Plus não estiver ativo. */
export function visibleFrame(id, plus) {
  const f = frameInfo(id);
  return f && (!f.plus || plus) ? f.id : null;
}
