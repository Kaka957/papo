// Criação de elementos SEM innerHTML: todo texto do usuário entra via textContent/nós de texto.
import { ICONS } from './icons.js';

/**
 * h('div', { class: 'x', on: { click: fn }, attrs: { title: 't' }, dataset: { id: 1 }, style: { color: '#fff' } }, 'texto', filho)
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, val] of Object.entries(props)) {
      if (val == null || val === false) continue;
      if (k === 'class') el.className = Array.isArray(val) ? val.filter(Boolean).join(' ') : val;
      else if (k === 'text') el.textContent = val;
      else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled' || k === 'multiple') el[k] = val;
      else if (k === 'on') for (const [ev, fn] of Object.entries(val)) el.addEventListener(ev, fn);
      else if (k === 'dataset') for (const [dk, dv] of Object.entries(val)) el.dataset[dk] = dv;
      else if (k === 'style') for (const [sk, sv] of Object.entries(val)) { if (sv != null) el.style.setProperty(sk, sv); }
      else if (k === 'attrs') for (const [ak, av] of Object.entries(val)) { if (av != null && av !== false) el.setAttribute(ak, av === true ? '' : av); }
      else if (k in el && typeof val !== 'string') el[k] = val;
      else el.setAttribute(k, val === true ? '' : val);
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function icon(name, size = 20, cls = '') {
  const def = ICONS[name] || ICONS.dot;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon ' + cls);
  const path = document.createElementNS(SVGNS, 'path');
  path.setAttribute('d', def.d);
  if (def.fill) {
    path.setAttribute('fill', 'currentColor');
  } else {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', def.w || 2);
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
  }
  svg.append(path);
  return svg;
}

/** Botão só com ícone (com dica e rótulo acessível). */
export function iconBtn(name, label, onClick, { cls = '', size = 20, active = false, danger = false } = {}) {
  return h('button', {
    class: ['icon-btn', cls, active && 'active', danger && 'danger'],
    type: 'button',
    attrs: { 'aria-label': label, 'data-tip': label },
    on: { click: onClick },
  }, icon(name, size));
}

const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const timeFmt12 = new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', minute: '2-digit', hour12: true });
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const longDateFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const fullFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeStyle: 'short' });
const fullFmt12 = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeStyle: 'short', hour12: true });

// Formato da hora escolhido em Configurações > Aparência (24 h ou 12 h).
let hour12 = false;
export function setHour12(on) { hour12 = !!on; }
export function fmtTime(ts) { return (hour12 ? timeFmt12 : timeFmt).format(ts); }
export function fmtLongDate(ts) { return longDateFmt.format(ts); }
export function fmtFull(ts) { return (hour12 ? fullFmt12 : fullFmt).format(ts); }
export function fmtStamp(ts) {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return `Hoje às ${fmtTime(ts)}`;
  if (d.toDateString() === y.toDateString()) return `Ontem às ${fmtTime(ts)}`;
  return `${dateFmt.format(ts)} ${fmtTime(ts)}`;
}
export function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }

export function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB`;
}

export function initials(name) {
  const words = String(name || '?').trim().split(/\s+/).slice(0, 3);
  return words.map((w) => [...w][0] || '').join('').toUpperCase() || '?';
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function el(sel, root = document) { return root.querySelector(sel); }
