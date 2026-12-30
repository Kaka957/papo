// Painel administrativo do Papo: visão geral, usuários, Papo Plus, banimentos, exclusão de contas, histórico e segurança.
// Só aparece para quem o servidor marca como administrador (S.me.admin), mas isso serve apenas para mostrar a aba:
// toda rota /api/admin/* confere de novo no servidor (e responde 404 para quem não é administrador), e a hierarquia
// (proprietário > administradores > contas) também é conferida lá. Os botões que este arquivo esconde para quem não
// pode usá-los são só conveniência: o servidor recusa a ação de qualquer jeito.
// Não há senha, token nem chave aqui: a autorização é a sessão da própria conta.
import { h, icon, clear, append, fmtLongDate, fmtFull } from './dom.js';
import { GET, POST, fileUrl } from './api.js';
import { avatarEl, toast, confirmDialog, modal } from './ui.js';
import { S } from './state.js';

const DAY = 86400_000;
const USER_FILTERS = [['all', 'Todas as contas'], ['plus', 'Com Plus ativo'], ['expiring', 'Plus vence em 7 dias'], ['expired', 'Plus vencido'], ['banned', 'Banidas'], ['admins', 'Administradores'], ['moderators', 'Moderadores do Papo']];
const PLUS_FILTERS = [['plus', 'Com Plus ativo'], ['expiring', 'Vencem em 7 dias'], ['expired', 'Plus vencido']];
const ACTION_LABEL = {
  grant: 'Concedido', extend: 'Estendido', set: 'Data definida', revoke: 'Removido',
  paid: 'Pagamento aprovado', refund: 'Pagamento reembolsado', chargeback: 'Pagamento contestado',
};
const PAY_LABEL = { pending: 'aguardando', declined: 'recusado', canceled: 'cancelado', approved: 'aprovado', refunded: 'reembolsado', chargeback: 'contestado' };
const SUB_LABEL = { pending: 'aguardando o primeiro pagamento', active: 'ativa', paused: 'pausada pelo provedor', canceled: 'renovação cancelada', ended: 'encerrada' };
const brl = (cents, currency = 'BRL') => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);
const SOURCE_LABEL = { admin: 'painel', cli: 'linha de comando', payment: 'pagamento' };
const LOG_LABEL = {
  'plus-grant': 'Plus concedido', 'plus-extend': 'Plus estendido', 'plus-set': 'Plus: data definida', 'plus-revoke': 'Plus removido', plus: 'Papo Plus',
  ban: 'Banimento', unban: 'Banimento retirado', delete: 'Conta excluída', admin: 'Cargo de administrador',
  'admin-add': 'Tornou-se administrador', 'admin-remove': 'Deixou de ser administrador', 'alerta-revisado': 'Alerta revisado',
  'moderator-add': 'Tornou-se moderador do Papo', 'moderator-remove': 'Deixou de ser moderador do Papo',
  'denuncia-analise': 'Denúncia: análise assumida', 'denuncia-devolvida': 'Denúncia devolvida à fila', 'denuncia-resolvida': 'Denúncia resolvida',
  'denuncia-rejeitada': 'Denúncia rejeitada', 'denuncia-reaberta': 'Denúncia reaberta',
};
const LOG_FILTERS = [['', 'Todas as ações'], ['plus', 'Papo Plus'], ['ban', 'Banimentos'], ['unban', 'Banimentos retirados'], ['delete', 'Exclusões'], ['admin', 'Cargos de administrador'], ['moderator', 'Moderadores do Papo'], ['denuncia', 'Denúncias'], ['alerta', 'Alertas revisados']];
const RESULT_LABEL = { ok: 'concluída', negado: 'negada', erro: 'erro' };
const EVENT_LABEL = {
  cadastro_bloqueado: 'Cadastro bloqueado: aparelho usado por conta banida',
  cadastros_em_excesso: 'Muitas contas criadas no mesmo aparelho',
  cadastro_ip_suspeito: 'Nova conta no mesmo IP de uma conta banida (apenas alerta)',
  login_suspensa: 'Conta banida tentou entrar',
};
const BAN_STATUS = { ativa: 'Ativo', expirada: 'Expirado', retirada: 'Retirado' };

/** Texto curto do estado do Plus (vem pronto do servidor: active/permanent/daysLeft/expired). */
export function plusStatusText(p) {
  if (!p) return 'Sem Plus';
  if (p.permanent) return 'Plus permanente';
  if (p.active) return `Plus até ${fmtLongDate(p.until)} · ${p.daysLeft} ${p.daysLeft === 1 ? 'dia' : 'dias'}`;
  if (p.expired) return `Plus vencido em ${fmtLongDate(p.until)}`;
  return 'Sem Plus';
}
const statusClass = (p) => (p?.active ? (p.permanent || p.daysLeft > 7 ? 'on' : 'soon') : p?.expired ? 'off' : 'none');
const untilText = (ms) => (ms >= 253402300799000 ? 'permanente' : ms ? fmtLongDate(ms) : '—');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const banText = (b) => (b.permanent ? 'Permanente' : `${plural(b.days, 'dia', 'dias')} · até ${fmtFull(b.until)}`);
const roleOf = (u) => (u.owner ? 'Proprietário' : u.admin ? 'Administrador' : u.moderator ? 'Moderador do Papo' : null);
const chip = (text, cls) => h('span', { class: ['plus-chip', cls], text });
const err = () => h('p', { class: 'form-error', attrs: { role: 'alert' } });
const loadingText = () => h('p', { class: 'muted small', text: 'Carregando…' });

/**
 * O que a conta logada pode fazer com `u` (o mesmo que o servidor confere em moderation.js: lá é que vale).
 * Devolve o motivo quando não pode, para o painel explicar em vez de mostrar um botão que não funciona.
 */
function permits(u, action) {
  const me = S.me;
  if (u.owner && u.id !== me.id) return 'A conta proprietária é protegida: nenhum administrador pode alterá-la.';
  if (u.id === me.id && (action === 'ban' || action === 'delete')) return action === 'ban' ? 'Você não pode banir a sua própria conta.' : 'Para excluir a sua própria conta, use Configurações › Privacidade.';
  if (action === 'admin') {
    if (!me.owner) return 'Só a conta proprietária pode dar ou tirar o cargo de administrador.';
    if (u.id === me.id) return 'A conta proprietária é sempre administradora.';
    return null;
  }
  if (u.admin && !me.owner && u.id !== me.id && action !== 'plus') return 'Só a conta proprietária pode banir ou excluir outro administrador.';
  return null;
}

