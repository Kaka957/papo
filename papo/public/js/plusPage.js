// Papo Plus (Etapa 8): a página do plano, dentro das Configurações.
//
// Tudo vem do servidor (GET /api/me/plus): situação, de onde vem o Plus (equipe ou pagamento), benefícios com os
// limites reais, histórico, assinatura e pagamentos (só o que o provedor confirmou). Nada aqui libera benefício: cada
// envio é conferido de novo no servidor. Sem provedor de pagamento configurado, a página diz isso e não mostra botão
// de assinar — o Plus continua concedido pela equipe do Papo.
// As prévias usam os componentes de verdade: o seu avatar com as molduras, o seu nome colorido, o selo e os emojis
// do pacote. A única ilustração (imagem animada) é marcada como ilustração.
import { h, icon, clear, append, fmtLongDate } from './dom.js';
import { S, on } from './state.js';
import { GET, POST } from './api.js';
import { avatarEl, plusBadge, toast, toastError, confirmDialog } from './ui.js';
import { FRAMES, frameInfo } from './frames.js';
import { NAME_COLORS } from './profile.js';
import { head, group, row, btn, chip } from './settings.js';

const PERMANENT = 253402300799000;
const put = (el, ...kids) => append(el, kids);
const PERK_ICONS = { badge: 'star', nameColor: 'palette', frames: 'sparkle', emojis: 'smile', messages: 'message', uploads: 'upload', animated: 'image', screen: 'screen' };
// Onde cada benefício se configura: a página abre o Perfil já no grupo certo.
const PERK_GO = { frames: ['Escolher moldura', 'pe-moldura'], nameColor: ['Escolher a cor do nome', 'pe-cores'], animated: ['Trocar foto e banner', 'pe-imagens'] };
const PLAN_NAMES = { mensal: 'Mensal', trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual' };
const PAY_STATUS = {
  pending: ['Aguardando confirmação', 'warn'], declined: ['Recusado', ''], canceled: ['Cancelado', ''], approved: ['Aprovado', 'ok'],
  refunded: ['Reembolsado', ''], chargeback: ['Contestado', 'warn'],
};
const HISTORY = {
  grant: 'Concedido pela equipe', extend: 'Estendido pela equipe', set: 'Prazo definido pela equipe', revoke: 'Concessão da equipe removida',
  paid: 'Pagamento aprovado', refund: 'Pagamento reembolsado', chargeback: 'Pagamento contestado',
};

const planName = (id) => PLAN_NAMES[id] || id.charAt(0).toUpperCase() + id.slice(1);
const money = (cents, currency = 'BRL') => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);
const span = (days) => (days % 365 === 0 ? (days === 365 ? '1 ano' : `${days / 365} anos`) : days === 1 ? '1 dia' : `${days} dias`);
const untilText = (t) => (t >= PERMANENT ? 'sem data de término' : fmtLongDate(t));
const firstName = () => String(S.me.displayName || S.me.username).split(/\s+/)[0].slice(0, 14);

// Volta da página de pagamento (?plus=retorno): avisa que a confirmação vem do provedor, uma vez.
let returning = false;
export function markPlusReturn() { returning = true; }

