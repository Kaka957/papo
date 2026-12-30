// Emojis Unicode (com nomes em português para busca e atalhos :nome:) e o seletor de emojis.
import { h, icon } from './dom.js';
import { S } from './state.js';
import { popout, toast } from './ui.js';

const RAW = {
  'Rostos': [
    ['😀', 'sorriso'], ['😃', 'sorrisao'], ['😄', 'feliz'], ['😁', 'radiante'], ['😆', 'gargalhada'], ['😅', 'suor_sorriso'],
    ['🤣', 'rolando_de_rir'], ['😂', 'chorando_de_rir'], ['🙂', 'sorrisinho'], ['🙃', 'de_cabeca_para_baixo'], ['😉', 'piscadinha'],
    ['😊', 'corado'], ['😇', 'anjo'], ['🥰', 'apaixonado'], ['😍', 'olhos_de_coracao'], ['🤩', 'deslumbrado'], ['😘', 'beijo'],
    ['😋', 'delicia'], ['😛', 'lingua'], ['😜', 'lingua_piscando'], ['🤪', 'maluco'], ['🤑', 'dinheiro'], ['🤗', 'abraco'],
    ['🤭', 'mao_na_boca'], ['🤫', 'silencio'], ['🤔', 'pensando'], ['🤐', 'boca_fechada'], ['🤨', 'sobrancelha'], ['😐', 'neutro'],
    ['😑', 'sem_expressao'], ['😶', 'sem_boca'], ['😏', 'sorriso_de_lado'], ['😒', 'entediado'], ['🙄', 'revirando_olhos'],
    ['😬', 'careta'], ['😌', 'aliviado'], ['😔', 'pensativo'], ['😪', 'sonolento'], ['😴', 'dormindo'], ['😷', 'mascara'],
    ['🤒', 'doente'], ['🤢', 'enjoado'], ['🤮', 'vomitando'], ['🥵', 'calor'], ['🥶', 'frio'], ['🥴', 'tonto'], ['😵', 'zonzo'],
    ['🤯', 'mente_explodindo'], ['🤠', 'cowboy'], ['🥳', 'festa'], ['😎', 'oculos_escuros'], ['🤓', 'nerd'], ['🧐', 'monoculo'],
    ['😕', 'confuso'], ['😟', 'preocupado'], ['🙁', 'tristinho'], ['😮', 'boca_aberta'], ['😲', 'espantado'], ['😳', 'envergonhado'],
    ['🥺', 'olhinhos'], ['😢', 'chorando'], ['😭', 'chorando_muito'], ['😱', 'gritando'], ['😖', 'frustrado'], ['😞', 'decepcionado'],
    ['😓', 'suando'], ['😩', 'exausto'], ['😤', 'bufando'], ['😡', 'furioso'], ['😠', 'bravo'], ['🤬', 'xingando'], ['😈', 'diabinho'],
    ['💀', 'caveira'], ['💩', 'coco'], ['🤡', 'palhaco'], ['👻', 'fantasma'], ['👽', 'alien'], ['🤖', 'robo'],
  ],
  'Gestos': [
    ['👍', 'joinha'], ['👎', 'negativo'], ['👌', 'ok'], ['✌️', 'paz'], ['🤞', 'dedos_cruzados'], ['🤟', 'te_amo'], ['🤘', 'rock'],
    ['🤙', 'me_liga'], ['👈', 'esquerda'], ['👉', 'direita'], ['👆', 'cima'], ['👇', 'baixo'], ['☝️', 'indicador'], ['✋', 'mao'],
    ['👋', 'tchau'], ['👏', 'palmas'], ['🙌', 'maos_para_cima'], ['🙏', 'por_favor'], ['🤝', 'aperto_de_mao'], ['💪', 'forca'],
    ['👀', 'olhos'], ['🧠', 'cerebro'], ['🫡', 'continencia'], ['🤷', 'sei_la'], ['🤦', 'facepalm'], ['🙋', 'mao_levantada'],
  ],
  'Corações': [
    ['❤️', 'coracao'], ['🧡', 'coracao_laranja'], ['💛', 'coracao_amarelo'], ['💚', 'coracao_verde'], ['💙', 'coracao_azul'],
    ['💜', 'coracao_roxo'], ['🖤', 'coracao_preto'], ['🤍', 'coracao_branco'], ['💔', 'coracao_partido'], ['💕', 'dois_coracoes'],
    ['💖', 'coracao_brilhante'], ['💯', 'cem'], ['✨', 'brilhos'], ['🔥', 'fogo'], ['⭐', 'estrela'], ['🌟', 'estrela_brilhante'],
    ['⚡', 'raio'], ['💥', 'explosao'], ['💤', 'zzz'], ['💬', 'balao'], ['💭', 'pensamento'],
  ],
  'Natureza': [
    ['🐶', 'cachorro'], ['🐱', 'gato'], ['🐭', 'rato'], ['🐰', 'coelho'], ['🦊', 'raposa'], ['🐻', 'urso'], ['🐼', 'panda'],
    ['🐨', 'coala'], ['🐯', 'tigre'], ['🦁', 'leao'], ['🐮', 'vaca'], ['🐷', 'porco'], ['🐸', 'sapo'], ['🐵', 'macaco'],
    ['🐔', 'galinha'], ['🐧', 'pinguim'], ['🦜', 'papagaio'], ['🦋', 'borboleta'], ['🐢', 'tartaruga'], ['🐙', 'polvo'],
    ['🐬', 'golfinho'], ['🌵', 'cacto'], ['🌴', 'palmeira'], ['🌻', 'girassol'], ['🌹', 'rosa'], ['🍀', 'trevo'], ['🌈', 'arco_iris'],
    ['☀️', 'sol'], ['🌙', 'lua'], ['☁️', 'nuvem'], ['🌧️', 'chuva'], ['❄️', 'neve'], ['🌊', 'onda'],
  ],
  'Comida': [
    ['🍎', 'maca'], ['🍌', 'banana'], ['🍉', 'melancia'], ['🍇', 'uva'], ['🍓', 'morango'], ['🥭', 'manga'], ['🍍', 'abacaxi'],
    ['🥥', 'coco_fruta'], ['🥑', 'abacate'], ['🌽', 'milho'], ['🍞', 'pao'], ['🧀', 'queijo'], ['🍖', 'carne'], ['🍗', 'frango'],
    ['🍔', 'hamburguer'], ['🍟', 'batata_frita'], ['🍕', 'pizza'], ['🌭', 'cachorro_quente'], ['🌮', 'taco'], ['🍝', 'macarrao'],
    ['🍣', 'sushi'], ['🍿', 'pipoca'], ['🍩', 'rosquinha'], ['🍪', 'biscoito'], ['🎂', 'bolo'], ['🍫', 'chocolate'], ['🍬', 'bala'],
    ['☕', 'cafe'], ['🍵', 'cha'], ['🧃', 'suco'], ['🍺', 'cerveja'], ['🍷', 'vinho'], ['🥤', 'refrigerante'],
  ],
  'Atividades': [
    ['⚽', 'futebol'], ['🏀', 'basquete'], ['🏐', 'volei'], ['🎾', 'tenis'], ['🏆', 'trofeu'], ['🥇', 'medalha_ouro'], ['🎮', 'videogame'],
    ['🕹️', 'joystick'], ['🎲', 'dado'], ['♟️', 'xadrez'], ['🎯', 'alvo'], ['🎸', 'guitarra'], ['🎹', 'teclado_musical'], ['🎤', 'microfone'],
    ['🎧', 'fones'], ['🎬', 'cinema'], ['🎨', 'arte'], ['🎉', 'confete'], ['🎊', 'comemoracao'], ['🎁', 'presente'], ['🎈', 'balao_festa'],
  ],
  'Objetos': [
    ['💻', 'computador'], ['⌨️', 'teclado'], ['🖱️', 'mouse'], ['📱', 'celular'], ['📷', 'camera'], ['📺', 'tv'], ['💡', 'ideia'],
    ['📚', 'livros'], ['✏️', 'lapis'], ['📌', 'tachinha'], ['📎', 'clipe'], ['🔒', 'cadeado'], ['🔑', 'chave'], ['🔨', 'martelo'],
    ['🛠️', 'ferramentas'], ['⏰', 'despertador'], ['⌛', 'ampulheta'], ['💰', 'saco_de_dinheiro'], ['💎', 'diamante'], ['🚀', 'foguete'],
    ['✈️', 'aviao'], ['🚗', 'carro'], ['🏠', 'casa'], ['🗺️', 'mapa'], ['🇧🇷', 'brasil'],
  ],
  'Símbolos': [
    ['✅', 'certo'], ['❌', 'errado'], ['❓', 'pergunta'], ['❗', 'exclamacao'], ['⚠️', 'aviso'], ['🚫', 'proibido'], ['♻️', 'reciclar'],
    ['➕', 'mais'], ['➖', 'menos'], ['🆗', 'botao_ok'], ['🆕', 'novo'], ['🔴', 'bola_vermelha'], ['🟢', 'bola_verde'], ['🔵', 'bola_azul'],
    ['🟣', 'bola_roxa'], ['⬆️', 'seta_cima'], ['⬇️', 'seta_baixo'], ['🔁', 'repetir'], ['🎵', 'nota_musical'], ['1️⃣', 'um'], ['2️⃣', 'dois'],
  ],
};

