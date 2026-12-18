// Componentes de interface: modais, popouts, menus de contexto, avisos, dicas e lightbox.
import { h, icon, clear } from './dom.js';
import { S, avatarUrl, PRESENCE_LABEL } from './state.js';
import { frameEl } from './frames.js';

/** Escala da interface escolhida em Aparência (1 = 100%). Definida por appearance.js em --zoom. */
export const zoom = () => Number(document.documentElement.style.getPropertyValue('--zoom')) || 1;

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
const TOAST_ICONS = { info: 'info', success: 'check', error: 'alert' };
export function toast(message, type = 'info', ms = 4000) {
  let wrap = document.querySelector('.toasts');
  if (!wrap) { wrap = h('div', { class: 'toasts', attrs: { role: 'status', 'aria-live': 'polite' } }); document.body.append(wrap); }
  const t = h('div', { class: ['toast', type] }, h('span', { class: 'toast-icon' }, icon(TOAST_ICONS[type] || 'info', 16)), h('span', {}, message));
  wrap.append(t);
  // No máximo 4 avisos ao mesmo tempo: os mais antigos saem primeiro.
  while (wrap.children.length > 4) wrap.firstChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}
export const toastError = (e) => toast(e?.message || String(e), 'error');

// ------------------------------------------------------------------- modal
export function modal({ title, subtitle, body, actions = [], onClose, cls = '', backdropCls = '', dismissable = true }) {
  const backdrop = h('div', { class: ['modal-backdrop', backdropCls] });
  const err = h('div', { class: 'form-error', attrs: { role: 'alert' } });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    popLayer(close);
    backdrop.classList.add('out');
    setTimeout(() => backdrop.remove(), 170);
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
    buttons.length ? h('div', { class: 'modal-foot' }, buttons) : null, // (sem botões não desenha nada; antes aparecia um "0")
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

export function popout(anchor, content, { placement = 'right', cls = '', offset = 8, animateOut = false } = {}) {
  closePopout();
  const box = h('div', { class: ['popout', cls], attrs: { role: 'dialog' } }, content);
  document.body.append(box);
  // Com a escala da interface (zoom do CSS), as coordenadas da tela precisam ser divididas pelo zoom
  // para virarem posições da página. Sem escala, z = 1 e nada muda.
  const z = zoom();
  const s = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const r = { left: s.left / z, right: s.right / z, top: s.top / z, bottom: s.bottom / z };
  const vw = innerWidth / z;
  const vh = innerHeight / z;
  const bw = box.offsetWidth;
  const bh = box.offsetHeight;
  let x;
  let y;
  if (placement === 'right') { x = r.right + offset; y = r.top; }
  else if (placement === 'left') { x = r.left - bw - offset; y = r.top; }
  else if (placement === 'top') { x = r.left; y = r.top - bh - offset; }
  else { x = r.left; y = r.bottom + offset; }
  x = Math.max(8, Math.min(x, vw - bw - 8));
  y = Math.max(8, Math.min(y, vh - bh - 8));
  box.style.setProperty('left', x + 'px');
  box.style.setProperty('top', y + 'px');
  // A animação de abertura "cresce" a partir do lado da âncora.
  box.style.setProperty('--origin', `${y + bh / 2 < r.top ? 'bottom' : 'top'} ${x + bw / 2 < r.left ? 'right' : 'left'}`);
  // Menus: setas, Home e End percorrem os itens.
  box.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = [...box.querySelectorAll('button.menu-item:not(:disabled)')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    let j;
    if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    else if (e.key === 'ArrowDown') j = i < 0 ? 0 : (i + 1) % items.length;
    else j = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length;
    items[j].focus();
  });
  const onDown = (e) => { if (!box.contains(e.target) && !(anchor instanceof Element && anchor.contains(e.target))) close(); };
  const close = () => {
    if (openPopout !== close) return;
    openPopout = null;
    popLayer(close);
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('touchstart', onDown, true);
    // Saída animada (opcional): encolhe e some, depois sai da página. Sem animação (movimento reduzido), sai na hora.
    if (!animateOut || getComputedStyle(box).animationName === 'none') { box.remove(); return; }
    box.classList.add('leaving');
    box.setAttribute('aria-hidden', 'true');
    const done = () => box.remove();
    box.addEventListener('animationend', done, { once: true });
    setTimeout(done, 400);
  };
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); document.addEventListener('touchstart', onDown, true); }, 0);
  openPopout = close;
  pushLayer(close);
  return { close, el: box };
}