export function renderPlusTab(root, show) {
  head(root, 'Papo Plus', 'Personalização e limites maiores, com o servidor conferindo cada benefício.');
  const box = h('div', { class: 'pl', attrs: { 'data-testid': 'plus-page', 'aria-busy': 'true' } },
    h('div', { class: 'skeleton sk-hero pl-sk-hero' }), h('div', { class: 'pl-sk-grid' }, [1, 2, 3].map(() => h('div', { class: 'skeleton pl-sk-card' }))));
  put(root, box);
  const ret = returning; // o aviso de volta do pagamento fica enquanto esta página estiver aberta
  returning = false;
  const load = () => GET('/api/me/plus').then((d) => {
    if (!box.isConnected) return;
    box.setAttribute('aria-busy', 'false');
    drawPlus(box, d, show, load, ret);
  }).catch((e) => {
    if (!box.isConnected) return;
    box.setAttribute('aria-busy', 'false');
    put(clear(box), h('div', { class: 'set-error', attrs: { role: 'alert', 'data-testid': 'plus-error' } }, icon('alert', 18),
      h('div', {}, h('strong', { text: 'Não foi possível carregar o Papo Plus.' }), h('span', { text: e.message })), btn('Tentar de novo', load)));
  });
  load();
  // Pagamento confirmado, reembolso ou concessão da equipe com a página aberta: o servidor avisa a conta (me_update)
  // e a página volta a perguntar a ele. Sai sozinha quando a seção é fechada.
  let timer = 0;
  const off = on('me', () => {
    if (!box.isConnected) { off(); return; }
    clearTimeout(timer);
    timer = setTimeout(() => { if (box.isConnected) load(); }, 400);
  });
}

function drawPlus(box, data, show, reload, ret) {
  const { status: st, origin, perks, limits, history, billing } = data;
  // Voltar da página de pagamento não prova nada: quem confirma é o provedor, pelo servidor. A lista de pagamentos
  // abaixo mostra o que ele já confirmou, e esta página se atualiza sozinha quando a confirmação chegar.
  const notice = ret ? h('div', { class: 'info-box pl-return', attrs: { role: 'status', 'data-testid': 'plus-return' } },
    'Você voltou da página de pagamento. O Plus ativa assim que o provedor confirmar o pagamento — pode levar alguns minutos, e esta página se atualiza sozinha. Não é preciso pagar de novo; se você desistiu, nada muda na sua conta.') : null;
  put(clear(box),
    notice,
    hero(st, origin, billing, show),
    statusGroup(st, origin, billing, reload),
    perksGroup(st, perks, show),
    compareGroup(perks, limits),
    getGroup(st, origin, billing),
    paymentsGroup(billing),
    historyGroup(history));
}

