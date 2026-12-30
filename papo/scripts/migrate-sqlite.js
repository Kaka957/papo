// Migra um banco SQLite do Papo (papo.db) + a pasta de arquivos enviados para o PostgreSQL central.
//
//   node scripts/migrate-sqlite.js --from "C:\...\data\papo.db" --database-url postgres://usuario:senha@host/papo \
//        [--uploads "C:\...\data\uploads"] [--dry-run] [--report relatorio.json]
//
// Garantias:
//  - O SQLite é aberto SOMENTE LEITURA e NUNCA é alterado nem apagado. Antes de tudo é feita uma cópia coerente (VACUUM INTO).
//  - O destino precisa estar vazio (sem usuários). Nada é misturado com dados existentes.
//  - A cópia roda numa ÚNICA transação: ou migra tudo, ou nada.
//  - Depois de copiar, valida CADA tabela por contagem + checksum de todas as linhas (inclusive hashes de senha, mensagens,
//    reações...), confere as sequências de IDs e a busca de texto. Com divergência, desfaz tudo e sai com erro.
//  - --dry-run faz o ensaio completo (cópia + validação) e desfaz no final: use antes do dia da virada.
//  - Arquivos enviados são COPIADOS (os originais ficam) para o armazenamento configurado (disco ou S3) e conferidos por tamanho.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

// Ordem respeita as chaves estrangeiras. `text` = colunas de texto na chave (ordenação binária, igual nos dois bancos).
export const TABLES = [
  { name: 'users', pk: ['id'], identity: true },
  { name: 'sessions', pk: ['token_hash'], text: ['token_hash'] },
  { name: 'servers', pk: ['id'], identity: true },
  { name: 'members', pk: ['server_id', 'user_id'] },
  { name: 'bans', pk: ['server_id', 'user_id'] },
  { name: 'invites', pk: ['code'], text: ['code'] },
  { name: 'categories', pk: ['id'], identity: true },
  { name: 'channels', pk: ['id'], identity: true },
  { name: 'dm_members', pk: ['channel_id', 'user_id'] },
  { name: 'dm_pairs', pk: ['user_a', 'user_b'] },
  { name: 'messages', pk: ['id'], identity: true },
  { name: 'uploads', pk: ['id'], text: ['id'] },
  { name: 'reactions', pk: ['message_id', 'emoji', 'user_id'], text: ['emoji'] },
  { name: 'mentions', pk: ['message_id', 'user_id'] },
  { name: 'read_states', pk: ['user_id', 'channel_id'] },
  { name: 'access_logs', pk: ['id'], identity: true },
  { name: 'reports', pk: ['id'], identity: true },
];

class Rollback extends Error {}

const norm = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint' || typeof v === 'number') return String(v);
  if (v instanceof Uint8Array) return 'hex:' + Buffer.from(v).toString('hex');
  return String(v);
};

function rowDigest(cols, row) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify(cols.map((c) => norm(row[c]))));
  return BigInt('0x' + h.digest('hex'));
}
const MOD = 1n << 256n;

