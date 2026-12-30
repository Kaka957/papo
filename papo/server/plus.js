// Papo Plus: regras de concessão/remoção (usadas pelo painel de administração e pelo terminal) e lista de benefícios.
//
// De onde vem o Plus (Etapa 8, migração 011):
//  - users.plus_grant_until: concessão da equipe (painel ou terminal);
//  - users.plus_paid_until:  período pago, calculado só a partir de pagamentos que o servidor confirmou no provedor
//                            (server/billing.js);
//  - users.plus_until:       o que VALE = o maior dos dois. Todas as checagens do app leem só esta coluna.
// A equipe mexe só na concessão; pagamento mexe só no período pago. Assim um reembolso nunca apaga um presente da
// equipe, e "remover o Plus" no painel nunca apaga um período que a pessoa pagou.
// Cada mudança vai para plus_grants (trilha de auditoria: quem fez, quando, de quanto para quanto, por quê e de onde).
import { config } from './config.js';
import { get, all, run, tx } from './db.js';
import { HttpError } from './http.js';
import { FRAMES } from './frames.js';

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

/**
 * Moderador do Papo (Etapa 9, coluna is_moderator): só analisa denúncias. Não é administrador: não vê contas, Plus,
 * pagamentos, suspensões nem alertas. Administradores e o proprietário também analisam denúncias (reviewsReports).
 */
export const isModerator = (user) => !!user && user.is_moderator === 1 && !isAdmin(user);
export const reviewsReports = (user) => isAdmin(user) || isModerator(user);
/** Posição na equipe do Papo, para a hierarquia: proprietário 3 > administrador 2 > moderador 1 > conta comum 0. */
export const staffRank = (user) => (isOwner(user) ? 3 : isAdmin(user) ? 2 : isModerator(user) ? 1 : 0);

/**
 * Benefícios que existem de verdade, cada um conferido pelo servidor. Usado na página do Plus e na comparação.
 * free/plus: o que cada um tem (texto curto, para a tabela). where: onde se usa no app (a página leva até lá).
 * enforced: 'server' = o servidor recusa sem Plus; 'client' = aplicado no aparelho de quem envia (ligação P2P).
 */
export function plusPerks() {
  const free = FRAMES.filter((f) => !f.plus).length;
  const exclusive = FRAMES.filter((f) => f.plus).length;
  return [
    { key: 'frames', title: 'Molduras exclusivas', text: `${exclusive} molduras animadas só do Plus, que todo mundo vê no seu perfil, nas conversas e na lista de membros.`, free: `${free} molduras`, plus: `+ ${exclusive} exclusivas`, where: 'perfil', enforced: 'server' },
    { key: 'nameColor', title: 'Cor do nome', text: 'Seu nome na cor que você escolher, nas conversas e na lista de membros.', free: 'Cor padrão', plus: 'Qualquer cor', where: 'perfil', enforced: 'server' },
    { key: 'animated', title: 'Avatar, banner e ícone animados', text: 'GIF, PNG ou WebP animados no seu perfil e no ícone e banner dos servidores que você gerencia.', free: 'Imagens paradas', plus: 'Imagens animadas', where: 'perfil', enforced: 'server' },
    { key: 'badge', title: 'Selo Plus', text: 'Um selo ao lado do seu nome, no perfil, nas mensagens e na lista de membros.', free: '—', plus: 'Selo ao lado do nome', where: null, enforced: 'server' },
    { key: 'emojis', title: 'Emojis exclusivos', text: 'Um pacote de emojis do Papo, incluindo animados, para mensagens e reações.', free: 'Emojis padrão', plus: '+ pacote do Papo', where: 'emoji', enforced: 'server' },
    { key: 'messages', title: 'Mensagens maiores', text: `Até ${config.plusMaxMessage.toLocaleString('pt-BR')} caracteres por mensagem.`, free: `${config.maxMessage.toLocaleString('pt-BR')} caracteres`, plus: `${config.plusMaxMessage.toLocaleString('pt-BR')} caracteres`, where: null, enforced: 'server' },
    { key: 'uploads', title: 'Arquivos maiores', text: `Envios de até ${config.plusMaxUploadMB} MB por arquivo.`, free: `${config.maxUploadMB} MB`, plus: `${config.plusMaxUploadMB} MB`, where: null, enforced: 'server' },
    { key: 'screen', title: 'Tela em Full HD', text: 'Compartilhamento de tela em até 1080p a 60 quadros por segundo.', free: '720p · 30 fps', plus: '1080p · 60 fps', where: null, enforced: 'client' },
  ];
}

