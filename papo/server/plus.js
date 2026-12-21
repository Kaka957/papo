// Papo Plus: regras de concessão/remoção (usadas pelo painel de administração e pelo terminal) e lista de benefícios.
// users.plus_until é a fonte da verdade (0 = sem Plus; > agora = ativo). Cada mudança também vai para plus_grants
// (trilha de auditoria: quem fez, quando, de quanto para quanto e por quê).
//
// Pagamento: NÃO existe cobrança no Papo. Uma integração futura só precisa chamar changePlus({ source: 'payment' })
// quando o pagamento for confirmado pelo provedor (webhook assinado), sem mudar o resto do sistema.
import { config } from './config.js';
import { get, all, run, tx } from './db.js';
import { HttpError } from './http.js';

export const DAY = 86400_000;
/** "Sem prazo": 31/12/9999. */
export const PERMANENT = 253402300799000;
export const isPermanent = (until) => until >= PERMANENT;

/** Proprietário principal: coluna is_owner (terminal) ou OWNER_USER_ID. Tem todos os poderes de administrador. */
export function isOwner(user) {
  return !!user && (user.is_owner === 1 || (config.ownerUserId > 0 && Number(user.id) === config.ownerUserId));
}

/** Administrador do Papo: decidido só no servidor (coluna is_admin, ADMIN_USER_IDS ou proprietário). */
export function isAdmin(user) {
  return !!user && (user.is_admin === 1 || config.adminUserIds.includes(Number(user.id)) || isOwner(user));
}

/** Administrador definido no ambiente (ADMIN_USER_IDS): não dá para tirar pelo painel. */
export const isEnvAdmin = (user) => !!user && config.adminUserIds.includes(Number(user.id));

/** Benefícios que existem de verdade (cada um é conferido pelo servidor). Usado na página do Plus. */
export function plusPerks() {
  return [
    { key: 'badge', title: 'Selo Plus', text: 'Um selo ao lado do seu nome, no perfil e na lista de membros.' },
    { key: 'nameColor', title: 'Cor do nome', text: 'Escolha a cor do seu nome nas conversas e na lista de membros.' },
    { key: 'frames', title: 'Molduras exclusivas', text: '5 molduras animadas só do Plus — Nebulosa, Fênix, Cristal, Neon e Realeza — que todo mundo vê no seu perfil.' },
    { key: 'emojis', title: 'Emojis exclusivos', text: 'Pacote de emojis do Papo, incluindo animados, para mensagens e reações.' },
    { key: 'messages', title: 'Mensagens maiores', text: `Até ${config.plusMaxMessage} caracteres por mensagem (grátis: ${config.maxMessage}).` },
    { key: 'uploads', title: 'Arquivos maiores', text: `Envios de até ${config.plusMaxUploadMB} MB (grátis: ${config.maxUploadMB} MB).` },
    { key: 'animated', title: 'Avatar, banner e ícone animados', text: 'GIF, PNG ou WebP animados no perfil e no ícone/banner dos servidores que você gerencia.' },
    { key: 'screen', title: 'Tela em Full HD 60 fps', text: 'Compartilhamento de tela em 1080p a 60 quadros por segundo (grátis: 720p a 30).' },
  ];
}

/**
 * Concede, estende, define ou remove o Papo Plus de uma conta.
 *  action 'grant'  + days (1..36500) | permanent: soma ao prazo atual se ainda estiver ativo
 *  action 'set'    + until (ms, no futuro): define a data exata de término
 *  action 'revoke': remove agora
 * Devolve { previousUntil, until, action }.
 */
export async function changePlus({ userId, action, days, permanent = false, until, by = null, source = 'admin', note = '' }) {
  const now = Date.now();
  const cleanNote = String(note || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
  return tx(async () => {
    const u = await get('SELECT id, plus_until FROM users WHERE id = ? FOR UPDATE', userId);
    if (!u) throw new HttpError(404, 'Usuário não encontrado.');
    const prev = Number(u.plus_until) || 0;
    let next;
    let kind = action;
    if (action === 'grant') {
      if (permanent) next = PERMANENT;
      else {
        const d = Number(days);
        if (!Number.isInteger(d) || d < 1 || d > 36500) throw new HttpError(400, 'Duração inválida: use de 1 a 36500 dias.');
        if (isPermanent(prev)) throw new HttpError(409, 'Esta conta já tem Papo Plus sem prazo de término.');
        const base = Math.max(now, prev);
        next = base + d * DAY;
        if (prev > now) kind = 'extend';
      }
    } else if (action === 'set') {
      const t = Number(until);
      if (!Number.isFinite(t) || t <= now) throw new HttpError(400, 'A data de término precisa estar no futuro.');
      if (t > PERMANENT) throw new HttpError(400, 'Data de término inválida.');
      next = Math.round(t);
    } else if (action === 'revoke') {
      if (prev <= now) throw new HttpError(409, 'Esta conta não tem Papo Plus ativo.');
      next = 0;
    } else {
      throw new HttpError(400, 'Ação inválida.');
    }
    await run('UPDATE users SET plus_until = ? WHERE id = ?', next, userId);
    await run(
      'INSERT INTO plus_grants (user_id, action, previous_until, new_until, granted_by, source, note, created_at) VALUES (?,?,?,?,?,?,?,?)',
      userId, kind, prev, next, by, source, cleanNote, now,
    );
    return { previousUntil: prev, until: next, action: kind };
  });
}

/** Situação do Plus de uma conta, pronta para exibir. */
export function plusStatus(plusUntil, now = Date.now()) {
  const until = Number(plusUntil) || 0;
  const active = until > now;
  return {
    active,
    until: active ? until : (until || null),
    permanent: active && isPermanent(until),
    daysLeft: active && !isPermanent(until) ? Math.ceil((until - now) / DAY) : null,
    expired: !active && until > 0,
  };
}

export async function plusHistory(userId, { withGranter = false, limit = 50 } = {}) {
  const rows = await all(
    `SELECT g.id, g.action, g.previous_until, g.new_until, g.source, g.note, g.created_at, b.username AS by_username
     FROM plus_grants g LEFT JOIN users b ON b.id = g.granted_by WHERE g.user_id = ? ORDER BY g.id DESC LIMIT ?`,
    userId, limit,
  );
  return rows.map((r) => ({
    id: r.id, action: r.action, previousUntil: Number(r.previous_until), until: Number(r.new_until), source: r.source,
    createdAt: Number(r.created_at),
    ...(withGranter ? { by: r.by_username || null, note: r.note } : {}),
  }));
}
