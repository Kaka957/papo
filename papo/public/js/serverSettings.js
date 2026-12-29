// Servidores: criar/entrar, convites, canais, categorias, membros e configurações do servidor.
import { h, icon, iconBtn, clear, fmtStamp, fmtLongDate, initials } from './dom.js';
import { S, P, can, PERM_LABELS, ROLE_NAMES, ROLE_RANK, CHANNEL_PERM, voiceCap, nameOf, memberOf, putUser, emit, on } from './state.js';
import { GET, POST, PATCH, PUT, DELETE, upload, fileUrl } from './api.js';
import { modal, popout, contextMenu, toast, toastError, confirmDialog, promptDialog, avatarEl, closePopout, settingsMobile, settingsShell } from './ui.js';
import { go } from './nav.js';
import { openProfileCard, openDmWith } from './profile.js';

const field = (label, input, help) => h('label', { class: 'field' }, h('span', { class: 'label', text: label }), input, help ? h('span', { class: 'help', text: help }) : null);

export function addServerLocal(server) {
  S.servers.set(server.id, server);
  emit('servers');
}

// ===================================================================== criar / entrar
export function openAddServer() {
  const m = modal({
    title: 'Adicione um servidor',
    subtitle: 'Seu servidor é onde você e seus amigos conversam. Crie o seu ou entre em um com um convite.',
    cls: 'add-server',
    body: h('div', { class: 'choice-grid' },
      h('button', { class: 'choice', type: 'button', attrs: { 'data-testid': 'create-server' }, on: { click: () => { m.close(); openCreateServer(); } } },
        icon('plusCircle', 40), h('strong', { text: 'Criar meu servidor' }), h('span', { class: 'muted small', text: 'Comece do zero, com canais de texto e voz.' })),
      h('button', { class: 'choice', type: 'button', attrs: { 'data-testid': 'join-server' }, on: { click: () => { m.close(); openJoinServer(); } } },
        icon('link', 40), h('strong', { text: 'Entrar com convite' }), h('span', { class: 'muted small', text: 'Cole o link ou o código que você recebeu.' }))),
  });
}

function iconUploader(kind, current, onChange, label = 'Ícone') {
  let value = current;
  const preview = h('div', { class: 'icon-preview' });
  const status = h('span', { class: 'muted small' });
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', class: 'hidden', attrs: { 'data-testid': kind + '-input' } });
  const paint = () => {
    clear(preview);
    if (value) preview.append(h('img', { src: fileUrl(value), alt: '' }));
    else preview.append(icon('image', 28));
  };
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    status.textContent = 'Enviando…';
    try {
      const r = await upload(kind, f, (p) => { status.textContent = `Enviando… ${Math.round(p * 100)}%`; });
      value = r.id;
      status.textContent = '';
      paint();
      onChange(value);
    } catch (e) { status.textContent = ''; toastError(e); }
  });
  paint();
  return h('div', { class: 'field' }, h('span', { class: 'label', text: label }),
    h('div', { class: 'row gap' },
      h('button', { class: ['icon-upload', kind === 'banner' && 'wide'], type: 'button', on: { click: () => input.click() }, attrs: { 'aria-label': 'Enviar ' + label.toLowerCase() } }, preview),
      h('div', { class: 'col' },
        h('button', { class: 'btn secondary small', type: 'button', text: 'Enviar imagem', on: { click: () => input.click() } }),
        h('button', { class: 'btn link small', type: 'button', text: 'Remover', on: { click: () => { value = null; paint(); onChange(null); } } }),
        status)),
    input);
}

function openCreateServer() {
  const name = h('input', { class: 'input', value: `Servidor de ${S.me.displayName}`, maxLength: 100, attrs: { 'data-testid': 'server-name' } });
  let iconId = null;
  modal({
    title: 'Personalize seu servidor',
    subtitle: 'Dê uma personalidade ao seu servidor com um nome e um ícone. Dá para mudar depois.',
    body: [iconUploader('icon', null, (v) => { iconId = v; }), field('Nome do servidor', name),
      h('p', { class: 'help', text: 'Ao criar um servidor, você concorda com os Termos de Uso e é responsável pelo que acontece nele.' })],
    actions: [
      { label: 'Voltar', kind: 'link', onClick: () => { openAddServer(); } },
      { label: 'Criar', kind: 'primary', submit: true, onClick: async () => {
        const { server } = await POST('/api/servers', { name: name.value, icon: iconId });
        addServerLocal(server);
        go(server.id, null);
      } },
    ],
  });
}

export function parseInviteCode(raw) {
  const s = String(raw || '').trim();
  const m = /(?:convite\/)?([A-Za-z0-9]{4,32})\/?$/.exec(s);
  return m ? m[1] : null;
}

function openJoinServer() {
  const input = h('input', { class: 'input', placeholder: `${location.origin}/convite/AbCd2345`, attrs: { 'data-testid': 'invite-input' } });
  modal({
    title: 'Entrar em um servidor',
    subtitle: 'Digite um convite abaixo para entrar em um servidor existente.',
    body: [field('Link ou código do convite', input, 'Exemplos: AbCd2345 ou ' + location.origin + '/convite/AbCd2345')],
    actions: [
      { label: 'Voltar', kind: 'link', onClick: () => { openAddServer(); } },
      { label: 'Entrar no servidor', kind: 'primary', submit: true, onClick: async () => {
        const code = parseInviteCode(input.value);
        if (!code) throw new Error('Convite inválido.');
        await joinByCode(code);
      } },
    ],
  });
}

async function joinByCode(code) {
  const { server } = await POST(`/api/invites/${code}`);
  addServerLocal(server);
  go(server.id, null);
  toast(`Você entrou em ${server.name}!`);
}

/** /convite/CODIGO: mostra a prévia do convite e o botão de entrar. */
export async function openInviteLanding(code) {
  try {
    const { invite } = await GET(`/api/invites/${code}`);
    const s = invite.server;
    if (invite.alreadyMember && S.servers.has(s.id)) { go(s.id, null); toast(`Você já está em ${s.name}.`); return; }
    modal({
      title: 'Você recebeu um convite',
      cls: 'invite-landing',
      body: h('div', { class: 'invite-preview' },
        s.banner ? h('div', { class: 'invite-banner' }, h('img', { src: fileUrl(s.banner), alt: '' })) : null,
        h('div', { class: 'invite-icon' }, s.icon ? h('img', { src: fileUrl(s.icon), alt: '' }) : h('span', { text: initials(s.name) })),
        h('h3', { text: s.name }),
        s.description ? h('p', { class: 'muted', text: s.description }) : null,
        h('p', { class: 'muted small', text: `${s.memberCount} membro(s)` })),
      actions: [{ label: 'Agora não', kind: 'link' }, { label: 'Aceitar convite', kind: 'primary', submit: true, onClick: () => joinByCode(code) }],
    });
  } catch (e) {
    modal({ title: 'Convite inválido', body: h('p', { text: e.message + ' Peça um novo convite a quem te chamou.' }), actions: [{ label: 'Entendi', kind: 'primary' }] });
  }
}

