'use strict';
// Seletor de compartilhamento de tela: miniaturas reais das telas e janelas, atualizadas enquanto a janela
// está aberta. Teclado: setas escolhem, Enter compartilha, Esc cancela.
const $ = (id) => document.getElementById(id);
const grid = $('grid');
const shareBtn = $('share');
let kind = 'screen';
let all = [];
let selected = null;
let busy = false;
let loaded = false;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function visible() { return all.filter((s) => s.kind === kind); }

function render() {
  $('count-screen').textContent = String(all.filter((s) => s.kind === 'screen').length);
  $('count-window').textContent = String(all.filter((s) => s.kind === 'window').length);
  for (const t of document.querySelectorAll('.pk-tab')) {
    const on = t.dataset.kind === kind;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  }
  const keepFocus = document.activeElement?.dataset?.id;
  grid.replaceChildren();
  if (!loaded) {
    for (let i = 0; i < 4; i++) { const c = el('div', 'pk-card'); c.append(el('div', 'pk-skel')); grid.append(c); }
    return;
  }
  const list = visible();
  if (!list.length) {
    grid.append(el('div', 'pk-empty', kind === 'screen' ? 'Nenhuma tela encontrada.' : 'Nenhuma janela aberta para compartilhar.'));
  }
  for (const s of list) {
    const card = el('button', 'pk-card');
    card.type = 'button';
    card.dataset.id = s.id;
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', String(s.id === selected));
    card.setAttribute('aria-label', s.name);
    card.title = s.name;
    const thumb = el('div', 'pk-thumb');
    if (s.thumbnail) { const img = el('img'); img.src = s.thumbnail; img.alt = ''; img.draggable = false; thumb.append(img); }
    else thumb.append(el('span', 'pk-none', 'Sem prévia'));
    thumb.append(el('span', 'pk-check', '✓'));
    const label = el('div', 'pk-label');
    if (s.icon) { const ic = el('img'); ic.src = s.icon; ic.alt = ''; label.append(ic); }
    label.append(el('span', null, s.name));
    card.append(thumb, label);
    card.addEventListener('click', () => select(s.id));
    card.addEventListener('dblclick', () => { select(s.id); share(); });
    grid.append(card);
  }
  if (keepFocus) grid.querySelector(`[data-id="${CSS.escape(keepFocus)}"]`)?.focus();
  shareBtn.disabled = !selected || !all.some((s) => s.id === selected) || busy;
}

function select(id) {
  selected = id;
  for (const c of grid.querySelectorAll('.pk-card')) c.setAttribute('aria-selected', String(c.dataset.id === id));
  shareBtn.disabled = !selected || busy;
}

async function share() {
  if (!selected || busy) return;
  busy = true;
  shareBtn.disabled = true;
  shareBtn.textContent = 'Compartilhando…';
  const audio = $('audio');
  await window.papoPicker.choose(selected, { audio: !$('audio-row').hidden && !audio.disabled && audio.checked });
}

// Som do computador (Friend-PC): a opção só aparece quando o Papo pediu som; fica desligada (com o motivo) quando
// este Windows não consegue separar o som do próprio Papo. A escolha fica guardada neste computador.
const AUDIO_KEY = 'papo.picker.audio';
async function setupAudio() {
  let info = null;
  try { info = await window.papoPicker.info(); } catch { /* sem informação: sem a opção */ }
  const a = info?.audio;
  if (!a?.requested) return;
  const row = $('audio-row');
  const box = $('audio');
  row.hidden = false;
  if (a.systemAudio !== 'exclude-self') {
    box.checked = false;
    box.disabled = true;
    row.classList.add('off');
    $('audio-note').textContent = a.reason || 'Este computador não permite enviar o som.';
    return;
  }
  box.checked = localStorage.getItem(AUDIO_KEY) !== '0';
  box.addEventListener('change', () => { try { localStorage.setItem(AUDIO_KEY, box.checked ? '1' : '0'); } catch { /* ignora */ } });
}

async function refresh() {
  try {
    const list = await window.papoPicker.sources();
    all = Array.isArray(list) ? list : [];
    if (!loaded) {
      loaded = true;
      // Começa em "Telas"; se não houver tela (raro), mostra as janelas.
      if (!all.some((s) => s.kind === 'screen')) kind = 'window';
      const first = visible()[0];
      if (first) selected = first.id;
    }
    if (selected && !all.some((s) => s.id === selected)) selected = null; // a janela escolhida foi fechada
    // Mesmas telas/janelas de antes: só troca as imagens (sem recriar os cartões, sem piscar).
    const cards = [...grid.querySelectorAll('.pk-card[data-id]')];
    const ids = visible().map((s) => s.id);
    if (cards.length && cards.length === ids.length && cards.every((c, i) => c.dataset.id === ids[i])) {
      for (const s of visible()) {
        const img = grid.querySelector(`[data-id="${CSS.escape(s.id)}"] .pk-thumb img`);
        if (img && s.thumbnail && img.src !== s.thumbnail) img.src = s.thumbnail;
      }
      $('count-screen').textContent = String(all.filter((s) => s.kind === 'screen').length);
      $('count-window').textContent = String(all.filter((s) => s.kind === 'window').length);
      return;
    }
    render();
    if (!document.activeElement || document.activeElement === document.body) grid.querySelector('[aria-selected="true"]')?.focus();
  } catch { /* mantém o que já tem; tenta de novo no próximo ciclo */ }
}

for (const t of document.querySelectorAll('.pk-tab')) {
  t.addEventListener('click', () => {
    kind = t.dataset.kind;
    if (!visible().some((s) => s.id === selected)) selected = visible()[0]?.id || null;
    render();
    grid.querySelector('[aria-selected="true"]')?.focus();
  });
}
shareBtn.addEventListener('click', share);
$('cancel').addEventListener('click', () => window.papoPicker.cancel());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); window.papoPicker.cancel(); return; }
  if (e.key === 'Enter' && document.activeElement?.classList.contains('pk-card')) { e.preventDefault(); select(document.activeElement.dataset.id); share(); return; }
  if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const cards = [...grid.querySelectorAll('.pk-card[data-id]')];
  if (!cards.length) return;
  e.preventDefault();
  const cols = Math.max(1, Math.round(grid.clientWidth / (cards[0].offsetWidth + 14)));
  let i = cards.indexOf(document.activeElement);
  if (i < 0) i = Math.max(0, cards.findIndex((c) => c.dataset.id === selected));
  else i += { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  const c = cards[Math.max(0, Math.min(cards.length - 1, i))];
  select(c.dataset.id);
  c.focus();
});

render();
refresh();
setupAudio();
// Miniaturas "ao vivo": atualiza a cada 3 s enquanto o seletor está aberto.
setInterval(() => { if (!busy) refresh(); }, 3000);