export const EMOJI_CATEGORIES = Object.entries(RAW).map(([name, list]) => ({ name, list: list.map(([e, n]) => ({ e, n })) }));
export const EMOJI_BY_NAME = new Map(EMOJI_CATEGORIES.flatMap((c) => c.list.map((x) => [x.n, x.e])));
const CATEGORY_ICONS = { 'Rostos': 'smile', 'Gestos': 'hand', 'Corações': 'heart', 'Natureza': 'leaf', 'Comida': 'apple', 'Atividades': 'ball', 'Objetos': 'bulb', 'Símbolos': 'shapes' };

/** Troca atalhos ":nome:" por emojis Unicode (os do Plus ficam como texto e o servidor decide). */
export function replaceShortcodes(text) {
  return text.replace(/:([a-z0-9_]{2,32}):/g, (m, n) => EMOJI_BY_NAME.get(n) || m);
}

const RECENT_KEY = 'papo.emoji.recent';
function recent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').slice(0, 16); } catch { return []; } }
function pushRecent(v) {
  const r = recent().filter((x) => x !== v);
  r.unshift(v);
  localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, 16)));
}

export { pushRecent as rememberEmoji };

const QUICK_DEFAULT = ['👍', '❤️', '😂'];
/** Três reações rápidas para a barra da mensagem: as mais recentes da pessoa (completadas com as padrão). */
export function quickReactions() {
  const plus = !!S.me?.plus;
  const out = recent().filter((v) => plus || !v.startsWith('px:'));
  for (const d of QUICK_DEFAULT) if (out.length < 3 && !out.includes(d)) out.push(d);
  return out.slice(0, 3);
}