// ===================================================================== convidar
export function openInvite(server) {
  const linkInput = h('input', { class: 'input', readOnly: true, attrs: { 'data-testid': 'invite-link' } });
  const info = h('p', { class: 'help' });
  const copyBtn = h('button', { class: 'btn primary', type: 'button', text: 'Copiar' });
  const expSel = h('select', { class: 'input' },
    [[1800, '30 minutos'], [3600, '1 hora'], [21600, '6 horas'], [43200, '12 horas'], [86400, '1 dia'], [604800, '7 dias'], [0, 'Nunca']].map(([v, l]) => h('option', { value: v, text: l, selected: v === 604800 })));
  const useSel = h('select', { class: 'input' },
    [[0, 'Sem limite'], [1, '1 uso'], [5, '5 usos'], [10, '10 usos'], [25, '25 usos'], [50, '50 usos'], [100, '100 usos']].map(([v, l]) => h('option', { value: v, text: l })));
  const gen = async () => {
    linkInput.value = 'Gerando…';
    try {
      const { invite } = await POST(`/api/servers/${server.id}/invites`, { expiresIn: Number(expSel.value), maxUses: Number(useSel.value) });
      linkInput.value = `${location.origin}/convite/${invite.code}`;
      info.textContent = (invite.expiresAt ? `Expira em ${fmtStamp(invite.expiresAt)}.` : 'Este convite nunca expira.') + (invite.maxUses ? ` Limite: ${invite.maxUses} uso(s).` : '');
    } catch (e) { linkInput.value = ''; info.textContent = e.message; }
  };
  copyBtn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(linkInput.value); copyBtn.textContent = 'Copiado!'; setTimeout(() => { copyBtn.textContent = 'Copiar'; }, 1500); }
    catch { linkInput.select(); }
  });
  expSel.addEventListener('change', gen);
  useSel.addEventListener('change', gen);
  modal({
    title: `Convide amigos para ${server.name}`,
    body: [
      h('span', { class: 'label', text: 'Envie este link de convite a um amigo' }),
      h('div', { class: 'copy-row' }, linkInput, copyBtn),
      info,
      h('div', { class: 'grid2' }, field('Expira após', expSel), field('Número máximo de usos', useSel)),
    ],
    actions: [{ label: 'Pronto', kind: 'primary' }],
  });
  gen();
}

// ===================================================================== menu do servidor
export function openServerMenu(server, anchor) {
  const items = [
    can(server.id, P.CREATE_INVITE) && ['Convidar pessoas', 'userPlus', () => openInvite(server)],
    (can(server.id, P.MANAGE_SERVER) || can(server.id, P.KICK) || can(server.id, P.BAN)) && ['Configurações do servidor', 'gear', () => openServerSettings(server)],
    can(server.id, P.MANAGE_CHANNELS) && ['Criar canal', 'plusCircle', () => openCreateChannel(server, null)],
    can(server.id, P.MANAGE_CHANNELS) && ['Criar categoria', 'folder', () => openCreateCategory(server)],
    'sep',
    ['Alterar apelido', 'edit', () => changeNickname(server)],
    ['Marcar como lido', 'check', () => import('./layout.js').then(() => { for (const c of server.channels) { const last = S.lastMessageIds.get(c.id); if (c.type === 'text' && last) { S.readStates.set(c.id, { lastReadId: last, mentions: 0 }); POST(`/api/channels/${c.id}/ack`, { messageId: last }).catch(() => {}); } } emit('unread'); })],
    server.myRole !== 'owner' && 'sep',
    server.myRole !== 'owner' && ['Sair do servidor', 'logout', () => leaveServer(server), 'danger'],
  ].filter(Boolean);
  let p;
  const box = h('div', { class: 'menu server-menu', attrs: { role: 'menu' } },
    items.map((it) => (it === 'sep' ? h('div', { class: 'menu-sep' }) : h('button', {
      class: ['menu-item', it[3]], type: 'button', attrs: { role: 'menuitem' }, on: { click: () => { p.close(); it[2](); } },
    }, h('span', { class: 'menu-label', text: it[0] }), icon(it[1], 16)))));
  p = popout(anchor, box, { placement: 'bottom', cls: 'menu-pop wide', offset: 4 });
}

async function changeNickname(server) {
  const v = await promptDialog({ title: 'Alterar apelido', label: 'Apelido neste servidor', value: memberOf(server.id, S.me.id)?.nickname || server.myNickname || '', maxLength: 32, placeholder: S.me.displayName, help: 'Deixe em branco para usar seu nome de exibição.' });
  if (v == null) return;
  try { await PATCH(`/api/servers/${server.id}/members/me`, { nickname: v }); } catch (e) { toastError(e); }
}

async function leaveServer(server) {
  if (!(await confirmDialog({ title: `Sair de "${server.name}"`, message: 'Tem certeza? Você só poderá voltar com um novo convite.', confirmLabel: 'Sair do servidor', danger: true }))) return;
  try { await POST(`/api/servers/${server.id}/leave`); } catch (e) { toastError(e); }
}

// ===================================================================== canais e categorias
function categorySelect(server, selected) {
  return h('select', { class: 'input', attrs: { 'data-testid': 'channel-category' } },
    h('option', { value: '', text: 'Sem categoria' }),
    [...server.categories].sort((a, b) => a.position - b.position).map((c) => h('option', { value: c.id, text: c.name, selected: c.id === selected })));
}

/** Lista de opções [valor, texto]; o valor atual entra na lista se não estiver nela (nada muda sem a pessoa querer). */
function selectInput(testid, label, options, current, fmtExtra) {
  const opts = current != null && !options.some(([v]) => String(v) === String(current)) ? [...options, [current, fmtExtra(current)]] : options;
  return h('select', { class: 'input', attrs: { 'data-testid': testid, 'aria-label': label } },
    opts.map(([v, t]) => h('option', { value: String(v), text: t, selected: String(v) === String(current) })));
}

/** Linha com chave liga/desliga (mesmo visual das configurações). */
function switchRow(label, help, checked, testid) {
  const input = h('input', { type: 'checkbox', checked, attrs: { 'data-testid': testid, 'aria-label': label } });
  const row = h('label', { class: 'toggle-row' },
    h('div', { class: 'tr-text' }, h('span', { class: 'tr-label', text: label }), help ? h('span', { class: 'help', text: help }) : null),
    h('span', { class: 'switch' }, input, h('span')));
  return { row, input };
}

/**
 * Configurações de chamada de um canal de voz. O limite de pessoas nunca passa do máximo técnico das chamadas
 * (informado pelo servidor), e a qualidade de tela oferecida é a que algum plano consegue usar de verdade.
 */
