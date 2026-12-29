// Aparência: tema, densidade, escala da interface, tamanho da fonte do chat, animações e formato da hora — e, desde
// a Etapa 7, as opções de acessibilidade: contraste alto e links sempre sublinhados.
//
// Onde fica guardado:
//  - Na CONTA (servidor, coluna users.settings): vale em todos os aparelhos e muda em tempo real neles.
//  - Cada aparelho pode preferir "usar ajustes só deste aparelho" (ex.: celular compacto, computador confortável):
//    aí os valores ficam no próprio aparelho e a conta não é alterada.
//  - Uma cópia do que está valendo fica no aparelho para aplicar já na abertura (antes do login), sem "piscar".
import { S, emit } from './state.js';
import { PATCH } from './api.js';
import { setHour12 } from './dom.js';

export const DEFAULTS = { theme: 'dark', density: 'comfortable', scale: 100, fontSize: 15, motion: 'system', timeFormat: '24h', contrast: 'normal', underlineLinks: false };
export const THEMES = [
  ['dark', 'Escuro', 'O visual padrão do Papo.'],
  ['darker', 'Meia-noite', 'Ainda mais escuro, quase preto. Bom em telas OLED e à noite.'],
  ['light', 'Claro', 'Fundo claro para ambientes iluminados.'],
];

const LOCAL_KEY = 'papo.appearance.local'; // { deviceOnly: bool, values: {...} }
const CACHE_KEY = 'papo.appearance.cache'; // o que está valendo (para aplicar já na abertura)
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* armazenamento indisponível */ } };

/** Valores conferidos (qualquer coisa estranha volta ao padrão). */
function clean(v = {}) {
  const out = { ...DEFAULTS };
  if (THEMES.some(([k]) => k === v.theme)) out.theme = v.theme;
  if (['comfortable', 'compact'].includes(v.density)) out.density = v.density;
  if (Number.isInteger(v.scale) && v.scale >= 80 && v.scale <= 130 && v.scale % 5 === 0) out.scale = v.scale;
  if (Number.isInteger(v.fontSize) && v.fontSize >= 12 && v.fontSize <= 20) out.fontSize = v.fontSize;
  if (['system', 'reduce', 'full'].includes(v.motion)) out.motion = v.motion;
  if (['24h', '12h'].includes(v.timeFormat)) out.timeFormat = v.timeFormat;
  if (['normal', 'high'].includes(v.contrast)) out.contrast = v.contrast;
  if (typeof v.underlineLinks === 'boolean') out.underlineLinks = v.underlineLinks;
  return out;
}

export const deviceOnly = () => !!read(LOCAL_KEY, {}).deviceOnly;
/** O que vale agora neste aparelho. */
export function current() {
  const local = read(LOCAL_KEY, {});
  if (local.deviceOnly) return clean(local.values);
  if (S.me) return clean(S.me.settings?.appearance);
  return clean(read(CACHE_KEY, {}));
}

// ------------------------------------------------------------------ aplicar
let timeFormat = DEFAULTS.timeFormat;
export const getTimeFormat = () => timeFormat;
export const uiZoom = () => Number(document.documentElement.style.getPropertyValue('--zoom')) || 1;

export function apply(v = current()) {
  const root = document.documentElement;
  root.dataset.theme = v.theme;
  root.dataset.density = v.density;
  root.dataset.motion = v.motion;
  // Acessibilidade: o CSS (app.css) reforça textos secundários e bordas e sublinha os links, só com tokens do tema.
  if (v.contrast === 'high') root.dataset.contrast = 'high'; else delete root.dataset.contrast;
  if (v.underlineLinks) root.dataset.links = 'underline'; else delete root.dataset.links;
  const z = v.scale / 100;
  // A escala usa o "zoom" do CSS (o navegador não deixa sites mudarem o zoom dele). O código de posicionamento
  // (menus, dicas, gestos) divide as coordenadas por --zoom, e as alturas em vh são compensadas no CSS.
  root.style.zoom = z === 1 ? '' : String(z);
  root.style.setProperty('--zoom', String(z));
  root.style.setProperty('--chat-fs', v.fontSize + 'px');
  // cor da barra do navegador/sistema: vem do token --theme-color do tema (css/tokens.css)
  const themeColor = getComputedStyle(root).getPropertyValue('--theme-color').trim();
  if (themeColor) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
  root.style.colorScheme = v.theme === 'light' ? 'light' : 'dark';
  const timeChanged = timeFormat !== v.timeFormat;
  timeFormat = v.timeFormat;
  setHour12(v.timeFormat === '12h');
  write(CACHE_KEY, v);
  emit('appearance', { timeChanged });
}

// ------------------------------------------------------------------ alterar
let pending = {};
let timer = null;
let inflight = 0; // gravações a caminho do servidor
/** Muda um ou mais valores. Na conta (todos os aparelhos) ou só neste aparelho, conforme a escolha. */
export function set(patch) {
  const local = read(LOCAL_KEY, {});
  if (local.deviceOnly) {
    write(LOCAL_KEY, { ...local, values: clean({ ...clean(local.values), ...patch }) });
    apply();
    return;
  }
  // Na conta: aplica na hora e envia ao servidor (agrupando mudanças rápidas, como arrastar a escala).
  const next = clean({ ...current(), ...patch });
  S.me = { ...S.me, settings: { ...S.me.settings, appearance: next } };
  apply(next);
  Object.assign(pending, patch);
  clearTimeout(timer);
  timer = setTimeout(flush, 350);
}
async function flush() {
  const body = pending;
  pending = {};
  if (!Object.keys(body).length) return;
  inflight++;
  try {
    const { user } = await PATCH('/api/me', { settings: { appearance: body } });
    S.me = { ...S.me, settings: user.settings };
  } catch (e) {
    console.warn('[aparência]', e.message);
    emit('appearance-error', e);
  } finally { inflight--; }
}

/** Usar ajustes só neste aparelho (true) ou os da conta (false). */
export function setDeviceOnly(on) {
  const local = read(LOCAL_KEY, {});
  // Ao separar, começa com o que estava valendo; ao voltar para a conta, os valores da conta passam a valer.
  write(LOCAL_KEY, on ? { deviceOnly: true, values: current() } : { deviceOnly: false, values: local.values });
  apply();
}

/** Volta tudo ao padrão (na conta ou só neste aparelho). */
export function reset() {
  if (deviceOnly()) { write(LOCAL_KEY, { deviceOnly: true, values: { ...DEFAULTS } }); apply(); return; }
  set({ ...DEFAULTS });
}

/** Chegou "me_update" (outro aparelho mudou as preferências): aplica, se este aparelho segue a conta. */
export function onAccountSettings() {
  // Enquanto este aparelho ainda está gravando, o eco de uma gravação anterior não pode desfazer o que a pessoa vê.
  if (deviceOnly() || inflight || Object.keys(pending).length) return;
  apply();
}

// Aplica já na abertura (antes do login), com o que ficou guardado da última vez.
apply(current());