/** Grava o que vale (o maior entre concessão e período pago). Chamar dentro de uma transação, com a conta travada. */
export async function writeEffective(userId, grantUntil, paidUntil) {
  const until = Math.max(Number(grantUntil) || 0, Number(paidUntil) || 0);
  await run('UPDATE users SET plus_grant_until = ?, plus_paid_until = ?, plus_until = ? WHERE id = ?', grantUntil, paidUntil, until, userId);
  return until;
}

/**
 * Concede, estende, define ou remove a CONCESSÃO DA EQUIPE de uma conta (nunca o período pago).
 *  action 'grant'  + days (1..36500) | permanent: soma ao prazo da concessão se ainda estiver ativa
 *  action 'set'    + until (ms, no futuro): define a data exata de término da concessão
 *  action 'revoke': remove a concessão agora
 * Devolve { previousUntil, until, grantUntil, paidUntil, action } (previousUntil/until = o que vale, antes e depois).
 */
export async function changePlus({ userId, action, days, permanent = false, until, by = null, source = 'admin', note = '' }) {
  const now = Date.now();
  const cleanNote = String(note || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 300);
  return tx(async () => {
    const u = await get('SELECT id, plus_until, plus_grant_until, plus_paid_until FROM users WHERE id = ? FOR UPDATE', userId);
    if (!u) throw new HttpError(404, 'Usuário não encontrado.');
    const prev = Number(u.plus_grant_until) || 0;
    const paid = Number(u.plus_paid_until) || 0;
    const prevEffective = Number(u.plus_until) || 0;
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
      if (prev <= now) {
        throw new HttpError(409, paid > now
          ? 'O Plus desta conta é pago: ele termina pelo provedor de pagamento (cancelamento ou reembolso), não pelo painel.'
          : 'Esta conta não tem Papo Plus ativo.');
      }
      next = 0;
    } else {
      throw new HttpError(400, 'Ação inválida.');
    }
    const effective = await writeEffective(userId, next, paid);
    await run(
      'INSERT INTO plus_grants (user_id, action, previous_until, new_until, granted_by, source, note, created_at) VALUES (?,?,?,?,?,?,?,?)',
      userId, kind, prev, next, by, source, cleanNote, now,
    );
    return { previousUntil: prevEffective, until: effective, grantUntil: next, paidUntil: paid, action: kind };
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

/** De onde vem o Plus que vale agora: 'equipe', 'pagamento', 'ambos' ou null. Só para a própria pessoa e a equipe. */
export function plusOrigin(u, now = Date.now()) {
  const grant = Number(u.plus_grant_until) || 0;
  const paid = Number(u.plus_paid_until) || 0;
  const g = grant > now;
  const p = paid > now;
  return {
    source: g && p ? 'ambos' : g ? 'equipe' : p ? 'pagamento' : null,
    grantUntil: g ? grant : null,
    grantPermanent: g && isPermanent(grant),
    paidUntil: p ? paid : null,
  };
}

export async function plusHistory(userId, { withGranter = false, limit = 50 } = {}) {
  const rows = await all(
    `SELECT g.id, g.action, g.previous_until, g.new_until, g.source, g.note, g.payment_id, g.created_at, b.username AS by_username
     FROM plus_grants g LEFT JOIN users b ON b.id = g.granted_by WHERE g.user_id = ? ORDER BY g.id DESC LIMIT ?`,
    userId, limit,
  );
  return rows.map((r) => ({
    id: r.id, action: r.action, previousUntil: Number(r.previous_until), until: Number(r.new_until), source: r.source,
    paymentId: r.payment_id == null ? null : Number(r.payment_id),
    createdAt: Number(r.created_at),
    ...(withGranter ? { by: r.by_username || null, note: r.note } : {}),
  }));
}
