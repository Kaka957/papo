'use strict';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

window.papoDesktop.getState().then((s) => {
  $('server').textContent = s.serverUrl || '(nenhum)';
  $('change').hidden = !!s.locked;
});
$('reason').textContent = params.get('reason') ? `Detalhe técnico: ${params.get('reason').slice(0, 120)}` : '';

$('retry').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  e.currentTarget.textContent = 'Conectando…';
  await window.papoDesktop.retry();
  setTimeout(() => { e.currentTarget.disabled = false; e.currentTarget.textContent = 'Tentar de novo'; }, 1500);
});
$('change').addEventListener('click', () => { location.href = 'setup.html'; });
$('quit').addEventListener('click', () => window.papoDesktop.quit());
