// Central de denúncias (Etapa 9): a equipe do Papo (administradores, proprietário e moderadores do Papo) analisa as
// mensagens denunciadas. Mostra só o que o servidor devolve e só os botões que a conta pode usar — mas quem decide é o
// servidor (server/reports.js): toda ação é conferida de novo lá, e uma recusa aparece aqui com o motivo.
// Também tem "Suas denúncias" (Configurações › Privacidade e segurança): a situação de cada denúncia que a pessoa fez.
import { h, icon, clear, append, fmtFull, fmtLongDate, fmtStamp } from './dom.js';
import { GET, POST, fileUrl } from './api.js';
import { avatarEl, toast, toastError, confirmDialog, modal } from './ui.js';
import { S, on } from './state.js';
import { head, chip } from './settings.js';

const STATUS = {
  aberta: ['Na fila', 'warn'], em_analise: ['Em análise', 'info'], resolvida: ['Resolvida', 'ok'], rejeitada: ['Rejeitada', ''],
};
const FILTERS = [['pendentes', 'Pendentes'], ['em_analise', 'Em análise'], ['resolvida', 'Resolvidas'], ['rejeitada', 'Rejeitadas'], ['todas', 'Todas']];
const ROLE = { proprietario: 'Proprietário', administrador: 'Administrador', moderador: 'Moderador do Papo' };
const EVENT = {
  'denuncia-analise': 'Assumiu a análise', 'denuncia-devolvida': 'Devolveu à fila', 'denuncia-resolvida': 'Resolveu',
  'denuncia-rejeitada': 'Rejeitou', 'denuncia-reaberta': 'Reabriu',
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const statusChip = (s) => chip(...(STATUS[s] || [s, '']));
const errBox = (msg, retry) => h('div', { class: 'set-empty', attrs: { role: 'alert' } },
  h('strong', { text: 'Não foi possível carregar.' }), h('span', { text: msg }),
  retry ? h('button', { class: 'btn secondary small', type: 'button', text: 'Tentar de novo', on: { click: retry } }) : null);
const skeleton = (n = 3) => h('div', { class: 'dn-list', attrs: { 'aria-busy': 'true' } },
  Array.from({ length: n }, () => h('div', { class: 'dn-item dn-skel' }, h('span', { class: 'skeleton sk-row-line' }), h('span', { class: 'skeleton sk-row-line short' }))));
const authorName = (a) => (!a ? 'Conta desconhecida' : a.deleted ? `Conta excluída #${a.id}` : a.displayName || a.username);

/** Página "Denúncias" nas configurações. show: troca de seção (abrir a conta no painel). params.caseId: abre um caso direto. */
export function renderReportsCenter(root, show, params = null) {
  head(root, 'Denúncias', 'Mensagens que alguém denunciou. Analise, decida e registre o motivo: cada ação fica no histórico de moderação.');
  const me = S.me;
  if (!me.admin) {
    append(root, [h('div', { class: 'info-box dn-role' }, h('strong', { text: 'Moderador do Papo. ' }),
      'Você analisa as denúncias e pode apagar a mensagem denunciada. Suspender ou excluir contas, Papo Plus e o painel administrativo ficam com a administração.')]);
  }
  const state = { filter: 'pendentes', offset: 0, cases: [], hasMore: false, counts: null, seq: 0, view: 'list' };
  const tabs = h('div', { class: 'dn-filters', attrs: { role: 'group', 'aria-label': 'Filtrar denúncias' } });
  const historyBtn = h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'dn-history-open' }, on: { click: () => openHistory() } }, icon('file', 15), 'Histórico');
  const listBox = h('div', { attrs: { 'aria-live': 'polite', 'data-testid': 'dn-list' } });
  const more = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais', on: { click: () => load(true) } });
  const listView = h('section', { class: 'settings-section set-group' },
    h('div', { class: 'dn-toolbar' }, tabs, historyBtn), listBox, more);
  const detailView = h('section', { class: 'settings-section dn-detail hidden', attrs: { 'data-testid': 'dn-detail' } });
  append(root, [listView, detailView]);

  const filterBtns = FILTERS.map(([id, label]) => h('button', {
    class: 'dn-filter', type: 'button', dataset: { f: id }, attrs: { 'aria-pressed': String(id === state.filter), 'data-testid': 'dn-filter-' + id },
    on: { click: () => { state.filter = id; paintFilters(); load(); } },
  }, h('span', { text: label }), h('span', { class: 'dn-count' })));
  append(tabs, filterBtns);
  function paintFilters() {
    for (const b of filterBtns) {
      const id = b.dataset.f;
      b.setAttribute('aria-pressed', String(id === state.filter));
      const c = state.counts;
      const n = !c ? null : id === 'pendentes' ? c.aberta + c.em_analise : id === 'em_analise' ? c.em_analise : null;
      const badge = b.querySelector('.dn-count');
      badge.textContent = n ? String(n) : '';
      badge.classList.toggle('hidden', !n);
    }
  }

  async function load(more_ = false) {
    const seq = ++state.seq;
    if (!more_) { state.offset = 0; state.cases = []; append(clear(listBox), [skeleton()]); }
    try {
      const r = await GET(`/api/mod/reports?filter=${state.filter}&offset=${state.offset}`);
      if (seq !== state.seq || !listBox.isConnected) return;
      state.cases.push(...r.cases);
      state.offset += r.cases.length;
      state.hasMore = r.hasMore;
      state.counts = r.counts;
      paintFilters();
      drawList();
    } catch (e) {
      if (seq === state.seq) append(clear(listBox), [errBox(e.message, () => load())]);
    }
  }

  function drawList() {
    clear(listBox);
    if (!state.cases.length) {
      const pend = state.filter === 'pendentes';
      append(listBox, [h('div', { class: 'set-empty dn-empty', attrs: { 'data-testid': 'dn-empty' } },
        icon(pend ? 'check' : 'inbox', 28),
        h('strong', { text: pend ? 'Nenhuma denúncia esperando análise.' : 'Nada neste filtro.' }),
        h('span', { text: pend ? 'Quando alguém denunciar uma mensagem, ela aparece aqui.' : 'Escolha outro filtro acima.' }))]);
    } else {
      append(listBox, [h('div', { class: 'dn-list' }, state.cases.map(caseItem))]);
    }
    more.classList.toggle('hidden', !state.hasMore);
  }

  function caseItem(c) {
    return h('button', { class: ['dn-item', 'dn-' + c.status], type: 'button', attrs: { 'data-testid': 'dn-case-' + c.id }, on: { click: () => openCase(c.id) } },
      h('div', { class: 'dn-item-top' },
        statusChip(c.status),
        h('span', { class: 'dn-meta', text: `${plural(c.reports, 'denúncia', 'denúncias')} · ${c.place || 'lugar desconhecido'}` }),
        h('time', { class: 'dn-when', attrs: { title: fmtFull(c.createdAt), datetime: new Date(c.createdAt).toISOString() }, text: fmtStamp(c.createdAt) })),
      h('p', { class: 'dn-excerpt', text: c.excerpt || '(sem texto)' }),
      h('div', { class: 'dn-item-bottom' },
        c.author && !c.author.deleted ? avatarEl(c.author, 22) : h('span', { class: 'dn-ghost', attrs: { 'aria-hidden': 'true' } }, icon('users', 14)),
        h('span', { class: 'dn-author ellipsis', text: authorName(c.author) }),
        c.reason ? h('span', { class: 'dn-reason ellipsis', text: '“' + c.reason + '”' }) : null,
        c.assignee ? h('span', { class: 'dn-assignee', text: c.assignee.id === me.id ? 'com você' : `com @${c.assignee.username || '?'}` }) : null),
      icon('chevronRight', 16, 'dn-chev'));
  }

  // ---------------------------------------------------------------- detalhe
  function backToList() {
    state.view = 'list';
    detailView.classList.add('hidden');
    listView.classList.remove('hidden');
    load();
  }

  async function openCase(id) {
    state.view = 'case';
    listView.classList.add('hidden');
    detailView.classList.remove('hidden');
    append(clear(detailView), [backBtn(), skeleton(2)]);
    try {
      drawCase(await GET(`/api/mod/reports/${id}`));
    } catch (e) { append(clear(detailView), [backBtn(), errBox(e.message, () => openCase(id))]); }
  }
  const backBtn = () => h('button', { class: 'btn link dn-back', type: 'button', attrs: { 'data-testid': 'dn-back' }, on: { click: backToList } }, icon('arrowLeft', 16), 'Voltar para a lista');

  function drawCase(d) {
    const c = d.case;
    const can = d.can;
    const busy = (b, on_) => { b.disabled = on_; b.setAttribute('aria-busy', String(on_)); };
    const act = async (b, path, body) => {
      busy(b, true);
      try { drawCase(await POST(`/api/mod/reports/${c.id}/${path}`, body)); return true; } catch (e) {
        toastError(e);
        busy(b, false);
        if (e.status === 409 || e.status === 404) openCase(c.id); // outra pessoa da equipe chegou antes: mostra a situação atual
        return false;
      }
    };
    const claim = can.claim ? h('button', { class: 'btn primary small', type: 'button', attrs: { 'data-testid': 'dn-claim' }, on: { click: (e) => act(e.currentTarget, 'claim') } }, icon('eye', 15), 'Assumir a análise') : null;
    const release = can.release ? h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'dn-release' }, on: { click: (e) => act(e.currentTarget, 'release') } }, 'Devolver à fila') : null;

    const top = h('header', { class: 'dn-head' },
      h('div', { class: 'dn-head-title' }, h('h3', { text: `Denúncia #${c.id}` }), statusChip(c.status)),
      h('p', { class: 'muted small', text: `${c.place || 'Lugar desconhecido'} · aberta em ${fmtFull(c.createdAt)}${c.assignee && c.status === 'em_analise' ? ` · em análise por @${c.assignee.username || '?'}` : ''}` }),
      claim || release ? h('div', { class: 'dn-head-actions' }, claim, release) : null);

    // a mensagem denunciada (cópia do momento da denúncia) e o que aconteceu com ela depois
    const first = d.reports[0];
    const snap = (first?.snapshot || '').replace(/\n\[anexos: [^\]]*\]$/, '');
    const msgState = !d.message.exists ? ['A mensagem foi apagada da conversa. A cópia acima é a do momento da denúncia.', 'warn']
      : d.message.editedAfter ? ['Editada depois da denúncia.', 'warn'] : ['A mensagem continua na conversa, igual à cópia.', ''];
    const message = h('section', { class: 'dn-block' },
      h('h4', { text: 'Mensagem denunciada' }),
      h('div', { class: 'dn-bubble', attrs: { 'data-testid': 'dn-snapshot' } },
        d.author && !d.author.deleted ? avatarEl(d.author, 32) : h('span', { class: 'dn-ghost big' }, icon('users', 16)),
        h('div', { class: 'dn-bubble-body' },
          h('strong', { text: authorName(d.author) }),
          h('p', { class: 'dn-text', text: snap || '(sem texto)' }),
          d.files.length ? h('ul', { class: 'dn-files' }, d.files.map((f) => h('li', {},
            icon('paperclip', 14),
            f.available ? h('a', { href: fileUrl(f.id), target: '_blank', rel: 'noopener', text: f.name || f.id }) : h('span', { class: 'muted', text: `${f.name || f.id} (não está mais disponível)` })))) : null)),
      h('p', { class: ['dn-msgstate', msgState[1]], text: msgState[0] }),
      d.message.editedAfter ? h('div', { class: 'dn-current' }, h('span', { class: 'muted small', text: 'Texto atual:' }), h('p', { class: 'dn-text', text: d.message.current || '' })) : null);

    const a = d.author;
    const prior = a?.prior;
    const author = h('section', { class: 'dn-block' },
      h('h4', { text: 'Autor da mensagem' }),
      a && !a.deleted
        ? h('div', { class: 'dn-person' }, avatarEl(a, 40),
          h('div', { class: 'dn-person-text' }, h('strong', { text: a.displayName }), h('span', { class: 'muted small', text: ` @${a.username} · ID ${a.id}` }),
            h('div', { class: 'dn-chips' }, a.role ? chip(ROLE[a.role] || a.role, 'info') : null, a.banned ? chip('Conta suspensa', 'danger') : null)),
          can.openAccount && show ? h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'dn-open-account' }, on: { click: () => show('admin', { params: { userId: a.id } }) } }, 'Abrir a conta no painel') : null)
        : h('p', { class: 'muted', text: a ? `Conta excluída (#${a.id}). A cópia da mensagem e os anexos continuam guardados como evidência.` : 'Conta desconhecida.' }),
      prior ? h('p', { class: 'muted small', text: `Outras denúncias sobre mensagens desta conta: ${plural(prior.resolvida, 'resolvida', 'resolvidas')}, ${plural(prior.rejeitada, 'rejeitada', 'rejeitadas')}, ${plural(prior.abertas, 'aberta', 'abertas')}.` }) : null);

    const reports = h('section', { class: 'dn-block' },
      h('h4', { text: `Quem denunciou (${d.reports.filter((r) => !r.duplicate).length})` }),
      h('ol', { class: 'dn-reports' }, d.reports.map((r) => h('li', { class: r.duplicate ? 'dup' : null },
        h('div', { class: 'small' }, h('strong', { text: r.reporter?.username ? '@' + r.reporter.username : 'Conta excluída' }), h('span', { class: 'muted', text: ' · ' + fmtFull(r.createdAt) }),
          r.duplicate ? chip('repetida (não conta)', '') : null),
        h('p', { class: 'dn-reason-full', text: r.reason })))));

    let decide = null;
    if (c.status === 'aberta' || c.status === 'em_analise') {
      if (can.decide) {
        const ta = h('textarea', { class: 'input', rows: 3, maxLength: 500, placeholder: 'Ex.: Ofensa confirmada, mensagem apagada.', attrs: { 'aria-describedby': 'dn-dec-help', 'data-testid': 'dn-decision' } });
        const counter = h('span', { class: 'muted small dn-counter', text: '0/500' });
        ta.addEventListener('input', () => { counter.textContent = `${ta.value.length}/500`; });
        const remove = h('input', { type: 'checkbox', id: 'dn-remove', disabled: !can.removeMessage, attrs: { 'data-testid': 'dn-remove' } });
        const err = h('p', { class: 'form-error', attrs: { role: 'alert' } });
        const valid = () => { const ok = ta.value.trim().length >= 3; err.textContent = ok ? '' : 'Escreva a decisão (pelo menos 3 caracteres).'; if (!ok) ta.focus(); return ok; };
        const resolveBtn = h('button', { class: 'btn primary small', type: 'button', attrs: { 'data-testid': 'dn-resolve' }, on: { click: async (e) => {
          if (!valid()) return;
          const b = e.currentTarget;
          if (remove.checked && !(await confirmDialog({ title: 'Apagar a mensagem?', message: 'A mensagem some da conversa para todo mundo. Não dá para desfazer; a cópia e os anexos continuam guardados aqui como evidência.', confirmLabel: 'Resolver e apagar', danger: true }))) return;
          if (await act(b, 'resolve', { decision: ta.value.trim(), removeMessage: remove.checked })) toast(remove.checked ? 'Denúncia resolvida e mensagem apagada.' : 'Denúncia resolvida.');
        } } }, icon('check', 15), 'Resolver');
        const rejectBtn = h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'dn-reject' }, on: { click: async (e) => {
          if (!valid()) return;
          if (await act(e.currentTarget, 'reject', { decision: ta.value.trim() })) toast('Denúncia rejeitada.');
        } } }, 'Rejeitar (sem violação)');
        decide = h('section', { class: 'dn-block dn-decide' },
          h('h4', { text: 'Decisão' }),
          h('label', { class: 'field' }, h('span', { class: 'label', text: 'Motivo da decisão' }), ta),
          h('div', { class: 'dn-decide-row' }, h('p', { id: 'dn-dec-help', class: 'muted small', text: 'Fica no histórico de moderação. Quem denunciou vê só a situação, não este texto nem quem decidiu.' }), counter),
          h('label', { class: ['dn-check', !can.removeMessage && 'disabled'] }, remove,
            h('span', {}, h('span', { text: 'Apagar a mensagem da conversa' }), can.removeWhy ? h('span', { class: 'muted small', text: ' — ' + can.removeWhy }) : null)),
          err,
          h('div', { class: 'dn-decide-actions' }, resolveBtn, rejectBtn));
      } else {
        decide = h('div', { class: 'info-box', attrs: { 'data-testid': 'dn-cannot' } }, can.conflict || 'Esta denúncia está em análise por outra pessoa da equipe. Quando ela devolver à fila ou decidir, a situação muda aqui.');
      }
    } else {
      const outcome = c.status === 'rejeitada' ? 'Nenhuma violação encontrada.' : c.outcome === 'mensagem_removida' ? 'A mensagem foi apagada.' : 'Sem apagar a mensagem.';
      decide = h('section', { class: 'dn-block dn-closed', attrs: { 'data-testid': 'dn-closed' } },
        h('h4', { text: 'Decisão' }),
        h('p', {}, h('strong', { text: STATUS[c.status][0] }), ` ${c.decidedBy?.username ? 'por @' + c.decidedBy.username : 'pelo terminal'} em ${c.decidedAt ? fmtFull(c.decidedAt) : '—'}. ${outcome}`),
        c.decision ? h('p', { class: 'dn-reason-full', text: c.decision }) : null,
        can.reopen ? h('button', { class: 'btn secondary small', type: 'button', attrs: { 'data-testid': 'dn-reopen' }, on: { click: () => reopen(c.id) } }, icon('refresh', 15), 'Reabrir') : null);
    }

    const events = h('section', { class: 'dn-block' },
      h('h4', { text: 'Histórico deste caso' }),
      d.events.length
        ? h('ol', { class: 'admin-log' }, d.events.map((e) => h('li', { class: e.result !== 'ok' ? 'denied' : null },
          h('div', { class: 'admin-log-head' }, h('strong', { text: EVENT[e.action] || e.action }), e.result !== 'ok' ? chip('negada', 'danger') : null),
          h('div', { class: 'muted small', text: `${fmtFull(e.createdAt)} · ${e.admin}${e.detail ? ' · ' + e.detail : ''}` }),
          e.reason ? h('div', { class: 'small admin-history-note', text: 'Motivo: ' + e.reason }) : null)))
        : h('p', { class: 'muted small', text: 'Nenhuma ação ainda.' }));

    append(clear(detailView), [backBtn(), top, h('div', { class: 'dn-grid' }, h('div', { class: 'dn-col' }, message, reports), h('div', { class: 'dn-col' }, decide, author, events))]);
    detailView.querySelector('h3')?.setAttribute('tabindex', '-1');
    detailView.querySelector('h3')?.focus({ preventScroll: true });
  }

  function reopen(id) {
    const input = h('textarea', { class: 'input', rows: 3, maxLength: 500, attrs: { 'aria-label': 'Motivo para reabrir', 'data-testid': 'dn-reopen-reason' } });
    modal({
      title: 'Reabrir denúncia',
      body: [h('label', { class: 'field' }, h('span', { class: 'label', text: 'Por que reabrir?' }), input),
        h('p', { class: 'help', text: 'A decisão anterior continua no histórico. A denúncia volta para a fila.' })],
      actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Reabrir', kind: 'primary', submit: true, onClick: async ({ setError }) => {
        if (input.value.trim().length < 3) { setError('Escreva o motivo (pelo menos 3 caracteres).'); input.focus(); return false; }
        drawCase(await POST(`/api/mod/reports/${id}/reopen`, { reason: input.value.trim() })); // erro: aparece na própria janela
        toast('Denúncia reaberta.');
        return true;
      } }],
    });
  }

  // ---------------------------------------------------------------- histórico de moderação
  async function openHistory() {
    state.view = 'history';
    listView.classList.add('hidden');
    detailView.classList.remove('hidden');
    const box = h('div', { attrs: { 'aria-live': 'polite' } }, skeleton(3));
    const moreBtn = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais' });
    append(clear(detailView), [backBtn(), h('header', { class: 'dn-head' }, h('div', { class: 'dn-head-title' }, h('h3', { text: 'Histórico de moderação' })),
      h('p', { class: 'muted small', text: 'Todas as ações sobre denúncias, da mais recente para a mais antiga. Ninguém altera ou apaga este histórico.' })), box, moreBtn]);
    let offset = 0;
    const rows = [];
    const loadMore = async () => {
      try {
        const r = await GET('/api/mod/history?offset=' + offset);
        rows.push(...r.actions);
        offset += r.actions.length;
        clear(box);
        if (!rows.length) append(box, [h('div', { class: 'set-empty' }, h('strong', { text: 'Nenhuma ação ainda.' }))]);
        else {
          append(box, [h('ol', { class: 'admin-log', attrs: { 'data-testid': 'dn-history' } }, rows.map((e) => h('li', { class: e.result !== 'ok' ? 'denied' : null },
            h('div', { class: 'admin-log-head' }, h('strong', { text: EVENT[e.action] || e.action }), ' · ',
              h('button', { class: 'btn link inline', type: 'button', text: `denúncia #${e.caseId}`, on: { click: () => openCase(e.caseId) } }),
              e.target ? h('span', { class: 'muted', text: ' · autor ' + e.target }) : null, e.result !== 'ok' ? chip('negada', 'danger') : null),
            h('div', { class: 'muted small', text: `${fmtFull(e.createdAt)} · ${e.admin}${e.detail ? ' · ' + e.detail : ''}` }),
            e.reason ? h('div', { class: 'small admin-history-note', text: 'Motivo: ' + e.reason }) : null)))]);
        }
        moreBtn.classList.toggle('hidden', !r.hasMore);
      } catch (e) { append(clear(box), [errBox(e.message, loadMore)]); }
    };
    moreBtn.addEventListener('click', loadMore);
    detailView.querySelector('h3')?.setAttribute('tabindex', '-1');
    detailView.querySelector('h3')?.focus({ preventScroll: true });
    loadMore();
  }

  // Denúncia nova (ou decidida por outra pessoa da equipe) com a lista aberta: atualiza sozinha. O detalhe não é
  // redesenhado sozinho para não apagar uma decisão que esteja sendo escrita.
  let timer = 0;
  const off = on('mod-reports', () => {
    if (!listBox.isConnected) { off(); return; }
    if (state.view !== 'list') return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (listBox.isConnected && state.view === 'list') load(); }, 400);
  });
  if (params?.caseId) openCase(params.caseId); else load();
}