function voiceOptions(channel = null) {
  const cap = voiceCap();
  const userLimit = selectInput('voice-user-limit', 'Limite de pessoas',
    [[0, `Sem limite próprio (até ${cap})`], ...Array.from({ length: cap }, (_, i) => [i + 1, i ? `${i + 1} pessoas` : '1 pessoa'])],
    Math.min(Number(channel?.userLimit) || 0, cap), (v) => `${v} pessoas`);
  const kbps = (v) => `${Math.round(v / 1000)} kbps`;
  const audioBitrate = selectInput('voice-bitrate', 'Qualidade do áudio',
    [32000, 64000, 96000, 128000, 192000, 256000].map((v) => [v, kbps(v) + (v === 64000 ? ' (padrão)' : '')]), channel?.audioBitrate ?? 64000, kbps);
  const audioCodec = selectInput('voice-codec', 'Codec de áudio', [['auto', 'Automático'], ['opus', 'Preferir Opus']], channel?.audioCodec || 'auto', String);
  const noise = switchRow('Cancelamento de ruído',
    'Desligado, ninguém neste canal usa a supressão de ruído do navegador (melhor para música e instrumentos).',
    channel ? channel.noiseCancellation !== false && channel.noiseCancellation !== 0 : true, 'voice-noise');
  // Os planos vão até 1080p a 60 fps e 8 Mbps (Plus); valores acima disso, se já gravados, aparecem como estão.
  const resolution = selectInput('voice-screen-res', 'Resolução máxima da tela', [['720p', '720p (HD)'], ['1080p', '1080p (Full HD)']],
    channel?.screenResolution || '1080p', (v) => `${v} (os planos vão até 1080p)`);
  const fps = selectInput('voice-screen-fps', 'Quadros por segundo', [[15, '15 fps'], [30, '30 fps'], [60, '60 fps']], channel?.screenFps || 30, (v) => `${v} fps`);
  const mbps = (v) => `${(v / 1e6).toLocaleString('pt-BR')} Mbps`;
  const screenBitrate = selectInput('voice-screen-bitrate', 'Taxa máxima da transmissão',
    [1_000_000, 2_500_000, 4_000_000, 6_000_000, 8_000_000].map((v) => [v, mbps(v)]), channel?.screenBitrate ?? 6_000_000,
    (v) => `${mbps(v)} (os planos vão até 8 Mbps)`);
  const maxStreams = Math.min(10, cap);
  const screenUserLimit = selectInput('voice-screen-limit', 'Transmissões ao mesmo tempo',
    Array.from({ length: maxStreams }, (_, i) => [i + 1, i ? `${i + 1} transmissões` : '1 transmissão']),
    Math.min(Number(channel?.screenUserLimit) || 2, maxStreams), String);
  const element = h('div', { class: 'channel-voice-opts', attrs: { 'data-testid': 'voice-options' } },
    h('h4', { class: 'modal-section', text: 'Chamada' }),
    field('Limite de pessoas', userLimit, `As chamadas do Papo ligam as pessoas diretamente umas às outras, por isso aceitam no máximo ${cap} participantes — inclusive para quem pode entrar com o canal cheio.`),
    h('div', { class: 'field-pair' }, field('Qualidade do áudio', audioBitrate), field('Codec de áudio', audioCodec)),
    noise.row,
    h('h4', { class: 'modal-section', text: 'Compartilhamento de tela' }),
    h('div', { class: 'field-pair' }, field('Resolução máxima', resolution), field('Quadros por segundo', fps)),
    h('div', { class: 'field-pair' }, field('Taxa máxima', screenBitrate), field('Transmissões ao mesmo tempo', screenUserLimit)),
    h('p', { class: 'help', text: 'A transmissão também respeita o plano de quem compartilha: Grátis até 720p a 30 fps; Papo Plus até 1080p a 60 fps.' }));
  return {
    element,
    value: () => ({
      userLimit: Number(userLimit.value), audioBitrate: Number(audioBitrate.value), audioCodec: audioCodec.value,
      noiseCancellation: noise.input.checked, screenResolution: resolution.value, screenFps: Number(fps.value),
      screenBitrate: Number(screenBitrate.value), screenUserLimit: Number(screenUserLimit.value),
    }),
  };
}

// Permissões de canal mostradas no editor: [bit, rótulo, explicação, tipos de canal em que valem].
const CHANNEL_PERM_ROWS = () => [
  [CHANNEL_PERM.VIEW_CHANNEL, 'Ver o canal', 'Sem ela o canal some da lista e nada dele chega à pessoa (mensagens, avisos, busca, chamada).', ['text', 'voice']],
  [CHANNEL_PERM.SEND_MESSAGES, 'Enviar mensagens', '', ['text']],
  [CHANNEL_PERM.CONNECT, 'Entrar na chamada', '', ['voice']],
  [CHANNEL_PERM.SPEAK, 'Falar', 'Sem ela a pessoa entra na chamada com o microfone desligado.', ['voice']],
  [CHANNEL_PERM.VIDEO, 'Ligar a câmera', '', ['voice']],
  [CHANNEL_PERM.STREAM, 'Compartilhar a tela', '', ['voice']],
  [CHANNEL_PERM.BYPASS_USER_LIMIT, 'Entrar com o canal cheio', `Passa do limite de pessoas do canal, nunca do máximo de ${voiceCap()} por chamada.`, ['voice']],
  [CHANNEL_PERM.MANAGE_CHANNEL, 'Gerenciar este canal', 'Editar nome, configurações e permissões deste canal, ou excluí-lo.', ['text', 'voice']],
];
const ROLE_TARGETS = [['member', 'Membros'], ['mod', 'Moderadores']];

/** Membros do servidor (da memória ou do servidor), para escolher pessoas no editor de permissões. */
async function serverMembers(server) {
  const known = S.members.get(server.id);
  if (known) return [...known.values()];
  const { members } = await GET(`/api/servers/${server.id}/members`);
  for (const m of members) putUser(m.user);
  return members;
}

/**
 * Editor das regras de permissão de um canal: para Membros, Moderadores e pessoas escolhidas, cada permissão
 * fica em Negar, Herdar ou Permitir. "Canal privado" é o atalho para negar "Ver o canal" aos dois cargos.
 * value() devolve a lista no formato da API: [{ targetType, targetId, allow, deny }].
 */
