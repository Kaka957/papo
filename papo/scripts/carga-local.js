// Teste de carga LOCAL, pronto: sobe um PostgreSQL nativo (embutido) + o servidor do Papo nesta máquina e roda scripts/carga.js.
//   node scripts/carga-local.js [--users 100] [--room 25] [--seconds 30] [--rate 0.5]
// O servidor roda neste processo e o gerador de carga num processo separado (senão disputariam o mesmo event loop).
// Serve para achar gargalos e regressões. Os números dependem desta máquina (cliente de carga, banco e servidor dividem a mesma CPU):
// NÃO são a capacidade de um servidor em produção.
import os from 'node:os';
import { startApp } from '../test/helpers.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const app = await startApp({}, { mail: false });
console.log(`Banco: ${app.kind} · ${os.cpus().length} CPUs (${os.cpus()[0].model.trim()}) · ${(os.totalmem() / 2 ** 30).toFixed(0)} GB RAM · Node ${process.version}`);
let code = 0;
try {
  const args = ['users', 'room', 'seconds', 'rate'].flatMap((k) => (arg('--' + k) ? ['--' + k, arg('--' + k)] : []));
  const out = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./carga.js', import.meta.url)), '--url', app.base, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    c.stdout.on('data', (d) => { buf += d; });
    c.on('error', reject);
    c.on('exit', () => resolve(buf));
  });
  const r = JSON.parse(out.slice(out.indexOf('{')));
  console.log(JSON.stringify(r, null, 2));
  const mem = process.memoryUsage();
  console.log(`Memória do processo (só o servidor): RSS ${(mem.rss / 1048576).toFixed(0)} MB, heap ${(mem.heapUsed / 1048576).toFixed(0)} MB`);
  console.log(`Pool do banco: ${JSON.stringify(app.db.poolStats())}`);
  if (r.errosDoServidor !== 0 || (r.entregas.taxa ?? 0) < 0.999) code = 1;
} catch (e) {
  console.error('Falha no teste de carga:', e.message);
  code = 1;
} finally {
  await app.stop();
}
process.exit(code);