// ------------------------------------------------------------------- menu de contexto
/**
 * Itens: { label, onClick, danger, disabled, icon, checked } | { header: 'Título' } | 'sep'.
 * "checked" (true/false) mostra a coluna de marcação ✓ (para listas de escolha e opções liga/desliga).
 */
export function contextMenu(x, y, items, { cls = '' } = {}) {
  const list = h('div', { class: 'menu', attrs: { role: 'menu' } });
  let p;
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') { list.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.header) { list.append(h('div', { class: 'menu-header', text: it.header })); continue; }
    const hasCheck = 'checked' in it;
    list.append(h('button', {
      class: ['menu-item', it.danger && 'danger', hasCheck && 'has-check', it.checked && 'checked'],
      type: 'button',
      disabled: !!it.disabled,
      attrs: { role: hasCheck ? 'menuitemradio' : 'menuitem', 'aria-checked': hasCheck ? String(!!it.checked) : null, title: it.label },
      on: { click: () => { p.close(); it.onClick?.(); } },
    }, hasCheck ? h('span', { class: 'menu-check' }, it.checked ? icon('check', 14) : null) : null, h('span', { class: 'menu-label', text: it.label }), it.icon && icon(it.icon, 16)));
  }
  p = popout({ x, y }, list, { placement: 'bottom', cls: ['menu-pop', cls].filter(Boolean).join(' '), offset: 2 });
  (list.querySelector('.menu-item.checked') || list.querySelector('button'))?.focus();
  return p;
}

// ------------------------------------------------------------------- dicas (tooltips) para [data-tip]
// Aparecem após um instante (na barra de servidores, na hora), com seta apontando para o elemento.
// Em telas de toque não aparecem (o CSS esconde): lá não existe "passar o mouse".
let tip = null;
let tipTarget = null;
let tipTimer = null;
function hideTip() {
  clearTimeout(tipTimer);
  tip?.remove();
  tip = null;
  tipTarget = null;
}
function showTip(t) {
  if (!t.isConnected || !t.dataset.tip) return;
  tip?.remove();
  tip = h('div', { class: 'tooltip', dataset: { for: t.dataset.tip }, text: t.dataset.tip, attrs: { role: 'tooltip' } });
  document.body.append(tip);
  const z = zoom(); // escala da interface: coordenadas da tela → posições da página
  const sr = t.getBoundingClientRect();
  const r = { left: sr.left / z, right: sr.right / z, top: sr.top / z, bottom: sr.bottom / z, width: sr.width / z, height: sr.height / z };
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let x;
  let y;
  if (t.closest('.rail')) {
    tip.classList.add('right');
    x = r.right + 12;
    y = r.top + r.height / 2 - th / 2;
  } else {
    x = r.left + r.width / 2 - tw / 2;
    y = r.top - th - 10;
    if (y < 4) { y = r.bottom + 10; tip.classList.add('below'); }
    const clamped = Math.max(6, Math.min(x, innerWidth / z - tw - 6));
    tip.style.setProperty('--arrow-x', Math.max(10, Math.min(tw - 10, r.left + r.width / 2 - clamped)) + 'px');
    x = clamped;
  }
  tip.style.setProperty('left', x + 'px');
  tip.style.setProperty('top', y + 'px');
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { hideTip(); return; }
  if (t === tipTarget) {
    // O texto mudou enquanto a dica estava aberta (ex.: lista de quem reagiu acabou de carregar).
    if (tip && tip.dataset.for !== t.dataset.tip) showTip(t);
    return;
  }
  // Se uma dica já estava aberta, a próxima aparece na hora (passar o mouse por uma fileira de botões).
  const immediate = !!t.closest('.rail') || !!tip;
  hideTip();
  tipTarget = t;
  tipTimer = setTimeout(() => { if (tipTarget === t) showTip(t); }, immediate ? 0 : 320);
});
document.addEventListener('mousedown', hideTip);
document.addEventListener('scroll', hideTip, true);
window.addEventListener('blur', hideTip);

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
/**
 * Avatar redondo. frame: undefined = a moldura da pessoa (a partir de 32 px); null/false = sem moldura; 'id' = essa
 * moldura (prévias). still: moldura parada até passar o mouse (padrão nos avatares pequenos, abaixo de 64 px).
 */