function overwriteEditor(server, overwrites = [], { type: initialType = 'text' } = {}) {
  let type = initialType;
  const rules = new Map(); // "role:member" | "user:12" -> { targetType, targetId, allow, deny }
  const keyOf = (t, id) => `${t}:${id}`;
  for (const [id] of ROLE_TARGETS) rules.set(keyOf('role', id), { targetType: 'role', targetId: id, allow: 0, deny: 0 });
  for (const o of overwrites) rules.set(keyOf(o.targetType, o.targetId), { targetType: o.targetType, targetId: String(o.targetId), allow: o.allow | 0, deny: o.deny | 0 });
  let selected = keyOf('role', 'member');
  let members = null; // carregados em segundo plano
  const meIsOwner = server.myRole === 'owner' || server.ownerId === S.me.id;

  const targetName = (r) => {
    if (r.targetType === 'role') return ROLE_TARGETS.find(([id]) => id === r.targetId)?.[1] || r.targetId;
    const uid = Number(r.targetId);
    if (members && !members.some((m) => m.userId === uid)) return `${S.users.get(uid)?.displayName || 'Pessoa'} (saiu do servidor)`;
    return nameOf(uid, server.id);
  };
  const isGone = (r) => r.targetType === 'user' && !!members && !members.some((m) => m.userId === Number(r.targetId));
  const privateNow = () => ROLE_TARGETS.every(([id]) => rules.get(keyOf('role', id)).deny & CHANNEL_PERM.VIEW_CHANNEL);

  const priv = switchRow('Canal privado',
    'Só o dono do servidor e as pessoas liberadas abaixo veem o canal. Ninguém mais recebe as mensagens, os avisos, a busca ou a chamada dele.',
    privateNow(), 'channel-private');
  priv.input.addEventListener('change', () => {
    for (const [id] of ROLE_TARGETS) {
      const r = rules.get(keyOf('role', id));
      if (priv.input.checked) { r.deny |= CHANNEL_PERM.VIEW_CHANNEL; r.allow &= ~CHANNEL_PERM.VIEW_CHANNEL; } else r.deny &= ~CHANNEL_PERM.VIEW_CHANNEL;
    }
    // Quem não é o dono e torna o canal privado continua com acesso (senão ele mesmo deixaria de ver o canal).
    if (priv.input.checked && !meIsOwner) {
      const k = keyOf('user', S.me.id);
      const r = rules.get(k) || { targetType: 'user', targetId: String(S.me.id), allow: 0, deny: 0 };
      r.allow |= CHANNEL_PERM.VIEW_CHANNEL; r.deny &= ~CHANNEL_PERM.VIEW_CHANNEL;
      rules.set(k, r);
    }
    paint();
  });

  const targets = h('div', { class: 'ow-targets', attrs: { role: 'tablist', 'aria-label': 'Para quem vale a regra' } });
  const addUser = h('select', { class: 'input ow-add', attrs: { 'data-testid': 'ow-add-user', 'aria-label': 'Adicionar uma pessoa às regras' } });
  addUser.addEventListener('change', () => {
    const uid = addUser.value;
    if (!uid) return;
    const k = keyOf('user', uid);
    if (!rules.has(k)) rules.set(k, { targetType: 'user', targetId: uid, allow: 0, deny: 0 });
    selected = k;
    paint();
  });
  const grid = h('div', { class: 'ow-grid', attrs: { role: 'tabpanel' } });
  const legend = h('p', { class: 'help ow-legend' });

  function paintTargets() {
    clear(targets);
    for (const [k, r] of rules) {
      const sel = k === selected;
      targets.append(h('span', { class: ['ow-target', sel && 'active', isGone(r) && 'gone'] },
        h('button', {
          type: 'button', class: 'ow-target-btn', text: targetName(r),
          attrs: { role: 'tab', 'aria-selected': String(sel), 'data-testid': `ow-target-${r.targetType}-${r.targetId}` },
          on: { click: () => { selected = k; paint(); } },
        }),
        r.targetType === 'user' ? h('button', {
          type: 'button', class: 'ow-target-x', attrs: { 'aria-label': `Remover as regras de ${targetName(r)}`, 'data-testid': `ow-remove-${r.targetId}` },
          on: { click: () => { rules.delete(k); if (selected === k) selected = keyOf('role', 'member'); paint(); } },
        }, icon('x', 12)) : null));
    }
    clear(addUser);
    addUser.append(h('option', { value: '', text: members ? '+ Regra para uma pessoa…' : 'Carregando pessoas…' }));
    for (const m of (members || []).filter((x) => x.role !== 'owner' && !rules.has(keyOf('user', x.userId)))
      .sort((a, b) => nameOf(a.userId, server.id).localeCompare(nameOf(b.userId, server.id), 'pt-BR'))) {
      addUser.append(h('option', { value: String(m.userId), text: `${nameOf(m.userId, server.id)} (@${m.user?.username || m.userId})` }));
    }
    addUser.disabled = !members;
  }

  function paintGrid() {
    clear(grid);
    const r = rules.get(selected);
    if (!r) return;
    const gone = isGone(r);
    for (const [bit, label, help, types] of CHANNEL_PERM_ROWS()) {
      if (!types.includes(type)) continue;
      const state = r.allow & bit ? 'allow' : r.deny & bit ? 'deny' : 'inherit';
      const choice = (st, text, ic, tip) => h('button', {
        type: 'button', class: ['ow-choice', st, state === st && 'on'],
        disabled: gone && st === 'allow', // quem saiu do servidor só pode continuar bloqueado
        attrs: { 'aria-pressed': String(state === st), 'aria-label': `${tip}: ${label} para ${targetName(r)}`, 'data-tip': tip, 'data-testid': `ow-${bit}-${st}` },
        on: {
          click: () => {
            r.allow &= ~bit; r.deny &= ~bit;
            if (st === 'allow') r.allow |= bit;
            if (st === 'deny') r.deny |= bit;
            paint();
          },
        },
      }, ic ? icon(ic, 14) : h('span', { text }));
      grid.append(h('div', { class: 'ow-row', dataset: { bit } },
        h('div', { class: 'ow-text' }, h('span', { class: 'ow-label', text: label }), help ? h('span', { class: 'help', text: help }) : null),
        h('div', { class: 'ow-tri', attrs: { role: 'group', 'aria-label': `${label} para ${targetName(r)}` } },
          choice('deny', '', 'x', 'Negar'), choice('inherit', '/', null, 'Herdar'), choice('allow', '', 'check', 'Permitir'))));
    }
    legend.textContent = r.targetType === 'role'
      ? `Herdar = padrão do cargo: Membros e Moderadores podem tudo neste canal, menos gerenciá-lo${type === 'voice' ? ' e entrar com ele cheio' : ''}. O dono do servidor sempre pode tudo.`
      : 'Herdar = segue a regra do cargo desta pessoa. A regra da pessoa vale mais que a do cargo.';
  }

  function paint() {
    priv.input.checked = privateNow();
    paintTargets();
    paintGrid();
  }

  serverMembers(server).then((list) => { members = list; paint(); }).catch(() => { members = []; paint(); });
  paint();
  const element = h('div', { class: 'ow-editor', attrs: { 'data-testid': 'overwrite-editor' } },
    h('h4', { class: 'modal-section', text: 'Permissões do canal' }), priv.row, targets, addUser, grid, legend);
  return {
    element,
    setType(t) { type = t; paint(); },
    value() {
      const mask = CHANNEL_PERM_ROWS().filter(([, , , types]) => types.includes(type)).reduce((a, [bit]) => a | bit, 0);
      return [...rules.values()]
        .map((r) => ({ targetType: r.targetType, targetId: String(r.targetId), allow: r.allow & mask, deny: r.deny & mask }))
        .filter((r) => r.allow || r.deny);
    },
  };
}

