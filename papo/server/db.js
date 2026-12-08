// Banco de dados PostgreSQL.
//  - Produção/homologação: pool de conexões `pg` (DATABASE_URL).
//  - Desenvolvimento local sem DATABASE_URL: PGlite (PostgreSQL real, embutido, gravado em DATA_DIR/pgdata).
// O SQL é escrito uma vez só, em PostgreSQL. Placeholders "?" são convertidos para $1, $2...
// Toda consulta usa parâmetros — nunca concatenamos texto do usuário no SQL.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config, uploadsDir } from './config.js';

const als = new AsyncLocalStorage(); // guarda o "cliente" da transação em andamento
let backend = null;
export let dbKind = 'none';

// ---------------------------------------------------------------- tradução de "?"
const sqlCache = new Map();
function toPg(sql) {
  let out = sqlCache.get(sql);
  if (out) return out;
  let n = 0;
  let res = '';
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      res += c;
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') {
      quote = c;
      res += c;
    } else if (c === '?') {
      res += '$' + (++n);
    } else res += c;
  }
  if (sqlCache.size > 2000) sqlCache.clear();
  sqlCache.set(sql, res);
  return res;
}

// ---------------------------------------------------------------- back-ends
async function createPgBackend() {
  const pg = (await import('pg')).default;
  // BIGINT (int8) volta como texto por padrão. Nossos valores cabem em Number (< 2^53).
  pg.types.setTypeParser(20, (v) => Number(v));
  const ssl = config.dbSsl === 'require' ? { rejectUnauthorized: true }
    : config.dbSsl === 'no-verify' ? { rejectUnauthorized: false } : undefined;
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: config.dbPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: config.dbStatementTimeoutMs,
    application_name: 'papo',
    ssl,
  });
  pool.on('error', (e) => console.error('[banco] erro em conexão ociosa:', e.message));
  return {
    kind: 'postgres',
    query: (sql, p, client) => (client || pool).query(sql, p),
    exec: (sql, client) => (client || pool).query(sql),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await fn(client);
        await client.query('COMMIT');
        return r;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* conexão já caiu */ }
        throw e;
      } finally {
        client.release();
      }
    },
    stats: () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }),
    close: () => pool.end(),
  };
}

async function createPgliteBackend() {
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = path.join(config.dataDir, 'pgdata');
  fs.mkdirSync(dir, { recursive: true });
  const memory = process.env.PAPO_DB_MEMORY === '1';
  const db = new PGlite(memory ? undefined : dir, { parsers: { 20: (v) => Number(v) } });
  await db.waitReady;
  return {
    kind: 'pglite',
    query: (sql, p, client) => (client || db).query(sql, p),
    exec: (sql, client) => (client || db).exec(sql),
    transaction: (fn) => db.transaction((tx) => fn(tx)),
    stats: () => ({ total: 1, idle: 0, waiting: 0 }),
    close: () => db.close(),
  };
}

/** Conecta (uma vez), aplica as migrations pendentes e deixa o banco pronto. */
export async function initDb() {
  if (backend) return backend;
  if (config.databaseUrl) backend = await createPgBackend();
  else if (config.production) {
    throw new Error('Em produção é obrigatório definir DATABASE_URL (PostgreSQL). O Papo não usa banco local em produção.');
  } else backend = await createPgliteBackend();
  dbKind = backend.kind;
  // Texto em português, emoji e nomes de qualquer língua exigem UTF-8. Recusamos subir num banco com outra codificação.
  const enc = (await backend.query('SHOW server_encoding', [])).rows[0].server_encoding;
  if (String(enc).toUpperCase() !== 'UTF8') {
    throw new Error(`O banco usa a codificação "${enc}", mas o Papo exige UTF8. Crie o banco com: CREATE DATABASE papo ENCODING 'UTF8' TEMPLATE template0;`);
  }
  fs.mkdirSync(config.dataDir, { recursive: true });
  if (config.storage === 'local') fs.mkdirSync(uploadsDir, { recursive: true });
  await runMigrations();
  return backend;
}

/** Aplica as migrations pendentes (idempotente). Falha se uma já aplicada foi alterada. */
export async function runMigrations() {
  const { migrate } = await import('./migrate.js');
  return migrate({ exec: rawExec, query: rawQuery, tx });
}

const rawQuery = (sql, params = []) => backend.query(sql, params, als.getStore());
const rawExec = (sql) => backend.exec(sql, als.getStore());

export async function closeDb() {
  if (!backend) return;
  const b = backend;
  backend = null;
  dbKind = 'none';
  await b.close();
}

export const poolStats = () => (backend ? backend.stats() : null);

// ---------------------------------------------------------------- consultas
/** Primeira linha ou undefined. */
export async function get(sql, ...p) {
  const r = await rawQuery(toPg(sql), p);
  return r.rows[0];
}
/** Todas as linhas. */
export async function all(sql, ...p) {
  const r = await rawQuery(toPg(sql), p);
  return r.rows;
}
/** INSERT/UPDATE/DELETE. Retorna { changes }. */
export async function run(sql, ...p) {
  const r = await rawQuery(toPg(sql), p);
  return { changes: r.affectedRows ?? r.rowCount ?? 0 };
}
/** INSERT ... — acrescenta RETURNING id e devolve o id gerado. */
export async function insert(sql, ...p) {
  const r = await rawQuery(toPg(sql) + ' RETURNING id', p);
  return r.rows[0].id;
}

/** Gera "?,?,?" para listas em IN (...). */
export const marks = (arr) => arr.map(() => '?').join(',');

/** Violação de unicidade (23505). */
export const isUnique = (e) => e?.code === '23505';

const RETRYABLE = new Set(['40001', '40P01']); // conflito de serialização / deadlock

/**
 * Executa fn dentro de uma transação (tudo ou nada). As consultas feitas dentro de fn
 * (get/all/run/insert) usam automaticamente a transação. Repete até 3 vezes em caso de deadlock.
 */
export async function tx(fn) {
  if (als.getStore()) return fn(); // já dentro de uma transação
  for (let attempt = 1; ; attempt++) {
    try {
      return await backend.transaction((client) => als.run(client, fn));
    } catch (e) {
      if (attempt < 3 && RETRYABLE.has(e?.code)) {
        await new Promise((r) => setTimeout(r, 20 * attempt + Math.random() * 30));
        continue;
      }
      throw e;
    }
  }
}

/** Texto sem acento e em minúsculas — mesma normalização da coluna messages.search_tsv. */
export const foldText = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
