// Migrations versionadas: arquivos server/migrations/NNN_nome.sql aplicados em ordem, uma única vez.
// Cada arquivo roda numa transação; o checksum detecta arquivos já aplicados que foram alterados.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const LOCK_KEY = 727_001; // "papo" — trava consultiva: só uma instância migra por vez

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function listMigrations() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      // O checksum ignora o fim de linha: o mesmo commit vem com LF no Linux (Render) e com CRLF numa cópia do
      // Windows com core.autocrlf. Sem isto, rodar o Papo (ou "npm run admin") do Windows contra o banco de produção
      // recusava o banco dizendo que as migrations tinham sido alteradas.
      const lf = sql.replace(/\r\n/g, '\n');
      const checksum = sha256(lf);
      // Também vale o checksum que uma cópia com CRLF já gravou (bancos de desenvolvimento criados no Windows).
      return { version: file.slice(0, 3), file, sql, checksum, accepted: new Set([checksum, sha256(lf.replace(/\n/g, '\r\n'))]) };
    });
}

export async function migrate({ exec, query, tx }) {
  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY, file TEXT NOT NULL, checksum TEXT NOT NULL, applied_at BIGINT NOT NULL)`);
  const applied = [];
  await tx(async () => {
    // Trava vale até o fim da transação (xact), então outra instância espera e depois vê tudo já aplicado.
    await query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    const done = new Map((await query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]));
    for (const m of listMigrations()) {
      if (done.has(m.version)) {
        if (!m.accepted.has(done.get(m.version))) {
          throw new Error(`A migration ${m.file} já foi aplicada e foi ALTERADA depois. Crie uma nova migration em vez de editar uma antiga.`);
        }
        continue;
      }
      await exec(m.sql);
      await query('INSERT INTO schema_migrations (version, file, checksum, applied_at) VALUES ($1,$2,$3,$4)',
        [m.version, m.file, m.checksum, Date.now()]);
      applied.push(m.file);
    }
  });
  if (applied.length) console.log(`[banco] migrations aplicadas: ${applied.join(', ')}`);
  return applied;
}