export async function migrateSqlite(opts) {
  const log = opts.log || ((m) => console.log(m));
  const { from, dryRun = false } = opts;
  if (!from || !fs.existsSync(from)) throw new Error(`Arquivo SQLite não encontrado: ${from}`);
  const uploadsFrom = opts.uploads || path.join(path.dirname(from), 'uploads');

  const { initDb, get, all, run, tx, closeDb } = await import('../server/db.js');
  const { config } = await import('../server/config.js');
  const { storage } = await import('../server/storage.js');
  await initDb();
  await storage().init();

  const report = {
    startedAt: new Date().toISOString(), source: path.resolve(from), dryRun, tables: {}, files: null, backup: null, ok: false, problems: [],
  };

  // 1) Cópia coerente do SQLite de origem (antes de qualquer coisa).
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(path.dirname(path.resolve(from)), `${path.basename(from)}.pre-migracao-${stamp}.bak`);
  const src = new DatabaseSync(from, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  } catch (e) {
    log(`Aviso: VACUUM INTO falhou (${e.message}); copiando o arquivo diretamente.`);
    fs.copyFileSync(from, backup);
  }
  report.backup = backup;
  log(`Cópia de segurança do SQLite: ${backup}`);

  const q = (sql, ...p) => src.prepare(sql).all(...p);
  try {
    // 2) Conferências do banco de origem.
    const integ = q('PRAGMA integrity_check')[0];
    if (Object.values(integ)[0] !== 'ok') throw new Error('O SQLite de origem está corrompido (integrity_check). Restaure um backup antes de migrar.');
    const fk = q('PRAGMA foreign_key_check');
    if (fk.length) {
      report.problems.push(`Origem com ${fk.length} violação(ões) de chave estrangeira (ex.: ${JSON.stringify(fk[0])}).`);
      throw new Error(report.problems.at(-1) + ' Corrija a origem antes de migrar.');
    }

    const upper = q('SELECT COUNT(*) AS c FROM users WHERE username COLLATE BINARY != lower(username)')[0].c;
    if (upper) { report.avisos = [`${upper} nome(s) de usuário tinham letras maiúsculas e foram convertidos para minúsculas (o Papo já tratava nomes sem diferenciar maiúsculas).`]; log('Aviso: ' + report.avisos[0]); }

    // 3) O destino precisa estar vazio.
    const existing = (await get('SELECT COUNT(*) AS c FROM users')).c;
    if (existing > 0) throw new Error(`O PostgreSQL de destino já tem ${existing} usuário(s). A migração só roda num banco vazio.`);

    // Colunas em comum (o destino tem colunas novas, como e-mail; a coluna gerada search_tsv fica de fora).
    const pgCols = async (t) => (await all(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? AND is_generated = 'NEVER' ORDER BY ordinal_position", t,
    )).map((r) => r.column_name);
    const plan = [];
    for (const t of TABLES) {
      const sCols = q(`PRAGMA table_info(${t.name})`).map((c) => c.name);
      if (!sCols.length) throw new Error(`Tabela ausente no SQLite: ${t.name}`);
      const dst = new Set(await pgCols(t.name));
      const cols = sCols.filter((c) => dst.has(c));
      const lost = sCols.filter((c) => !dst.has(c));
      if (lost.length) throw new Error(`Colunas do SQLite sem destino em ${t.name}: ${lost.join(', ')}. Atualize as migrations antes.`);
      plan.push({ ...t, cols });
    }

    // 4) Cópia + validação numa transação só.
    const checks = [];
    await tx(async () => {
      for (const t of plan) {
        const total = q(`SELECT COUNT(*) AS c FROM ${t.name}`)[0].c;
        const cols = t.cols;
        const batch = Math.max(1, Math.min(500, Math.floor(60000 / (cols.length + 1))));
        let n = 0;
        let buf = [];
        const flush = async () => {
          if (!buf.length) return;
          const ph = buf.map(() => `(${cols.map(() => '?').join(',')}${t.name === 'uploads' ? ',?' : ''})`).join(',');
          const colList = cols.join(',') + (t.name === 'uploads' ? ',storage' : '');
          await run(`INSERT INTO ${t.name} (${colList}) VALUES ${ph}`, ...buf.flat());
          n += buf.length;
          buf = [];
        };
        // servers: o canal do sistema só existe depois dos canais; entra como NULL e é corrigido adiante.
        const orderBy = t.pk.join(', ');
        for (const row of src.prepare(`SELECT ${cols.join(',')} FROM ${t.name} ORDER BY ${orderBy}`).iterate()) {
          const vals = cols.map((c) => {
            let v = row[c];
            if (typeof v === 'bigint') v = Number(v);
            if (t.name === 'users' && c === 'username') v = String(v).toLowerCase();
            if (t.name === 'servers' && c === 'system_channel_id') return null;
            if (v instanceof Uint8Array) v = Buffer.from(v);
            return v;
          });
          if (t.name === 'uploads') vals.push(config.storage);
          buf.push(vals);
          if (buf.length >= batch) await flush();
        }
        await flush();
        if (n !== total) throw new Error(`${t.name}: copiadas ${n} de ${total} linhas.`);
        log(`  ${t.name.padEnd(12)} ${String(n).padStart(8)} linhas`);
      }
      // Nomes de usuário que só diferiam por maiúsculas/minúsculas teriam colidido acima (UNIQUE) e abortado a migração.

      // canal de boas-vindas dos servidores
      for (const row of src.prepare('SELECT id, system_channel_id FROM servers WHERE system_channel_id IS NOT NULL').iterate()) {
        await run('UPDATE servers SET system_channel_id = ? WHERE id = ?', Number(row.system_channel_id), Number(row.id));
      }

      // Papo Plus (migração 011): o banco antigo não conhece a concessão separada do pagamento. Todo Plus dele foi dado
      // pela equipe, então a concessão começa igual ao que vale (sem isso, o próximo recálculo apagaria o Plus).
      await run('UPDATE users SET plus_grant_until = plus_until WHERE plus_until > 0 AND plus_grant_until = 0');

      // Sequências de ID: a próxima inserção precisa vir DEPOIS do maior ID migrado.
      for (const t of plan.filter((x) => x.identity)) {
        await get(
          `SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${t.name}), 0) + 1, false)`,
        );
      }

      log('Validando (contagem e checksum de cada tabela)...');
      await compareAll({ plan, q, src, report, checks, db: { get, all } });

      if (report.problems.length) throw new Error('A validação encontrou divergências:\n - ' + report.problems.join('\n - '));
      if (dryRun) throw new Rollback();
    });
  } catch (e) {
    src.close();
    if (!(e instanceof Rollback)) {
      report.ok = false;
      report.error = e.message;
      report.finishedAt = new Date().toISOString();
      await closeDbIfOwned(opts, closeDb);
      e.report = report;
      throw e;
    }
    for (const t of TABLES.filter((x) => x.identity)) {
      await get(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), 1, false)`);
    }
    report.ok = true;
    report.finishedAt = new Date().toISOString();
    log('ENSAIO (--dry-run) concluído: tudo copiado e validado, e então DESFEITO. Nada foi gravado no destino.');
    await closeDbIfOwned(opts, closeDb);
    return report;
  }

  // 6) Arquivos enviados (cópia; os originais ficam onde estão).
  const rows = q('SELECT id, size, mime FROM uploads');
  const files = { total: rows.length, copiados: 0, ausentes: [], tamanhoDiferente: [], origem: uploadsFrom };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-mig-'));
  for (const u of rows) {
    const p = path.join(uploadsFrom, u.id);
    if (!fs.existsSync(p)) { files.ausentes.push(u.id); continue; }
    const tmp = path.join(tmpDir, u.id);
    fs.copyFileSync(p, tmp);
    await storage().put(u.id, tmp, { mime: u.mime });
    const st = await storage().stat(u.id);
    if (!st || st.size !== fs.statSync(p).size) files.tamanhoDiferente.push(u.id);
    else files.copiados++;
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  report.files = files;
  if (files.ausentes.length) report.problems.push(`${files.ausentes.length} arquivo(s) referenciado(s) no banco não existem na pasta de origem (já estavam perdidos).`);
  if (files.tamanhoDiferente.length) report.problems.push(`${files.tamanhoDiferente.length} arquivo(s) com tamanho diferente após a cópia.`);
  report.ok = files.tamanhoDiferente.length === 0;
  report.finishedAt = new Date().toISOString();
  src.close();
  log(`Arquivos: ${files.copiados}/${files.total} copiados, ${files.ausentes.length} ausentes na origem.`);
  await closeDbIfOwned(opts, closeDb);
  return report;
}


/** Compara origem x destino: contagem + checksum de todas as linhas de cada tabela, sequências e busca de texto. */
export async function compareAll({ plan, q, src, report, checks = [], db }) {
  const { get, all } = db;
  for (const t of plan) {
    const sCount = q(`SELECT COUNT(*) AS c FROM ${t.name}`)[0].c;
    const pCount = (await get(`SELECT COUNT(*) AS c FROM ${t.name}`)).c;
    let sSum = 0n;
    for (const row of src.prepare(`SELECT ${t.cols.join(',')} FROM ${t.name}`).iterate()) {
      const r = { ...row };
      if (t.name === 'users') r.username = String(r.username).toLowerCase();
      if (t.name === 'servers') r.system_channel_id = null; // conferido à parte abaixo
      sSum = (sSum + rowDigest(t.cols, r)) % MOD;
    }
    // Destino em lotes por chave (keyset), para não carregar tabelas enormes de uma vez.
    let pSum = 0n;
    const keyExpr = t.pk.map((c) => (t.text?.includes(c) ? `${c} COLLATE "C"` : c));
    let last = null;
    for (;;) {
      const cond = last ? `WHERE (${keyExpr.join(',')}) > (${t.pk.map(() => '?').join(',')})` : '';
      const rows = await all(
        `SELECT ${t.cols.join(',')} FROM ${t.name} ${cond} ORDER BY ${keyExpr.join(',')} LIMIT 2000`,
        ...(last || []),
      );
      if (!rows.length) break;
      for (const r of rows) {
        const rr = { ...r };
        if (t.name === 'servers') rr.system_channel_id = null;
        pSum = (pSum + rowDigest(t.cols, rr)) % MOD;
      }
      const lr = rows.at(-1);
      last = t.pk.map((c) => lr[c]);
      if (rows.length < 2000) break;
    }
    const ok = sCount === pCount && sSum === pSum;
    report.tables[t.name] = { origem: sCount, destino: pCount, checksumIgual: sSum === pSum };
    checks.push({ t: t.name, ok });
    if (!ok) report.problems.push(`${t.name}: origem=${sCount} destino=${pCount} checksum ${sSum === pSum ? 'igual' : 'DIFERENTE'}`);
  }
  // canal do sistema de cada servidor
  const sysSrc = new Map(q('SELECT id, system_channel_id AS c FROM servers').map((r) => [Number(r.id), r.c == null ? null : Number(r.c)]));
  for (const r of await all('SELECT id, system_channel_id AS c FROM servers')) {
    if ((sysSrc.get(r.id) ?? null) !== (r.c ?? null)) report.problems.push(`servers #${r.id}: canal do sistema diferente.`);
  }
  for (const t of plan.filter((x) => x.identity)) {
    const mx = (await get(`SELECT COALESCE(MAX(id), 0) AS m FROM ${t.name}`)).m;
    const next = (await get(`SELECT nextval(pg_get_serial_sequence('${t.name}', 'id')) AS n`)).n;
    if (!(next > mx)) report.problems.push(`${t.name}: sequência (${next}) não está à frente do maior id (${mx}).`);
  }
  const fts = await get('SELECT COUNT(*) AS c FROM messages WHERE search_tsv IS NOT NULL');
  if (fts.c !== report.tables.messages.destino) report.problems.push('Índice de busca de texto incompleto.');
  return report;
}

