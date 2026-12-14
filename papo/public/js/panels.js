// Painéis: resultados de busca, mensagens fixadas e menções recentes.
import { h, icon, iconBtn, clear, fmtStamp } from './dom.js';
import { S, P, can, nameOf, userColor, findChannel, putUser, emit } from './state.js';
import { GET, DELETE } from './api.js';
import { avatarEl, popout, toastError, closePopout } from './ui.js';
import { renderContent } from './markdown.js';
import { R, renderMembers } from './layout.js';
import { jumpTo, closeSide } from './chat.js';

function miniMessage(m, { showChannel = false, onJump, extra } = {}) {
  const f = findChannel(m.channelId);
  const serverId = f?.server?.id ?? null;
  if (m.author) putUser(m.author);
  return h('div', { class: 'mini-msg' },
    showChannel && f ? h('div', { class: 'mini-channel' }, f.server ? [icon('hash', 14), f.channel.name] : [icon('at', 14), f.channel.name]) : null,
    h('div', { class: 'mini-row' },
      avatarEl(m.author, 32),
      h('div', { class: 'mini-body' },
        h('div', { class: 'msg-head' },
          h('span', { class: 'msg-name', text: nameOf(m.author?.id, serverId), style: { color: userColor(m.author?.id) } }),
          h('span', { class: 'msg-time', text: fmtStamp(m.createdAt) })),
        h('div', { class: 'msg-content' }, renderContent(m.content || '', { flags: m.flags, serverId }),
          m.attachments?.length ? h('div', { class: 'muted small' }, icon('paperclip', 12), ` ${m.attachments.length} anexo(s)`) : null)),
      h('div', { class: 'mini-tools' },
        h('button', { class: 'btn tiny secondary', type: 'button', text: 'Ir', on: { click: () => { onJump?.(); jumpTo(m.channelId, m.id); } } }),
        extra || null)));
}

// ===================================================================== busca
export async function openSearch(query, offset = 0) {
  const { serverId, channelId } = S.current;
  const params = new URLSearchParams({ q: query, offset: String(offset) });
  if (serverId != null) params.set('serverId', serverId);
  else if (channelId != null) params.set('channelId', channelId);
  else return;
  clear(R.side);
  R.side.classList.remove('hidden');
  emit('side-opened');
  renderMembers();
  const list = h('div', { class: 'side-list' }, h('p', { class: 'muted pad', text: 'Buscando…' }));
  R.side.append(
    h('div', { class: 'side-head' },
      h('div', {}, h('h3', { text: 'Resultados da busca' }), h('p', { class: 'muted small', text: `"${query}"` })),
      iconBtn('x', 'Fechar busca', () => { closeSide(); renderMembers(); })),
    h('p', { class: 'side-help muted small' }, 'Dica: use ', h('code', { text: 'de:usuario' }), ', ', h('code', { text: 'tem:imagem' }), ', ', h('code', { text: 'tem:arquivo' }), ', ', h('code', { text: 'tem:link' }), serverId != null ? [' ou ', h('code', { text: 'em:canal' })] : null, '.'),
    list,
  );
  try {
    const res = await GET('/api/search?' + params);
    clear(list);
    list.append(h('p', { class: 'side-count', text: res.total === 1 ? '1 resultado' : `${res.total} resultados` }));
    if (!res.messages.length) list.append(h('p', { class: 'muted pad', text: 'Nada encontrado. Tente outras palavras.' }));
    for (const m of res.messages) list.append(miniMessage(m, { showChannel: serverId != null }));
    const nav = h('div', { class: 'side-pager' });
    if (offset > 0) nav.append(h('button', { class: 'btn small secondary', type: 'button', text: 'Anteriores', on: { click: () => openSearch(query, Math.max(0, offset - 25)) } }));
    if (offset + 25 < res.total) nav.append(h('button', { class: 'btn small secondary', type: 'button', text: 'Próximos', on: { click: () => openSearch(query, offset + 25) } }));
    list.append(nav);
  } catch (e) {
    clear(list);
    list.append(h('p', { class: 'form-error pad', text: e.message }));
  }
}

// ===================================================================== fixadas
export async function openPins(channelId, anchor) {
  const body = h('div', { class: 'pins-list' }, h('p', { class: 'muted pad', text: 'Carregando…' }));
  const p = popout(anchor, h('div', { class: 'panel-pop' }, h('div', { class: 'panel-pop-head' }, icon('pin', 18), h('h3', { text: 'Mensagens fixadas' })), body), { placement: 'bottom', cls: 'pins-pop' });
  try {
    const { messages } = await GET(`/api/channels/${channelId}/pins`);
    clear(body);
    if (!messages.length) {
      body.append(h('div', { class: 'empty small' }, icon('pin', 36), h('p', { class: 'muted', text: 'Este canal ainda não tem mensagens fixadas.' })));
      return;
    }
    const f = findChannel(channelId);
    const canUnpin = f?.server ? can(f.server.id, P.MANAGE_MESSAGES) : true;
    for (const m of messages) {
      body.append(miniMessage(m, {
        onJump: () => p.close(),
        extra: canUnpin ? iconBtn('x', 'Desafixar', async (e) => {
          try { await DELETE(`/api/messages/${m.id}/pin`); e.currentTarget.closest('.mini-msg')?.remove(); } catch (err) { toastError(err); }
        }, { size: 14, cls: 'tiny' }) : null,
      }));
    }
  } catch (e) {
    clear(body);
    body.append(h('p', { class: 'form-error pad', text: e.message }));
  }
}

// ===================================================================== menções
export async function openMentions(anchor) {
  const body = h('div', { class: 'pins-list' }, h('p', { class: 'muted pad', text: 'Carregando…' }));
  popout(anchor, h('div', { class: 'panel-pop' }, h('div', { class: 'panel-pop-head' }, icon('at', 18), h('h3', { text: 'Menções recentes' })), body), { placement: 'bottom', cls: 'pins-pop' });
  try {
    const { messages } = await GET('/api/mentions');
    clear(body);
    if (!messages.length) {
      body.append(h('div', { class: 'empty small' }, icon('inbox', 36), h('p', { class: 'muted', text: 'Ninguém te mencionou ainda.' })));
      return;
    }
    for (const m of messages) body.append(miniMessage(m, { showChannel: true, onJump: () => closePopout() }));
  } catch (e) {
    clear(body);
    body.append(h('p', { class: 'form-error pad', text: e.message }));
  }
}
