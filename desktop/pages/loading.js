'use strict';
// Tela "Conectando…": o processo principal confere o servidor e troca esta página pelo Papo (ou pela tela offline).
const $ = (id) => document.getElementById(id);
window.papoDesktop.getState().then((s) => {
  try { $('server').textContent = new URL(s.serverUrl).host; } catch { /* sem servidor */ }
});
setTimeout(() => { $('slow').hidden = false; }, 4000);
$('quit').addEventListener('click', () => window.papoDesktop.quit());