export function avatarEl(user, size = 40, { presence = false, cls = '', frame, still } = {}) {
  const wrap = h('div', { class: ['avatar', cls], dataset: { uid: user?.id || 0 }, style: { width: size + 'px', height: size + 'px' } },
    h('img', { src: avatarUrl(user), alt: '', draggable: false, loading: 'lazy' }));
  const fid = frame === undefined ? (size >= 32 ? user?.avatarFrame : null) : frame || null;
  const f = fid ? frameEl(fid, { still: still ?? size < 64 }) : null;
  if (f) { wrap.classList.add('has-frame'); wrap.append(f); }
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
  return h('div', { class: 'empty' }, h('div', { class: 'empty-art' }, icon(art, 40)), h('h3', { text: title }), h('p', { class: 'muted', text }));
}

// ------------------------------------------------------------------- carregamento (skeleton)
const SK_WIDTHS = [[38, 82], [24, 56], [44, 92, 64], [30, 70], [52, 40], [36, 88, 48], [28, 62], [46, 76]];
/** Mensagens "fantasma" enquanto o histórico carrega. */
export function skeletonMessages(n = 6) {
  return h('div', { class: 'sk-list', attrs: { 'aria-label': 'Carregando mensagens', role: 'status' } },
    Array.from({ length: n }, (_, i) => {
      const w = SK_WIDTHS[i % SK_WIDTHS.length];
      return h('div', { class: 'sk-msg' },
        h('div', { class: 'skeleton sk-avatar' }),
        h('div', { class: 'sk-lines' }, w.map((pct, j) => h('div', { class: 'skeleton sk-line', style: { width: (j === 0 ? Math.min(pct, 30) : pct) + '%', opacity: j === 0 ? '1' : '.7' } }))));
    }));
}
/** Linhas "fantasma" da lista de membros. */
export function skeletonMembers(n = 8) {
  return h('div', { attrs: { 'aria-label': 'Carregando membros', role: 'status' } },
    h('div', { class: 'skeleton sk-line', style: { width: '40%', margin: '14px 8px 10px', height: '10px' } }),
    Array.from({ length: n }, (_, i) => h('div', { class: 'sk-member' },
      h('div', { class: 'skeleton sk-avatar' }),
      h('div', { class: 'skeleton sk-line', style: { width: (45 + ((i * 17) % 40)) + '%' } }))));
}

// ------------------------------------------------------------------- telas de configurações no celular
/**
 * No celular, as configurações mostram primeiro a lista de seções; tocar numa seção abre o conteúdo
 * em tela cheia com um botão "voltar". No computador não muda nada (o CSS só age em telas estreitas).
 */
export function settingsMobile(overlay, nav, initialTab = null) {
  const main = overlay.querySelector('.settings-main');
  if (!main) return;
  const title = h('span', { class: 'ellipsis' });
  main.prepend(h('button', {
    class: 'settings-back', type: 'button', attrs: { 'aria-label': 'Voltar para a lista de seções' },
    on: { click: () => overlay.classList.remove('show-content') },
  }, icon('arrowLeft', 20), title));
  const open = (b) => {
    title.textContent = b.textContent;
    overlay.classList.add('show-content');
    main.scrollTop = 0;
  };
  nav.addEventListener('click', (e) => {
    const b = e.target.closest('.settings-tab');
    if (b?.dataset.tab) open(b); // "Sair" não tem seção: não abre conteúdo
  });
  // Aberto já numa seção específica (ex.: "Editar perfil"): vai direto para o conteúdo.
  const first = initialTab && nav.querySelector(`.settings-tab[data-tab="${initialTab}"]`);
  if (first) open(first);
}

export { clear };
