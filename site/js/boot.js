// Roda antes de a página aparecer: avisa ao CSS que há JavaScript (para as revelações na rolagem).
// Salvaguarda: se o site.js não iniciar em 3 s (rede ruim, bloqueio), tudo volta a aparecer sem animação.
(function () {
  var d = document.documentElement;
  d.classList.add('js');
  setTimeout(function () { if (!d.classList.contains('js-ok')) d.classList.remove('js'); }, 3000);
})();
