'use strict';
const $ = (id) => document.getElementById(id);
const msg = $('msg');
const go = $('go');

window.papoDesktop.getState().then((s) => {
  if (s.serverUrl) $('url').value = s.serverUrl;
});

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg.className = 'msg';
  msg.textContent = '';
  go.disabled = true;
  go.textContent = 'Conectando…';
  try {
    const r = await window.papoDesktop.saveServer($('url').value);
    if (!r.ok) throw new Error(r.error || 'Não foi possível conectar.');
    msg.className = 'msg ok';
    msg.textContent = 'Conectado! Abrindo o Papo…';
  } catch (err) {
    msg.textContent = err.message;
    go.disabled = false;
    go.textContent = 'Conectar';
  }
});
$('quit').addEventListener('click', () => window.papoDesktop.quit());