/** Elemento visual de um emoji (Unicode ou "px:nome"). */
export function emojiNode(value, cls = 'emoji') {
  if (value.startsWith('px:')) {
    const name = value.slice(3);
    return h('img', { class: cls + ' plus', src: `/emoji/plus/${name}.svg`, alt: `:${name}:`, draggable: false });
  }
  return h('span', { class: cls + ' uni', text: value });
}

/**
 * Abre o seletor. onPick(valor): valor é emoji Unicode ou "px:nome".
 */
export function openEmojiPicker(anchor, onPick, { placement = 'top' } = {}) {
  const plus = !!S.me?.plus;
  const search = h('input', { class: 'input small', type: 'search', placeholder: 'Buscar emoji', attrs: { 'aria-label': 'Buscar emoji' } });
  const grid = h('div', { class: 'emoji-grid' });
  const tabs = h('div', { class: 'emoji-tabs' });
  let p;
  const pick = (val) => {
    if (val.startsWith('px:') && !plus) { toast('Emojis extras são um benefício do Papo Plus.', 'info'); return; }
    pushRecent(val);
    onPick(val);
    p.close();
  };
  const section = (title, items, id) => {
    const sec = h('div', { class: 'emoji-section', dataset: { cat: id } }, h('div', { class: 'emoji-section-title' }, title));
    const cells = h('div', { class: 'emoji-cells' });
    for (const it of items) {
      const locked = it.v.startsWith('px:') && !plus;
      cells.append(h('button', {
        class: ['emoji-cell', locked && 'locked'], type: 'button',
        attrs: { 'data-tip': ':' + it.n + ':' + (locked ? ' (Papo Plus)' : ''), 'aria-label': it.n },
        on: { click: () => pick(it.v) },
      }, emojiNode(it.v)));
    }
    sec.append(cells);
    return sec;
  };
  const plusItems = S.plusEmojis.map((x) => ({ v: 'px:' + x.name, n: x.name }));
  const render = () => {
    grid.textContent = '';
    const q = search.value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_');
    if (q) {
      const res = [];
      for (const c of EMOJI_CATEGORIES) for (const x of c.list) if (x.n.includes(q)) res.push({ v: x.e, n: x.n });
      for (const x of plusItems) if (x.n.includes(q)) res.push(x);
      grid.append(res.length ? section('Resultados', res.slice(0, 120), 'res') : h('p', { class: 'muted pad', text: 'Nenhum emoji encontrado.' }));
      return;
    }
    const rec = recent().map((v) => ({ v, n: v.startsWith('px:') ? v.slice(3) : ([...EMOJI_BY_NAME].find(([, e]) => e === v)?.[0] || 'emoji') }));
    if (rec.length) grid.append(section('Usados recentemente', rec, 'rec'));
    grid.append(section('Papo Plus', plusItems, 'plus'));
    for (const c of EMOJI_CATEGORIES) grid.append(section(c.name, c.list.map((x) => ({ v: x.e, n: x.n })), c.name));
  };
  // Abas com ícones da interface (não emojis); categoria nova sem ícone cai no primeiro emoji dela.
  const tabDefs = [['plus', 'star'], ...EMOJI_CATEGORIES.map((c) => [c.name, CATEGORY_ICONS[c.name] || null, c.list[0].e])];
  for (const [id, ic, e] of tabDefs) {
    tabs.append(h('button', {
      class: 'emoji-tab', type: 'button', attrs: { 'data-tip': id === 'plus' ? 'Papo Plus' : id, 'aria-label': id },
      on: { click: () => { search.value = ''; render(); grid.querySelector(`[data-cat="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' }); } },
    }, ic ? icon(ic, 18) : e));
  }
  search.addEventListener('input', render);
  render();
  p = popout(anchor, h('div', { class: 'emoji-picker' }, h('div', { class: 'emoji-top' }, search), tabs, grid), { placement, cls: 'emoji-pop' });
  setTimeout(() => search.focus(), 20);
  return p;
}
