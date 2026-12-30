// Ferramenta de administração do Papo (rode no computador/servidor onde o Papo está instalado).
//
//   npm run plus -- conceder <usuario> [dias]   concede Papo Plus (padrão: 30 dias; "permanente" = sem fim)
//   npm run plus -- revogar <usuario>           remove o Papo Plus
//   npm run plus -- listar                      lista quem tem Papo Plus
//   npm run admin -- tornar-admin <usuario>     dá acesso ao painel de administração (Papo Plus) no app
//   npm run admin -- remover-admin <usuario>    tira esse acesso
//   npm run admin -- admins                     lista o proprietário e os administradores
//   npm run admin -- tornar-dono <usuario>      define o proprietário principal (controle total do painel)
//   npm run admin -- dessuspender <usuario>     retira a suspensão (banimento) de uma conta
//   npm run admin -- senha <usuario>            gera uma senha temporária (desconecta a pessoa)
//   npm run admin -- tornar-moderador <usuario> moderador do Papo: só a central de denúncias no app
//   npm run admin -- remover-moderador <usuario>
//   npm run admin -- denuncias [todas]          lista os casos de denúncia pendentes (ou todos)
//   npm run admin -- resolver <caso> [decisão]  resolve um caso (sem apagar a mensagem; para isso, use o app)
//   npm run admin -- usuarios                   resumo de contas
//   npm run admin -- limpar                     apaga arquivos enviados que não são usados por nada
//
// Funciona com o Papo ligado ou desligado. Mudanças de Plus aparecem em até ~15 segundos para quem estiver online.
import crypto from 'node:crypto';

const { initDb, closeDb, get, all, run } = await import('../server/db.js');
await initDb();
const args = process.argv.slice(2);
const DAY = 86400_000;

const fmt = (ts) => new Date(ts).toLocaleString('pt-BR');
async function findUser(name) {
  if (!name) fail('Informe o nome de usuário. Ex.: npm run plus -- conceder ana_souza 30');
  const u = await get('SELECT * FROM users WHERE username = ?', String(name).replace(/^@/, '').toLowerCase());
  if (!u) fail(`Usuário "${name}" não encontrado.`);
  return u;
}
function fail(msg) { console.error('Erro: ' + msg); process.exit(1); }

