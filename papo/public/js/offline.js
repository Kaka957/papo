// Tela "Sem conexão" (offline.html). O service worker a mostra no lugar da página que não abriu; com a internet de
// volta, recarrega o mesmo endereço. Aberta direto em /offline.html, "Tentar de novo" leva ao app.
// O aviso "online" do sistema costuma chegar antes de a rede funcionar de verdade: antes de recarregar, a tela
// confere se o servidor responde (só /api/health, sem cookies; o service worker não intercepta a API).
(() => {
  const target = location.pathname === '/offline.html' ? '/app' : null;
  const go = () => (target ? location.replace(target) : location.reload());
  const state = document.querySelector('[data-state]');
  const retry = document.querySelector('[data-retry]');
  const reachable = () => fetch('/api/health', { cache: 'no-store', credentials: 'omit' }).then((r) => r.status < 500, () => false);

  retry?.addEventListener('click', async () => {
    retry.setAttribute('aria-busy', 'true');
    if (state) state.textContent = 'Tentando conectar…';
    if (await reachable()) return go();
    if (state) state.textContent = 'Ainda sem conexão. Confira o Wi-Fi ou os dados móveis e tente de novo.';
    retry.removeAttribute('aria-busy');
  });

  // Volta sozinha: ao receber "online" (com novas tentativas em 1, 2, 4, 8 e 15 segundos) e, com a tela visível,
  // uma conferência leve a cada 10 segundos (há redes e aparelhos em que o aviso "online" não chega).
  let timer = null;
  const probe = async (attempt = 0) => {
    clearTimeout(timer);
    if (await reachable()) return go();
    if (attempt < 5) timer = setTimeout(() => probe(attempt + 1), Math.min(1000 * 2 ** attempt, 15000));
  };
  window.addEventListener('online', () => probe());
  setInterval(() => { if (document.visibilityState === 'visible') probe(5); }, 10000);
})();
