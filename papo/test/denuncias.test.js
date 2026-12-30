// Etapa 9: central de denúncias e cargo de moderador do Papo. Tudo conferido no servidor: quem acessa (conta comum,
// moderador, administrador, proprietário), denúncias repetidas e simultâneas, trava de análise, conflito de interesse,
// hierarquia para apagar a mensagem, evidência (anexos guardados mesmo com a mensagem ou a conta apagadas), reabertura,
// o que quem denunciou vê (só a situação) e o histórico.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq, PNG_1X1 } from './helpers.js';

let app;
let owner; // id 1: proprietário pelo ambiente
let admin; // id 2: administrador pelo ambiente
let mod;   // moderador do Papo (nomeado pelo painel)
let mod2;
before(async () => {
  app = await startApp({ OWNER_USER_ID: '1', ADMIN_USER_IDS: '2' });
  owner = await new Client(app.base, 'dono-papo').register(uniq('own'));
  admin = await new Client(app.base, 'admin').register(uniq('adm'));
  mod = await newUser('mod');
  mod2 = await newUser('mod2');
  for (const m of [mod, mod2]) await admin.post(`/api/admin/users/${m.me.id}/moderator`, { moderator: true });
});
after(async () => { await app.stop(); });
const newUser = async (name) => new Client(app.base, name).register(uniq(name.slice(0, 4)));

/** Servidor com o dono e convidados; devolve o canal de texto. */
async function servidor(...pessoas) {
  const dono = await newUser('dsrv');
  const { server } = await dono.post('/api/servers', { name: 'Srv ' + uniq() });
  const code = (await dono.post(`/api/servers/${server.id}/invites`, {})).invite.code;
  for (const c of pessoas) await c.post(`/api/invites/${code}`);
  return { dono, server, geral: server.channels.find((c) => c.type === 'text') };
}
const say = async (c, ch, content, extra = {}) => (await c.post(`/api/channels/${ch.id}/messages`, { content, ...extra })).message;
const report = (c, m, reason = 'conteúdo ofensivo') => c.api('POST', `/api/messages/${m.id}/report`, { reason });
const caseOf = (messageId) => app.db.get("SELECT * FROM report_cases WHERE message_id = ? ORDER BY id DESC LIMIT 1", messageId);

