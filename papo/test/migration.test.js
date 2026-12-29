// Migração SQLite → PostgreSQL: cria um banco no esquema ORIGINAL do Papo, migra e valida de ponta a ponta.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { startApp, Client, PNG_1X1 } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let app;
let work;
let dbFile;
let uploadsDir;
const SESSION_TOKEN = crypto.randomBytes(32).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const N_MSG = 3000;
const PERMANENT = 253402300799000;

before(async () => {
  app = await startApp();
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-legacy-'));
  dbFile = path.join(work, 'papo.db');
  uploadsDir = path.join(work, 'uploads');
  fs.mkdirSync(uploadsDir);
  await buildLegacyDb();
});
after(async () => {
  await app.stop();
  fs.rmSync(work, { recursive: true, force: true });
});

async function buildLegacyDb() {
  const { hashPassword } = await import('../server/auth.js');
  const db = new DatabaseSync(dbFile);
  db.exec(fs.readFileSync(path.join(here, 'fixtures', 'legacy-sqlite-schema.sql'), 'utf8'));
  const t0 = Date.UTC(2026, 10, 1);
  const ins = (sql, ...p) => db.prepare(sql).run(...p);
  const passAna = await hashPassword('senha-da-ana-123');
  const U = 'INSERT INTO users (id, username, display_name, pass_hash, avatar, avatar_animated, bio, custom_status, presence, plus_until, accent_color, name_color, terms_version, terms_accepted_at, adult_confirmed_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
  // IDs com lacunas (usuários apagados no passado) e um nome com maiúsculas (a coluna era NOCASE).
  ins(U, 1, 'ana', 'Ana Ávila 🌟', passAna, 'a'.repeat(32), 0, 'Bio com acentuação: coração, ação, não', 'codando', 'online', PERMANENT, '#6b62f5', '#ff00aa', '2026-12-05', t0, t0, t0);
  ins(U, 2, 'Bruno', 'Bruno', 'x', null, 0, '', '', 'dnd', 0, null, null, '2026-12-05', t0, t0, t0 + 1);
  ins(U, 5, 'carla_9', 'Carla', 'x', null, 0, '', '', 'invisible', t0 + 86400_000, null, null, '2026-12-05', t0, t0, t0 + 2);
  ins(U, 9, 'diego.z', '日本語の名前', 'x', null, 0, '', '', 'idle', 0, null, null, '2026-12-05', t0, t0, t0 + 3);
  ins('INSERT INTO sessions VALUES (?,?,?,?,?,?)', sha(SESSION_TOKEN), 1, 'csrf-token-fixo', t0, Date.now() + 86400_000, t0);
  ins('INSERT INTO servers (id, name, icon, description, owner_id, system_channel_id, perms_mod, perms_member, created_at) VALUES (?,?,?,?,?,?,?,?,?)', 3, 'Turma ☕', null, 'descrição', 1, null, 62, 32, t0);
  ins('INSERT INTO servers (id, name, owner_id, perms_mod, perms_member, created_at) VALUES (?,?,?,?,?,?)', 8, 'Outro', 2, 62, 32, t0);
  ins("INSERT INTO members VALUES (3, 1, 'owner', NULL, ?)", t0);
  ins("INSERT INTO members VALUES (3, 2, 'mod', 'Bruninho', ?)", t0 + 5);
  ins("INSERT INTO members VALUES (3, 5, 'member', NULL, ?)", t0 + 6);
  ins("INSERT INTO members VALUES (8, 2, 'owner', NULL, ?)", t0);
  ins('INSERT INTO bans VALUES (3, 9, ?, ?, ?)', 'spam ✋', 1, t0);
  // códigos de convite que só diferem em maiúsculas/minúsculas (têm de continuar distintos)
  ins('INSERT INTO invites VALUES (?,?,?,?,?,?,?)', 'AbCd1234', 3, 1, t0, 0, 0, 4);
  ins('INSERT INTO invites VALUES (?,?,?,?,?,?,?)', 'abcd1234', 3, 1, t0, t0 + 999999999999, 5, 1);
  ins("INSERT INTO categories (id, server_id, name, position) VALUES (4, 3, 'Canais de texto', 0)");
  ins("INSERT INTO channels (id, server_id, category_id, type, name, topic, position, created_at) VALUES (10, 3, 4, 'text', 'geral', 'tópico', 0, ?)", t0);
  ins("INSERT INTO channels (id, server_id, category_id, type, name, position, created_at) VALUES (11, 3, 4, 'voice', 'Voz', 1, ?)", t0);
  ins("INSERT INTO channels (id, server_id, type, name, position, created_at) VALUES (20, 8, 'text', 'outro', 0, ?)", t0);
  ins("INSERT INTO channels (id, server_id, type, created_at) VALUES (30, NULL, 'dm', ?)", t0);
  ins('UPDATE servers SET system_channel_id = 10 WHERE id = 3');
  ins('INSERT INTO dm_members VALUES (30, 1)'); ins('INSERT INTO dm_members VALUES (30, 2)');
  ins('INSERT INTO dm_pairs VALUES (1, 2, 30)');
  const words = ['coração', 'AÇÃO', 'não', 'olá', 'mundo', 'ônibus', 'pão', 'maçã', '😀', '🇧🇷', 'código', 'reunião', 'João'];
  const M = 'INSERT INTO messages (id, channel_id, author_id, type, content, reply_to, flags, pinned_at, edited_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)';
  db.exec('BEGIN');
  for (let i = 1; i <= N_MSG; i++) {
    const id = i * 2 + 100; // lacunas
    const content = `${words[i % words.length]} ${words[(i * 7) % words.length]} mensagem número ${i}`;
    ins(M, id, i % 7 === 0 ? 30 : 10, [1, 2, 5][i % 3] === 5 && i % 7 === 0 ? 1 : [1, 2, 5][i % 3], 0, content, i > 10 && i % 5 === 0 ? id - 6 : null, i % 97 === 0 ? 1 : 0, i % 500 === 0 ? t0 + i : null, i % 11 === 0 ? t0 + i + 5 : null, t0 + i * 1000);
  }
  ins(M, 99999, 10, 1, 2, '', 100, 1, null, null, t0 + 9e6); // mensagem de sistema com resposta
  db.exec('COMMIT');
  ins("INSERT INTO uploads (id, owner_id, kind, mime, size, name, width, height, animated, message_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", 'a'.repeat(32), 1, 'avatar', 'image/png', PNG_1X1.length, 'foto ção.png', 1, 1, 0, null, t0);
  ins("INSERT INTO uploads (id, owner_id, kind, mime, size, name, width, height, animated, message_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", 'b'.repeat(32), 2, 'attachment', 'image/png', PNG_1X1.length, 'anexo.png', 1, 1, 0, 102, t0);
  ins("INSERT INTO uploads (id, owner_id, kind, mime, size, name, animated, message_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)", 'c'.repeat(32), 2, 'attachment', 'application/pdf', 123, 'perdido.pdf', 0, 104, t0); // arquivo já ausente na origem
  fs.writeFileSync(path.join(uploadsDir, 'a'.repeat(32)), PNG_1X1);
  fs.writeFileSync(path.join(uploadsDir, 'b'.repeat(32)), PNG_1X1);
  ins("INSERT INTO reactions VALUES (102, 2, '🔥', ?)", t0); ins("INSERT INTO reactions VALUES (102, 5, '🔥', ?)", t0);
  ins("INSERT INTO reactions VALUES (102, 1, 'px:papo_oi', ?)", t0);
  ins('INSERT INTO mentions VALUES (102, 2, 10)'); ins('INSERT INTO mentions VALUES (104, 1, 10)');
  ins('INSERT INTO read_states VALUES (1, 10, 200)'); ins('INSERT INTO read_states VALUES (2, 30, 0)');
  ins("INSERT INTO access_logs (id, user_id, username, ip, event, created_at) VALUES (7, 1, 'ana', '203.0.113.9', 'login', ?)", t0);
  ins("INSERT INTO access_logs (id, user_id, username, ip, event, created_at) VALUES (40, NULL, 'apagado', '2001:db8::1', 'cadastro', ?)", t0);
  ins("INSERT INTO reports (id, reporter_id, message_id, channel_id, author_id, content_snapshot, reason, status, created_at) VALUES (3, 1, 104, 10, 2, 'conteúdo denunciado', 'motivo', 'aberta', ?)", t0);
  db.close();
}