// ===================================================================== "Suas denúncias" (quem denunciou)
const MINE = {
  recebida: ['Recebida', 'warn', 'Na fila da equipe de moderação.'],
  em_analise: ['Em análise', 'info', 'Alguém da equipe está analisando.'],
  resolvida: ['Analisada', 'ok', 'A equipe tomou providências.'],
  rejeitada: ['Analisada', '', 'A equipe não encontrou violação das regras.'],
};
/** Lista das denúncias que a pessoa fez, com a situação de cada uma (nada de quem decidiu nem do texto da decisão). */
export function myReportsBox() {
  const box = h('div', { attrs: { 'data-testid': 'my-reports', 'aria-live': 'polite' } }, h('p', { class: 'set-empty', text: 'Carregando…' }));
  const load = async () => {
    try {
      const { reports } = await GET('/api/me/reports');
      clear(box);
      if (!reports.length) {
        append(box, [h('div', { class: 'set-empty' }, h('strong', { text: 'Você não denunciou nenhuma mensagem.' }),
          h('span', { text: 'Para denunciar, abra o menu de uma mensagem (⋯) e escolha "Denunciar mensagem".' }))]);
        return;
      }
      for (const r of reports) {
        const [label, kind, text] = MINE[r.status] || [r.status, '', ''];
        append(box, [h('div', { class: 'set-row dn-mine', attrs: { 'data-testid': 'my-report-' + r.id } },
          h('div', { class: 'set-row-text' },
            h('span', { class: 'set-row-label dn-mine-text', text: '“' + (r.excerpt || '(sem texto)') + '”' }),
            h('span', { class: 'set-row-help', text: `${r.author ? '@' + r.author + ' · ' : ''}${r.place || ''} · denunciada em ${fmtLongDate(r.createdAt)}` }),
            h('span', { class: 'set-row-help', text: text + (r.status === 'resolvida' && r.messageRemoved ? ' A mensagem foi removida.' : '') })),
          h('div', { class: 'set-row-control' }, chip(label, kind)))]);
      }
    } catch (e) {
      append(clear(box), [errBox(e.message, load)]);
    }
  };
  load();
  return box;
}