export function openCreateChannel(server, categoryId) {
  let type = 'text';
  const name = h('input', { class: 'input', placeholder: 'novo-canal', maxLength: 100, attrs: { 'data-testid': 'channel-name' } });
  const cat = categorySelect(server, categoryId);
  const voice = voiceOptions();
  const overwrites = overwriteEditor(server, [], { type });
  const voiceWrap = h('div', {}, voice.element);
  voiceWrap.hidden = true;
  const radio = (val, label, desc, ic) => {
    const r = h('input', { type: 'radio', name: 'chtype', value: val, checked: val === type, attrs: { 'data-testid': `channel-type-${val}` } });
    r.addEventListener('change', () => {
      type = val; name.placeholder = val === 'text' ? 'novo-canal' : 'Novo canal de voz';
      voiceWrap.hidden = type !== 'voice';
      overwrites.setType(type);
    });
    return h('label', { class: 'radio-card' }, r, icon(ic, 22), h('div', {}, h('strong', { text: label }), h('span', { class: 'muted small', text: desc })));
  };
  modal({
    title: 'Criar canal',
    cls: 'channel-modal',
    body: [
      h('span', { class: 'label', text: 'Tipo de canal' }),
      radio('text', 'Canal de texto', 'Mensagens, imagens, emojis, opiniões e piadas', 'hash'),
      radio('voice', 'Canal de voz', 'Conversem com voz, vídeo e compartilhamento de tela', 'speaker'),
      field('Nome do canal', name), field('Categoria', cat),
      voiceWrap,
      overwrites.element,
    ],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Criar canal', kind: 'primary', submit: true, onClick: async () => {
      const config = type === 'voice' ? voice.value() : {};
      const { channel } = await POST(`/api/servers/${server.id}/channels`, {
        name: name.value, type, categoryId: cat.value ? Number(cat.value) : null,
        ...config, permissionOverwrites: overwrites.value(),
      });
      if (channel.type === 'text') setTimeout(() => go(server.id, channel.id), 50);
    } }],
  });
}

export function openEditChannel(server, channel) {
  const name = h('input', { class: 'input', value: channel.name, maxLength: 100, attrs: { 'data-testid': 'channel-name' } });
  const topic = h('textarea', { class: 'input', value: channel.topic || '', maxLength: 1024, rows: 3, placeholder: 'Conte para todo mundo do que se trata este canal.', attrs: { 'data-testid': 'channel-topic' } });
  const cat = categorySelect(server, channel.categoryId);
  const voice = channel.type === 'voice' ? voiceOptions(channel) : null;
  const overwrites = overwriteEditor(server, channel.permissionOverwrites || [], { type: channel.type });
  modal({
    title: channel.type === 'text' ? `Editar #${channel.name}` : `Editar ${channel.name}`,
    cls: 'channel-modal',
    body: [
      field('Nome do canal', name),
      channel.type === 'text' ? field('Tópico do canal', topic) : null,
      field('Categoria', cat),
      voice ? voice.element : null,
      overwrites.element,
    ],
    actions: [
      { label: 'Excluir canal', kind: 'danger-outline', onClick: async () => {
        if (!(await confirmDialog({ title: 'Excluir canal', message: `Tem certeza de que deseja excluir ${channel.type === 'text' ? '#' : ''}${channel.name}? Todas as mensagens serão apagadas. Não dá para desfazer.`, confirmLabel: 'Excluir canal', danger: true }))) return false;
        await DELETE(`/api/channels/${channel.id}`);
        toast('Canal excluído.');
      } },
      { label: 'Cancelar', kind: 'link' },
      { label: 'Salvar', kind: 'primary', submit: true, onClick: async () => {
        await PATCH(`/api/channels/${channel.id}`, {
          name: name.value, ...(channel.type === 'text' ? { topic: topic.value } : {}), categoryId: cat.value ? Number(cat.value) : null,
          ...(voice ? voice.value() : {}),
          permissionOverwrites: overwrites.value(),
        });
        toast('Canal salvo.', 'success');
      } },
    ],
  });
}

export function openCreateCategory(server) {
  const name = h('input', { class: 'input', placeholder: 'Nova categoria', maxLength: 100 });
  modal({
    title: 'Criar categoria',
    body: [field('Nome da categoria', name)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Criar categoria', kind: 'primary', submit: true, onClick: () => POST(`/api/servers/${server.id}/categories`, { name: name.value }) }],
  });
}

export function openEditCategory(server, cat) {
  const name = h('input', { class: 'input', value: cat.name, maxLength: 100 });
  modal({
    title: 'Editar categoria',
    body: [field('Nome da categoria', name), h('p', { class: 'help', text: 'Ao excluir a categoria, os canais dela ficam sem categoria (não são apagados).' })],
    actions: [
      { label: 'Excluir categoria', kind: 'danger-outline', onClick: async () => {
        if (!(await confirmDialog({ title: 'Excluir categoria', message: `Excluir a categoria "${cat.name}"?`, confirmLabel: 'Excluir', danger: true }))) return false;
        await DELETE(`/api/categories/${cat.id}`);
      } },
      { label: 'Cancelar', kind: 'link' },
      { label: 'Salvar', kind: 'primary', submit: true, onClick: () => PATCH(`/api/categories/${cat.id}`, { name: name.value }) },
    ],
  });
}

// ===================================================================== nova DM
export function openNewDm() {
  const input = h('input', { class: 'input', placeholder: 'nome_de_usuario', attrs: { 'data-testid': 'dm-username', autocapitalize: 'none' } });
  const list = h('div', { class: 'dm-suggest' });
  const render = () => {
    clear(list);
    const q = input.value.trim().replace(/^@/, '').toLowerCase();
    const people = [...S.users.values()].filter((u) => u.id !== S.me.id && (!q || u.username.includes(q) || u.displayName.toLowerCase().includes(q))).slice(0, 8);
    for (const u of people) {
      list.append(h('button', { class: 'dm-suggest-item', type: 'button', on: { click: () => { m.close(); openDmWith(u.id); } } },
        avatarEl(u, 28, { presence: true }), h('span', { text: u.displayName }), h('span', { class: 'muted', text: '@' + u.username })));
    }
  };
  input.addEventListener('input', render);
  const m = modal({
    title: 'Nova mensagem direta',
    subtitle: 'Você pode conversar com quem participa de algum servidor em comum.',
    body: [field('Nome de usuário', input), list],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Abrir conversa', kind: 'primary', submit: true, onClick: async () => {
      const { dm } = await POST('/api/dms', { username: input.value });
      if (dm.recipient) putUser(dm.recipient);
      S.dms.set(dm.id, dm);
      go(null, dm.id);
    } }],
  });
  render();
}

// ===================================================================== membros (menu de contexto)
export function memberContextItems(server, userId) {
  const isMe = userId === S.me.id;
  const target = memberOf(server.id, userId);
  const myRank = ROLE_RANK[server.myRole] || 1;
  const theirRank = ROLE_RANK[target?.role] || 1;
  const outranks = myRank > theirRank;
  return [
    { label: 'Perfil', onClick: () => { const el = document.querySelector(`[data-testid="member-${userId}"]`) || document.querySelector(`[data-voice-uid="${userId}"]`); openProfileCard(userId, el || { x: innerWidth / 2, y: 120 }, server.id); } },
    !isMe && { label: 'Enviar mensagem', onClick: () => openDmWith(userId) },
    !isMe && { label: 'Mencionar', onClick: () => { const ta = document.querySelector('.composer-input'); const u = S.users.get(userId); if (ta && u) { ta.value += (ta.value && !ta.value.endsWith(' ') ? ' ' : '') + '@' + u.username + ' '; ta.focus(); ta.dispatchEvent(new Event('input')); } } },
    isMe && { label: 'Alterar apelido', onClick: () => changeNickname(server) },
    'sep',
    server.myRole === 'owner' && target && target.role !== 'owner' && { label: target.role === 'mod' ? 'Remover cargo de moderador' : 'Tornar moderador', icon: 'shield', onClick: () => setRole(server, userId, target.role === 'mod' ? 'member' : 'mod') },
    !isMe && target && outranks && can(server.id, P.KICK) && { label: `Expulsar ${nameOf(userId, server.id)}`, danger: true, onClick: () => kickMember(server, userId) },
    !isMe && target && outranks && can(server.id, P.BAN) && { label: `Banir ${nameOf(userId, server.id)}`, danger: true, onClick: () => banMember(server, userId) },
    'sep',
    { label: 'Copiar ID do usuário', onClick: () => navigator.clipboard?.writeText(String(userId)) },
  ];
}