describe('central de denúncias: quem acessa', () => {
  test('conta comum recebe 404 em todas as rotas da equipe; moderador e administradores entram', async () => {
    const comum = await newUser('comum');
    const autor = await newUser('autor');
    const { geral } = await servidor(comum, autor);
    const m = await say(autor, geral, 'mensagem ruim');
    assert.equal((await report(comum, m)).status, 200);
    const c = await caseOf(m.id);
    for (const [method, p, body] of [
      ['GET', '/api/mod/reports'], ['GET', '/api/mod/reports/count'], ['GET', `/api/mod/reports/${c.id}`], ['GET', '/api/mod/history'],
      ['POST', `/api/mod/reports/${c.id}/claim`], ['POST', `/api/mod/reports/${c.id}/release`],
      ['POST', `/api/mod/reports/${c.id}/resolve`, { decision: 'tentativa', removeMessage: true }],
      ['POST', `/api/mod/reports/${c.id}/reject`, { decision: 'tentativa' }], ['POST', `/api/mod/reports/${c.id}/reopen`, { reason: 'tentativa' }],
    ]) {
      const r = await comum.api(method, p, body);
      assert.equal(r.status, 404, `${method} ${p} -> ${r.status}`);
    }
    assert.ok(await app.db.get('SELECT 1 FROM messages WHERE id = ?', m.id), 'a mensagem continua');
    for (const who of [mod, admin, owner]) {
      const list = await who.get('/api/mod/reports');
      assert.ok(list.cases.some((x) => x.id === c.id), who.name);
    }
    // quem não é da equipe não recebe o número de pendentes na inicialização; a equipe recebe
    assert.equal((await comum.get('/api/bootstrap')).modPending, undefined);
    assert.equal(typeof (await mod.get('/api/bootstrap')).modPending, 'number');
    assert.equal((await mod.get('/api/me')).user.moderator, true);
    assert.equal((await comum.get('/api/me')).user.moderator, false);
  });

  test('moderador não entra no painel administrativo nem nomeia ninguém (404); administrador nomeia e tira, com histórico', async () => {
    const alvo = await newUser('alvo');
    for (const p of ['/api/admin/overview', '/api/admin/users', `/api/admin/users/${alvo.me.id}`, '/api/admin/actions', '/api/admin/security', '/api/admin/bans']) {
      assert.equal((await mod.api('GET', p)).status, 404, p);
    }
    for (const [p, b] of [[`/api/admin/users/${alvo.me.id}/moderator`, { moderator: true }], [`/api/admin/users/${alvo.me.id}/plus`, { action: 'grant', days: 30 }],
      [`/api/admin/users/${alvo.me.id}/ban`, { days: 1, reason: 'tentativa' }], [`/api/admin/users/${alvo.me.id}/admin`, { admin: true }]]) {
      assert.equal((await mod.api('POST', p, b)).status, 404, p);
    }
    assert.equal((await alvo.get('/api/me')).user.moderator, false);
    assert.equal((await alvo.get('/api/me')).user.plus, false);
    // administrador: nomeia e tira; administrador não vira moderador; conta suspensa não vira moderadora
    const d = await admin.post(`/api/admin/users/${alvo.me.id}/moderator`, { moderator: true });
    assert.equal(d.user.moderator, true);
    assert.equal((await alvo.get('/api/me')).user.moderator, true);
    assert.equal((await alvo.api('GET', '/api/mod/reports')).status, 200);
    await admin.post(`/api/admin/users/${alvo.me.id}/moderator`, { moderator: false });
    assert.equal((await alvo.api('GET', '/api/mod/reports')).status, 404, 'tirou o cargo: perde o acesso na hora');
    assert.equal((await owner.api('POST', `/api/admin/users/${admin.me.id}/moderator`, { moderator: true })).status, 409);
    assert.equal((await admin.api('POST', `/api/admin/users/${owner.me.id}/moderator`, { moderator: true })).status, 403, 'proprietário protegido');
    assert.equal((await admin.api('POST', `/api/admin/users/${alvo.me.id}/moderator`, { moderator: 'sim' })).status, 400);
    const sus = await newUser('susp');
    await admin.post(`/api/admin/users/${sus.me.id}/ban`, { days: 1, reason: 'teste de suspensão' });
    assert.equal((await admin.api('POST', `/api/admin/users/${sus.me.id}/moderator`, { moderator: true })).status, 409, 'conta suspensa não vira moderadora');
    assert.equal((await app.db.get('SELECT is_moderator FROM users WHERE id = ?', sus.me.id)).is_moderator, 0);
    const log = (await admin.get(`/api/admin/actions?target=${alvo.me.id}`)).actions.map((a) => a.action);
    assert.deepEqual(log.slice(0, 2), ['moderator-remove', 'moderator-add']);
    const mods = (await admin.get('/api/admin/users?filter=moderators')).users.map((u) => u.id);
    assert.ok(mods.includes(mod.me.id) && !mods.includes(alvo.me.id));
  });
});

