// Componentes de interface: modais, popouts, menus de contexto, avisos, dicas e lightbox.
import { h, icon, clear } from './dom.js';
import { S, avatarUrl, PRESENCE_LABEL } from './state.js';

// ------------------------------------------------------------------- pilha de camadas (Esc fecha a de cima)
const layers = [];
function pushLayer(close) { layers.push(close); }
function popLayer(close) { const i = layers.lastIndexOf(close); if (i >= 0) layers.splice(i, 1); }
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && layers.length) {
    e.preventDefault();
    e.stopPropagation();
    layers[layers.length - 1]();
  }
}, true);
export const hasLayer = () => layers.length > 0;

// ------------------------------------------------------------------- avisos
export function toast(message, type = 'info', ms = 4000) {
  let wrap = document.querySelector('.toasts');
  if (!wrap) { wrap = h('div', { class: 'toasts', attrs: { role: 'status', 'aria-live': 'polite' } }); document.body.append(wrap); }
  const t = h('div', { class: ['toast', type] }, message);
  wrap.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}
export const toastError = (e) => toast(e?.message || String(e), 'error');

// ------------------------------------------------------------------- modal
export function modal({ title, subtitle, body, actions = [], onClose, cls = '', dismissable = true }) {
  const backdrop = h('div', { class: 'modal-backdrop' });
  const err = h('div', { class: 'form-error', attrs: { role: 'alert' } });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popLayer(close);
    backdrop.classList.add('out');
    setTimeout(() => backdrop.remove(), 150);
    onClose?.();
  };
  const buttons = actions.map((a) => {
    const b = h('button', { class: ['btn', a.kind || 'secondary'], type: a.submit ? 'submit' : 'button', text: a.label });
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      if (!a.onClick) return close();
      err.textContent = '';
      b.disabled = true;
      try {
        const r = await a.onClick({ close, setError: (m) => { err.textContent = m; } });
        if (r !== false) close();
      } catch (ex) {
        err.textContent = ex?.message || String(ex);
      } finally {
        b.disabled = false;
      }
    });
    return b;
  });
  const form = h('form', { class: ['modal', cls], attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Janela' } },
    title && h('div', { class: 'modal-head' },
      h('h2', { text: title }),
      subtitle && h('p', { class: 'muted', text: subtitle }),
      dismissable && h('button', { class: 'modal-x icon-btn', type: 'button', attrs: { 'aria-label': 'Fechar' }, on: { click: close } }, icon('x', 20))),
    h('div', { class: 'modal-body' }, body, err),
    buttons.length && h('div', { class: 'modal-foot' }, buttons),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const primary = buttons.find((b) => b.classList.contains('primary') || b.classList.contains('danger'));
    primary?.click();
  });
  backdrop.append(form);
  if (dismissable) backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.body.append(backdrop);
  pushLayer(dismissable ? close : () => {});
  setTimeout(() => form.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=file]), textarea, select')?.focus(), 30);
  return { close, el: form, setError: (m) => { err.textContent = m; } };
}

