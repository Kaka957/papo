// Formatação das mensagens, montando nós de DOM (sem innerHTML).
// Suporta: **negrito**, *itálico*, __sublinhado__, ~~riscado~~, ||spoiler||, `código`, ```bloco```,
// > citação, links http(s), menções <@id> e emojis do Plus :papo_nome: (se a mensagem permitir).
import { h } from './dom.js';
import { S, nameOf } from './state.js';

const FLAG_PLUS_EMOJI = 1;

export function renderContent(content, { flags = 0, serverId = null, onMention } = {}) {
  const frag = document.createDocumentFragment();
  const plusNames = flags & FLAG_PLUS_EMOJI ? new Set(S.plusEmojis.map((e) => e.name)) : null;
  const ctx = { plusNames, serverId, onMention };
  // 1) blocos de código
  const parts = content.split(/```(?:([a-zA-Z0-9_+-]{1,20})\n)?([\s\S]*?)```/g);
  for (let i = 0; i < parts.length; i += 3) {
    const textPart = parts[i];
    if (textPart) renderBlocks(textPart, frag, ctx);
    if (i + 2 < parts.length) {
      const code = parts[i + 2].replace(/^\n|\n$/g, '');
      frag.append(h('pre', { class: 'codeblock' }, h('code', { text: code })));
    }
  }
  return frag;
}

function renderBlocks(text, frag, ctx) {
  // 2) citações ("> " no começo da linha)
  const lines = text.split('\n');
  let buf = [];
  let quote = [];
  const flushText = () => {
    if (!buf.length) return;
    const t = buf.join('\n');
    buf = [];
    renderInline(t, frag, ctx, 0);
  };
  const flushQuote = () => {
    if (!quote.length) return;
    const bq = h('blockquote');
    renderInline(quote.join('\n'), bq, ctx, 0);
    frag.append(bq);
    quote = [];
  };
  lines.forEach((line, idx) => {
    const m = /^>\s?(.*)$/.exec(line);
    if (m) { flushText(); quote.push(m[1]); }
    else {
      flushQuote();
      buf.push(line + (idx < lines.length - 1 ? '' : ''));
    }
  });
  flushText();
  flushQuote();
}

const RULES = [
  { re: /^\*\*([\s\S]+?)\*\*(?!\*)/, tag: 'strong' },
  { re: /^__([\s\S]+?)__(?!_)/, tag: 'u' },
  { re: /^~~([\s\S]+?)~~/, tag: 's' },
  { re: /^\|\|([\s\S]+?)\|\|/, tag: 'spoiler' },
  { re: /^\*(?=\S)([\s\S]*?\S)\*(?!\*)/, tag: 'em' },
  { re: /^_(?=\S)([\s\S]*?\S)_(?![\p{L}\p{N}_])/u, tag: 'em', needBoundary: true },
];
const SPECIAL = /[*_~|`<h:\n]/;

function renderInline(text, parent, ctx, depth) {
  let i = 0;
  let buf = '';
  const flush = () => { if (buf) { parent.append(document.createTextNode(buf)); buf = ''; } };
  while (i < text.length) {
    const rest = text.slice(i);
    const ch = text[i];
    if (!SPECIAL.test(ch)) {
      // pula até o próximo caractere especial
      const next = rest.search(SPECIAL);
      const n = next === -1 ? rest.length : next;
      buf += rest.slice(0, n);
      i += n;
      continue;
    }
    if (ch === '\n') { flush(); parent.append(h('br')); i++; continue; }
    let m;
    if (ch === '`' && (m = /^`([^`\n]+)`/.exec(rest))) {
      flush(); parent.append(h('code', { class: 'inline', text: m[1] })); i += m[0].length; continue;
    }
    if (ch === '<' && (m = /^<@(\d{1,15})>/.exec(rest))) {
      flush();
      const uid = Number(m[1]);
      const known = S.users.has(uid);
      const pill = h('span', {
        class: ['mention', uid === S.me?.id && 'me'],
        attrs: { role: 'button', tabindex: '0' },
        text: '@' + (known ? nameOf(uid, ctx.serverId) : 'usuário-desconhecido'),
      });
      if (known && ctx.onMention) pill.addEventListener('click', (e) => ctx.onMention(uid, e.currentTarget));
      parent.append(pill);
      i += m[0].length;
      continue;
    }
    if (ch === 'h' && (m = /^https?:\/\/[^\s<>"]+/.exec(rest)) && (i === 0 || /[\s(\[{>"'*_~|]/.test(text[i - 1]))) {
      let url = m[0];
      // não inclui pontuação final no link
      while (/[.,:;!?)\]}'"]$/.test(url)) {
        if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break;
        url = url.slice(0, -1);
      }
      let parsed = null;
      try { parsed = new URL(url); } catch { parsed = null; }
      if (parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
        flush();
        parent.append(h('a', { href: parsed.href, text: url, attrs: { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } }));
        i += url.length;
        continue;
      }
    }
    if (ch === ':' && ctx.plusNames && (m = /^:(papo_[a-z]+):/.exec(rest)) && ctx.plusNames.has(m[1])) {
      flush();
      parent.append(h('img', { class: 'emoji plus', src: `/emoji/plus/${m[1]}.svg`, alt: `:${m[1]}:`, attrs: { 'data-tip': `:${m[1]}:` }, draggable: false }));
      i += m[0].length;
      continue;
    }
    if (depth < 6) {
      let matched = false;
      for (const rule of RULES) {
        if (rule.needBoundary && i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1])) continue;
        if ((m = rule.re.exec(rest))) {
          flush();
          const node = rule.tag === 'spoiler'
            ? h('span', { class: 'spoiler', attrs: { role: 'button', tabindex: '0', 'aria-label': 'Spoiler (clique para revelar)' } })
            : h(rule.tag);
          if (rule.tag === 'spoiler') node.addEventListener('click', () => node.classList.add('revealed'));
          renderInline(m[1], node, ctx, depth + 1);
          parent.append(node);
          i += m[0].length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
    }
    buf += ch;
    i++;
  }
  flush();
}

/** Texto curto sem formatação (para respostas, notificações). */
export function plainText(content, serverId = null) {
  return String(content || '')
    .replace(/<@(\d{1,15})>/g, (_, id) => '@' + (S.users.has(Number(id)) ? nameOf(Number(id), serverId) : 'usuário'))
    .replace(/```[\s\S]*?```/g, '[código]')
    .replace(/[*_~|`]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Mensagem só com emojis (até 27) → emojis grandes. */
export function isEmojiOnly(content, flags) {
  const t = content.trim();
  if (!t || t.length > 200) return false;
  const stripped = flags & FLAG_PLUS_EMOJI ? t.replace(/:papo_[a-z]+:/g, '') : t;
  const noSpace = stripped.replace(/\s+/g, '');
  if (noSpace && !/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3)+$/u.test(noSpace)) return false;
  const count = [...new Intl.Segmenter('pt', { granularity: 'grapheme' }).segment(noSpace)].length + (t.match(/:papo_[a-z]+:/g) || []).length;
  return count > 0 && count <= 27;
}
