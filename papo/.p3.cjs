const fs = require('fs');
let s = fs.readFileSync('app.js', 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error('não achei: ' + a.slice(0, 80)); s = s.replace(a, b); };
rep("const SPA = /^\/(|entrar|cadastro|app(\/.*)?|convite\/[A-Za-z0-9]{4,32})$/;",
    "const SPA = /^\/(|entrar|cadastro|esqueci-senha|redefinir-senha|verificar-email|app(\/.*)?|convite\/[A-Za-z0-9]{4,32})$/;");
rep("async function serveStatic(req, res, pathname) {", `// ---- Instaladores do app desktop (pasta DOWNLOADS_DIR; veja scripts/publicar-instalador.js)
const DOWNLOAD_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,100}\.(exe|zip|blockmap|yml|json)$/;
async function serveDownload(req, res, name) {
  if (!DOWNLOAD_RE.test(name) || name.includes('..')) return sendJson(res, 404, { error: 'Arquivo não encontrado.' });
  const full = path.resolve(config.downloadsDir, name);
  if (!full.startsWith(config.downloadsDir + path.sep)) return sendJson(res, 404, { error: 'Arquivo não encontrado.' });
  let stat;
  try { stat = await fsp.stat(full); } catch { return sendJson(res, 404, { error: 'Arquivo não encontrado.' }); }
  if (!stat.isFile()) return sendJson(res, 404, { error: 'Arquivo não encontrado.' });
  const json = name.endsWith('.json') || name.endsWith('.yml');
  res.writeHead(200, {
    'Content-Type': json ? (name.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/yaml; charset=utf-8') : 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': json ? 'inline' : \`attachment; filename="\${name.replace(/"/g, '')}"\`,
    'Cache-Control': json ? 'no-cache' : 'public, max-age=3600',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
}

async function serveStatic(req, res, pathname) {`);
rep("    if (fm) {", `    const dm = /^\/downloads\/([^/]+)$/.exec(url.pathname);
    if (dm) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método não permitido.');
      let name;
      try { name = decodeURIComponent(dm[1]); } catch { throw new HttpError(404, 'Arquivo não encontrado.'); }
      return await serveDownload(req, res, name);
    }
    if (fm) {`);
rep("const router = new Router();", `const router = new Router();
// Verificação de saúde (balanceador, monitoramento, Docker). Não exige login e não revela dados.
router.get('/api/health', async () => {
  await get('SELECT 1 AS ok');
  return { ok: true, uptime: Math.round(process.uptime()) };
}, { auth: false });`);
fs.writeFileSync('app.js', s);