async function setRole(server, userId, role) {
  try { await PATCH(`/api/servers/${server.id}/members/${userId}`, { role }); toast(role === 'mod' ? 'Agora é moderador.' : 'Cargo de moderador removido.'); } catch (e) { toastError(e); }
}

export async function kickMember(server, userId) {
  if (!(await confirmDialog({ title: `Expulsar ${nameOf(userId, server.id)}`, message: 'A pessoa sai do servidor, mas pode voltar com um novo convite.', confirmLabel: 'Expulsar', danger: true }))) return;
  try { await DELETE(`/api/servers/${server.id}/members/${userId}`); toast('Membro expulso.'); } catch (e) { toastError(e); }
}

export function banMember(server, userId) {
  const reason = h('input', { class: 'input', maxLength: 300, placeholder: 'Opcional' });
  const del = h('select', { class: 'input' }, [[0, 'Não apagar nada'], [1, 'Última hora'], [24, 'Últimas 24 horas'], [168, 'Últimos 7 dias']].map(([v, l]) => h('option', { value: v, text: l })));
  modal({
    title: `Banir ${nameOf(userId, server.id)}`,
    body: [h('p', { class: 'dialog-text', text: 'A pessoa será removida e não poderá voltar, nem com convite, até ser desbanida.' }),
      field('Apagar mensagens recentes', del), field('Motivo do banimento', reason)],
    actions: [{ label: 'Cancelar', kind: 'link' }, { label: 'Banir', kind: 'danger', onClick: async () => {
      await POST(`/api/servers/${server.id}/bans`, { userId, reason: reason.value, deleteHours: Number(del.value) });
      toast('Membro banido.');
    } }],
  });
}

// ===================================================================== configurações do servidor
export function openServerSettings(server) {
  const nav = h('nav', { class: 'settings-nav' });
  const content = h('div', { class: 'settings-content' });
  const { overlay, setSection } = settingsShell({ label: 'Configurações do servidor', title: 'Configurações do servidor', nav, content, onClose: () => close() });
  const isOwner = server.myRole === 'owner';
  const tabs = [
    ['h', server.name],
    can(server.id, P.MANAGE_SERVER) && ['geral', 'Visão geral', renderOverview],
    ['cargos', 'Cargos', renderRoles],
    (can(server.id, P.KICK) || can(server.id, P.BAN) || isOwner) && ['membros', 'Membros', renderMembersTab],
    can(server.id, P.MANAGE_SERVER) && ['convites', 'Convites', renderInvites],
    can(server.id, P.BAN) && ['bans', 'Banimentos', renderBans],
    // Mesma regra do servidor (audit.js): o dono e quem gerencia o servidor, expulsa ou bane.
    (isOwner || can(server.id, P.MANAGE_SERVER) || can(server.id, P.KICK) || can(server.id, P.BAN)) && ['atividades', 'Registro de atividades', renderAudit],
    isOwner && ['h', 'Zona de perigo'],
    isOwner && ['transferir', 'Transferir propriedade', renderTransfer],
    isOwner && ['excluir', 'Excluir servidor', renderDelete],
  ].filter(Boolean);
  let current;
  const show = (key) => {
    current = key;
    for (const b of nav.querySelectorAll('.settings-tab')) b.classList.toggle('active', b.dataset.tab === key);
    setSection(tabs.find((t) => t[0] === key)?.[1]);
    clear(content);
    const live = S.servers.get(server.id) || server;
    tabs.find((t) => t[0] === key)?.[2](content, live, close);
  };
  for (const t of tabs) {
    if (t[0] === 'h') nav.append(h('h4', { text: t[1] }));
    else nav.append(h('button', { class: ['settings-tab', t[0] === 'excluir' && 'danger'], type: 'button', dataset: { tab: t[0] }, text: t[1], on: { click: () => show(t[0]) } }));
  }
  settingsMobile(overlay, nav);
  document.body.append(overlay);
  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-backdrop, .popout')) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);
  const unsub = on('servers', () => { if (!S.servers.has(server.id)) close(); });
  function close() { document.removeEventListener('keydown', onKey); unsub(); overlay.remove(); }
  show(tabs.find((t) => t[0] !== 'h')[0]);
  return { refresh: () => current && show(current) };
}

function renderOverview(root, server) {
  const draft = {};
  const name = h('input', { class: 'input', value: server.name, maxLength: 100, attrs: { 'data-testid': 'settings-server-name' } });
  const desc = h('textarea', { class: 'input', value: server.description || '', maxLength: 300, rows: 3, placeholder: 'Conte um pouco sobre o servidor (aparece nos convites).' });
  const sys = h('select', { class: 'input' }, h('option', { value: '', text: 'Nenhum (sem mensagens do sistema)' }),
    server.channels.filter((c) => c.type === 'text').map((c) => h('option', { value: c.id, text: '#' + c.name, selected: c.id === server.systemChannelId })));
  name.addEventListener('input', () => { draft.name = name.value; });
  desc.addEventListener('input', () => { draft.description = desc.value; });
  sys.addEventListener('change', () => { draft.systemChannelId = sys.value ? Number(sys.value) : null; });
  root.append(h('section', { class: 'settings-section' },
    h('h2', { text: 'Visão geral do servidor' }),
    h('div', { class: 'grid2' },
      iconUploader('icon', server.icon, (v) => { draft.icon = v; }, 'Ícone do servidor'),
      iconUploader('banner', server.banner, (v) => { draft.banner = v; }, 'Banner do servidor')),
    h('p', { class: 'help', text: 'Ícone: quadrado, mínimo 128×128. Banner: 960×540 fica ótimo. Imagens animadas exigem Papo Plus.' }),
    field('Nome do servidor', name),
    field('Descrição', desc),
    field('Canal de mensagens do sistema', sys, 'Onde aparece o aviso quando alguém entra no servidor.'),
    h('button', { class: 'btn primary', type: 'button', text: 'Salvar alterações', attrs: { 'data-testid': 'save-server' }, on: { click: async () => {
      if (!Object.keys(draft).length) return toast('Nada para salvar.');
      try { await PATCH(`/api/servers/${server.id}`, draft); for (const k of Object.keys(draft)) delete draft[k]; toast('Servidor atualizado.'); } catch (e) { toastError(e); }
    } } })));
}

