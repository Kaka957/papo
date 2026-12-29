// Ações que encerram o uso de uma conta: exclusão definitiva (pela própria pessoa ou por um administrador) e
// desconexão imediata quando a conta é suspensa.
import { all, run, tx, marks } from './db.js';
import { emitToUsers, closeUser } from './realtime.js';
import { emitServer } from './events.js';
import { serverMemberIds, relatedUserIds } from './model.js';
import { removeFile } from './uploads.js';
import { clearActivity } from './activity.js';
import * as voice from './voice.js';
import { cancelBeforeDelete } from './billing.js';
import { HELD_FILES_SQL, heldCutoff } from './reports.js';

/**
 * Exclui a conta de verdade (LGPD art. 18, VI). Apaga em cascata: sessões, mensagens, reações, menções, amizades,
 * bloqueios, vínculos com servidores, DMs vazias, inscrições push, histórico do Plus e das suspensões, sinais de
 * aparelho/IP. Servidores dos quais a pessoa é dona são apagados (com os canais e mensagens). Arquivos enviados por
 * ela são removidos do armazenamento. No histórico administrativo, o nome dela vira "conta excluída #id".
 *
 * Fica (obrigação legal / segurança): os registros de acesso (Marco Civil, art. 15 — apagados sozinhos depois do
 * prazo de ACCESS_LOG_DAYS), as denúncias (cópia do conteúdo denunciado, para apuração) com os anexos da mensagem
 * denunciada (guardados enquanto a denúncia está aberta e por 180 dias depois da decisão; a limpeza apaga depois) e os
 * registros de pagamento do Papo Plus, sem a conta (contabilidade e contestações).
 * Assinatura do Plus em andamento é cancelada no provedor ANTES; se não der, nada é excluído (erro 409).
 */
export async function deleteAccount(uid) {
  await cancelBeforeDelete(uid);
  voice.leave(uid);
  clearActivity(uid);
  const owned = (await all('SELECT id FROM servers WHERE owner_id = ?', uid)).map((s) => s.id);
  const memberOf = (await all('SELECT server_id FROM members WHERE user_id = ?', uid)).map((s) => s.server_id).filter((id) => !owned.includes(id));
  const related = (await relatedUserIds(uid)).filter((id) => id !== uid);
  const ownedAudience = new Map();
  for (const sid of owned) ownedAudience.set(sid, await serverMemberIds(sid));
  for (const sid of owned) {
    for (const c of await all("SELECT id FROM channels WHERE server_id = ? AND type = 'voice'", sid)) voice.kickFromChannel(c.id);
  }
  // Arquivos do usuário (avatar, banner, anexos). Ícones de servidores que continuam existindo são mantidos, e os
  // anexos guardados como evidência de uma denúncia também (sem dono: a limpeza apaga quando o prazo acabar).
  const files = (await all(
    `SELECT id FROM uploads WHERE owner_id = ? AND id NOT IN (
       SELECT icon FROM servers WHERE icon IS NOT NULL AND owner_id != ?
       UNION SELECT banner FROM servers WHERE banner IS NOT NULL AND owner_id != ?)
     AND id NOT IN (${HELD_FILES_SQL})`,
    uid, uid, uid, heldCutoff(),
  )).map((x) => x.id);
  await tx(async () => {
    for (const sid of owned) await run('DELETE FROM servers WHERE id = ?', sid);
    if (files.length) await run(`DELETE FROM uploads WHERE id IN (${marks(files)})`, ...files);
    await run("UPDATE admin_actions SET target_label = 'conta excluída #' || target_id WHERE target_id = ?", uid);
    await run('DELETE FROM users WHERE id = ?', uid); // apaga em cascata: sessões, mensagens, reações, vínculos...
    await run("DELETE FROM channels WHERE type = 'dm' AND id NOT IN (SELECT channel_id FROM dm_members)");
  });
  for (const f of files) await removeFile(f);
  for (const [sid, ids] of ownedAudience) emitToUsers(ids, 'server_delete', { serverId: sid, reason: 'deleted' });
  for (const sid of memberOf) await emitServer(sid, 'member_remove', { serverId: sid, userId: uid });
  emitToUsers(related, 'user_delete', { userId: uid });
  closeUser(uid, { reason: 'deleted' });
  return { files: files.length, servers: owned.length };
}

/** Conta suspensa: sai da chamada, some a atividade e todas as conexões abertas recebem a tela de suspensão. */
export function disconnectSuspended(uid, ban) {
  voice.leave(uid);
  clearActivity(uid);
  closeUser(uid, { reason: 'suspended', ban });
}