// ------------------------------------------------------------------ apresentação
function hero(st, origin, billing, show) {
  const exclusive = FRAMES.filter((f) => f.plus);
  const saved = frameInfo(S.me.rawAvatarFrame);
  let cur = saved?.plus ? saved.id : exclusive[0].id;
  const stage = h('div', { class: 'pl-stage' });
  const caption = h('p', { class: 'pl-caption', attrs: { 'aria-live': 'polite' } });
  const picks = h('div', { class: 'pl-picks', attrs: { role: 'group', 'aria-label': 'Ver a prévia com cada moldura exclusiva' } });
  const nameColor = S.me.plus && S.me.nameColor ? S.me.nameColor : null;
  const paint = () => {
    const f = frameInfo(cur);
    put(clear(stage),
      avatarEl(S.me, 96, { frame: cur, still: false }),
      h('div', { class: 'pl-stage-name' },
        h('strong', { class: 'pl-name', style: { color: nameColor }, text: S.me.displayName || S.me.username }), plusBadge()),
      h('span', { class: 'pl-stage-user', text: '@' + S.me.username }));
    caption.textContent = `Prévia com o seu perfil · moldura ${f.name}`;
    for (const b of picks.children) b.setAttribute('aria-pressed', String(b.dataset.frame === cur));
  };
  put(picks, exclusive.map((f) => h('button', {
    class: 'pl-pick', type: 'button', dataset: { frame: f.id },
    attrs: { 'aria-label': `Moldura ${f.name}`, 'data-tip': f.name, 'data-testid': 'pl-pick-' + f.id },
    on: { click: () => { cur = f.id; paint(); } },
  }, avatarEl(S.me, 36, { frame: f.id }))));
  paint();

  const [title, lead] = st.permanent ? ['Seu Papo Plus é permanente', originText(origin)]
    : st.active ? ['Seu Papo Plus está ativo', `Válido até ${fmtLongDate(st.until)} — ${st.daysLeft === 1 ? 'falta 1 dia' : `faltam ${st.daysLeft} dias`}. ${originText(origin)}`]
      : st.expired ? ['Seu Papo Plus terminou', `Terminou em ${fmtLongDate(st.until)}. Suas escolhas exclusivas (moldura, cor do nome, imagens animadas) ficam guardadas e voltam quando o Plus voltar.`]
        : ['Mais expressão e mais espaço no Papo', 'O Papo continua completo e gratuito. O Plus acrescenta molduras exclusivas, cor do nome, imagens animadas e limites maiores — e o servidor confere cada um.'];
  const cta = st.active
    ? h('button', { class: 'btn primary', type: 'button', attrs: { 'data-testid': 'plus-customize' }, on: { click: () => show('perfil', { anchor: 'pe-moldura' }) } }, icon('sparkle', 16), h('span', { text: 'Personalizar meu perfil' }))
    : h('button', { class: 'btn primary', type: 'button', attrs: { 'data-testid': 'plus-see-how' }, on: { click: goPlans } },
      icon('star', 16), h('span', { text: billing.available ? 'Ver planos' : 'Como conseguir o Plus' }));
  function goPlans() { document.querySelector('[data-anchor="planos"]')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  return h('section', { class: ['settings-section', 'pl-hero', st.active && 'active'], attrs: { 'data-testid': 'plus-status', 'data-active': String(st.active), 'aria-labelledby': 'pl-hero-title' } },
    h('div', { class: 'pl-hero-text' },
      h('span', { class: 'pl-eyebrow' }, icon('star', 13), 'Papo Plus'),
      h('h3', { class: 'pl-title', id: 'pl-hero-title', text: title }),
      h('p', { class: 'pl-lead', text: lead }),
      h('div', { class: 'pl-hero-actions' }, cta)),
    h('figure', { class: 'pl-preview' }, stage, picks, h('figcaption', {}, caption)));
}

function originText(o) {
  if (!o?.source) return '';
  if (o.source === 'equipe') return o.grantPermanent ? 'Concedido pela equipe do Papo, sem data de término.' : 'Concedido pela equipe do Papo.';
  if (o.source === 'pagamento') return 'Pago por você.';
  return 'Concedido pela equipe e pago por você: vale o prazo maior.';
}

// ------------------------------------------------------------------ situação e assinatura
function statusGroup(st, origin, billing, reload) {
  const sub = billing.subscription;
  const state = st.active ? chip('Ativo', 'ok') : st.expired ? chip('Vencido', 'warn') : chip('Sem Plus');
  const rows = [
    row('Plano', st.active ? `Papo Plus${origin.source ? ' · ' + { equipe: 'concedido pela equipe', pagamento: sub && sub.plan ? `assinatura ${planName(sub.plan).toLowerCase()}` : 'pago', ambos: 'equipe e pagamento' }[origin.source] : ''}` : 'Gratuito', state, { tid: 'plus-plan-row' }),
    row('Validade', st.permanent ? 'Sem data de término.' : st.active ? `Até ${fmtLongDate(st.until)} (${st.daysLeft === 1 ? '1 dia' : st.daysLeft + ' dias'}).` : st.expired ? `Terminou em ${fmtLongDate(st.until)}.` : 'Você não tem Plus agora.'),
  ];
  if (origin.source === 'ambos') {
    rows.push(row('De onde vem', `Concessão da equipe até ${untilText(origin.grantUntil)}; período pago até ${fmtLongDate(origin.paidUntil)}. Vale o maior.`));
  }
  if (sub) {
    if (sub.open && sub.nextChargeAt) rows.push(row('Próxima cobrança', `${fmtLongDate(sub.nextChargeAt)}, informada pelo provedor de pagamento.`, null, { tid: 'plus-next-charge' }));
    else if (sub.open) rows.push(row('Renovação', 'Automática. A data da próxima cobrança aparece aqui quando o provedor informar.'));
    if (sub.status === 'canceled') rows.push(row('Renovação cancelada', `${sub.canceledAt ? 'Cancelada em ' + fmtLongDate(sub.canceledAt) + '. ' : ''}Não haverá novas cobranças${st.active ? `; o Plus continua até ${fmtLongDate(st.until)}` : ''}.`, null, { tid: 'plus-canceled' }));
    if (sub.status === 'paused') rows.push(row('Assinatura pausada', 'O provedor pausou a cobrança (por exemplo, cartão recusado). Atualize o pagamento na página do provedor.'));
    if (sub.open) {
      const cancel = btn('Cancelar renovação', async (e) => {
        const ok = await confirmDialog({
          title: 'Cancelar a renovação?',
          message: `Não haverá novas cobranças.${st.active ? ` Seu Papo Plus continua até ${fmtLongDate(st.until)}.` : ''}`,
          confirmLabel: 'Cancelar renovação', danger: true,
        });
        if (!ok) return;
        const b = e.target.closest('button');
        b.setAttribute('aria-busy', 'true');
        b.disabled = true;
        try {
          await POST('/api/billing/cancel', {});
          toast('Renovação cancelada. Nenhuma nova cobrança será feita.', 'success');
          reload();
        } catch (err) {
          toastError(err);
          b.disabled = false;
          b.removeAttribute('aria-busy');
        }
      }, 'danger-outline', 'plus-cancel');
      rows.push(row('Cancelar', 'Para a renovação automática. O período já pago continua valendo até o fim.', cancel));
    }
  }
  return group('Sua assinatura', { tid: 'plus-status-panel' }, ...rows);
}

// ------------------------------------------------------------------ benefícios
function perksGroup(st, perks, show) {
  return group(st.active ? 'O que você tem com o Plus' : 'O que o Plus acrescenta', {
    card: false,
    help: 'Cada benefício é conferido pelo servidor: vale no site, no aplicativo e no celular, e some sozinho se o Plus terminar.',
  }, h('ul', { class: 'pl-perks', attrs: { 'data-testid': 'plus-perks' } }, perks.map((p) => perkCard(p, st, show))));
}

function perkCard(p, st, show) {
  const go = PERK_GO[p.key];
  return h('li', { class: ['pl-perk', st.active && 'on'], attrs: { 'data-perk': p.key } },
    h('div', { class: 'pl-perk-head' },
      h('span', { class: 'pl-perk-icon' }, icon(PERK_ICONS[p.key] || 'check', 18)),
      h('strong', { class: 'pl-perk-title', text: p.title }),
      st.active ? chip('Ativo', 'ok') : chip('Plus', 'info')),
    perkPreview(p),
    h('p', { class: 'pl-perk-text', text: p.text }),
    h('dl', { class: 'pl-perk-cmp' },
      h('div', {}, h('dt', { text: 'Grátis' }), h('dd', { text: p.free })),
      h('div', { class: 'plus' }, h('dt', { text: 'Plus' }), h('dd', { text: p.plus }))),
    p.enforced === 'client' ? h('p', { class: 'pl-perk-note', text: 'A chamada é direta entre os aparelhos: a qualidade é aplicada no aparelho de quem compartilha.' }) : null,
    p.where === 'emoji' ? h('p', { class: 'pl-perk-note', text: 'No seletor de emojis, aba com a estrela.' }) : null,
    go ? h('button', { class: 'btn secondary small pl-perk-go', type: 'button', attrs: { 'data-testid': 'plus-go-' + p.key }, on: { click: () => show('perfil', { anchor: go[1] }) } },
      h('span', { text: st.active ? go[0] : 'Ver no perfil' }), icon('chevronRight', 14)) : null);
}

function perkPreview(p) {
  const wrap = (...kids) => h('div', { class: ['pl-perk-preview', 'pl-pv-' + p.key], attrs: { 'aria-hidden': 'true' } }, ...kids);
  switch (p.key) {
    case 'frames':
      return wrap(FRAMES.filter((f) => f.plus).map((f) => avatarEl(S.me, 40, { frame: f.id })));
    case 'nameColor':
      return wrap(NAME_COLORS.slice(0, 4).map(([c]) => h('span', { class: 'pl-color-name', style: { color: c }, text: S.me.displayName || S.me.username })));
    case 'animated':
      return wrap(h('div', { class: 'pl-anim' }, avatarEl(S.me, 40, { frame: null }), h('span', { class: 'pl-anim-tag', text: 'GIF' })),
        h('span', { class: 'pl-illus', text: 'Ilustração' }));
    case 'badge':
      return wrap(h('span', { class: 'pl-badge-name', text: firstName() }), plusBadge());
    case 'emojis':
      return wrap((S.plusEmojis || []).slice(0, 6).map((x) => h('img', { class: 'pl-emoji', src: `/emoji/plus/${x.name}.svg`, alt: '', draggable: false, loading: 'lazy' })));
    default:
      return wrap(h('span', { class: 'pl-meter' }, h('span', { class: 'pl-meter-free', text: p.free }), icon('chevronRight', 14), h('span', { class: 'pl-meter-plus', text: p.plus })));
  }
}

// ------------------------------------------------------------------ comparação
function compareGroup(perks, limits) {
  const same = [
    ['Servidores, canais e conversas', 'Incluído', 'Incluído'],
    ['Chamadas de voz e vídeo', `Até ${limits.maxVoicePerRoom} pessoas por canal`, `Até ${limits.maxVoicePerRoom} pessoas por canal`],
    ['Amigos, reações e menções', 'Incluído', 'Incluído'],
    ['Temas, acessibilidade e app para Windows', 'Incluído', 'Incluído'],
  ];
  const tr = (label, free, plus, diff) => h('tr', { class: diff ? 'diff' : null },
    h('th', { attrs: { scope: 'row' }, text: label }),
    h('td', { dataset: { label: 'Grátis' }, text: free }),
    h('td', { class: 'plus', dataset: { label: 'Plus' } }, diff ? icon('star', 12) : null, h('span', { text: plus })));
  return group('Grátis e Plus, lado a lado', { help: 'O que muda e o que é igual para todo mundo. Nada do gratuito foi tirado para criar o Plus.', card: false },
    h('div', { class: 'pl-compare-wrap' },
      h('table', { class: 'pl-compare', attrs: { 'data-testid': 'plus-compare' } },
        h('caption', { class: 'sr-only', text: 'Comparação entre a conta gratuita e o Papo Plus' }),
        h('thead', {}, h('tr', {}, h('th', { attrs: { scope: 'col' }, text: 'Recurso' }), h('th', { attrs: { scope: 'col' }, text: 'Grátis' }), h('th', { attrs: { scope: 'col' }, text: 'Plus' }))),
        h('tbody', {}, perks.map((p) => tr(p.title, p.free, p.plus, true)), same.map(([l, f, p]) => tr(l, f, p, false))))));
}

// ------------------------------------------------------------------ como conseguir / planos
function getGroup(st, origin, billing) {
  if (origin.grantPermanent) return null;
  if (!billing.available) {
    return group('Como conseguir', { anchor: 'planos', tid: 'plus-how' },
      h('div', { class: 'pl-manual' },
        h('p', {}, 'A assinatura pelo aplicativo ainda não está disponível. Hoje o Papo Plus é concedido pela equipe do Papo.'),
        h('p', {}, 'Para pedir, fale com a equipe e informe o seu ID de conta: ', h('strong', { attrs: { 'data-testid': 'plus-account-id' }, text: String(S.me.id) }), '.'),
        btn('Copiar meu ID', async () => {
          try { await navigator.clipboard.writeText(String(S.me.id)); toast('ID copiado.', 'success'); } catch { toast('Não foi possível copiar. Seu ID é ' + S.me.id + '.', 'error'); }
        }, 'secondary', 'plus-copy-id')));
  }
  const sub = billing.subscription;
  const hasOpenSub = !!sub?.open;
  return group(st.active ? 'Renovar ou estender' : 'Planos', {
    anchor: 'planos', tid: 'plus-plans',
    help: 'Você paga na página do provedor de pagamento; o Papo não vê nem guarda dados de cartão. O Plus ativa quando o provedor confirmar o pagamento.',
    card: false,
  }, h('div', { class: 'pl-plans' }, billing.plans.map((pl) => {
    const blocked = pl.recurring && hasOpenSub;
    const action = h('button', {
      class: 'btn primary block', type: 'button', disabled: blocked, attrs: { 'data-testid': 'plus-buy-' + pl.id },
      on: { click: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        try {
          const { url } = await POST('/api/billing/checkout', { plan: pl.id });
          toast('Abrindo a página de pagamento. O Plus ativa assim que o provedor confirmar.', 'info');
          location.assign(url);
        } catch (err) {
          toastError(err);
        } finally {
          b.disabled = false;
          b.removeAttribute('aria-busy');
        }
      } },
    }, h('span', { text: pl.recurring ? 'Assinar' : st.active ? 'Estender' : 'Comprar' }));
    return h('article', { class: 'pl-plan', attrs: { 'data-plan': pl.id } },
      h('h4', { class: 'pl-plan-name', text: planName(pl.id) }),
      h('p', { class: 'pl-plan-price' }, h('strong', { text: money(pl.priceCents, pl.currency) }), h('span', { text: pl.recurring ? ` a cada ${span(pl.days)}` : ` por ${span(pl.days)}` })),
      h('p', { class: 'pl-plan-terms', text: pl.recurring
        ? 'Renova sozinho; cancele quando quiser, aqui mesmo. O período pago continua até o fim.'
        : `Pagamento único: não renova sozinho.${st.active ? ' O novo período começa quando o atual terminar.' : ''}` }),
      blocked ? h('p', { class: 'pl-plan-terms', text: 'Você já tem uma assinatura. Para trocar de plano, cancele a renovação da atual.' }) : null,
      action);
  })));
}