describe('denunciar', () => {
  test('um caso por mensagem; a mesma pessoa não denuncia duas vezes; própria mensagem e mensagem de sistema recusadas', async () => {
    const [a, b, c] = [await newUser('ra'), await newUser('rb'), await newUser('rc')];
    const { geral } = await servidor(a, b, c);
    const m = await say(a, geral, 'algo para denunciar');
    await mod.connect();
    await a.connect();
    await b.connect();
    try {
      const r1 = await report(b, m, 'ofensa');
      assert.deepEqual(r1.data, { ok: true, already: false });
      await mod.waitFor('mod_reports', (d) => d.pending >= 1);
      // o aviso (só o número) vai só para a equipe: nem quem denunciou nem o autor recebem. Uma mensagem enviada
      // depois serve de marco: o fluxo é ordenado, então um aviso indevido já teria chegado antes dela.
      const marco = await say(c, geral, 'marco');
      for (const x of [a, b]) {
        await x.waitFor('message_create', (d) => d.id === marco.id);
        assert.ok(!x.events.some((e) => e.t === 'mod_reports'), 'mod_reports fora da equipe');
      }
      assert.equal((await report(c, m, 'spam')).data.already, false);
      const again = await report(b, m, 'insistindo');
      assert.equal(again.status, 200);
      assert.equal(again.data.already, true);
    } finally { mod.disconnect(); a.disconnect(); b.disconnect(); }
    const cs = await app.db.all('SELECT * FROM report_cases WHERE message_id = ?', m.id);
    assert.equal(cs.length, 1);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS n FROM reports WHERE case_id = ?', cs[0].id)).n), 2);
    assert.equal((await report(a, m)).status, 400, 'a própria mensagem');
    assert.equal((await report(b, m, 'x')).status, 400, 'motivo curto');
    const sys = await app.db.get('SELECT id FROM messages WHERE channel_id = ? AND type <> 0 LIMIT 1', geral.id);
    if (sys) assert.equal((await report(b, { id: sys.id })).status, 400, 'mensagem do sistema');
    const det = await mod.get(`/api/mod/reports/${cs[0].id}`);
    assert.equal(det.reports.length, 2);
    assert.deepEqual(det.reports.map((r) => r.reporter.username), [b.username, c.username]);
    assert.equal(det.reports[0].snapshot, 'algo para denunciar');
    assert.match(det.case.place, /^Srv .+ › #geral$/);
    assert.equal(det.author.username, a.username);
  });

  test('denúncias ao mesmo tempo: várias pessoas → um caso só; clique duplo da mesma pessoa → uma denúncia só', async () => {
    const autor = await newUser('conc');
    const outros = [];
    for (let i = 0; i < 5; i++) outros.push(await newUser('c' + i));
    const { geral } = await servidor(autor, ...outros);
    const m = await say(autor, geral, 'mensagem disputada');
    const res = await Promise.all([...outros.map((o) => report(o, m)), report(outros[0], m), report(outros[0], m)]);
    assert.ok(res.every((r) => r.status === 200), JSON.stringify(res.map((r) => [r.status, r.data])));
    const cs = await app.db.all('SELECT id FROM report_cases WHERE message_id = ?', m.id);
    assert.equal(cs.length, 1);
    assert.equal(Number((await app.db.get('SELECT COUNT(*) AS n FROM reports WHERE case_id = ?', cs[0].id)).n), 5);
  });

  test('quem não vê a mensagem (canal privado, conversa de outros) não denuncia: 404', async () => {
    const [a, b] = [await newUser('pa'), await newUser('pb')];
    const { dono, server } = await servidor(a, b);
    const priv = (await dono.post(`/api/servers/${server.id}/channels`, {
      type: 'text', name: 'secreto', permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'user', targetId: String(a.me.id), allow: 1, deny: 0 }],
    })).channel;
    const m = await say(a, priv, 'só para quem vê');
    assert.equal((await report(b, m)).status, 404);
    const dm = (await a.post('/api/dms', { userId: dono.me.id })).dm;
    const dmMsg = await say(a, dm, 'conversa privada');
    assert.equal((await report(b, dmMsg)).status, 404);
    // na DM, quem participa denuncia; o lugar diz "Mensagem direta" e só o conteúdo denunciado vai para a equipe
    await say(dono, dm, 'outra mensagem da conversa que ninguém denunciou');
    assert.equal((await report(dono, dmMsg, 'ameaça na conversa')).status, 200);
    const c = await caseOf(dmMsg.id);
    const det = await mod.get(`/api/mod/reports/${c.id}`);
    assert.equal(det.case.place, 'Mensagem direta');
    assert.ok(!JSON.stringify(det).includes('ninguém denunciou'), 'outras mensagens da conversa não aparecem');
  });
});