/** Revalida um destino já migrado contra o SQLite original (ex.: depois da virada, antes de apagar o arquivo antigo). */
export async function validateSqlite({ from, log = (m) => console.log(m) }) {
  const { initDb, get, all } = await import('../server/db.js');
  await initDb();
  const src = new DatabaseSync(from, { readOnly: true });
  const q = (sql, ...p) => src.prepare(sql).all(...p);
  const report = { tables: {}, problems: [] };
  const plan = [];
  for (const t of TABLES) {
    const sCols = q(`PRAGMA table_info(${t.name})`).map((c) => c.name);
    const dst = new Set((await all("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? AND is_generated = 'NEVER'", t.name)).map((r) => r.column_name));
    plan.push({ ...t, cols: sCols.filter((c) => dst.has(c)) });
  }
  await compareAll({ plan, q, src, report, db: { get, all } });
  src.close();
  report.ok = report.problems.length === 0;
  log(report.ok
    ? 'Validação OK: o PostgreSQL contém exatamente os dados do SQLite.'
    : ['DIVERGÊNCIAS:', ...report.problems].join('\n - '));
  return report;
}

async function closeDbIfOwned(opts, closeDb) { if (opts.closeDb !== false) await closeDb(); }

// ---------------------------------------------------------------- linha de comando
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.from) {
    console.log(`Uso: node scripts/migrate-sqlite.js --from <papo.db> [--database-url postgres://...] [--uploads <pasta>] [--dry-run] [--report arquivo.json]
  Sem --database-url usa a variável DATABASE_URL (ou o PGlite de desenvolvimento).`);
    process.exit(2);
  }
  if (args['database-url']) process.env.DATABASE_URL = args['database-url'];
  let report;
  try {
    report = await migrateSqlite({ from: args.from, uploads: args.uploads, dryRun: !!args.dryRun });
  } catch (e) {
    report = e.report || { ok: false, error: e.message };
    console.error('\nMIGRAÇÃO FALHOU — nada foi gravado no destino e o SQLite continua intacto.\n' + e.message);
  }
  const out = args.report || `migration-report-${Date.now()}.json`;
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`Relatório: ${path.resolve(out)}`);
  if (report.ok) {
    console.log(report.dryRun
      ? 'Ensaio OK. Rode de novo sem --dry-run para migrar de verdade.'
      : 'Migração concluída e VALIDADA. O arquivo SQLite foi mantido: guarde-o até confirmar tudo em produção.');
  }
  process.exit(report.ok ? 0 : 1);
}