function renderRoles(root, server) {
  const isOwner = server.myRole === 'owner';
  const cfg = { mod: server.permsConfig.mod, member: server.permsConfig.member };
  const table = h('table', { class: 'perm-table' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Permissão' }), h('th', { text: 'Dono' }), h('th', { text: 'Moderador' }), h('th', { text: 'Membro' }))),
    h('tbody', {}, PERM_LABELS.map(([bit, label, desc]) => {
      const cell = (role) => {
        const c = h('input', { type: 'checkbox', checked: (cfg[role] & bit) === bit, disabled: !isOwner, attrs: { 'aria-label': `${label} para ${ROLE_NAMES[role]}`, 'data-testid': `perm-${role}-${bit}` } });
        c.addEventListener('change', () => { cfg[role] = c.checked ? cfg[role] | bit : cfg[role] & ~bit; });
        return h('td', { class: 'center' }, h('label', { class: 'switch' }, c, h('span')));
      };
      return h('tr', {},
        h('td', {}, h('strong', { text: label }), h('div', { class: 'muted small', text: desc })),
        h('td', { class: 'center' }, icon('check', 18, 'green')),
        cell('mod'), cell('member'));
    })));
  root.append(h('section', { class: 'settings-section' },
    h('h2', { text: 'Cargos e permissões' }),
    h('p', { class: 'muted', text: 'O Papo tem três cargos: Dono (tudo), Moderador e Membro. Ninguém pode expulsar ou banir alguém de cargo igual ou superior. Só o dono altera permissões e promove moderadores (pelo menu do membro).' }),
    table,
    isOwner ? h('button', { class: 'btn primary', type: 'button', text: 'Salvar permissões', attrs: { 'data-testid': 'save-roles' }, on: { click: async () => {
      try { await PATCH(`/api/servers/${server.id}/roles`, cfg); toast('Permissões salvas.'); } catch (e) { toastError(e); }
    } } }) : h('p', { class: 'muted small', text: 'Somente o dono pode alterar as permissões.' })));
}

async function renderMembersTab(root, server) {
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Buscar membros' });
  const list = h('div', { class: 'member-admin-list' });
  root.append(h('section', { class: 'settings-section' }, h('h2', { text: 'Membros' }), search, list));
  let members = [];
  try { members = (await GET(`/api/servers/${server.id}/members`)).members; } catch (e) { toastError(e); }
  const render = () => {
    clear(list);
    const q = search.value.trim().toLowerCase();
    const live = S.servers.get(server.id) || server;
    for (const m of members) {
      putUser(m.user);
      const u = m.user;
      if (q && !u.username.includes(q) && !u.displayName.toLowerCase().includes(q) && !(m.nickname || '').toLowerCase().includes(q)) continue;
      const items = memberContextItems(live, u.id).filter((x) => x && x !== 'sep' && x.label !== 'Perfil' && !x.label.startsWith('Copiar') && x.label !== 'Mencionar');
      list.append(h('div', { class: 'member-admin' },
        avatarEl(u, 36),
        h('div', { class: 'grow' }, h('strong', { text: m.nickname || u.displayName }), h('div', { class: 'muted small', text: '@' + u.username + ' · entrou em ' + fmtLongDate(m.joinedAt) })),
        h('span', { class: ['role-pill', 'role-' + m.role] }, h('i'), ROLE_NAMES[m.role]),
        items.length ? iconBtn('more', 'Ações', (e) => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left - 160, r.bottom, items); }) : null));
    }
  };
  search.addEventListener('input', render);
  render();
}

async function renderInvites(root, server) {
  const list = h('div', { class: 'invite-list' });
  root.append(h('section', { class: 'settings-section' }, h('h2', { text: 'Convites' }),
    h('button', { class: 'btn primary small', type: 'button', text: 'Criar convite', on: { click: () => openInvite(server) } }), list));
  try {
    const { invites } = await GET(`/api/servers/${server.id}/invites`);
    if (!invites.length) list.append(h('p', { class: 'muted', text: 'Nenhum convite ativo.' }));
    for (const inv of invites) {
      list.append(h('div', { class: 'invite-row' },
        h('code', { text: inv.code }),
        h('span', { class: 'muted small', text: inv.creator ? '@' + inv.creator.username : '—' }),
        h('span', { class: 'small', text: `${inv.uses}${inv.maxUses ? '/' + inv.maxUses : ''} usos` }),
        h('span', { class: 'muted small', text: inv.expiresAt ? 'expira ' + fmtStamp(inv.expiresAt) : 'nunca expira' }),
        h('button', { class: 'btn danger-outline small', type: 'button', text: 'Revogar', on: { click: async (e) => {
          try { await DELETE(`/api/invites/${inv.code}`); e.currentTarget.closest('.invite-row').remove(); } catch (err) { toastError(err); }
        } } })));
    }
  } catch (e) { toastError(e); }
}

async function renderBans(root, server) {
  const list = h('div', { class: 'invite-list' });
  root.append(h('section', { class: 'settings-section' }, h('h2', { text: 'Banimentos' }), list));
  try {
    const { bans } = await GET(`/api/servers/${server.id}/bans`);
    if (!bans.length) list.append(h('p', { class: 'muted', text: 'Ninguém foi banido.' }));
    for (const b of bans) {
      list.append(h('div', { class: 'invite-row' },
        avatarEl(b.user, 28),
        h('strong', { text: b.user.displayName }),
        h('span', { class: 'muted small grow', text: b.reason ? 'Motivo: ' + b.reason : 'Sem motivo informado' }),
        h('button', { class: 'btn secondary small', type: 'button', text: 'Desbanir', on: { click: async (e) => {
          try { await DELETE(`/api/servers/${server.id}/bans/${b.userId}`); e.currentTarget.closest('.invite-row').remove(); toast('Banimento revogado.'); } catch (err) { toastError(err); }
        } } })));
    }
  } catch (e) { toastError(e); }
}

// ===================================================================== registro de atividades (Etapa 9)
// Quem fez o quê no servidor. O servidor decide o que cada pessoa vê (entradas de canais que ela não vê não chegam);
// aqui só se escreve a frase. Nunca há conteúdo de mensagem nem código de convite (o servidor não guarda).
const AUDIT_FILTERS = [['', 'Tudo'], ['membros', 'Membros'], ['canais', 'Canais'], ['mensagens', 'Mensagens'], ['convites', 'Convites'], ['servidor', 'Servidor e cargos']];
const AUDIT_TEXT = {
  'member-kick': ['expulsou', 'userMinus'], 'member-ban': ['baniu', 'shield'], 'member-unban': ['retirou o banimento de', 'shield'],
  'member-role': ['mudou o cargo de', 'users'], 'owner-transfer': ['transferiu a propriedade do servidor para', 'crown'],
  'channel-create': ['criou o canal', 'hash'], 'channel-update': ['editou o canal', 'hash'], 'channel-delete': ['apagou o canal', 'hash'],
  'category-create': ['criou a categoria', 'folder'], 'category-update': ['renomeou a categoria', 'folder'], 'category-delete': ['apagou a categoria', 'folder'],
  'message-delete': ['apagou uma mensagem de', 'trash'], 'message-pin': ['fixou uma mensagem de', 'pin'], 'message-unpin': ['desafixou uma mensagem de', 'pin'],
  'papo-message-delete': ['removeu uma mensagem denunciada de', 'flag'],
  'invite-create': ['criou um convite', 'userPlus'], 'invite-delete': ['apagou um convite', 'userPlus'],
  'server-update': ['alterou o servidor', 'gear'], 'roles-update': ['alterou as permissões dos cargos', 'lock'],
};