describe('analisar e decidir', () => {
  test('assumir trava para os outros moderadores; devolver à fila; administrador pode decidir mesmo assim', async () => {
    const [a, b] = [await newUser('ta'), await newUser('tb')];
    const { geral } = await servidor(a, b);
    const m = await say(a, geral, 'para analisar');
    await report(b, m);
    const c = await caseOf(m.id);
    const d1 = await mod.post(`/api/mod/reports/${c.id}/claim`);
    assert.equal(d1.case.status, 'em_analise');
    assert.equal(d1.case.assignee.username, mod.username);
    assert.equal(d1.can.decide, true);
    assert.equal((await mod.post(`/api/mod/reports/${c.id}/claim`)).case.status, 'em_analise', 'assumir de novo não muda nada');
    const r2 = await mod2.api('POST', `/api/mod/reports/${c.id}/claim`);
    assert.equal(r2.status, 409);
    assert.match(r2.data.error, new RegExp('@' + mod.username));
    assert.equal((await mod2.api('POST', `/api/mod/reports/${c.id}/reject`, { decision: 'não vi nada' })).status, 409);
    assert.equal((await mod2.api('POST', `/api/mod/reports/${c.id}/release`)).status, 403);
    assert.equal((await mod2.get(`/api/mod/reports/${c.id}`)).can.decide, false);
    const rel = await mod.post(`/api/mod/reports/${c.id}/release`);
    assert.equal(rel.case.status, 'aberta');
    assert.equal(rel.case.assignee, null);
    await mod2.post(`/api/mod/reports/${c.id}/claim`);
    const fin = await admin.post(`/api/mod/reports/${c.id}/reject`, { decision: 'Analisado: sem violação.' });
    assert.equal(fin.case.status, 'rejeitada');
    assert.equal(fin.case.decidedBy.username, admin.username);
    assert.equal(fin.case.outcome, null);
  });

  test('resolver apagando a mensagem: some para quem vê o canal, entra no registro do servidor sem revelar quem, e não decide duas vezes', async () => {
    const [a, b] = [await newUser('xa'), await newUser('xb')];
    const { dono, server, geral } = await servidor(a, b);
    const m = await say(a, geral, 'mensagem que vai sumir');
    await report(b, m, 'golpe');
    const c = await caseOf(m.id);
    await b.connect();
    try {
      const r = await mod.post(`/api/mod/reports/${c.id}/resolve`, { decision: 'Golpe confirmado, mensagem removida.', removeMessage: true });
      assert.equal(r.case.status, 'resolvida');
      assert.equal(r.case.outcome, 'mensagem_removida');
      assert.equal(r.message.exists, false);
      await b.waitFor('message_delete', (d) => d.id === m.id && d.channelId === geral.id);
    } finally { b.disconnect(); }
    assert.equal(await app.db.get('SELECT 1 FROM messages WHERE id = ?', m.id), undefined);
    const again = await mod.api('POST', `/api/mod/reports/${c.id}/resolve`, { decision: 'de novo', removeMessage: false });
    assert.equal(again.status, 409);
    const audit = (await dono.get(`/api/servers/${server.id}/audit`)).entries.find((e) => e.action === 'papo-message-delete');
    assert.ok(audit, 'o servidor fica sabendo');
    assert.equal(audit.actor.label, 'Moderação do Papo');
    assert.equal(audit.actor.id, null);
    assert.ok(!JSON.stringify(audit).includes(mod.username), 'não revela quem da equipe');
    assert.ok(!JSON.stringify(audit).includes('vai sumir'), 'sem o conteúdo');
    // quem denunciou vê a situação, mas não quem decidiu nem o texto da decisão
    const mine = (await b.get('/api/me/reports')).reports.find((x) => x.excerpt === 'mensagem que vai sumir');
    assert.equal(mine.status, 'resolvida');
    assert.equal(mine.messageRemoved, true);
    assert.ok(!JSON.stringify(mine).includes('Golpe confirmado'));
    assert.ok(!JSON.stringify(mine).includes(mod.username));
    // histórico do caso e da moderação
    const det = await mod.get(`/api/mod/reports/${c.id}`);
    assert.deepEqual(det.events.map((e) => [e.action, e.detail]), [['denuncia-resolvida', 'mensagem apagada']]);
    assert.ok((await mod.get('/api/mod/history')).actions.some((x) => x.caseId === c.id && x.reason === 'Golpe confirmado, mensagem removida.'));
    // denúncia nova sobre outra mensagem depois da decisão abre outro caso normalmente
    const m2 = await say(a, geral, 'outra');
    await report(b, m2);
    assert.notEqual((await caseOf(m2.id)).id, c.id);
  });

  test('conflito de interesse: ninguém decide denúncia sobre a própria mensagem (registrado como negado)', async () => {
    const b = await newUser('cb');
    const { geral } = await servidor(mod, b);
    const m = await say(mod, geral, 'mensagem do moderador');
    await report(b, m);
    const c = await caseOf(m.id);
    const det = await mod.get(`/api/mod/reports/${c.id}`);
    assert.ok(det.can.conflict);
    assert.equal(det.can.decide, false);
    assert.equal(det.can.claim, false);
    for (const [p, body] of [[`/api/mod/reports/${c.id}/claim`], [`/api/mod/reports/${c.id}/resolve`, { decision: 'eu mesmo resolvo', removeMessage: false }], [`/api/mod/reports/${c.id}/reject`, { decision: 'eu mesmo rejeito' }]]) {
      assert.equal((await mod.api('POST', p, body)).status, 403, p);
    }
    assert.equal((await caseOf(m.id)).status, 'aberta');
    const neg = await app.db.all("SELECT action, result FROM admin_actions WHERE case_id = ? AND result = 'negado'", c.id);
    assert.equal(neg.length, 3);
    assert.equal((await mod2.post(`/api/mod/reports/${c.id}/reject`, { decision: 'Outra pessoa analisou.' })).case.status, 'rejeitada');
  });

  test('hierarquia: moderador não apaga mensagem de administrador (pode rejeitar); administrador apaga a de moderador', async () => {
    const b = await newUser('hb');
    const { geral } = await servidor(admin, mod2, b);
    const mAdm = await say(admin, geral, 'mensagem do administrador');
    await report(b, mAdm);
    const c1 = await caseOf(mAdm.id);
    const d = await mod.get(`/api/mod/reports/${c1.id}`);
    assert.equal(d.can.removeMessage, false);
    assert.match(d.can.removeWhy, /cargo igual ou superior/);
    const r = await mod.api('POST', `/api/mod/reports/${c1.id}/resolve`, { decision: 'tentando apagar', removeMessage: true });
    assert.equal(r.status, 403);
    assert.ok(await app.db.get('SELECT 1 FROM messages WHERE id = ?', mAdm.id), 'mensagem continua');
    assert.equal((await caseOf(mAdm.id)).status, 'aberta');
    const mMod = await say(mod2, geral, 'mensagem do moderador 2');
    await report(b, mMod);
    const c2 = await caseOf(mMod.id);
    assert.equal((await mod.api('POST', `/api/mod/reports/${c2.id}/resolve`, { decision: 'colega', removeMessage: true })).status, 403, 'moderador não apaga a de outro moderador');
    assert.equal((await admin.post(`/api/mod/reports/${c2.id}/resolve`, { decision: 'Removida pela administração.', removeMessage: true })).case.outcome, 'mensagem_removida');
  });

  test('dados inválidos e reabertura (com motivo; recusada se já houver outro caso aberto da mesma mensagem)', async () => {
    const [a, b, c] = [await newUser('va'), await newUser('vb'), await newUser('vc')];
    const { geral } = await servidor(a, b, c);
    const m = await say(a, geral, 'para reabrir');
    await report(b, m);
    const cs = await caseOf(m.id);
    for (const body of [{}, { decision: 'ok' }, { decision: 'x'.repeat(501) }, { decision: 'texto válido', removeMessage: 'sim' }]) {
      assert.equal((await mod.api('POST', `/api/mod/reports/${cs.id}/resolve`, body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal((await mod.api('POST', `/api/mod/reports/${cs.id}/reject`, { decision: 'apagar ao rejeitar?', removeMessage: true })).status, 200, 'rejeitar ignora o "apagar"');
    assert.ok(await app.db.get('SELECT 1 FROM messages WHERE id = ?', m.id), 'rejeitar nunca apaga');
    assert.equal((await mod.api('GET', '/api/mod/reports?filter=qualquer')).status, 400);
    assert.equal((await mod.api('GET', '/api/mod/reports/999999')).status, 404);
    assert.equal((await mod.api('POST', `/api/mod/reports/${cs.id}/reopen`, { reason: 'x' })).status, 400);
    // enquanto rejeitada, outra pessoa denuncia: abre um caso novo
    await report(c, m, 'ainda acho ruim');
    const novo = await caseOf(m.id);
    assert.notEqual(novo.id, cs.id);
    const r = await mod.api('POST', `/api/mod/reports/${cs.id}/reopen`, { reason: 'Revisar junto com a nova denúncia.' });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /outra denúncia aberta/);
    await mod.post(`/api/mod/reports/${novo.id}/reject`, { decision: 'Sem violação de novo.' });
    const re = await mod.post(`/api/mod/reports/${cs.id}/reopen`, { reason: 'Revisar a decisão.' });
    assert.equal(re.case.status, 'aberta');
    assert.equal(re.case.decision, null);
    assert.deepEqual(re.events.map((e) => e.action), ['denuncia-rejeitada', 'denuncia-reaberta']);
    assert.equal((await mod.api('POST', `/api/mod/reports/${cs.id}/reopen`, { reason: 'de novo' })).status, 409);
  });
});

describe('evidência e privacidade', () => {
  test('anexo da mensagem denunciada fica guardado: autor apaga a mensagem e a conta, a limpeza não apaga, só a equipe abre', async () => {
    const { sweepUploads } = await import('../server/app.js');
    const [a, b] = [await newUser('ea'), await newUser('eb')];
    const { geral } = await servidor(a, b);
    const up = (await a.upload('attachment', PNG_1X1, 'prova.png')).data;
    const m = await say(a, geral, 'olha isso', { attachments: [up.id] });
    await report(b, m, 'imagem imprópria');
    const c = await caseOf(m.id);
    assert.equal((await b.raw('GET', `/files/${up.id}`)).status, 200, 'antes: quem vê o canal abre');
    await a.del(`/api/messages/${m.id}`);
    await sweepUploads(0);
    assert.ok(await app.db.get('SELECT 1 FROM uploads WHERE id = ?', up.id), 'a limpeza não apagou a evidência');
    assert.equal((await b.raw('GET', `/files/${up.id}`)).status, 404, 'mensagem apagada: membro comum não abre mais');
    assert.equal((await mod.raw('GET', `/files/${up.id}`)).status, 200, 'a equipe abre a evidência');
    const det = await mod.get(`/api/mod/reports/${c.id}`);
    assert.equal(det.message.exists, false);
    assert.deepEqual(det.files.map((f) => [f.name, f.available]), [['prova.png', true]]);
    assert.match(det.reports[0].snapshot, /\[anexos: prova\.png \(/, 'a cópia guardada lista os anexos (evidência)');
    const listed = (await mod.get('/api/mod/reports?filter=todas')).cases.find((x) => x.id === c.id);
    assert.equal(listed.excerpt, 'olha isso', 'na lista, só o texto (sem a linha de anexos)');
    assert.equal((await b.get('/api/me/reports')).reports.find((x) => x.excerpt === 'olha isso')?.status, 'recebida', 'quem denunciou vê só o texto');
    assert.equal(det.can.removeMessage, false);
    assert.match(det.can.removeWhy, /já foi apagada/);
    // a conta do autor é excluída: o anexo continua guardado (sem dono) e o caso mostra "conta excluída"
    await a.del('/api/me', { password: a.password, confirm: 'EXCLUIR' });
    const heldRow = await app.db.get('SELECT owner_id FROM uploads WHERE id = ?', up.id);
    assert.ok(heldRow, 'o anexo continua guardado');
    assert.equal(heldRow.owner_id, null, 'sem dono');
    const det2 = await mod.get(`/api/mod/reports/${c.id}`);
    assert.equal(det2.author.deleted, true);
    assert.equal(det2.reports[0].snapshot.startsWith('olha isso'), true);
    // anexo de outra mensagem (não denunciada): a equipe NÃO abre
    const other = (await b.upload('attachment', PNG_1X1, 'comum.png')).data;
    await say(b, geral, 'normal', { attachments: [other.id] });
    assert.equal((await mod.raw('GET', `/files/${other.id}`)).status, 404);
    // decidido e passado o prazo: a limpeza apaga
    await mod.post(`/api/mod/reports/${c.id}/resolve`, { decision: 'Conta já excluída; caso encerrado.', removeMessage: false });
    await sweepUploads(0);
    assert.ok(await app.db.get('SELECT 1 FROM uploads WHERE id = ?', up.id), 'decidido há pouco: ainda guardado');
    await app.db.run('UPDATE report_cases SET decided_at = ? WHERE id = ?', Date.now() - 181 * 86400_000, c.id);
    await sweepUploads(0);
    assert.equal(await app.db.get('SELECT 1 FROM uploads WHERE id = ?', up.id), undefined, 'depois de 180 dias: apagado');
    assert.equal((await mod.raw('GET', `/files/${up.id}`)).status, 404);
  });

  test('exportação de dados inclui as denúncias feitas; a lista da pessoa só tem as dela', async () => {
    const [a, b, c] = [await newUser('la'), await newUser('lb'), await newUser('lc')];
    const { geral } = await servidor(a, b, c);
    const m = await say(a, geral, 'denunciada por b e c');
    await report(b, m, 'motivo de b');
    await report(c, m, 'motivo de c');
    const mineB = (await b.get('/api/me/reports')).reports;
    assert.deepEqual(mineB.map((r) => [r.reason, r.status, r.author]), [['motivo de b', 'recebida', a.username]]);
    const exp = await (await b.raw('GET', '/api/me/export')).json();
    assert.deepEqual(exp.denunciasFeitas.map((d) => [d.motivo, d.situacao]), [['motivo de b', 'aberta']]);
    assert.ok(!JSON.stringify(exp).includes('motivo de c'));
    const ov = await admin.get('/api/admin/overview');
    assert.equal(typeof ov.reportsPending, 'number');
    assert.ok(ov.reportsPending >= 1);
  });
});
