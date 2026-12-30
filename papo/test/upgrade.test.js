// Atualização de um banco EXISTENTE (o da versão publicada) para esta versão, como vai acontecer no Render.
//
// O banco de produção está nas migrations 001–005 e os arquivos enviados ficavam no disco do servidor (STORAGE=local),
// que o Render apaga a cada reinício. Este teste monta esse banco com as migrations originais (que não mudaram) e os
// mesmos registros do migrador publicado, deixa alguns arquivos no disco e outros "perdidos", e então sobe o Papo novo
// como PROCESSO separado, com as variáveis do Render (NODE_ENV=production, RENDER=true e o STORAGE=local antigo).
// Depois reinicia o processo com a pasta de dados apagada e confere que avatar e banner continuam lá.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPostgres, Client, PNG_1X1 } from './helpers.js';

process.env.PAPO_IGNORE_ENV_FILE = '1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hex = (c) => c.repeat(32);
const T0 = Date.UTC(2026, 10, 20);

let pgs;
let pgClient;
let proc;
let base;
let dataDir;
const logs = [];
const SESSION = crypto.randomBytes(32).toString('base64url');
const PASS = 'senha-antiga-123';

// Arquivos da versão antiga: no disco ("sobreviveram") e perdidos ("o Render apagou").
const ON_DISK = { anaAvatar: hex('a'), anaBanner: hex('b'), serverIcon: hex('c'), attachment: hex('d') };
const LOST = { brunoAvatar: hex('e'), carlaAvatar: hex('f'), serverBanner: hex('1'), lostAttachment: hex('2') };
const BANNER_BYTES = Buffer.concat([PNG_1X1.subarray(0, 33), Buffer.alloc(40_000, 7), PNG_1X1.subarray(33)]);

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  s.on('error', reject);
});

/** Sobe "npm start" de verdade, com as variáveis do Render. Resolve quando o servidor está ouvindo. */
async function startServer(extraEnv) {
  const port = await freePort();
  const env = {
    ...process.env,
    PAPO_IGNORE_ENV_FILE: '1',
    NODE_ENV: 'production',
    SECURE_COOKIES: '1',
    RENDER: 'true',
    DATABASE_URL: pgs.url,
    DATA_DIR: dataDir,
    HOST: '127.0.0.1',
    PORT: String(port),
    TRUST_PROXY: '1',
    PUBLIC_URL: 'https://papo.test',
    REGISTER_LIMIT_PER_HOUR: '100000',
    ...extraEnv,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const run = { out: '' };
  logs.push(run);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('o servidor não subiu:\n' + run.out)), 60_000);
    const onData = (d) => {
      run.out += d.toString();
      if (run.out.includes('Para parar, pressione Ctrl+C.')) { clearTimeout(timer); resolve(); } // última linha da inicialização
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`o servidor saiu (código ${code}):\n${run.out}`)); });
  });
  proc.removeAllListeners('exit');
  base = `http://127.0.0.1:${port}`;
  return run;
}

async function stopServer() {
  if (!proc) return;
  const p = proc;
  proc = null;
  await new Promise((r) => { p.once('exit', r); p.kill(); }); // no Windows é um encerramento abrupto, como uma queda
}

async function waitUntil(fn, ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('condição não atingida a tempo');
    await new Promise((r) => setTimeout(r, 100));
  }
}

const q = async (sql, params = []) => (await pgClient.query(sql, params)).rows;
const fileBytes = async (c, id) => {
  const r = await c.raw('GET', `/files/${id}`);
  return { status: r.status, body: Buffer.from(await r.arrayBuffer()) };
};