function renderAudit(root, server) {
  const state = { type: '', offset: 0, entries: [], hasMore: false, seq: 0 };
  const box = h('div', { class: 'ra-list', attrs: { 'aria-live': 'polite', 'data-testid': 'audit-list' } });
  const more = h('button', { class: 'btn secondary small hidden', type: 'button', text: 'Carregar mais', on: { click: () => load(true) } });
  const filters = h('div', { class: 'ra-filters', attrs: { role: 'group', 'aria-label': 'Filtrar o registro' } },
    AUDIT_FILTERS.map(([id, label]) => h('button', {
      class: 'ra-filter', type: 'button', text: label, dataset: { f: id }, attrs: { 'aria-pressed': String(id === state.type), 'data-testid': 'audit-filter-' + (id || 'tudo') },
      on: { click: (e) => {
        state.type = id;
        for (const b of filters.children) b.setAttribute('aria-pressed', String(b.dataset.f === id));
        e.currentTarget.focus();
        load();
      } },
    })));
  root.append(h('section', { class: 'settings-section' },
    h('h2', { text: 'Registro de atividades' }),
    h('p', { class: 'muted', text: 'Quem fez o quê no servidor nos últimos 6 meses: expulsões, banimentos, cargos, permissões, canais, convites e mensagens apagadas ou fixadas por moderadores. O conteúdo das mensagens não é guardado, e ninguém altera ou apaga este registro.' }),
    filters, box, more));

  const chanName = (id) => {
    const c = id ? (S.servers.get(server.id) || server).channels?.find((x) => x.id === id) : null;
    return c ? (c.type === 'voice' ? `${c.name} (voz)` : '#' + c.name) : null;
  };
  const entryEl = (e) => {
    const [verb, ic] = AUDIT_TEXT[e.action] || [e.action, 'file'];
    const where = e.action.startsWith('message-') || e.action === 'papo-message-delete' ? chanName(e.channelId) : null;
    const detail = e.action === 'member-role' && e.detail ? 'para ' + e.detail : e.detail;
    return h('li', { class: ['ra-item', e.action === 'papo-message-delete' && 'papo'], attrs: { 'data-testid': 'audit-' + e.action } },
      h('span', { class: 'ra-icon', attrs: { 'aria-hidden': 'true' } }, icon(ic, 16)),
      h('div', { class: 'ra-text' },
        h('p', {}, h('strong', { text: e.actor.label }), ` ${verb}`, e.target ? h('strong', { text: ' ' + e.target.label }) : null, where ? ` em ${where}` : null),
        detail ? h('p', { class: 'muted small ra-detail', text: detail }) : null),
      h('time', { class: 'muted small ra-when', attrs: { datetime: new Date(e.createdAt).toISOString() }, text: fmtStamp(e.createdAt) }));
  };

  async function load(append = false) {
    const seq = ++state.seq;
    if (!append) {
      state.offset = 0;
      state.entries = [];
      clear(box).append(h('div', { class: 'ra-skel', attrs: { 'aria-busy': 'true' } }, [0, 1, 2].map(() => h('span', { class: 'skeleton sk-row-line' }))));
      more.classList.add('hidden');
    }
    more.disabled = true;
    try {
      const r = await GET(`/api/servers/${server.id}/audit?offset=${state.offset}${state.type ? '&type=' + state.type : ''}`);
      if (seq !== state.seq || !box.isConnected) return;
      state.entries.push(...r.entries);
      state.offset += r.entries.length;
      state.hasMore = r.hasMore;
      clear(box);
      if (!state.entries.length) {
        box.append(h('div', { class: 'ra-empty', attrs: { 'data-testid': 'audit-empty' } }, icon('file', 24),
          h('strong', { text: state.type ? 'Nada deste tipo nos últimos 6 meses.' : 'Nenhuma atividade registrada ainda.' }),
          h('span', { class: 'muted small', text: 'As ações de moderação e de configuração aparecem aqui quando acontecem.' })));
      } else box.append(h('ol', { class: 'ra-entries' }, state.entries.map(entryEl)));
      more.classList.toggle('hidden', !state.hasMore);
    } catch (e) {
      if (seq !== state.seq || !box.isConnected) return;
      if (append) { toastError(e); return; }
      clear(box).append(h('div', { class: 'ra-empty', attrs: { role: 'alert' } }, h('strong', { text: 'Não foi possível carregar o registro.' }), h('span', { class: 'muted small', text: e.message }),
        h('button', { class: 'btn secondary small', type: 'button', text: 'Tentar de novo', on: { click: () => load() } })));
    } finally {
      more.disabled = false;
    }
  }
  load();
}

async function renderTransfer(root, server) {
  const sel = h('select', { class: 'input' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  root.append(h('section', { class: 'settings-section' }, h('h2', { text: 'Transferir propriedade' }),
    h('p', { class: 'muted', text: 'O novo dono terá controle total. Você passará a ser moderador.' }),
    field('Novo dono', sel), field('Sua senha', pw),
    h('button', { class: 'btn danger', type: 'button', text: 'Transferir', on: { click: async () => {
      if (!sel.value) return toast('Escolha um membro.', 'error');
      if (!(await confirmDialog({ title: 'Transferir propriedade', message: 'Tem certeza? Só o novo dono poderá devolver.', confirmLabel: 'Transferir', danger: true }))) return;
      try { await POST(`/api/servers/${server.id}/transfer`, { userId: Number(sel.value), password: pw.value }); toast('Propriedade transferida.'); } catch (e) { toastError(e); }
    } } })));
  try {
    const { members } = await GET(`/api/servers/${server.id}/members`);
    sel.append(h('option', { value: '', text: 'Escolha um membro' }));
    for (const m of members) if (m.userId !== S.me.id) sel.append(h('option', { value: m.userId, text: `${m.user.displayName} (@${m.user.username})` }));
  } catch (e) { toastError(e); }
}

function renderDelete(root, server, close) {
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  root.append(h('section', { class: 'settings-section' }, h('h2', { text: 'Excluir servidor' }),
    h('div', { class: 'warning-box' }, h('p', { text: `Excluir "${server.name}" apaga todos os canais, mensagens e arquivos dele, para todos os membros. Não dá para desfazer.` })),
    field('Sua senha', pw),
    h('button', { class: 'btn danger', type: 'button', text: 'Excluir servidor', attrs: { 'data-testid': 'delete-server' }, on: { click: async () => {
      if (!(await confirmDialog({ title: 'Excluir servidor', message: `Excluir "${server.name}" definitivamente?`, confirmLabel: 'Excluir', danger: true }))) return;
      try { await DELETE(`/api/servers/${server.id}`, { password: pw.value }); close(); toast('Servidor excluído.'); } catch (e) { toastError(e); }
    } } })));
}

export { closePopout };
