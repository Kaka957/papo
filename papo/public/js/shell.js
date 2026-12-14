// Estrutura adaptativa: gavetas no celular e no tablet, gestos de deslizar e toque longo.
//  - até 760px (celular): servidores + canais formam um painel de navegação que fica POR BAIXO da conversa;
//    a conversa desliza para a direita para mostrá-lo (botão de menu, gesto ou toque na borda).
//  - até 1100px (tablet e celular): a lista de membros e o painel de busca viram gavetas à direita.
//  - toque longo (celular): abre o mesmo menu do clique com o botão direito (o iPhone não tem esse evento).
import { emit } from './state.js';

const mqPhone = matchMedia('(max-width: 760px)');
const mqCompact = matchMedia('(max-width: 1100px)');
export const isPhone = () => mqPhone.matches;
export const isCompact = () => mqCompact.matches;

const body = document.body;
export const navOpen = () => body.classList.contains('nav-open');
export function openNav() { if (isPhone()) { closeDrawers(); body.classList.add('nav-open'); } }
export function closeNav() { body.classList.remove('nav-open'); }
export function toggleNav() { if (navOpen()) closeNav(); else openNav(); }
/** Chamado quando a pessoa escolhe um destino (canal, conversa, amigos): no celular, mostra a conversa. */
export function closeNavIfPhone() { if (isPhone()) closeNav(); }

export const membersOpen = () => body.classList.contains('members-open');
export function setMembersOpen(open) {
  body.classList.toggle('members-open', !!open && isCompact());
  if (open) closeNav();
  emit('layout');
}
/** O painel de busca (R.side) avisa quando abre/fecha, para a camada escura de trás aparecer no tablet/celular. */
export function setSideOpen(open) { body.classList.toggle('side-open', !!open); }
export function closeDrawers() {
  const had = membersOpen();
  body.classList.remove('members-open');
  if (had) emit('layout');
}

/** Liga os gestos e as camadas escuras. `R` = referências da estrutura (layout.js). */
export function initShell(R, { onCloseSide }) {
  R.mainScrim.addEventListener('click', closeNav);
  R.drawerScrim.addEventListener('click', () => { closeDrawers(); onCloseSide(); });

  // Trocou de celular para computador (girou o tablet, redimensionou a janela): fecha tudo e redesenha.
  const onChange = () => { closeNav(); closeDrawers(); emit('layout'); };
  mqPhone.addEventListener('change', onChange);
  mqCompact.addEventListener('change', onChange);

  setupSwipe(R);
  setupLongPress();
}

// ------------------------------------------------------------------ deslizar (celular)
// Elementos que rolam na horizontal ou que usam arrastar: o gesto não interfere neles.
const NO_SWIPE = '.codeblock, .att-pending, .emoji-tabs, .friends-tabs, .stage-grid, input[type=range], .modal-backdrop, .popout, .settings-overlay';

function setupSwipe(R) {
  let g = null;
  // Coordenadas de toque são da tela; o deslocamento da conversa é na escala da página (zoom da Aparência).
  const z = () => Number(document.documentElement.style.getPropertyValue('--zoom')) || 1;
  const navWidth = () => R.sidebar.getBoundingClientRect().right / z();
  R.layout.addEventListener('touchstart', (e) => {
    if (!isPhone() || e.touches.length !== 1 || e.target.closest(NO_SWIPE)) { g = null; return; }
    const t = e.touches[0];
    g = { x: t.clientX, y: t.clientY, dx: 0, open: navOpen(), dir: null, w: navWidth() };
  }, { passive: true });
  R.layout.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0];
    g.dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (!g.dir) {
      if (Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(dy) * 1.4) g.dir = 'h';
      else if (Math.abs(dy) > 12) { g = null; return; }
      else return;
    }
    // Gesto horizontal é nosso: impede o "deslizar para voltar" do navegador e a rolagem da lista.
    if (e.cancelable) e.preventDefault();
    // Arrasta a conversa junto com o dedo (abrir: para a direita; fechar: para a esquerda).
    if ((!g.open && g.dx > 0) || (g.open && g.dx < 0)) {
      body.classList.add('dragging-nav');
      const x = Math.max(0, Math.min(g.w, (g.open ? g.w : 0) + g.dx / z()));
      R.main.style.setProperty('transform', `translateX(${x}px)`);
    }
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const { dir, dx, open } = g;
    g = null;
    body.classList.remove('dragging-nav');
    R.main.style.removeProperty('transform');
    if (dir !== 'h') return;
    if (!open && dx > 60) openNav();
    else if (open && dx < -60) closeNav();
    else if (!open && dx < -70 && R.members.isConnected && !R.members.classList.contains('hidden')) setMembersOpen(true);
  };
  R.layout.addEventListener('touchend', end);
  R.layout.addEventListener('touchcancel', end);
}

// ------------------------------------------------------------------ toque longo = menu de contexto
function setupLongPress() {
  let lp = null;
  let swallowClickUntil = 0;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { lp = null; return; }
    const t = e.touches[0];
    const target = e.target;
    if (target.closest('input, textarea, select, video, audio')) { lp = null; return; }
    const state = { x: t.clientX, y: t.clientY, native: false };
    state.timer = setTimeout(() => {
      if (lp !== state || state.native) return;
      state.fired = true;
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: state.x, clientY: state.y });
      target.dispatchEvent(ev);
      if (ev.defaultPrevented) {
        swallowClickUntil = Date.now() + 600;
        navigator.vibrate?.(8);
      }
    }, 520);
    lp = state;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!lp) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - lp.x, t.clientY - lp.y) > 10) { clearTimeout(lp.timer); lp = null; }
  }, { passive: true });
  const stop = () => { if (lp) clearTimeout(lp.timer); lp = null; };
  document.addEventListener('touchend', stop);
  document.addEventListener('touchcancel', stop);
  // Android já dispara o menu de contexto sozinho no toque longo: nesse caso não repetimos.
  document.addEventListener('contextmenu', (e) => { if (lp && e.isTrusted) lp.native = true; }, true);
  // O "clique" (e o mousedown de compatibilidade) que vem ao soltar o dedo depois do toque longo não deve
  // acionar o item embaixo nem fechar o menu que acabou de abrir.
  const swallow = (e) => {
    if (Date.now() >= swallowClickUntil || e.target.closest('.popout')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'click') swallowClickUntil = 0;
  };
  document.addEventListener('mousedown', swallow, true);
  document.addEventListener('click', swallow, true);
}