async function main() {
  let [cmd, ...rest] = args;
  if (cmd === 'plus') [cmd, ...rest] = [`plus-${rest[0] || ''}`, ...rest.slice(1)];
  switch (cmd) {
    case 'plus-conceder': {
      const u = await findUser(rest[0]);
      const perm = rest[1] === 'permanente';
      const days = perm ? 0 : Number(rest[1] || 30);
      const { changePlus } = await import('../server/plus.js');
      try {
        const r = await changePlus({ userId: u.id, action: 'grant', days, permanent: perm, source: 'cli', note: rest.slice(2).join(' ') });
        console.log(`Papo Plus ${r.action === 'extend' ? 'estendido' : 'concedido'} a @${u.username} ${perm ? 'sem prazo de término' : `até ${fmt(r.until)}`}.`);
      } catch (e) { fail(e.message); }
      break;
    }
    case 'plus-revogar': {
      const u = await findUser(rest[0]);
      const { changePlus } = await import('../server/plus.js');
      try { await changePlus({ userId: u.id, action: 'revoke', source: 'cli', note: rest.slice(1).join(' ') }); } catch (e) { fail(e.message); }
      console.log(`Papo Plus removido de @${u.username}. Avatar/banner animados deixam de aparecer.`);
      break;
    }
    case 'tornar-admin':
    case 'remover-admin': {
      const u = await findUser(rest[0]);
      const on = cmd === 'tornar-admin';
      await run('UPDATE users SET is_admin = ? WHERE id = ?', on ? 1 : 0, u.id);
      console.log(on ? `@${u.username} agora é administrador(a): o painel aparece em Configurações > Administração (recarregue o app).`
        : `@${u.username} não é mais administrador(a).${process.env.ADMIN_USER_IDS ? ' Atenção: ADMIN_USER_IDS no ambiente também concede acesso.' : ''}`);
      break;
    }
    case 'tornar-moderador':
    case 'remover-moderador': {
      const u = await findUser(rest[0]);
      const on = cmd === 'tornar-moderador';
      if (on && (u.is_admin === 1 || u.is_owner === 1)) fail(`@${u.username} é administrador(a): administradores já analisam denúncias.`);
      await run('UPDATE users SET is_moderator = ? WHERE id = ?', on ? 1 : 0, u.id);
      console.log(on ? `@${u.username} agora é moderador(a) do Papo: a central de denúncias aparece em Configurações > Moderação (recarregue o app).`
        : `@${u.username} não é mais moderador(a) do Papo.`);
      break;
    }
    case 'tornar-dono': {
      // Só um proprietário: tira a marca de quem tinha e passa para esta conta.
      const u = await findUser(rest[0]);
      await run('UPDATE users SET is_owner = 0 WHERE is_owner = 1 AND id != ?', u.id);
      await run('UPDATE users SET is_owner = 1 WHERE id = ?', u.id);
      console.log(`@${u.username} agora é o(a) proprietário(a) principal do Papo (controle total; protegido contra outros administradores).`);
      if (process.env.OWNER_USER_ID && Number(process.env.OWNER_USER_ID) !== Number(u.id)) console.log(`Atenção: OWNER_USER_ID=${process.env.OWNER_USER_ID} no ambiente também é proprietário.`);
      break;
    }
    case 'dessuspender': {
      const u = await findUser(rest[0]);
      const { liftBan } = await import('../server/moderation.js');
      const ok = await liftBan({ target: u, actor: null, reason: rest.slice(1).join(' ') || 'Retirada pelo terminal.' });
      if (ok) {
        await run("INSERT INTO admin_actions (admin_id, admin_label, action, target_id, target_label, detail, result, created_at) VALUES (NULL, 'terminal', 'unban', ?, ?, '', 'ok', ?)", u.id, '@' + u.username, Date.now());
      }
      console.log(ok ? `Suspensão de @${u.username} retirada.` : `@${u.username} não está suspensa.`);
      break;
    }
    case 'admins': {
      const owner = await all('SELECT id, username FROM users WHERE is_owner = 1');
      for (const o of owner) console.log(`Proprietário: #${o.id} @${o.username}`);
      if (process.env.OWNER_USER_ID) console.log(`Proprietário por OWNER_USER_ID: ${process.env.OWNER_USER_ID}`);
      const rows = await all('SELECT id, username, display_name FROM users WHERE is_admin = 1 ORDER BY id');
      const env = (process.env.ADMIN_USER_IDS || '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!rows.length && !env.length) console.log('Nenhum administrador. Use: npm run admin -- tornar-admin <usuario>');
      for (const r of rows) console.log(`#${r.id} @${r.username} (${r.display_name})`);
      if (env.length) console.log(`Também por ADMIN_USER_IDS: ${env.join(', ')}`);
      const mods = await all('SELECT id, username, display_name FROM users WHERE is_moderator = 1 AND is_admin = 0 AND is_owner = 0 ORDER BY id');
      if (mods.length) console.log('Moderadores do Papo (só denúncias):');
      for (const r of mods) console.log(`  #${r.id} @${r.username} (${r.display_name})`);
      break;
    }
    case 'plus-listar': {
      const rows = await all('SELECT username, display_name, plus_until FROM users WHERE plus_until > ? ORDER BY plus_until', Date.now());
      if (!rows.length) console.log('Ninguém tem Papo Plus ativo.');
      for (const r of rows) console.log(`@${r.username} (${r.display_name}) — até ${r.plus_until > 2e14 ? 'sem prazo' : fmt(r.plus_until)}`);
      break;
    }
    case 'senha': {
      const u = await findUser(rest[0]);
      const { hashPassword } = await import('../server/auth.js');
      const temp = crypto.randomBytes(9).toString('base64url');
      await run('UPDATE users SET pass_hash = ? WHERE id = ?', await hashPassword(temp), u.id);
      await run('DELETE FROM sessions WHERE user_id = ?', u.id);
      console.log(`Senha temporária de @${u.username}: ${temp}`);
      console.log('Entregue por um canal seguro e peça para a pessoa trocar em Configurações > Minha conta.');
      break;
    }
    case 'denuncias': {
      // Denúncias feitas antes da central (sem caso) entram em casos agora, como o servidor faz ao iniciar.
      const { adoptLegacyReports } = await import('../server/reports.js');
      while ((await adoptLegacyReports()) > 0) { /* em lotes */ }
      const rows = await all(`SELECT c.*, a.username AS autor,
          (SELECT COUNT(*) FROM reports r WHERE r.case_id = c.id AND r.duplicate_of IS NULL) AS n,
          (SELECT r.reason FROM reports r WHERE r.case_id = c.id ORDER BY r.id LIMIT 1) AS motivo,
          (SELECT r.content_snapshot FROM reports r WHERE r.case_id = c.id ORDER BY r.id LIMIT 1) AS conteudo
        FROM report_cases c LEFT JOIN users a ON a.id = c.author_id
        ${rest[0] === 'todas' ? '' : "WHERE c.status IN ('aberta','em_analise')"} ORDER BY c.id DESC LIMIT 100`);
      if (!rows.length) console.log('Nenhuma denúncia.');
      for (const r of rows) {
        console.log(`Caso #${r.id} [${r.status}] ${fmt(Number(r.created_at))} — autor @${r.autor || '(excluído)'}, ${r.n} denúncia(s), ${r.place || 'lugar desconhecido'}, mensagem ${r.message_id}`);
        console.log(`   Primeiro motivo: ${r.motivo || '—'}`);
        console.log(`   Conteúdo: ${(r.conteudo || '').slice(0, 500)}`);
        if (r.decision) console.log(`   Decisão: ${r.decision}`);
      }
      console.log('Detalhes, anexos e as outras ações (apagar a mensagem, rejeitar, reabrir) ficam na central de denúncias do app.');
      break;
    }
    case 'resolver': {
      const id = Number(rest[0]);
      if (!Number.isInteger(id) || id < 1) fail('Informe o número do caso. Ex.: npm run admin -- resolver 12 Conversei com o autor');
      const decision = (rest.slice(1).join(' ').trim() || 'Resolvida pelo terminal.').slice(0, 500);
      const t = Date.now();
      const c = await get("UPDATE report_cases SET status = 'resolvida', outcome = 'nenhuma', decision = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status IN ('aberta','em_analise') RETURNING *",
        decision, t, t, id);
      if (!c) { console.log(await get('SELECT 1 FROM report_cases WHERE id = ?', id) ? `O caso #${id} já foi decidido.` : 'Caso não encontrado.'); break; }
      await run("UPDATE reports SET status = 'resolvida' WHERE case_id = ?", id);
      const { adminLog } = await import('../server/moderation.js');
      const author = c.author_id ? await get('SELECT id, username FROM users WHERE id = ?', c.author_id) : null;
      await adminLog(null, 'denuncia-resolvida', author, { reason: decision, detail: 'pelo terminal; sem apagar a mensagem', caseId: id });
      console.log(`Caso #${id} resolvido.`);
      break;
    }
    case 'usuarios': {
      const total = (await get('SELECT COUNT(*) AS c FROM users')).c;
      const plus = (await get('SELECT COUNT(*) AS c FROM users WHERE plus_until > ?', Date.now())).c;
      const servers = (await get('SELECT COUNT(*) AS c FROM servers')).c;
      const msgs = (await get('SELECT COUNT(*) AS c FROM messages')).c;
      console.log(`Contas: ${total} (Papo Plus: ${plus}) · Servidores: ${servers} · Mensagens: ${msgs}`);
      for (const u of await all('SELECT username, display_name, created_at FROM users ORDER BY id DESC LIMIT 20')) console.log(`  @${u.username} (${u.display_name}) — desde ${fmt(u.created_at)}`);
      break;
    }
    case 'limpar': {
      const { sweepUploads } = await import('../server/app.js');
      const n = await sweepUploads(0);
      console.log(`Arquivos órfãos removidos: ${n}.`);
      break;
    }
    default:
      console.log(`Comandos:
  npm run plus -- conceder <usuario> [dias|permanente]
  npm run plus -- revogar <usuario>
  npm run plus -- listar
  npm run admin -- tornar-admin <usuario>
  npm run admin -- remover-admin <usuario>
  npm run admin -- admins
  npm run admin -- tornar-dono <usuario>
  npm run admin -- dessuspender <usuario> [motivo]
  npm run admin -- senha <usuario>
  npm run admin -- tornar-moderador <usuario>
  npm run admin -- remover-moderador <usuario>
  npm run admin -- denuncias [todas]
  npm run admin -- resolver <caso> [decisão]
  npm run admin -- usuarios
  npm run admin -- limpar`);
  }
}
try { await main(); } finally { await closeDb(); }
