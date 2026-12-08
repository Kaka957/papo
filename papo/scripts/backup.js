// Backup do Papo.
//
//   npm run backup                 faz o backup (banco + arquivos enviados, se estiverem em disco local)
//   npm run backup -- --verify     confere o último backup (lista o conteúdo; não restaura nada)
//
// Produção (DATABASE_URL definido): usa `pg_dump --format=custom` (precisa do cliente PostgreSQL instalado: pacote postgresql-client).
// Desenvolvimento (PGlite): exporta a pasta de dados do PGlite.
// Saída em BACKUP_DIR (padrão: ./backups). Mantém BACKUP_KEEP_DAYS dias (padrão 14) e apaga os mais antigos.
// Cada arquivo ganha um .sha256. Com STORAGE=s3, os arquivos enviados NÃO entram aqui: use versionamento/replicação do bucket.
// Restauração: veja deploy/restore.sh e docs/PUBLICACAO.md. Guarde cópias FORA do servidor (outro provedor/região).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const { config, ROOT, uploadsDir } = await import('../server/config.js');
const backupDir = path.resolve(ROOT, process.env.BACKUP_DIR || 'backups');
const keepDays = Number.parseInt(process.env.BACKUP_KEEP_DAYS || '14', 10);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const die = (m) => { console.error('Erro: ' + m); process.exit(1); };

async function sha256File(f) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(f)) h.update(chunk);
  return h.digest('hex');
}
async function seal(file) {
  const sum = await sha256File(file);
  await fsp.writeFile(file + '.sha256', `${sum}  ${path.basename(file)}\n`);
  const size = (await fsp.stat(file)).size;
  console.log(`  ${path.basename(file)}  ${(size / 1048576).toFixed(2)} MB  sha256=${sum.slice(0, 16)}…`);
}
async function latest(prefix) {
  const names = (await fsp.readdir(backupDir).catch(() => [])).filter((n) => n.startsWith(prefix) && !n.endsWith('.sha256')).sort();
  return names.length ? path.join(backupDir, names.at(-1)) : null;
}

/** Cliente do PostgreSQL (pg_dump/pg_restore): variável PG_BIN_DIR ou o PATH. */
function pgTool(name) {
  const bin = process.env.PG_BIN_DIR ? path.join(process.env.PG_BIN_DIR, name) : name;
  const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) die(`"${name}" não encontrado. Instale o cliente do PostgreSQL (Ubuntu: sudo apt install postgresql-client) ou defina PG_BIN_DIR.`);
  return bin;
}

async function backupDatabase() {
  if (config.databaseUrl) {
    const out = path.join(backupDir, `papo-db-${stamp}.dump`);
    // A senha vai pela URL de conexão, que não aparece na lista de processos porque usamos PGDATABASE-style via env.
    const r = spawnSync(pgTool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', '--file', out], {
      encoding: 'utf8', env: { ...process.env, ...pgEnv(config.databaseUrl) },
    });
    if (r.status !== 0) { await fsp.rm(out, { force: true }); die('pg_dump falhou:\n' + (r.stderr || r.error)); }
    return out;
  }
  // PGlite (desenvolvimento): exporta a pasta de dados inteira. O servidor deve estar parado (o PGlite é de um processo só).
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = path.join(config.dataDir, 'pgdata');
  if (!fs.existsSync(dir)) die(`Nenhum banco encontrado em ${dir}.`);
  let db;
  try { db = new PGlite(dir); await db.waitReady; } catch (e) { die('Não consegui abrir o banco (o Papo está ligado? Desligue antes do backup): ' + e.message); }
  const blob = await db.dumpDataDir('gzip');
  await db.close();
  const out = path.join(backupDir, `papo-pglite-${stamp}.tar.gz`);
  await fsp.writeFile(out, Buffer.from(await blob.arrayBuffer()));
  return out;
}

/** Converte DATABASE_URL em variáveis PG* (assim a senha não vai na linha de comando). */
function pgEnv(url) {
  const u = new URL(url);
  const e = { PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) };
  const ssl = u.searchParams.get('sslmode') || (config.dbSsl === 'disable' ? '' : 'require');
  if (ssl) e.PGSSLMODE = ssl;
  return e;
}

async function backupUploads() {
  if (config.storage !== 'local') { console.log('  (arquivos enviados estão no S3: use versionamento/replicação do bucket)'); return null; }
  const src = uploadsDir;
  if (!fs.existsSync(src)) return null;
  const out = path.join(backupDir, `papo-uploads-${stamp}.tar.gz`);
  // Nome do arquivo relativo + cwd: o tar GNU no Windows confunde "C:\..." com um host remoto.
  const r = spawnSync('tar', ['-czf', path.basename(out), '-C', path.dirname(src), path.basename(src)], { encoding: 'utf8', cwd: backupDir });
  if (r.status !== 0) { await fsp.rm(out, { force: true }); die('tar falhou: ' + (r.stderr || r.error)); }
  return out;
}

async function prune() {
  if (!Number.isFinite(keepDays) || keepDays <= 0) return;
  const limit = Date.now() - keepDays * 86400_000;
  for (const n of await fsp.readdir(backupDir)) {
    if (!/^papo-(db|pglite|uploads)-/.test(n)) continue;
    const f = path.join(backupDir, n);
    if ((await fsp.stat(f)).mtimeMs < limit) { await fsp.rm(f, { force: true }); console.log('  removido (antigo): ' + n); }
  }
}

async function verify() {
  const db = (await latest('papo-db-')) || (await latest('papo-pglite-'));
  if (!db) die(`Nenhum backup de banco em ${backupDir}.`);
  const expected = (await fsp.readFile(db + '.sha256', 'utf8').catch(() => '')).split(/\s+/)[0];
  const actual = await sha256File(db);
  if (!expected) die('Falta o arquivo .sha256 deste backup.');
  if (expected !== actual) die(`CORROMPIDO: o SHA-256 de ${path.basename(db)} não confere.`);
  if (db.endsWith('.dump')) {
    const r = spawnSync(pgTool('pg_restore'), ['--list', db], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0) die('pg_restore não conseguiu ler o backup:\n' + r.stderr);
    const tables = (r.stdout.match(/ TABLE DATA /g) || []).length;
    console.log(`OK: ${path.basename(db)} íntegro (SHA-256 confere; ${tables} tabelas com dados listadas).`);
  } else {
    console.log(`OK: ${path.basename(db)} íntegro (SHA-256 confere).`);
  }
}

await fsp.mkdir(backupDir, { recursive: true });
if (process.argv.includes('--verify')) {
  await verify();
} else {
  console.log(`Backup em ${backupDir}`);
  await seal(await backupDatabase());
  const up = await backupUploads();
  if (up) await seal(up);
  await prune();
  console.log('Concluído. Copie estes arquivos para FORA do servidor (outro provedor/região) e teste a restauração de tempos em tempos.');
}
