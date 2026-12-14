// Troca rápida (Ctrl+K): encontre qualquer servidor, canal, conversa ou amigo digitando parte do nome.
// Prefixos: "#" só canais de texto, "!" só canais de voz, "@" só pessoas, "*" só servidores.
import { h, icon, clear, initials } from './dom.js';
import { S, isUnread, mentionCount } from './state.js';
import { fileUrl } from './api.js';
import { modal, avatarEl, hasLayer } from './ui.js';
import { go } from './nav.js';
import { F } from './friends.js';
import { closeNavIfPhone } from './shell.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
let isOpen = false;

function serverBadge(s) {
  return h('span', { class: 'si-server' }, s.icon ? h('img', { src: fileUrl(s.icon), alt: '' }) : initials(s.name));
}

/** Todos os destinos possíveis, com o que é preciso para buscar, desenhar e abrir cada um. */
function collect() {
  const out = [];
  const dmWith = new Set();
  for (const d of S.dms.values()) {
    const u = d.recipient ? S.users.get(d.recipient.id) || d.recipient : null;
    if (!u) continue;
    dmWith.add(u.id);
    out.push({
      kind: 'person', key: 'dm' + d.id, name: u.displayName, extra: u.username, sub: '@' + u.username,
      unread: isUnread(d.id), mentions: mentionCount(d.id), recent: d.lastMessageId || 0,
      art: () => avatarEl(u, 24, { presence: true }), open: () => go(null, d.id),
    });
  }
  for (const u of F.friends.values()) {
    if (dmWith.has(u.id)) continue;
    out.push({
      kind: 'person', key: 'fr' + u.id, name: u.displayName, extra: u.username, sub: 'Amigo · @' + u.username, recent: 0,
      art: () => avatarEl(u, 24, { presence: true }),
      open: () => import('./profile.js').then((p) => p.openDmWith(u.id)),
    });
  }
  for (const s of S.servers.values()) {
    let unread = false;
    let mentions = 0;
    for (const c of s.channels) {
      if (c.type !== 'text') continue;
      if (isUnread(c.id)) unread = true;
      mentions += mentionCount(c.id);
      out.push({
        kind: 'text', key: 'c' + c.id, name: c.name, sub: s.name, unread: isUnread(c.id), mentions: mentionCount(c.id),
        recent: S.lastMessageIds.get(c.id) || 0, art: () => icon('hash', 20), open: () => go(s.id, c.id),
      });
    }
    for (const c of s.channels) {
      if (c.type !== 'voice') continue;
      const n = S.voice.get(c.id)?.size || 0;
      out.push({
        kind: 'voice', key: 'v' + c.id, name: c.name, sub: (n ? `${n} conectado(s) · ` : '') + s.name, recent: 0,
        art: () => icon('speaker', 20),
        open: () => { go(s.id, null); import('./voice.js').then((v) => v.joinChannel(c.id)); },
      });
    }
    out.push({ kind: 'server', key: 's' + s.id, name: s.name, sub: 'Servidor', unread, mentions, recent: 0, art: () => serverBadge(s), open: () => go(s.id, null) });
  }
  return out;
}

const PREFIX = { '#': 'text', '!': 'voice', '@': 'person', '*': 'server' };
const GROUP = { person: 'Conversas e amigos', text: 'Canais de texto', voice: 'Canais de voz', server: 'Servidores' };