export function confirmDialog({ title, message, confirmLabel = 'Confirmar', danger = false, extra = null }) {
  return new Promise((resolve) => {
    let ok = false;
    modal({
      title,
      body: [h('p', { class: 'dialog-text', text: message }), extra],
      actions: [
        { label: 'Cancelar', kind: 'link' },
        { label: confirmLabel, kind: danger ? 'danger' : 'primary', onClick: () => { ok = true; } },
      ],
      onClose: () => resolve(ok),
    });
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', maxLength = 100, confirmLabel = 'Salvar', type = 'text', help = '' }) {
  return new Promise((resolve) => {
    let result = null;
    const input = h('input', { class: 'input', type, value, placeholder, maxLength, attrs: { 'aria-label': label } });
    modal({
      title,
      body: [h('label', { class: 'field' }, h('span', { class: 'label', text: label }), input), help && h('p', { class: 'help', text: help })],
      actions: [
        { label: 'Cancelar', kind: 'link' },
        { label: confirmLabel, kind: 'primary', submit: true, onClick: () => { result = input.value; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

// ------------------------------------------------------------------- popout (cartões, menus ancorados)
let openPopout = null;
export function closePopout() { openPopout?.(); }

export function popout(anchor, content, { placement = 'right', cls = '', offset = 8 } = {}) {
  closePopout();
  const box = h('div', { class: ['popout', cls], attrs: { role: 'dialog' } }, content);
  document.body.append(box);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
  const bw = box.offsetWidth;
  const bh = box.offsetHeight;
  let x;
  let y;
  if (placement === 'right') { x = r.right + offset; y = r.top; }
  else if (placement === 'left') { x = r.left - bw - offset; y = r.top; }
  else if (placement === 'top') { x = r.left; y = r.top - bh - offset; }
  else { x = r.left; y = r.bottom + offset; }
  x = Math.max(8, Math.min(x, innerWidth - bw - 8));
  y = Math.max(8, Math.min(y, innerHeight - bh - 8));
  box.style.setProperty('left', x + 'px');
  box.style.setProperty('top', y + 'px');
  const onDown = (e) => { if (!box.contains(e.target) && !(anchor instanceof Element && anchor.contains(e.target))) close(); };
  const close = () => {
    if (openPopout !== close) return;
    openPopout = null;
    popLayer(close);
    document.removeEventListener('mousedown', onDown, true);
    box.remove();
  };
  setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
  openPopout = close;
  pushLayer(close);
  return { close, el: box };
}

// ------------------------------------------------------------------- menu de contexto
export function contextMenu(x, y, items) {
  const list = h('div', { class: 'menu', attrs: { role: 'menu' } });
  let p;
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') { list.append(h('div', { class: 'menu-sep' })); continue; }
    list.append(h('button', {
      class: ['menu-item', it.danger && 'danger'],
      type: 'button',
      disabled: !!it.disabled,
      attrs: { role: 'menuitem' },
      on: { click: () => { p.close(); it.onClick?.(); } },
    }, h('span', { text: it.label }), it.icon && icon(it.icon, 16)));
  }
  p = popout({ x, y }, list, { placement: 'bottom', cls: 'menu-pop', offset: 2 });
  list.querySelector('button')?.focus();
  return p;
}

// ------------------------------------------------------------------- dicas (tooltips) para [data-tip]
let tip;
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip?.remove(); tip = null; return; }
  if (tip && tip.dataset.for === t.dataset.tip) return;
  tip?.remove();
  tip = h('div', { class: 'tooltip', dataset: { for: t.dataset.tip }, text: t.dataset.tip });
  document.body.append(tip);
  const r = t.getBoundingClientRect();
  const side = t.closest('.rail') ? 'right' : 'top';
  let x;
  let y;
  if (side === 'right') { x = r.right + 12; y = r.top + r.height / 2 - tip.offsetHeight / 2; tip.classList.add('right'); }
  else { x = r.left + r.width / 2 - tip.offsetWidth / 2; y = r.top - tip.offsetHeight - 8; }
  if (y < 4) { y = r.bottom + 8; }
  tip.style.setProperty('left', Math.max(4, Math.min(x, innerWidth - tip.offsetWidth - 4)) + 'px');
  tip.style.setProperty('top', y + 'px');
});
document.addEventListener('mousedown', () => { tip?.remove(); tip = null; });

// ------------------------------------------------------------------- lightbox de imagem
export function lightbox(src, name) {
  const back = h('div', { class: 'lightbox' });
  const close = () => { popLayer(close); back.remove(); };
  back.append(
    h('img', { src, alt: name || 'Imagem' }),
    h('div', { class: 'lightbox-bar' },
      h('a', { href: src + '?download=1', class: 'link', text: 'Baixar original', attrs: { download: name || '' } })),
  );
  back.addEventListener('click', (e) => { if (e.target.tagName !== 'A') close(); });
  document.body.append(back);
  pushLayer(close);
}

// ------------------------------------------------------------------- avatar com bolinha de presença
export function avatarEl(user, size = 40, { presence = false, cls = '' } = {}) {
  const wrap = h('div', { class: ['avatar', cls], style: { width: size + 'px', height: size + 'px' } },
    h('img', { src: avatarUrl(user), alt: '', draggable: false, loading: 'lazy' }));
  if (presence) {
    const p = user?.id === S.me?.id ? (S.me.presenceSetting === 'invisible' ? 'offline' : S.me.presenceSetting) : (user?.presence || 'offline');
    wrap.append(h('span', { class: ['presence', p], attrs: { 'aria-label': PRESENCE_LABEL[p] || p } }));
  }
  return wrap;
}

/** Selo do Papo Plus. */
export function plusBadge(small = false) {
  return h('span', { class: ['plus-badge', small && 'small'], attrs: { 'data-tip': 'Papo Plus', 'aria-label': 'Papo Plus' } }, icon('star', small ? 12 : 14));
}

export function emptyState(title, text, art = 'compass') {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-art' }, icon(art, 48)), h('h3', { text: title }), h('p', { class: 'muted', text }));
}

export { clear };