/** showSettings: troca de seção nas configurações (ex.: abrir a central de denúncias). params.userId abre uma conta direto. */
export function renderAdminTab(root, showSettings = null, params = null) {
  const TABS = [
    ['overview', 'Visão geral', 'compass'], ['users', 'Usuários', 'users'], ['plus', 'Papo Plus', 'star'],
    ['bans', 'Banimentos', 'lock'], ['delete', 'Exclusão de contas', 'trash'], ['history', 'Histórico', 'file'], ['security', 'Segurança', 'shield'],
  ];
  let current = 'overview';
  const nav = h('div', { class: 'admin-tabs', attrs: { role: 'tablist', 'aria-label': 'Seções do painel' } });
  const body = h('div', { class: 'admin-body' });
  const detailView = h('div', { class: 'admin-detail hidden' });
  const header = h('section', { class: 'settings-section admin-top' },
    h('div', { class: 'admin-title' },
      h('h2', { text: 'Painel administrativo' }),
      chip(S.me.owner ? 'Proprietário' : 'Administrador', S.me.owner ? 'owner' : 'on')),
    h('p', { class: 'muted', text: 'Contas, Papo Plus, banimentos e exclusões. Tudo o que é feito aqui fica no histórico administrativo, com quem fez, quando e o motivo.' }),
    nav);
  root.append(header, body, detailView);

  const tabBtns = TABS.map(([id, label, ic]) => h('button', {
    class: 'admin-tab', type: 'button', dataset: { atab: id }, attrs: { role: 'tab', 'aria-selected': 'false', 'data-testid': 'admin-tab-' + id },
    on: { click: () => show(id) },
  }, icon(ic, 16), h('span', { text: label })));
  nav.append(...tabBtns);

  function show(id) {
    current = id;
    for (const b of tabBtns) b.setAttribute('aria-selected', String(b.dataset.atab === id));
    detailView.classList.add('hidden');
    header.classList.remove('hidden');
    body.classList.remove('hidden');
    clear(body);
    ({ overview, users: () => userList(body, { filters: USER_FILTERS }), plus: plusTab, bans: bansTab, delete: deleteTab, history: historyTab, security: securityTab })[id]();
  }

  // ------------------------------------------------------------ lista de contas (reutilizada em várias abas)
  function userList(parent, { filters, initial = filters[0][0], intro = null, onPick = (u) => openDetail(u.id) }) {
    const state = { q: '', filter: initial, offset: 0, users: [], hasMore: false, seq: 0 };
    const list = h('div', { class: 'admin-list', attrs: { 'data-testid': 'admin-list', 'aria-live': 'polite' } });
    const more = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais', on: { click: () => load(true) } });
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Nome de usuário, nome de exibição ou ID', maxLength: 64,
      attrs: { 'aria-label': 'Buscar contas', 'data-testid': 'admin-search' } });
    const filter = h('select', { class: 'input admin-filter', attrs: { 'aria-label': 'Filtrar contas', 'data-testid': 'admin-filter' } },
      filters.map(([v, t]) => h('option', { value: v, text: t, selected: v === initial })));
    parent.append(h('section', { class: 'settings-section' }, intro,
      h('div', { class: 'admin-search' }, icon('search', 16), search, filters.length > 1 ? filter : null), list, more));

    async function load(append = false) {
      const seq = ++state.seq;
      if (!append) { state.offset = 0; state.users = []; clear(list).append(loadingText()); }
      try {
        const p = new URLSearchParams({ q: state.q, filter: state.filter, offset: String(state.offset) });
        const r = await GET('/api/admin/users?' + p);
        if (seq !== state.seq) return; // outra busca começou depois desta
        state.users.push(...r.users);
        state.offset += r.users.length;
        state.hasMore = r.hasMore;
        draw();
      } catch (e) { if (seq === state.seq) clear(list).append(h('p', { class: 'form-error', text: e.message })); }
    }
    function draw() {
      clear(list);
      if (!state.users.length) list.append(h('p', { class: 'muted', text: state.q ? 'Nenhuma conta encontrada.' : 'Nenhuma conta neste filtro.' }));
      for (const u of state.users) {
        const role = roleOf(u);
        list.append(h('button', { class: 'admin-row', type: 'button', attrs: { 'data-testid': 'admin-user-' + u.id }, on: { click: () => onPick(u) } },
          avatarEl(u, 36),
          h('div', { class: 'admin-who' },
            h('strong', { class: 'ellipsis', text: u.displayName }),
            h('span', { class: 'muted small ellipsis', text: `@${u.username} · ID ${u.id}${role ? ' · ' + role.toLowerCase() : ''}` })),
          u.banned ? chip(u.banned.permanent ? 'Banida' : `Banida até ${fmtLongDate(u.banned.until)}`, 'off') : null,
          chip(plusStatusText(u.plus), statusClass(u.plus)),
          icon('chevronRight', 16)));
      }
      more.classList.toggle('hidden', !state.hasMore);
    }
    let t = 0;
    search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.q = search.value.trim(); load(); }, 250); });
    filter.addEventListener('change', () => { state.filter = filter.value; load(); });
    load();
    setTimeout(() => search.focus(), 30);
  }

  // ------------------------------------------------------------ visão geral
  async function overview() {
    const stats = h('div', { class: 'admin-stats', attrs: { 'data-testid': 'admin-stats' } }, loadingText());
    const recent = h('div', {});
    const warn = h('div', {});
    body.append(warn, h('section', { class: 'settings-section' }, stats), h('section', { class: 'settings-section' }, h('h4', { text: 'Ações recentes' }), recent));
    try {
      const o = await GET('/api/admin/overview');
      const stat = (label, n, go) => (go
        ? h('button', { class: 'admin-stat clickable', type: 'button', attrs: { 'aria-label': `${label}: ${n} — abrir` }, on: { click: go } }, h('strong', { text: String(n) }), h('span', { text: label }))
        : h('div', { class: 'admin-stat' }, h('strong', { text: String(n) }), h('span', { text: label })));
      clear(stats).append(
        stat('Contas', o.users, () => show('users')), stat('Novas em 7 dias', o.newWeek), stat('Ativas em 24 h', o.activeDay),
        stat('Plus ativos', o.plusActive, () => show('plus')), stat('Plus permanentes', o.plusPermanent),
        stat('Plus vencem em 7 dias', o.plusExpiringWeek, () => show('plus')),
        stat('Banidas agora', o.banned, () => show('bans')), stat('Alertas abertos', o.securityOpen, () => show('security')),
        stat('Denúncias pendentes', o.reportsPending ?? 0, showSettings ? () => showSettings('denuncias') : null));
      if (!o.me.ownerConfigured) {
        warn.append(h('div', { class: 'info-box warn', attrs: { 'data-testid': 'admin-owner-warning' } }, h('strong', { text: 'Proprietário não definido. ' }),
          'Defina a conta proprietária no servidor (variável OWNER_USER_ID com o ID da conta, ou o comando "npm run admin -- tornar-dono <usuario>"). ',
          'A conta proprietária tem controle total e não pode ser alterada por outros administradores.'));
      }
      drawActions(recent, o.recent, 'Nenhuma ação registrada ainda.');
    } catch (e) { clear(stats).append(h('p', { class: 'form-error', text: e.message })); }
  }

  function drawActions(parent, actions, empty) {
    clear(parent);
    if (!actions.length) { parent.append(h('p', { class: 'muted', text: empty })); return; }
    parent.append(h('ol', { class: 'admin-log', attrs: { 'data-testid': 'admin-log' } }, actions.map((a) => h('li', { class: a.result !== 'ok' ? 'denied' : null },
      h('div', { class: 'admin-log-head' },
        h('strong', { text: LOG_LABEL[a.action] || a.action }),
        a.target ? h('span', {}, ' · ', a.targetId && !/^conta excluída/.test(a.target)
          ? h('button', { class: 'btn link inline', type: 'button', text: a.target, on: { click: () => openDetail(a.targetId) } })
          : h('span', { text: a.target })) : null,
        a.caseId && showSettings ? h('span', {}, ' · ', h('button', { class: 'btn link inline', type: 'button', text: `denúncia #${a.caseId}`, on: { click: () => showSettings('denuncias', { params: { caseId: a.caseId } }) } })) : null,
        a.result !== 'ok' ? chip(RESULT_LABEL[a.result] || a.result, 'off') : null),
      h('div', { class: 'muted small', text: `${fmtFull(a.createdAt)} · por ${a.admin}${a.detail ? ' · ' + a.detail : ''}` }),
      a.reason ? h('div', { class: 'small admin-history-note', text: 'Motivo: ' + a.reason }) : null))));
  }

  // ------------------------------------------------------------ Papo Plus
  async function plusTab() {
    const perks = h('ul', { class: 'admin-perks' }, h('li', { class: 'muted', text: 'Carregando…' }));
    body.append(h('section', { class: 'settings-section' },
      h('h3', { text: 'Como o Papo Plus funciona' }),
      h('p', { class: 'muted', text: 'O Plus libera benefícios na conta enquanto estiver ativo. Os limites são conferidos pelo servidor em cada envio, então valem no site, no aplicativo e na API.' }),
      perks,
      S.billing?.available
        ? h('div', { class: 'info-box' }, h('strong', { text: 'Pagamentos: ' }),
          'a assinatura pelo aplicativo está ligada. Cada pagamento confirmado pelo provedor soma um período pago, separado da concessão da equipe — vale o maior. ',
          'Reembolso ou contestação tiram só o período daquele pagamento; a concessão da equipe nunca é afetada. Pagamentos não são alterados por aqui.')
        : h('div', { class: 'info-box' }, h('strong', { text: 'Pagamentos: ' }),
          'a assinatura pelo aplicativo ainda não está disponível (nenhum provedor de pagamento configurado no servidor). Por enquanto o Plus é concedido por aqui (ou pela linha de comando do servidor), por um número de dias, até uma data ou de forma permanente.'),
      h('p', { class: 'muted small', text: 'Para conceder, remover ou mudar o prazo, abra a conta na lista abaixo.' })));
    userList(body, { filters: PLUS_FILTERS, intro: h('h4', { text: 'Contas com Plus' }) });
    try {
      const r = await GET('/api/me/plus');
      clear(perks).append(r.perks.map((p) => h('li', {}, icon('check', 14), h('span', { text: typeof p === 'string' ? p : `${p.title || p.label}${p.text || p.description ? ' — ' + (p.text || p.description) : ''}` }))));
    } catch { clear(perks); }
  }

  // ------------------------------------------------------------ banimentos
  function bansTab() {
    const state = { status: 'active', offset: 0, rows: [], hasMore: false };
    const list = h('div', { class: 'admin-list', attrs: { 'data-testid': 'admin-bans' } });
    const more = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais', on: { click: () => load(true) } });
    const sel = h('select', { class: 'input admin-filter', attrs: { 'aria-label': 'Filtrar banimentos', 'data-testid': 'admin-bans-filter' } },
      h('option', { value: 'active', text: 'Ativos agora' }), h('option', { value: 'all', text: 'Todos (inclui expirados e retirados)' }));
    sel.addEventListener('change', () => { state.status = sel.value; load(); });
    body.append(h('section', { class: 'settings-section' },
      h('p', { class: 'muted', text: 'Para banir, abra a conta em "Usuários". Banimentos temporários terminam sozinhos na data indicada; você também pode retirar um banimento a qualquer momento.' }),
      h('div', { class: 'admin-search' }, sel), list, more));
    async function load(append = false) {
      if (!append) { state.offset = 0; state.rows = []; clear(list).append(loadingText()); }
      try {
        const r = await GET(`/api/admin/bans?status=${state.status}&offset=${state.offset}`);
        state.rows.push(...r.bans); state.offset += r.bans.length; state.hasMore = r.hasMore;
        clear(list);
        if (!state.rows.length) list.append(h('p', { class: 'muted', text: state.status === 'active' ? 'Nenhuma conta banida agora.' : 'Nenhum banimento registrado.' }));
        for (const b of state.rows) {
          list.append(h('button', { class: 'admin-row', type: 'button', attrs: { 'data-testid': 'admin-ban-' + b.id }, on: { click: () => openDetail(b.userId) } },
            h('div', { class: 'admin-who' },
              h('strong', { class: 'ellipsis', text: `${b.displayName} (@${b.username})` }),
              h('span', { class: 'muted small ellipsis', text: `${banText(b)} · desde ${fmtFull(b.createdAt)}${b.by ? ' · por @' + b.by : ''}` }),
              h('span', { class: 'small ellipsis', text: 'Motivo: ' + b.reason })),
            chip(BAN_STATUS[b.status] || b.status, b.status === 'ativa' ? 'off' : 'none'),
            icon('chevronRight', 16)));
        }
        more.classList.toggle('hidden', !state.hasMore);
      } catch (e) { clear(list).append(h('p', { class: 'form-error', text: e.message })); }
    }
    load();
  }

  // ------------------------------------------------------------ exclusão de contas
  function deleteTab() {
    body.append(h('section', { class: 'settings-section' },
      h('div', { class: 'info-box danger' }, h('strong', { text: 'Exclusão definitiva. ' }),
        'Apaga a conta e os dados pessoais (perfil, fotos, mensagens, servidores próprios, amizades, sessões). Não dá para desfazer. ',
        'Registros exigidos por lei (registros de acesso e denúncias) são mantidos pelo prazo legal, sem o perfil. ',
        'Procure a conta abaixo: os dados dela aparecem antes de qualquer confirmação.')));
    userList(body, { filters: [['all', 'Todas']], intro: h('h4', { text: 'Escolha a conta' }), onPick: (u) => openDetail(u.id, { focus: 'delete' }) });
  }

  // ------------------------------------------------------------ histórico administrativo (só leitura)
  function historyTab() {
    const state = { action: '', offset: 0, rows: [], hasMore: false, seq: 0 };
    const list = h('div', {});
    const more = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais', on: { click: () => load(true) } });
    const sel = h('select', { class: 'input admin-filter', attrs: { 'aria-label': 'Filtrar ações', 'data-testid': 'admin-log-filter' } }, LOG_FILTERS.map(([v, t]) => h('option', { value: v, text: t })));
    sel.addEventListener('change', () => { state.action = sel.value; load(); });
    body.append(h('section', { class: 'settings-section' },
      h('p', { class: 'muted', text: 'Registro protegido: ninguém consegue alterar ou apagar estas linhas pelo Papo. Tentativas negadas também aparecem aqui.' }),
      h('div', { class: 'admin-search' }, sel), list, more));
    async function load(append = false) {
      const seq = ++state.seq; // trocar o filtro antes de a carga anterior voltar: só a última resposta vale
      if (!append) { state.offset = 0; state.rows = []; clear(list).append(loadingText()); }
      try {
        const r = await GET(`/api/admin/actions?offset=${state.offset}${state.action ? '&action=' + state.action : ''}`);
        if (seq !== state.seq) return;
        state.rows.push(...r.actions); state.offset += r.actions.length; state.hasMore = r.hasMore;
        drawActions(list, state.rows, 'Nenhuma ação neste filtro.');
        more.classList.toggle('hidden', !state.hasMore);
      } catch (e) { if (seq === state.seq) clear(list).append(h('p', { class: 'form-error', text: e.message })); }
    }
    load();
  }

  // ------------------------------------------------------------ segurança (tentativas de contornar banimentos)
  function securityTab() {
    const state = { status: 'open' };
    const list = h('div', { class: 'admin-list', attrs: { 'data-testid': 'admin-security' } });
    const sel = h('select', { class: 'input admin-filter', attrs: { 'aria-label': 'Filtrar alertas' } },
      h('option', { value: 'open', text: 'Não revisados' }), h('option', { value: 'all', text: 'Todos' }));
    sel.addEventListener('change', () => { state.status = sel.value; load(); });
    body.append(h('section', { class: 'settings-section' },
      h('div', { class: 'info-box' },
        'O Papo identifica o aparelho por um cookie protegido (o servidor guarda só um código embaralhado, nunca o valor) e usa o IP apenas como sinal extra. ',
        'Um aparelho usado por uma conta banida não consegue criar contas novas. ',
        h('strong', { text: 'IP sozinho nunca bloqueia ninguém' }),
        ': várias pessoas podem dividir o mesmo IP (casa, escola, operadora). Avalie cada alerta antes de agir.'),
      h('div', { class: 'admin-search' }, sel), list));
    async function load() {
      clear(list).append(loadingText());
      try {
        const { events } = await GET('/api/admin/security?status=' + state.status);
        clear(list);
        if (!events.length) list.append(h('p', { class: 'muted', text: state.status === 'open' ? 'Nenhum alerta para revisar.' : 'Nenhum alerta registrado.' }));
        for (const e of events) {
          const who = (x, label) => (x ? h('span', {}, label, h('button', { class: 'btn link inline', type: 'button', text: '@' + (x.username || 'conta excluída'), disabled: !x.username, on: { click: () => openDetail(x.id) } })) : null);
          const review = h('button', { class: 'btn secondary small', type: 'button', text: 'Marcar como revisado', on: { click: async () => {
            review.disabled = true;
            try { await POST(`/api/admin/security/${e.id}/review`); toast('Alerta marcado como revisado.', 'success'); load(); } catch (ex) { toast(ex.message, 'error'); review.disabled = false; }
          } } });
          list.append(h('div', { class: 'admin-event', attrs: { 'data-testid': 'admin-event-' + e.id } },
            icon('alert', 18),
            h('div', { class: 'admin-who' },
              h('strong', { text: EVENT_LABEL[e.kind] || e.kind }),
              h('span', { class: 'muted small' }, fmtFull(e.createdAt), who(e.user, ' · conta: '), who(e.related, ' · relacionada: ')),
              e.detail ? h('span', { class: 'muted small', text: e.detail }) : null,
              e.reviewedAt ? h('span', { class: 'muted small', text: `Revisado em ${fmtFull(e.reviewedAt)}${e.reviewer ? ' por @' + e.reviewer : ''}` }) : null),
            e.reviewedAt ? null : review));
        }
      } catch (ex) { clear(list).append(h('p', { class: 'form-error', text: ex.message })); }
    }
    load();
  }

  // ------------------------------------------------------------ detalhe da conta
  async function openDetail(id, { focus = null } = {}) {
    header.classList.add('hidden');
    body.classList.add('hidden');
    detailView.classList.remove('hidden');
    clear(detailView).append(loadingText());
    try { drawDetail(await GET('/api/admin/users/' + id), focus); } catch (e) { clear(detailView).append(backBtn(), h('p', { class: 'form-error', text: e.message })); }
  }
  const backBtn = () => h('button', { class: 'btn link small admin-back', type: 'button', on: { click: () => show(current) } }, icon('chevronLeft', 16), 'Voltar');

  function drawDetail(d, focus = null) {
    const { user: u, history, ban, bans, signals, actions, billing } = d;
    const p = u.plus;
    const sections = [];
    const role = roleOf(u);

    // perfil (o que a própria pessoa mostra) + dados da conta
    const banner = h('div', { class: 'admin-banner', style: { background: u.accentColor || null } }, u.banner ? h('img', { src: fileUrl(u.banner), alt: '' }) : null);
    sections.push(h('section', { class: 'settings-section admin-profile', attrs: { 'data-testid': 'admin-profile' } },
      banner,
      h('div', { class: 'admin-head' },
        avatarEl(u, 72),
        h('div', { class: 'admin-who' },
          h('h2', { class: 'ellipsis', text: u.displayName }),
          h('span', { class: 'muted', text: `@${u.username} · ID ${u.id}` }),
          h('div', { class: 'admin-chips' },
            role ? chip(role, u.owner ? 'owner' : 'on') : null,
            ban ? chip(ban.permanent ? 'Banida permanentemente' : 'Banida', 'off') : chip('Conta ativa', 'ok'),
            chip(plusStatusText(p), statusClass(p))))),
      u.customStatus ? h('p', { class: 'admin-custom-status', text: u.customStatus }) : null,
      u.bio ? h('div', { class: 'admin-bio' }, h('span', { class: 'label', text: 'Sobre mim' }), h('p', { text: u.bio })) : null,
      h('dl', { class: 'admin-facts' },
        fact('Conta criada', fmtFull(u.createdAt)),
        fact('E-mail', u.hasEmail ? 'cadastrado (não exibido)' : 'não cadastrado'),
        fact('Servidores', `${u.counts.servers} (dono de ${u.counts.owned})`),
        fact('Mensagens', String(u.counts.messages)),
        fact('Sessões abertas', String(u.counts.sessions))),
      u.id === S.me.id ? h('p', { class: 'muted small', text: 'Esta é a sua conta.' }) : null));

    sections.push(banSection(u, ban, bans));
    sections.push(plusSection(u, p, history, billing));
    if (signals.sameDevice.length || signals.sameIp.length) sections.push(signalSection(signals));
    sections.push(moderatorSection(u, ban));
    sections.push(roleSection(u));
    sections.push(h('section', { class: 'settings-section' }, h('h4', { text: 'Histórico administrativo desta conta' }), (() => { const x = h('div'); drawActions(x, actions, 'Nenhuma ação registrada.'); return x; })()));
    sections.push(deleteSection(u, ban));

    clear(detailView).append(backBtn(), ...sections.filter(Boolean));
    if (focus === 'delete') detailView.querySelector('[data-testid="admin-danger"]')?.scrollIntoView({ block: 'start' });
  }
  const fact = (k, val) => h('div', {}, h('dt', { text: k }), h('dd', { text: val }));
  const reload = async (id) => drawDetail(await GET('/api/admin/users/' + id));

  // ---- banimento
  function banSection(u, ban, bans) {
    const denied = permits(u, 'ban');
    const sec = h('section', { class: 'settings-section', attrs: { 'data-testid': 'admin-ban-section' } }, h('h3', { text: 'Banimento' }));
    if (ban) {
      const unbanReason = h('input', { class: 'input', maxLength: 500, placeholder: 'Motivo da retirada (opcional)', attrs: { 'aria-label': 'Motivo da retirada', 'data-testid': 'admin-unban-reason' } });
      const e = err();
      const unban = h('button', { class: 'btn primary', type: 'button', text: 'Retirar banimento', attrs: { 'data-testid': 'admin-unban' }, on: { click: async () => {
        if (!(await confirmDialog({ title: 'Retirar banimento', message: `${u.displayName} poderá entrar de novo imediatamente. Isso fica no histórico.`, confirmLabel: 'Retirar banimento' }))) return;
        unban.disabled = true; e.textContent = '';
        try { drawDetail(await POST(`/api/admin/users/${u.id}/unban`, { reason: unbanReason.value.trim() })); toast('Banimento retirado.', 'success'); } catch (ex) { e.textContent = ex.message; unban.disabled = false; }
      } } });
      sec.append(
        h('div', { class: 'admin-status banned', attrs: { 'data-testid': 'admin-ban-status' } }, icon('lock', 20),
          h('div', {},
            h('strong', { text: ban.permanent ? 'Banida permanentemente' : `Banida até ${fmtFull(ban.until)}` }),
            h('div', { class: 'small', text: `Desde ${fmtFull(ban.createdAt)}${ban.permanent ? '' : ` · ${plural(ban.days, 'dia', 'dias')}`}` }),
            h('div', { class: 'small', text: 'Motivo: ' + ban.reason }))),
        denied ? h('p', { class: 'muted small', text: denied }) : h('div', { class: 'admin-actions admin-unban' }, unbanReason, unban),
        e);
    } else if (denied) {
      sec.append(h('p', { class: 'muted', attrs: { 'data-testid': 'admin-ban-denied' }, text: denied }));
    } else {
      sec.append(banForm(u));
    }
    if (bans.length) {
      sec.append(h('h4', { text: 'Histórico de banimentos' }), h('ol', { class: 'admin-history', attrs: { 'data-testid': 'admin-ban-history' } }, bans.map((b) => h('li', {},
        h('strong', { text: b.permanent ? 'Permanente' : plural(b.days, 'dia', 'dias') }), ' ', chip(BAN_STATUS[b.status] || b.status, b.status === 'ativa' ? 'off' : 'none'),
        h('div', { class: 'muted small', text: `${fmtFull(b.createdAt)}${b.by ? ' · por @' + b.by : ''}${b.until ? ' · até ' + fmtFull(b.until) : ''}` }),
        h('div', { class: 'small admin-history-note', text: 'Motivo: ' + b.reason }),
        b.liftedAt ? h('div', { class: 'muted small', text: `Retirado em ${fmtFull(b.liftedAt)}${b.liftedBy ? ' por @' + b.liftedBy : ''}${b.liftReason ? ' — ' + b.liftReason : ''}` }) : null))));
    }
    return sec;
  }

  function banForm(u) {
    const OPTIONS = [['1', '1 dia'], ['7', '7 dias'], ['30', '30 dias'], ['custom', 'Personalizado'], ['permanent', 'Permanente']];
    let choice = '7';
    const custom = h('input', { class: 'input admin-days', type: 'number', min: 1, max: 36500, step: 1, value: 14, disabled: true, attrs: { 'aria-label': 'Dias de banimento', 'data-testid': 'admin-ban-days' } });
    const reason = h('textarea', { class: 'input', rows: 3, maxLength: 500, placeholder: 'Obrigatório. Ex.: ofensas repetidas no servidor X após aviso.', attrs: { 'aria-label': 'Motivo do banimento', 'data-testid': 'admin-ban-reason' } });
    const e = err();
    const opts = h('div', { class: 'admin-seg', attrs: { role: 'radiogroup', 'aria-label': 'Duração' } }, OPTIONS.map(([v, label]) => h('button', {
      class: 'admin-seg-btn', type: 'button', attrs: { role: 'radio', 'aria-checked': String(v === choice), 'data-testid': 'admin-ban-opt-' + v },
      on: { click: (ev) => {
        choice = v;
        for (const b of opts.children) b.setAttribute('aria-checked', String(b === ev.currentTarget));
        custom.disabled = v !== 'custom';
        if (v === 'custom') custom.focus();
      } },
    }, label)));
    const submit = h('button', { class: 'btn danger', type: 'button', text: 'Revisar banimento…', attrs: { 'data-testid': 'admin-ban-review' }, on: { click: review } });

    async function review() {
      e.textContent = '';
      const r = reason.value.trim();
      let days = null;
      if (choice === 'custom') {
        days = Number(custom.value);
        if (!Number.isInteger(days) || days < 1 || days > 36500) { e.textContent = 'Informe um número inteiro de dias, de 1 a 36500.'; custom.focus(); return; }
      } else if (choice !== 'permanent') days = Number(choice);
      if (r.length < 3) { e.textContent = 'Escreva o motivo do banimento (pelo menos 3 caracteres). Ele aparece para a pessoa e fica no histórico.'; reason.focus(); return; }
      const permanent = choice === 'permanent';
      // Resumo antes de confirmar (a data final exata é calculada pelo servidor na hora da confirmação).
      const summary = h('dl', { class: 'admin-facts admin-summary', attrs: { 'data-testid': 'admin-ban-summary' } },
        fact('Conta', `${u.displayName} (@${u.username}) · ID ${u.id}`),
        fact('Duração', permanent ? 'Permanente (até alguém retirar)' : plural(days, 'dia', 'dias')),
        fact('Liberação', permanent ? 'Não há data de liberação' : `por volta de ${fmtFull(Date.now() + days * DAY)}`),
        fact('Motivo', r));
      const ok = await new Promise((resolve) => {
        let yes = false;
        modal({
          title: 'Confirmar banimento',
          body: [summary, h('ul', { class: 'admin-consequences' },
            h('li', { text: 'A pessoa é desconectada agora, em todos os aparelhos.' }),
            h('li', { text: 'Todas as sessões são encerradas e ela não consegue entrar até o fim do banimento.' }),
            h('li', { text: 'Ela verá a tela "Sua conta foi suspensa" com o motivo e a data de liberação.' }),
            h('li', { text: 'Novas contas criadas no mesmo aparelho são bloqueadas enquanto durar.' }))],
          actions: [{ label: 'Cancelar', kind: 'link' }, { label: permanent ? 'Banir permanentemente' : 'Banir conta', kind: 'danger', onClick: () => { yes = true; } }],
          onClose: () => resolve(yes),
        });
      });
      if (!ok) return;
      submit.disabled = true;
      try {
        drawDetail(await POST(`/api/admin/users/${u.id}/ban`, permanent ? { permanent: true, reason: r } : { days, reason: r }));
        toast('Conta banida. A pessoa foi desconectada.', 'success');
      } catch (ex) { e.textContent = ex.message; submit.disabled = false; }
    }

    return h('div', { class: 'admin-ban-form', attrs: { 'data-testid': 'admin-ban-form' } },
      h('span', { class: 'label', text: 'Duração' }), opts,
      h('label', { class: 'admin-inline admin-custom' }, custom, h('span', { text: 'dias (personalizado)' })),
      h('label', { class: 'field' }, h('span', { class: 'label', text: 'Motivo (obrigatório)' }), reason),
      e, h('div', { class: 'admin-actions' }, submit));
  }

  // ---- Papo Plus
  function plusSection(u, p, history, billing) {
    const denied = permits(u, 'plus');
    const now = Date.now();
    const grantActive = (p.grantUntil || 0) > now;
    const paidActive = (p.paidUntil || 0) > now;
    const sec = h('section', { class: 'settings-section', attrs: { 'data-testid': 'admin-plus-section' } },
      h('h3', { text: 'Papo Plus' }),
      h('div', { class: ['admin-status', statusClass(p)], attrs: { 'data-testid': 'admin-status' } },
        icon('star', 20), h('div', {}, h('strong', { text: plusStatusText(p) }),
          p.active && !p.permanent ? h('span', { class: 'muted small', text: ` · termina em ${fmtFull(p.until)}` }) : null)),
      // de onde vem: a concessão da equipe e o período pago correm separados; vale o maior
      h('dl', { class: 'admin-facts', attrs: { 'data-testid': 'admin-plus-origin' } },
        fact('Concessão da equipe', grantActive ? (p.grantPermanent ? 'permanente' : 'até ' + fmtFull(p.grantUntil)) : 'nenhuma ativa'),
        fact('Período pago', paidActive ? 'até ' + fmtFull(p.paidUntil) : 'nenhum ativo')));
    if (denied) { sec.append(h('p', { class: 'muted small', text: denied })); } else {
      const note = h('input', { class: 'input', type: 'text', maxLength: 300, placeholder: 'Motivo (opcional) — fica no histórico', attrs: { 'aria-label': 'Motivo', 'data-testid': 'admin-note' } });
      const days = h('input', { class: 'input admin-days', type: 'number', min: 1, max: 36500, step: 1, value: 30, attrs: { 'aria-label': 'Dias', 'data-testid': 'admin-days' } });
      const date = h('input', { class: 'input', type: 'date', attrs: { 'aria-label': 'Data de término', 'data-testid': 'admin-date' } });
      date.min = new Date(Date.now() + DAY).toISOString().slice(0, 10);
      const e = err();
      const run = async (b, done) => {
        e.textContent = '';
        for (const x of sec.querySelectorAll('button')) x.disabled = true;
        try {
          await POST(`/api/admin/users/${u.id}/plus`, { ...b, note: note.value.trim() });
          toast(done, 'success');
          await reload(u.id);
        } catch (ex) {
          e.textContent = ex.message;
          for (const x of sec.querySelectorAll('button')) x.disabled = false;
        }
      };
      const grant = () => {
        const n = Number(days.value);
        if (!Number.isInteger(n) || n < 1 || n > 36500) { e.textContent = 'Informe um número inteiro de dias, de 1 a 36500.'; days.focus(); return; }
        run({ action: 'grant', days: n }, p.active ? `Plus estendido em ${plural(n, 'dia', 'dias')}.` : `Plus concedido por ${plural(n, 'dia', 'dias')}.`);
      };
      const setDate = () => {
        if (!date.value) { e.textContent = 'Escolha a data de término.'; date.focus(); return; }
        const [y, m, dd] = date.value.split('-').map(Number);
        const until = new Date(y, m - 1, dd, 23, 59, 59).getTime(); // fim do dia escolhido (horário deste computador)
        run({ action: 'set', until }, `Plus vale até ${fmtLongDate(until)}.`);
      };
      const permanent = async () => {
        if (!(await confirmDialog({ title: 'Plus permanente', message: `${u.displayName} terá o Papo Plus sem data de término, até alguém remover.`, confirmLabel: 'Conceder permanente' }))) return;
        run({ action: 'grant', permanent: true }, 'Plus permanente concedido.');
      };
      const revoke = async () => {
        const message = paidActive
          ? `Remove só a concessão da equipe. O período pago por ${u.displayName} continua até ${fmtFull(p.paidUntil)}. Isso fica registrado no histórico.`
          : `${u.displayName} perde os benefícios agora. Isso fica registrado no histórico.`;
        if (!(await confirmDialog({ title: paidActive ? 'Remover a concessão da equipe' : 'Remover Papo Plus', message, confirmLabel: paidActive ? 'Remover concessão' : 'Remover Plus', danger: true }))) return;
        run({ action: 'revoke' }, paidActive ? 'Concessão da equipe removida; o período pago continua.' : 'Plus removido.');
      };
      // append() do dom.js: pula os itens condicionais vazios (o append nativo escreveria "null" na tela)
      append(sec, [
        h('h4', { text: grantActive ? 'Estender a concessão' : 'Conceder' }),
        h('div', { class: 'admin-actions' },
          h('div', { class: 'admin-presets' }, [7, 30, 90, 365].map((n) => h('button', { class: 'btn secondary small', type: 'button', text: n === 365 ? '1 ano' : `${n} dias`, on: { click: () => { days.value = n; } } }))),
          h('label', { class: 'admin-inline' }, days, h('span', { text: 'dias' })),
          h('button', { class: 'btn primary', type: 'button', text: grantActive ? (p.grantPermanent ? 'Já é permanente' : 'Somar dias') : 'Conceder', disabled: !!p.grantPermanent, attrs: { 'data-testid': 'admin-grant' }, on: { click: grant } })),
        grantActive && !p.grantPermanent ? h('p', { class: 'help', text: 'Os dias são somados ao prazo atual da concessão.' }) : null,
        paidActive ? h('p', { class: 'help', text: 'Esta conta tem período pago: a concessão corre à parte e vale o prazo maior.' }) : null,
        h('h4', { text: 'Definir a data de término' }),
        h('div', { class: 'admin-actions' }, date, h('button', { class: 'btn secondary', type: 'button', text: 'Definir data', attrs: { 'data-testid': 'admin-set' }, on: { click: setDate } })),
        h('h4', { text: 'Outras ações' }),
        h('div', { class: 'admin-actions' },
          !p.grantPermanent ? h('button', { class: 'btn secondary', type: 'button', text: 'Tornar permanente', attrs: { 'data-testid': 'admin-permanent' }, on: { click: permanent } }) : null,
          grantActive ? h('button', { class: 'btn danger-outline', type: 'button', text: paidActive ? 'Remover concessão da equipe' : 'Remover Plus', attrs: { 'data-testid': 'admin-revoke' }, on: { click: revoke } }) : null),
        paidActive && !grantActive ? h('p', { class: 'help', attrs: { 'data-testid': 'admin-paid-note' }, text: 'O Plus desta conta é pago: ele termina pelo provedor de pagamento (cancelamento ou reembolso), não por este painel.' }) : null,
        h('label', { class: 'field admin-note' }, h('span', { class: 'label', text: 'Motivo' }), note),
        e]);
    }
    sec.append(h('h4', { text: 'Histórico do Plus' }),
      history.length
        ? h('ol', { class: 'admin-history', attrs: { 'data-testid': 'admin-history' } }, history.map((g) => h('li', {},
          h('strong', { text: ACTION_LABEL[g.action] || g.action }),
          h('span', { text: historyDetail(g) }),
          h('span', { class: 'muted small', text: ` · ${fmtFull(g.createdAt)} · por ${g.by ? '@' + g.by : SOURCE_LABEL[g.source] || g.source}` }),
          g.note ? h('div', { class: 'muted small admin-history-note', text: g.note }) : null)))
        : h('p', { class: 'muted', text: 'Nenhuma alteração registrada.' }));
    sec.append(billingBlock(billing));
    return sec;
  }

  function historyDetail(g) {
    if (g.action === 'revoke') return '';
    if (g.action === 'paid') return ` — período pago até ${untilText(g.until)}${g.paymentId ? ` · pagamento nº ${g.paymentId}` : ''}`;
    if (g.action === 'refund' || g.action === 'chargeback') return ` — ${g.until > 0 ? 'período pago agora até ' + untilText(g.until) : 'sem período pago'}${g.paymentId ? ` · pagamento nº ${g.paymentId}` : ''}`;
    return ` — até ${untilText(g.until)}`;
  }

  // Assinatura e pagamentos: só leitura (o que o provedor confirmou). A referência do provedor serve para conferir
  // no painel dele; nada aqui muda pagamentos.
  function billingBlock(b) {
    const box = h('div', { attrs: { 'data-testid': 'admin-billing' } }, h('h4', { text: 'Assinatura e pagamentos' }));
    if (!b || (!b.subscription && !b.payments.length)) {
      box.append(h('p', { class: 'muted', text: b?.available ? 'Nenhum pagamento registrado.' : 'Nenhum pagamento registrado (a assinatura pelo aplicativo não está ligada).' }));
      return box;
    }
    const s = b.subscription;
    if (s) {
      box.append(h('dl', { class: 'admin-facts' },
        fact('Assinatura', `${s.plan} · ${SUB_LABEL[s.status] || s.status}`),
        fact('Provedor', `${s.provider || '—'}${s.providerRef ? ' · ' + s.providerRef : ''}`),
        s.nextChargeAt ? fact('Próxima cobrança (provedor)', fmtFull(s.nextChargeAt)) : null,
        s.canceledAt ? fact('Cancelada em', fmtFull(s.canceledAt)) : null));
    }
    if (b.payments.length) {
      box.append(h('ol', { class: 'admin-history', attrs: { 'data-testid': 'admin-payments' } }, b.payments.map((x) => h('li', {},
        h('strong', { text: `Nº ${x.id} · ${x.plan} · ${brl(x.amountCents, x.currency || 'BRL')}` }),
        h('span', { text: ` — ${x.inReview ? 'em análise' : PAY_LABEL[x.status] || x.status}` }),
        h('span', { class: 'muted small', text: ` · ${fmtFull(x.createdAt)}${x.periodStart && x.periodEnd ? ` · vale de ${fmtLongDate(x.periodStart)} até ${fmtLongDate(x.periodEnd)}` : ''}` }),
        h('div', { class: 'muted small admin-history-note', text: `${x.provider || ''}${x.providerRef ? ' · ' + x.providerRef : ''}${x.review ? ' · análise: ' + x.review : ''}` })))));
    }
    return box;
  }

  // ---- sinais (mesmo aparelho / mesmo IP): só informação para avaliar
  function signalSection(sig) {
    const row = (x) => h('li', {}, h('button', { class: 'btn link inline', type: 'button', text: '@' + x.username, on: { click: () => openDetail(x.id) } }), x.banned ? chip('banida', 'off') : null);
    return h('section', { class: 'settings-section', attrs: { 'data-testid': 'admin-signals' } },
      h('h4', { text: 'Contas relacionadas' }),
      h('p', { class: 'muted small', text: 'Sinais para avaliação, não prova: aparelhos podem ser emprestados e IPs são compartilhados por famílias, escolas e operadoras. Nada aqui bane alguém automaticamente.' }),
      sig.sameDevice.length ? h('div', {}, h('span', { class: 'label', text: 'Mesmo aparelho' }), h('ul', { class: 'admin-related' }, sig.sameDevice.map(row))) : null,
      sig.sameIp.length ? h('div', {}, h('span', { class: 'label', text: 'Mesmo IP (últimos 30 dias)' }), h('ul', { class: 'admin-related' }, sig.sameIp.map(row))) : null);
  }

  // ---- cargo de administrador (só a conta proprietária vê os botões; o servidor confere)
  function roleSection(u) {
    if (!S.me.owner || u.owner || u.id === S.me.id) return null;
    const e = err();
    const sec = h('section', { class: 'settings-section', attrs: { 'data-testid': 'admin-role' } }, h('h4', { text: 'Cargo de administrador' }));
    if (u.envAdmin) { sec.append(h('p', { class: 'muted small', text: 'Administradora pela configuração do servidor. Para mudar, altere a configuração lá.' })); return sec; }
    const btn = h('button', { class: u.admin ? 'btn danger-outline' : 'btn secondary', type: 'button', text: u.admin ? 'Remover cargo de administrador' : 'Tornar administrador',
      attrs: { 'data-testid': 'admin-role-toggle' }, on: { click: async () => {
        const make = !u.admin;
        if (!(await confirmDialog({
          title: make ? 'Tornar administrador' : 'Remover administrador',
          message: make ? `${u.displayName} poderá ver o painel, banir contas comuns, conceder Plus e excluir contas comuns. Não poderá alterar a sua conta nem outros administradores.` : `${u.displayName} perde o acesso ao painel agora.`,
          confirmLabel: make ? 'Tornar administrador' : 'Remover cargo', danger: !make,
        }))) return;
        btn.disabled = true;
        try { drawDetail(await POST(`/api/admin/users/${u.id}/admin`, { admin: make })); toast(make ? 'Agora é administrador.' : 'Cargo removido.', 'success'); } catch (ex) { e.textContent = ex.message; btn.disabled = false; }
      } } });
    sec.append(h('p', { class: 'muted small', text: u.admin ? 'Esta conta é administradora.' : 'Administrador: painel administrativo, banimentos, Papo Plus e exclusão de contas comuns.' }), btn, e);
    return sec;
  }

  // ---- moderador do Papo (administradores e a conta proprietária nomeiam; o servidor confere)
  /** Analisa denúncias na central e pode apagar a mensagem denunciada; não acessa o painel. Não vale para administradores. */
  function moderatorSection(u, ban) {
    if (u.owner || u.admin || u.id === S.me.id) return null;
    const e = err();
    const box = h('section', { class: 'settings-section', attrs: { 'data-testid': 'admin-moderator' } }, h('h4', { text: 'Moderador do Papo' }),
      h('p', { class: 'muted small', text: u.moderator
        ? 'Esta conta é moderadora: analisa as denúncias e pode apagar a mensagem denunciada. Não acessa este painel.'
        : 'Quem modera analisa as denúncias na central e pode apagar a mensagem denunciada. Não acessa este painel, não suspende nem exclui contas.' }));
    if (ban && !u.moderator) { box.append(h('p', { class: 'muted small', text: 'Retire a suspensão antes de tornar esta conta moderadora.' })); return box; }
    const btn = h('button', { class: u.moderator ? 'btn danger-outline' : 'btn secondary', type: 'button', text: u.moderator ? 'Remover cargo de moderador' : 'Tornar moderador do Papo',
      attrs: { 'data-testid': 'admin-moderator-toggle' }, on: { click: async () => {
        const make = !u.moderator;
        if (!(await confirmDialog({
          title: make ? 'Tornar moderador do Papo' : 'Remover moderador do Papo',
          message: make ? `${u.displayName} vai ver a central de denúncias: o texto e os anexos das mensagens denunciadas, quem denunciou e o histórico de moderação. Poderá apagar mensagens denunciadas.` : `${u.displayName} perde o acesso à central de denúncias agora. As decisões que tomou continuam no histórico.`,
          confirmLabel: make ? 'Tornar moderador' : 'Remover cargo', danger: !make,
        }))) return;
        btn.disabled = true;
        try { drawDetail(await POST(`/api/admin/users/${u.id}/moderator`, { moderator: make })); toast(make ? 'Agora é moderador do Papo.' : 'Cargo de moderador removido.', 'success'); } catch (ex) { e.textContent = ex.message; btn.disabled = false; }
      } } });
    box.append(btn, e);
    return box;
  }

  // ---- exclusão definitiva (duas confirmações; o servidor exige o nome de usuário e o motivo)
  function deleteSection(u) {
    const denied = permits(u, 'delete');
    const sec = h('section', { class: 'settings-section admin-danger', attrs: { 'data-testid': 'admin-danger' } }, h('h3', { text: 'Excluir conta definitivamente' }));
    if (denied) { sec.append(h('p', { class: 'muted small', text: denied })); return sec; }
    const start = h('button', { class: 'btn danger', type: 'button', text: 'Excluir conta…', attrs: { 'data-testid': 'admin-delete' }, on: { click: async () => {
      // 1ª confirmação: o que será apagado + motivo
      const reason = h('textarea', { class: 'input', rows: 3, maxLength: 500, placeholder: 'Obrigatório. Ex.: pedido da própria pessoa por e-mail.', attrs: { 'aria-label': 'Motivo da exclusão', 'data-testid': 'admin-delete-reason' } });
      const first = await new Promise((resolve) => {
        let val = null;
        modal({
          title: 'Excluir a conta de ' + u.displayName,
          body: [
            h('dl', { class: 'admin-facts admin-summary' }, fact('Conta', `@${u.username} · ID ${u.id}`), fact('Criada em', fmtFull(u.createdAt)),
              fact('Dados', `${u.counts.messages} mensagens · dono de ${u.counts.owned} servidor(es)`)),
            h('ul', { class: 'admin-consequences' },
              h('li', { text: 'Perfil, fotos, mensagens, servidores próprios, amizades, Plus e sessões são apagados.' }),
              h('li', { text: 'A pessoa é desconectada e não consegue mais entrar com esta conta.' }),
              h('li', { text: 'O histórico administrativo passa a mostrar só "conta excluída #ID" e o motivo.' }),
              h('li', { text: 'Não dá para desfazer.' })),
            h('label', { class: 'field' }, h('span', { class: 'label', text: 'Motivo (obrigatório)' }), reason)],
          actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Continuar', kind: 'danger', onClick: ({ setError }) => {
            if (reason.value.trim().length < 3) { setError('Escreva o motivo da exclusão (pelo menos 3 caracteres).'); return false; }
            val = reason.value.trim();
          } }],
          onClose: () => resolve(val),
        });
      });
      if (!first) return;
      // 2ª confirmação: digitar o nome de usuário exato
      const typed = h('input', { class: 'input', maxLength: 32, attrs: { autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Nome de usuário', 'data-testid': 'admin-delete-confirm' } });
      let done = false;
      await new Promise((resolve) => {
        modal({
          title: 'Última confirmação',
          body: [h('p', { class: 'dialog-text' }, 'Para excluir para sempre, digite o nome de usuário ', h('strong', { text: u.username }), ':'), typed],
          actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Excluir para sempre', kind: 'danger', onClick: async ({ setError }) => {
            if (typed.value.trim() !== u.username) { setError('O nome digitado não confere.'); return false; }
            await POST(`/api/admin/users/${u.id}/delete`, { confirm: typed.value.trim(), reason: first }); // um erro aparece no próprio diálogo
            done = true;
          } }],
          onClose: resolve,
        });
      });
      if (!done) return;
      toast(`Conta @${u.username} excluída.`, 'success');
      show(current);
    } } });
    sec.append(h('p', { class: 'muted small', text: 'Apaga a conta e os dados pessoais de verdade. Use para pedidos de exclusão ou contas que violaram os Termos gravemente.' }), start);
    return sec;
  }

  if (params?.userId) { show('users'); openDetail(params.userId); } else show('overview');
}