// ------------------------------------------------------------------ pagamentos e histórico
function paymentsGroup(billing) {
  if (!billing.payments.length) return null;
  return group('Pagamentos', { tid: 'plus-payments', help: 'Só o que o provedor de pagamento confirmou. Para dúvidas, informe o número do pagamento à equipe.' },
    ...billing.payments.map((p) => {
      const [label, kind] = p.inReview ? ['Em análise', 'warn'] : PAY_STATUS[p.status] || [p.status, ''];
      const period = p.periodStart && p.periodEnd ? ` · vale de ${fmtLongDate(p.periodStart)} até ${fmtLongDate(p.periodEnd)}` : '';
      return row(`${planName(p.plan)} · ${money(p.amountCents, p.currency || 'BRL')}`, `Pagamento nº ${p.id} · ${fmtLongDate(p.createdAt)}${period}`, chip(label, kind), { cls: 'pl-payment' });
    }));
}

function historyGroup(history) {
  return group('Histórico', { tid: 'plus-history' },
    history.length
      ? h('ol', { class: 'pl-history' }, history.map((g) => {
        let detail = '';
        if (['grant', 'extend', 'set'].includes(g.action)) detail = `até ${untilText(g.until)}`;
        else if (g.action === 'paid') detail = `Plus pago até ${fmtLongDate(g.until)}`;
        else if (g.action === 'refund' || g.action === 'chargeback') detail = g.until > 0 ? `Plus pago agora até ${fmtLongDate(g.until)}` : 'sem período pago';
        return h('li', { class: ['pl-history-item', g.source === 'payment' ? 'pay' : 'team'] },
          h('span', { class: 'pl-history-dot', attrs: { 'aria-hidden': 'true' } }),
          h('div', {}, h('strong', { text: HISTORY[g.action] || g.action }), detail ? h('span', { text: ' — ' + detail }) : null,
            h('span', { class: 'muted small pl-history-when', text: fmtLongDate(g.createdAt) })));
      }))
      : h('div', { class: 'set-empty' }, h('strong', { text: 'Nada por aqui ainda.' }), h('span', { text: 'Concessões, pagamentos e reembolsos do Plus aparecem aqui.' })));
}