/** O banco como a versão publicada o deixa: migrations 001–005 aplicadas pelo mesmo migrador, com dados reais. */
async function buildPublishedDb() {
  const { listMigrations } = await import('../server/migrate.js');
  const { hashPassword } = await import('../server/auth.js');
  await q(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, file TEXT NOT NULL, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)`);
  for (const m of listMigrations().filter((m) => m.version <= '005')) {
    await pgClient.query(m.sql);
    await q('INSERT INTO schema_migrations VALUES ($1,$2,$3,$4)', [m.version, m.file, m.checksum, T0]);
  }
  const hash = await hashPassword(PASS);
  const U = `INSERT INTO users (id, username, display_name, pass_hash, avatar, banner, name_color, bio, plus_until,
    terms_version, terms_accepted_at, adult_confirmed_at, created_at, email) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'2026-12-05',$10,$10,$10,$11)`;
  await q(U, [1, 'ana', 'Ana Ávila', hash, ON_DISK.anaAvatar, ON_DISK.anaBanner, '#ff00aa', 'bio com acentuação', 253402300799000, T0, 'ana@exemplo.test']);
  await q(U, [2, 'bruno', 'Bruno', hash, LOST.brunoAvatar, null, null, '', 0, T0, null]);
  await q(U, [3, 'carla', 'Carla', hash, LOST.carlaAvatar, null, null, '', 0, T0, null]);
  await q(U, [4, 'davi', 'Davi', hash, null, null, null, '', 0, T0, null]);
  await q("SELECT setval(pg_get_serial_sequence('users','id'), 4)");
  await q('INSERT INTO sessions VALUES ($1, 1, $2, $3, $4, $5)', [sha(SESSION), 'csrf-antigo', T0, Date.now() + 7 * 86400_000, Date.now()]);
  await q('INSERT INTO servers (id, name, icon, banner, owner_id, perms_mod, perms_member, created_at) VALUES (1, $1, $2, $3, 1, 62, 32, $4)',
    ['Turma ☕', ON_DISK.serverIcon, LOST.serverBanner, T0]);
  for (const [uid, role] of [[1, 'owner'], [2, 'member'], [3, 'member'], [4, 'member']]) {
    await q('INSERT INTO members (server_id, user_id, role, joined_at) VALUES (1, $1, $2, $3)', [uid, role, T0]);
  }
  await q("INSERT INTO channels (id, server_id, type, name, created_at) VALUES (1, 1, 'text', 'geral', $1)", [T0]);
  await q("SELECT setval(pg_get_serial_sequence('servers','id'), 1), setval(pg_get_serial_sequence('channels','id'), 1)");
  for (let i = 1; i <= 50; i++) {
    await q('INSERT INTO messages (id, channel_id, author_id, content, created_at) VALUES ($1, 1, $2, $3, $4)', [i, 1 + (i % 4), `mensagem ${i} — ação`, T0 + i]);
  }
  await q("SELECT setval(pg_get_serial_sequence('messages','id'), 50)");
  const up = 'INSERT INTO uploads (id, owner_id, kind, mime, size, name, width, height, message_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,1,1,$7,$8)';
  await q(up, [ON_DISK.anaAvatar, 1, 'avatar', 'image/png', PNG_1X1.length, 'eu.png', null, T0]);
  await q(up, [ON_DISK.anaBanner, 1, 'banner', 'image/png', BANNER_BYTES.length, 'capa.png', null, T0]);
  await q(up, [ON_DISK.serverIcon, 1, 'server_icon', 'image/png', PNG_1X1.length, 'icone.png', null, T0]);
  await q(up, [ON_DISK.attachment, 1, 'attachment', 'image/png', PNG_1X1.length, 'anexo.png', 10, T0]);
  await q(up, [LOST.brunoAvatar, 2, 'avatar', 'image/png', PNG_1X1.length, 'b.png', null, T0]);
  // Denúncias da versão publicada (uma linha por denúncia, sem caso): duas pessoas sobre a mensagem 10 (com anexo),
  // uma delas repetida, e uma já marcada como resolvida pelo terminal (mensagem 21).
  const rep = 'INSERT INTO reports (reporter_id, message_id, channel_id, author_id, content_snapshot, reason, status, created_at) VALUES ($1,$2,1,$3,$4,$5,$6,$7)';
  await q(rep, [2, 10, 3, 'mensagem 10 — ação', 'ofensa', 'aberta', T0 + 100]);
  await q(rep, [4, 10, 3, 'mensagem 10 — ação', 'spam', 'aberta', T0 + 101]);
  await q(rep, [2, 10, 3, 'mensagem 10 — ação', 'de novo', 'aberta', T0 + 102]);
  await q(rep, [3, 21, 2, 'mensagem 21 — ação', 'golpe', 'resolvida', T0 + 103]);
  await q(up, [LOST.carlaAvatar, 3, 'avatar', 'image/png', PNG_1X1.length, 'c.png', null, T0]);
  await q(up, [LOST.serverBanner, 1, 'server_banner', 'image/png', PNG_1X1.length, 'capa-servidor.png', null, T0]);
  await q(up, [LOST.lostAttachment, 2, 'attachment', 'image/png', PNG_1X1.length, 'perdido.png', 11, T0]);
  // A pasta de uploads da versão antiga: só os que "sobreviveram".
  const dir = path.join(dataDir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, ON_DISK.anaAvatar), PNG_1X1);
  fs.writeFileSync(path.join(dir, ON_DISK.anaBanner), BANNER_BYTES);
  fs.writeFileSync(path.join(dir, ON_DISK.serverIcon), PNG_1X1);
  fs.writeFileSync(path.join(dir, ON_DISK.attachment), PNG_1X1);
}

let skip = false;
before(async () => {
  pgs = await startPostgres();
  if (!pgs) { skip = true; return; }
  const pg = (await import('pg')).default;
  pgClient = new pg.Client({ connectionString: pgs.url });
  await pgClient.connect();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-render-'));
  await buildPublishedDb();
});
after(async () => {
  await stopServer();
  await pgClient?.end().catch(() => {});
  await pgs?.stop();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('banco da versão publicada → esta versão (Render, STORAGE=local antigo)', () => {
  let newAvatar;
  let newBanner;
  let run1;

  test('sobe em produção no Render com STORAGE=local: aplica 006–012 e usa o PostgreSQL para os arquivos', async (t) => {
    if (skip) return t.skip('PostgreSQL nativo indisponível');
    run1 = await startServer({ STORAGE: 'local', ALLOW_LOCAL_STORAGE: undefined, PERSISTENT_DISK: undefined });
    assert.match(run1.out, /migrations aplicadas: 006_arquivos_admin_plus\.sql, 007_moderacao\.sql, 008_molduras\.sql, 009_sessoes_notificacoes\.sql, 010_sessoes_id_automatico\.sql, 011_plus_cobranca\.sql, 012_denuncias_atividades_envio\.sql/);
    assert.match(run1.out, /STORAGE=local ignorado/);
    assert.match(run1.out, /Arquivos: PostgreSQL \(persistente\)/);
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.storage, 'db');
    // As migrations antigas continuam com o mesmo checksum (nenhuma foi editada) e as novas foram registradas.
    const { listMigrations } = await import('../server/migrate.js');
    const rows = await q('SELECT version, checksum FROM schema_migrations ORDER BY version');
    assert.deepEqual(rows.map((r) => r.version), listMigrations().map((m) => m.version));
    for (const m of listMigrations()) assert.equal(rows.find((r) => r.version === m.version).checksum, m.checksum, m.file);
  });

  test('dados antigos intactos: contas, mensagens, Plus, e-mail e a sessão de quem já estava logado', async (t) => {
    if (skip) return t.skip();
    assert.equal(Number((await q('SELECT COUNT(*) AS c FROM users'))[0].c), 4);
    assert.equal(Number((await q('SELECT COUNT(*) AS c FROM messages'))[0].c), 50);
    const [ana] = await q('SELECT * FROM users WHERE id = 1');
    assert.equal(ana.display_name, 'Ana Ávila');
    assert.equal(ana.bio, 'bio com acentuação');
    assert.equal(ana.email, 'ana@exemplo.test');
    assert.equal(Number(ana.plus_until), 253402300799000);
    // Etapa 8 (011): todo Plus antigo veio da equipe; a concessão separada começa igual ao que valia, sem período pago
    assert.equal(Number(ana.plus_grant_until), 253402300799000);
    assert.equal(Number(ana.plus_paid_until), 0);
    assert.equal(ana.is_admin, 0); // colunas novas com o padrão
    assert.equal(ana.is_moderator, 0);
    assert.equal(ana.avatar_frame, null);
    // Quem estava logado continua logado depois da atualização (mesmo cookie).
    const antiga = new Client(base, 'sessao-antiga');
    antiga.cookie = `__Host-papo_sessao=${SESSION}`;
    const me = await antiga.refreshCsrf();
    assert.equal(me.user.username, 'ana');
    assert.equal(me.user.nameColor, '#ff00aa');
  });

  test('Etapa 9 (012): denúncias antigas viram casos — nada é apagado, a repetida não conta, o anexo fica guardado', async (t) => {
    if (skip) return t.skip();
    // a limpeza que roda ao iniciar agrupa as denúncias sem caso (pode levar um instante)
    let cases = [];
    for (let i = 0; i < 50; i++) {
      cases = await q('SELECT * FROM report_cases ORDER BY message_id');
      if (cases.length === 2 && Number((await q('SELECT COUNT(*) AS c FROM reports WHERE case_id IS NULL'))[0].c) === 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(Number((await q('SELECT COUNT(*) AS c FROM reports'))[0].c), 4, 'nenhuma denúncia apagada');
    assert.deepEqual(cases.map((c) => [Number(c.message_id), c.status, Number(c.author_id), c.place]), [[10, 'aberta', 3, 'Turma ☕ › #geral'], [21, 'resolvida', 2, 'Turma ☕ › #geral']]);
    const open = await q('SELECT reporter_id, reason, duplicate_of FROM reports WHERE case_id = $1 ORDER BY id', [cases[0].id]);
    assert.deepEqual(open.map((r) => [Number(r.reporter_id), r.reason, r.duplicate_of == null]), [[2, 'ofensa', true], [4, 'spam', true], [2, 'de novo', false]]);
    assert.match(cases[1].decision, /antes da central/);
    const held = await q('SELECT upload_id FROM report_files WHERE case_id = $1', [cases[0].id]);
    assert.deepEqual(held.map((h) => h.upload_id), [ON_DISK.attachment]);
  });

  test('arquivos que ainda estavam no disco foram copiados para o banco (byte a byte); o disco não foi apagado', async (t) => {
    if (skip) return t.skip();
    const ids = Object.values(ON_DISK);
    const got = await q('SELECT id, size FROM file_objects WHERE id = ANY($1)', [ids]);
    assert.equal(got.length, ids.length);
    assert.match(run1.out, /4 arquivo\(s\) da pasta local copiados para o banco/);
    for (const id of ids) assert.ok(fs.existsSync(path.join(dataDir, 'uploads', id)), 'original preservado ' + id);
    const ana = await new Client(base, 'ana').login('ana', PASS);
    assert.deepEqual((await fileBytes(ana, ON_DISK.anaAvatar)).body, PNG_1X1);
    assert.deepEqual((await fileBytes(ana, ON_DISK.anaBanner)).body, BANNER_BYTES);
    assert.deepEqual((await fileBytes(ana, ON_DISK.serverIcon)).body, PNG_1X1);
    assert.deepEqual((await fileBytes(ana, ON_DISK.attachment)).body, PNG_1X1);
  });

  test('imagens que o Render já tinha apagado voltam ao padrão (sem imagem quebrada); anexo perdido não apaga a mensagem', async (t) => {
    if (skip) return t.skip();
    await waitUntil(async () => (await q('SELECT avatar FROM users WHERE id = 2'))[0].avatar === null);
    const users = await q('SELECT id, avatar, banner FROM users ORDER BY id');
    assert.deepEqual(users.map((u) => [Number(u.id), u.avatar, u.banner]), [
      [1, ON_DISK.anaAvatar, ON_DISK.anaBanner], [2, null, null], [3, null, null], [4, null, null],
    ]);
    const [srv] = await q('SELECT icon, banner FROM servers WHERE id = 1');
    assert.equal(srv.icon, ON_DISK.serverIcon);
    assert.equal(srv.banner, null);
    const left = (await q('SELECT id FROM uploads WHERE id = ANY($1)', [Object.values(LOST)])).map((r) => r.id);
    assert.deepEqual(left, [LOST.lostAttachment]); // anexo continua registrado (a mensagem existe), só responde 404
    const bruno = await new Client(base, 'bruno').login('bruno', PASS);
    assert.equal((await fileBytes(bruno, LOST.lostAttachment)).status, 404);
    assert.equal(Number((await q('SELECT COUNT(*) AS c FROM messages'))[0].c), 50);
    assert.equal((await bruno.get('/api/me')).user.avatar, null);
  });

  test('envio novo vai para o banco, não para o disco; trocar a imagem apaga a antiga', async (t) => {
    if (skip) return t.skip();
    const ana = await new Client(base, 'ana2').login('ana', PASS);
    const big = Buffer.concat([PNG_1X1.subarray(0, 33), Buffer.alloc(1_500_000, 3), PNG_1X1.subarray(33)]); // 2 pedaços
    const a = await ana.upload('avatar', PNG_1X1, 'nova.png');
    const b = await ana.upload('banner', big, 'nova-capa.png');
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    await ana.patch('/api/me', { avatar: a.data.id, banner: b.data.id });
    newAvatar = { id: a.data.id, bytes: PNG_1X1 };
    newBanner = { id: b.data.id, bytes: big };
    assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', a.data.id)));
    assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', b.data.id)));
    assert.equal(Number((await q('SELECT COUNT(*) AS c FROM file_chunks WHERE file_id = $1', [b.data.id]))[0].c), 2);
    assert.equal((await q('SELECT 1 FROM file_objects WHERE id = $1', [ON_DISK.anaAvatar])).length, 0);
  });

  test('reinício do Render (disco apagado, STORAGE=db): avatar e banner continuam, em outro aparelho e para os outros', async (t) => {
    if (skip) return t.skip();
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true }); // o Render começa com o disco vazio
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-render-'));
    const run2 = await startServer({ STORAGE: 'db' });
    assert.doesNotMatch(run2.out, /migrations aplicadas/);
    assert.doesNotMatch(run2.out, /STORAGE=local ignorado/);
    const celular = await new Client(base, 'celular').login('ana', PASS);
    const me = (await celular.get('/api/me')).user;
    assert.equal(me.avatar, newAvatar.id);
    assert.equal(me.banner, newBanner.id);
    assert.deepEqual((await fileBytes(celular, me.avatar)).body, newAvatar.bytes);
    assert.ok((await fileBytes(celular, me.banner)).body.equals(newBanner.bytes));
    // Outra pessoa vê as imagens da Ana e o ícone do servidor que veio da versão antiga.
    const davi = await new Client(base, 'davi').login('davi', PASS);
    const seen = (await davi.get('/api/users/1')).user;
    assert.equal(seen.avatar, newAvatar.id);
    assert.equal((await fileBytes(davi, seen.avatar)).status, 200);
    assert.deepEqual((await fileBytes(davi, ON_DISK.serverIcon)).body, PNG_1X1);
    // A limpeza periódica rodou ao subir e não mexeu em nada que existe.
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await davi.get('/api/users/1')).user.avatar, newAvatar.id);
    assert.equal((await q('SELECT icon FROM servers WHERE id = 1'))[0].icon, ON_DISK.serverIcon);
  });

  test('sem a variável STORAGE (padrão) também usa o banco', async (t) => {
    if (skip) return t.skip();
    await stopServer();
    const run3 = await startServer({ STORAGE: undefined });
    assert.match(run3.out, /Arquivos: PostgreSQL \(persistente\)/);
    assert.equal((await (await fetch(base + '/api/health')).json()).storage, 'db');
    const ana = await new Client(base, 'ana3').login('ana', PASS);
    assert.equal((await fileBytes(ana, newBanner.id)).status, 200);
  });

  test('disco local com a pasta errada/vazia: avisa e NÃO zera as imagens de ninguém', async (t) => {
    if (skip) return t.skip();
    await stopServer();
    const run4 = await startServer({ STORAGE: 'local', PERSISTENT_DISK: '1', ALLOW_LOCAL_STORAGE: '1' });
    assert.match(run4.out, /disco local/);
    await waitUntil(() => logs.at(-1).out.includes('Nada foi alterado'));
    assert.match(logs.at(-1).out, /Nenhuma das 3 imagens de perfil\/servidor foi encontrada/);
    const [ana] = await q('SELECT avatar, banner FROM users WHERE id = 1');
    assert.deepEqual([ana.avatar, ana.banner], [newAvatar.id, newBanner.id]);
    assert.equal((await q('SELECT icon FROM servers WHERE id = 1'))[0].icon, ON_DISK.serverIcon);
    assert.equal((await q('SELECT COUNT(*) AS c FROM uploads WHERE id = ANY($1)', [[newAvatar.id, newBanner.id, ON_DISK.serverIcon]]))[0].c, '3');
  });
});