function search(all, raw) {
  let q = raw.trim();
  let only = null;
  if (PREFIX[q[0]]) { only = PREFIX[q[0]]; q = q.slice(1).trim(); }
  q = norm(q);
  const pool = only ? all.filter((x) => x.kind === only) : all;
  if (!q) {
    // Sem texto: o que tem novidade primeiro, depois as conversas mais recentes.
    return [...pool].filter((x) => x.kind !== 'voice' || only)
      .sort((a, b) => (b.mentions || 0) - (a.mentions || 0) || (b.unread ? 1 : 0) - (a.unread ? 1 : 0) || b.recent - a.recent)
      .slice(0, 12);
  }
  const scored = [];
  for (const x of pool) {
    const n = norm(x.name);
    const e = norm(x.extra);
    let score = -1;
    if (n === q || e === q) score = 100;
    else if (n.startsWith(q) || e.startsWith(q)) score = 80;
    else if (n.split(/[\s\-_.]+/).some((w) => w.startsWith(q))) score = 60;
    else if (n.includes(q) || e.includes(q)) score = 40;
    if (score < 0) continue;
    scored.push({ x, score: score + (x.unread ? 5 : 0) + (x.mentions ? 5 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score || a.x.name.localeCompare(b.x.name, 'pt-BR')).slice(0, 20).map((s) => s.x);
}

export function openSwitcher() {
  if (isOpen || !S.me) return;
  isOpen = true;
  const all = collect();
  const input = h('input', {
    class: 'input switcher-input', placeholder: 'Para onde você quer ir?', maxLength: 100,
    attrs: { 'aria-label': 'Buscar servidores, canais e conversas', autocomplete: 'off', spellcheck: 'false', 'data-testid': 'switcher-input', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'switcher-list' },
  });
  const list = h('div', { class: 'switcher-list', attrs: { role: 'listbox', id: 'switcher-list' } });
  let results = [];
  let active = 0;
  let m;

  const choose = (i) => {
    const r = results[i];
    if (!r) return;
    m.close();
    closeNavIfPhone();
    r.open();
  };
  const paint = () => {
    clear(list);
    if (!results.length) {
      list.append(h('div', { class: 'switcher-empty' }, 'Nada encontrado. Tente outro nome ou use ', h('span', { class: 'kbd', text: '#' }), ' ', h('span', { class: 'kbd', text: '@' }), ' ', h('span', { class: 'kbd', text: '*' }), '.'));
      return;
    }
    let last = null;
    results.forEach((r, i) => {
      if (r.kind !== last) { list.append(h('div', { class: 'switcher-group', text: GROUP[r.kind] })); last = r.kind; }
      list.append(h('button', {
        class: ['switcher-item', i === active && 'active'], type: 'button', attrs: { role: 'option', 'aria-selected': String(i === active), id: 'sw-' + i },
        on: { click: () => choose(i), mousemove: () => { if (active !== i) { active = i; paint(); } } },
      }, r.art(), h('span', { class: 'si-name', text: r.name }),
      r.mentions ? h('span', { class: 'badge inline', text: String(r.mentions) }) : null,
      h('span', { class: 'si-sub', text: r.sub })));
    });
    input.setAttribute('aria-activedescendant', 'sw-' + active);
    list.querySelector('.switcher-item.active')?.scrollIntoView({ block: 'nearest' });
  };
  const update = () => { results = search(all, input.value); active = 0; paint(); };
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = results.length ? (active + 1) % results.length : 0; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = results.length ? (active - 1 + results.length) % results.length : 0; paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
  });

  const k = (t) => h('span', { class: 'kbd', text: t });
  m = modal({
    cls: 'switcher', backdropCls: 'switcher-backdrop',
    body: [input, list, h('div', { class: 'switcher-hint' },
      h('span', {}, k('↑'), k('↓'), ' navegar'), h('span', {}, k('Enter'), ' abrir'), h('span', {}, k('Esc'), ' fechar'),
      h('span', {}, k('#'), ' canais'), h('span', {}, k('@'), ' pessoas'), h('span', {}, k('*'), ' servidores'))],
    onClose: () => { isOpen = false; },
  });
  // Foco imediato: quem aperta Ctrl+K e já sai digitando não perde as primeiras letras.
  input.focus();
  update();
}

/** Ctrl+K (ou Cmd+K no Mac) em qualquer lugar do app. */
export function bindSwitcherShortcut() {
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
    e.preventDefault();
    if (isOpen || hasLayer() || document.querySelector('.settings-overlay')) return;
    openSwitcher();
  });
}
