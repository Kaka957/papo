// Fotos que "somem": recarrega sozinho as imagens do Papo (/files/...) que falharam.
//
// Uma imagem pode falhar por um soluço de rede, por o servidor estar reiniciando, por a sessão estar sendo
// renovada ou por o computador ter dormido. O navegador não tenta de novo sozinho: a foto fica quebrada
// até recarregar o app. Aqui:
//  1. se uma imagem /files/... falhar, tentamos de novo (até 4 vezes, com espera crescente);
//  2. voltou a internet / a janela voltou ao foco / o app ficou visível -> tentamos de novo as que ainda estão quebradas;
//  3. se mesmo assim não carregar, mostramos uma imagem de reserva (avatar padrão ou iniciais) em vez do ícone quebrado.
import { initials } from './dom.js';

const MAX_TRIES = 4;
const DELAYS = [800, 2500, 6000, 15000];
const broken = new Set(); // imagens que esgotaram as tentativas (WeakRef evitaria vazamento, mas a lista é limpa abaixo)

const isPapoFile = (img) => /^\/files\/[a-f0-9]{32}/.test(new URL(img.currentSrc || img.src || 'about:blank', location.href).pathname);

function baseSrc(img) {
  if (!img.dataset.src0) {
    const u = new URL(img.getAttribute('src'), location.href);
    img.dataset.src0 = u.pathname + (u.searchParams.get('download') ? '?download=1' : '');
  }
  return img.dataset.src0;
}

function retry(img, immediate = false) {
  if (!img.isConnected) { broken.delete(img); return; }
  const tries = Number(img.dataset.tries || 0);
  if (tries >= MAX_TRIES) { fallback(img); return; }
  img.dataset.tries = String(tries + 1);
  const go = () => {
    if (!img.isConnected) return;
    const src0 = baseSrc(img);
    // "r=" muda o endereço só o bastante para o navegador não reaproveitar a falha guardada em memória.
    img.src = src0 + (src0.includes('?') ? '&' : '?') + 'r=' + Date.now().toString(36);
  };
  if (immediate) go(); else setTimeout(go, DELAYS[Math.min(tries, DELAYS.length - 1)]);
}

function fallback(img) {
  if (img.dataset.fallback) return;
  img.dataset.fallback = '1';
  broken.add(img);
  const avatar = img.closest('.avatar');
  if (avatar) {
    const uid = Number(avatar.dataset.uid || 0);
    img.src = `/img/avatar-${uid % 5}.svg`;
    return;
  }
  const name = img.dataset.name;
  if (img.classList.contains('server-icon-img') && name) {
    const span = document.createElement('span');
    span.className = 'server-initials';
    span.textContent = initials(name);
    img.replaceWith(span);
    return;
  }
  // Anexos/banners: esconde o ícone de imagem quebrada e deixa o espaço discreto.
  img.classList.add('img-broken');
  img.alt = img.alt || 'Imagem indisponível';
}

// "error" não borbulha, mas dá para ouvir na fase de captura.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !isPapoFile(img)) return;
  if (img.dataset.fallback) return;
  retry(img);
}, true);

document.addEventListener('load', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.tries || img.dataset.fallback) return; // a imagem de reserva também "carrega"
  delete img.dataset.tries; // carregou: zera o contador
  broken.delete(img);
}, true);

/** Tenta de novo todas as imagens do Papo que estão quebradas agora. */
export function reloadBrokenImages() {
  for (const img of document.querySelectorAll('img')) {
    if (!isPapoFile(img) && !img.dataset.src0) continue;
    const failed = img.complete && img.naturalWidth === 0;
    if (!failed && !broken.has(img) && !img.dataset.fallback) continue;
    if (img.dataset.fallback) { delete img.dataset.fallback; img.classList.remove('img-broken'); }
    img.dataset.tries = '0';
    retry(img, true);
  }
}

window.addEventListener('online', reloadBrokenImages);
window.addEventListener('focus', () => setTimeout(reloadBrokenImages, 300));
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(reloadBrokenImages, 300); });