describe('migração', () => {
  test('ensaio (--dry-run) valida tudo e NÃO grava nada no destino', async () => {
    const { migrateSqlite } = await import('../scripts/migrate-sqlite.js');
    const report = await migrateSqlite({ from: dbFile, uploads: uploadsDir, dryRun: true, closeDb: false, log: () => {} });
    assert.equal(report.ok, true, JSON.stringify(report.problems));
    assert.equal(report.tables.messages.origem, N_MSG + 1);
    assert.equal(report.tables.messages.destino, N_MSG + 1);
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM users')).c, 0, 'dry-run não pode deixar nada');
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM messages')).c, 0);
  });

  test('migração real: contagens e checksums iguais em TODAS as tabelas; origem intacta e com backup', async () => {
    const { migrateSqlite, TABLES } = await import('../scripts/migrate-sqlite.js');
    const before = crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex');
    const logs = [];
    const report = await migrateSqlite({ from: dbFile, uploads: uploadsDir, closeDb: false, log: (m) => logs.push(m) });
    assert.equal(report.ok, true, JSON.stringify(report));
    for (const t of TABLES) {
      const r = report.tables[t.name];
      assert.ok(r, t.name);
      assert.equal(r.origem, r.destino, t.name);
      assert.equal(r.checksumIgual, true, t.name);
    }
    assert.equal(report.tables.users.destino, 4);
    assert.equal(report.tables.messages.destino, N_MSG + 1);
    assert.equal(report.tables.invites.destino, 2);
    // arquivos: 2 copiados, 1 já ausente na origem (relatado, não escondido)
    assert.equal(report.files.copiados, 2);
    assert.equal(report.files.ausentes.length, 1);
    assert.ok(report.problems.some((p) => /não existem na pasta de origem/.test(p)));
    assert.ok(report.avisos[0].includes('1 nome'), 'aviso sobre nome com maiúsculas');
    // o SQLite de origem não foi tocado e existe cópia de segurança
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(dbFile)).digest('hex'), before);
    assert.ok(fs.existsSync(report.backup));
    assert.ok(fs.statSync(report.backup).size > 1000);
    assert.ok(fs.existsSync(path.join(uploadsDir, 'a'.repeat(32))), 'originais permanecem');
  });

  test('revalidação posterior confirma que está idêntico e detecta qualquer adulteração', async () => {
    const { validateSqlite } = await import('../scripts/migrate-sqlite.js');
    const ok = await validateSqlite({ from: dbFile, log: () => {} });
    assert.equal(ok.ok, true, JSON.stringify(ok.problems));
    // um único espaço a mais numa mensagem já é detectado
    await app.db.run("UPDATE messages SET content = content || ' ' WHERE id = 102");
    const bad = await validateSqlite({ from: dbFile, log: () => {} });
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.some((p) => /messages: .*checksum DIFERENTE/.test(p)));
    await app.db.run('UPDATE messages SET content = rtrim(content) WHERE id = 102');
    // linha a mais ou a menos também
    await app.db.run("DELETE FROM reactions WHERE user_id = 5");
    assert.equal((await validateSqlite({ from: dbFile, log: () => {} })).ok, false);
    await app.db.run("INSERT INTO reactions VALUES (102, 5, '🔥', ?)", Date.UTC(2026, 10, 1));
    assert.equal((await validateSqlite({ from: dbFile, log: () => {} })).ok, true);
  });

  test('os usuários migrados entram com a MESMA senha e a MESMA sessão; dados conferem pela API', async () => {
    const ana = new Client(app.base, 'ana');
    await ana.login('ana', 'senha-da-ana-123');
    assert.equal(ana.me.displayName, 'Ana Ávila 🌟');
    assert.equal(ana.me.plus, true, 'Plus permanente preservado');
    // Etapa 8: o Plus antigo vira concessão da equipe (sem isso, um recálculo o apagaria)
    const row = await app.db.get('SELECT plus_until, plus_grant_until, plus_paid_until FROM users WHERE username = ?', 'ana');
    assert.equal(Number(row.plus_grant_until), Number(row.plus_until));
    assert.equal(Number(row.plus_paid_until), 0);
    assert.equal(ana.me.nameColor, '#ff00aa');
    assert.match(ana.me.bio, /coração, ação, não/);
    // sessão antiga (token do SQLite) continua válida
    const old = new Client(app.base, 'sessão-antiga');
    old.cookie = `papo_sessao=${SESSION_TOKEN}`;
    assert.equal((await old.api('GET', '/api/me')).data.user.username, 'ana');
    // nome que tinha maiúsculas agora é minúsculo e a pessoa consegue logar com qualquer caixa
    const r = await new Client(app.base).api('POST', '/api/auth/login', { username: 'bruno', password: 'x' });
    assert.equal(r.status, 401, 'usuário existe (senha fictícia não confere)');

    const boot = await ana.get('/api/bootstrap');
    assert.equal(boot.servers.length, 1);
    assert.equal(boot.servers[0].name, 'Turma ☕');
    assert.equal(boot.servers[0].systemChannelId, 10);
    assert.equal(boot.servers[0].channels.length, 2);
    assert.equal(boot.dms.length, 1);
    assert.equal(boot.dms[0].recipient.username, 'bruno');
    assert.equal(boot.readStates[10].lastReadId, 200);
    const hist = await ana.get('/api/channels/10/messages?limit=100');
    assert.equal(hist.messages.length, 100);
    const withAtt = (await ana.get('/api/channels/10/messages?around=102&limit=10')).messages.find((m) => m.id === 102);
    assert.equal(withAtt.attachments[0].name, 'anexo.png');
    assert.deepEqual(withAtt.reactions.map((x) => x.emoji).sort(), ['px:papo_oi', '🔥']);
    assert.deepEqual(withAtt.mentions, [2]);
    // arquivo migrado é entregue
    assert.equal((await ana.raw('GET', '/files/' + 'a'.repeat(32))).status, 200);
    assert.equal((await ana.raw('GET', '/files/' + 'b'.repeat(32))).status, 200);
  });

  test('busca de texto funciona nas mensagens migradas (sem acento e por prefixo)', async () => {
    const ana = new Client(app.base, 'ana2');
    await ana.login('ana', 'senha-da-ana-123');
    const r = await ana.get(`/api/search?serverId=3&q=${encodeURIComponent('coracao')}`);
    assert.ok(r.total > 100, `total=${r.total}`);
    assert.ok(r.messages.every((m) => /cora[cç][aã]o/i.test(m.content)));
    const r2 = await ana.get(`/api/search?serverId=3&q=${encodeURIComponent('numero 2999')}`);
    assert.equal(r2.total, 1);
  });

  test('IDs continuam depois do maior ID migrado (nada colide)', async () => {
    const ana = new Client(app.base, 'ana3');
    await ana.login('ana', 'senha-da-ana-123');
    const m = (await ana.post('/api/channels/10/messages', { content: 'nova mensagem pós-migração' })).message;
    assert.ok(m.id > 99999, `id=${m.id}`);
    const { server } = await ana.post('/api/servers', { name: 'Novo' });
    assert.ok(server.id > 8);
    const nu = new Client(app.base, 'novo');
    await nu.register('novato_' + Date.now().toString(36));
    assert.ok(nu.me.id > 9);
  });

  test('migrar de novo num destino que já tem dados é RECUSADO', async () => {
    const { migrateSqlite } = await import('../scripts/migrate-sqlite.js');
    await assert.rejects(migrateSqlite({ from: dbFile, uploads: uploadsDir, closeDb: false, log: () => {} }), /já tem \d+ usuário/);
  });
});
