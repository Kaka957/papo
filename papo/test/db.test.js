// Banco: esquema versionado, integridade, transações, pool e regras de configuração de produção.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, Client, uniq } from './helpers.js';

describe('banco PostgreSQL', () => {
  let app;
  before(async () => { app = await startApp(); });
  after(async () => { await app.stop(); });

  test('esquema versionado: tabelas, índices, chaves estrangeiras e restrições existem', async () => {
    const tables = (await app.db.all("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")).map((r) => r.table_name);
    for (const t of ['users', 'sessions', 'servers', 'members', 'bans', 'invites', 'categories', 'channels', 'dm_members', 'dm_pairs', 'messages', 'uploads',
      'reactions', 'mentions', 'read_states', 'access_logs', 'reports', 'friendships', 'blocks', 'email_tokens', 'push_subscriptions', 'schema_migrations',
      'file_objects', 'file_chunks', 'plus_grants',
      'account_bans', 'admin_actions', 'app_meta', 'device_links', 'ip_signals', 'security_events', 'notify_prefs']) {
      assert.ok(tables.includes(t), 'falta a tabela ' + t);
    }
    const idx = (await app.db.all("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).map((r) => r.indexname);
    for (const i of ['messages_channel', 'messages_search', 'members_user', 'mentions_user', 'uploads_message', 'sessions_user', 'users_email_verified', 'plus_grants_user', 'users_plus_until', 'sessions_public_id']) assert.ok(idx.includes(i), i);
    const cols = (await app.db.all("SELECT column_name FROM information_schema.columns WHERE table_name = 'users'")).map((r) => r.column_name);
    assert.ok(cols.includes('is_admin'), 'falta users.is_admin');
    assert.ok(cols.includes('avatar_frame'), 'falta users.avatar_frame');
    const scols = (await app.db.all("SELECT column_name FROM information_schema.columns WHERE table_name = 'sessions'")).map((r) => r.column_name);
    for (const c of ['public_id', 'client', 'platform']) assert.ok(scols.includes(c), 'falta sessions.' + c);
    const fks = await app.db.get("SELECT COUNT(*) AS c FROM information_schema.table_constraints WHERE constraint_type = 'FOREIGN KEY' AND table_schema = 'public'");
    assert.ok(fks.c >= 25, 'chaves estrangeiras: ' + fks.c);
    const v = await app.db.all('SELECT version, file FROM schema_migrations ORDER BY version');
    assert.deepEqual(v.map((x) => x.version), ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012']);
    assert.equal((await app.db.get('SHOW server_encoding')).server_encoding.toUpperCase(), 'UTF8');
  });

  test('integridade referencial: não dá para criar mensagem de canal/usuário inexistente; apagar usuário apaga em cascata', async () => {
    await assert.rejects(app.db.run("INSERT INTO messages (channel_id, author_id, content, created_at) VALUES (999999, 999999, 'x', 1)"), /foreign key|violates/i);
    const c = await new Client(app.base).register(uniq('fk'));
    const { server } = await c.post('/api/servers', { name: 'Cascata' });
    await c.post(`/api/channels/${server.channels[0].id}/messages`, { content: 'vai sumir' });
    await app.db.run('DELETE FROM servers WHERE id = ?', server.id);
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM messages WHERE content = ?', 'vai sumir')).c, 0);
    assert.equal((await app.db.get('SELECT COUNT(*) AS c FROM channels WHERE server_id = ?', server.id)).c, 0);
  });

  test('transação desfaz tudo em caso de erro (nenhum dado pela metade)', async () => {
    const { tx, run, get } = app.db;
    const n0 = (await get('SELECT COUNT(*) AS c FROM categories')).c;
    await assert.rejects(tx(async () => {
      await run("INSERT INTO servers (name, owner_id, perms_mod, perms_member, created_at) SELECT 'x', MIN(id), 1, 1, 1 FROM users");
      throw new Error('falha no meio');
    }), /falha no meio/);
    assert.equal((await get('SELECT COUNT(*) AS c FROM categories')).c, n0);
    assert.equal((await get("SELECT COUNT(*) AS c FROM servers WHERE name = 'x'")).c, 0);
  });

  test('migration já aplicada que foi ALTERADA é detectada; reaplicar é idempotente', async () => {
    assert.deepEqual(await app.db.runMigrations(), [], 'nada pendente');
    const original = (await app.db.get("SELECT checksum FROM schema_migrations WHERE version = '001'")).checksum;
    await app.db.run("UPDATE schema_migrations SET checksum = 'adulterado' WHERE version = '001'");
    await assert.rejects(app.db.runMigrations(), /foi ALTERADA/);
    await app.db.run("UPDATE schema_migrations SET checksum = ? WHERE version = '001'", original);
    assert.deepEqual(await app.db.runMigrations(), []);
  });

  test('checksum não depende do fim de linha: banco criado com LF (Linux/Render) ou com CRLF (Windows) é aceito', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const crypto = await import('node:crypto');
    const { MIGRATIONS_DIR } = await import('../server/migrate.js');
    const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
    const original = (await app.db.get("SELECT checksum FROM schema_migrations WHERE version = '001'")).checksum;
    const lf = fs.readFileSync(path.join(MIGRATIONS_DIR, '001_inicial.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(original, sha(lf), 'grava o checksum do conteúdo com LF');
    for (const variant of [lf, lf.replace(/\n/g, '\r\n')]) {
      await app.db.run("UPDATE schema_migrations SET checksum = ? WHERE version = '001'", sha(variant));
      assert.deepEqual(await app.db.runMigrations(), []);
    }
    // Uma alteração de verdade continua sendo recusada, com qualquer fim de linha.
    await app.db.run("UPDATE schema_migrations SET checksum = ? WHERE version = '001'", sha(lf.replace(/\n/g, '\r\n') + '-- editada\r\n'));
    await assert.rejects(app.db.runMigrations(), /foi ALTERADA/);
    await app.db.run("UPDATE schema_migrations SET checksum = ? WHERE version = '001'", original);
  });

  test('produção recusa subir sem PostgreSQL, sem HTTPS ou com disco local sem aviso', async () => {
    const { configProblems, config } = await import('../server/config.js');
    const saved = { production: config.production, databaseUrl: config.databaseUrl, secureCookies: config.secureCookies, storage: config.storage };
    config.production = true; config.databaseUrl = ''; config.secureCookies = false; config.storage = 'local';
    const p = configProblems();
    assert.ok(p.some((x) => /DATABASE_URL/.test(x)));
    assert.ok(p.some((x) => /SECURE_COOKIES/.test(x)));
    assert.ok(p.some((x) => /STORAGE=s3/.test(x)));
    Object.assign(config, saved);
  });

  test('consultas concorrentes no pool (50 inserções em paralelo) sem perda', async () => {
    const { run, get, insert } = app.db;
    const u = await new Client(app.base).register(uniq('pool'));
    const ch = await insert("INSERT INTO channels (type, created_at) VALUES ('dm', ?)", Date.now());
    await Promise.all(Array.from({ length: 50 }, (_, i) => run('INSERT INTO messages (channel_id, author_id, content, created_at) VALUES (?,?,?,?)', ch, u.me.id, 'p' + i, Date.now())));
    assert.equal((await get('SELECT COUNT(*) AS c FROM messages WHERE channel_id = ?', ch)).c, 50);
  });
});
