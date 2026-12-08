'use strict';
// Publica o instalador gerado em dist/ na pasta de downloads do servidor e atualiza o latest.json
// (que o botão "Baixar" do site e a tela de login leem). Também copia o latest.yml e o .blockmap
// quando existirem (usados pela atualização automática).
//
//   node scripts/publicar-instalador.js --out /var/lib/papo/downloads
//   (sem --out usa a variável DOWNLOADS_DIR ou, na falta dela, papo/data/downloads)
//
// O latest.json é escrito POR ÚLTIMO e de forma atômica: o site nunca aponta para um arquivo que ainda não está lá.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const die = (m) => { console.error('\nERRO: ' + m + '\n'); process.exit(1); };

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const distDir = path.resolve(arg('--dist') || path.join(root, 'dist'));
const outDir = path.resolve(arg('--out') || process.env.DOWNLOADS_DIR || path.join(root, 'papo', 'data', 'downloads'));

const setupName = `Papo-Setup-${version}.exe`;
const portableName = `Papo-portatil-${version}.exe`;
if (!fs.existsSync(path.join(distDir, setupName))) die(`${setupName} não encontrado em ${distDir}. Gere o instalador antes (npm run dist).`);

function sha256(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}
function describe(name) {
  const f = path.join(distDir, name);
  return { file: name, size: fs.statSync(f).size, sha256: sha256(f) };
}

fs.mkdirSync(outDir, { recursive: true });
const copied = [];
const copy = (name) => {
  const src = path.join(distDir, name);
  if (!fs.existsSync(src)) return false;
  const dst = path.join(outDir, name);
  fs.copyFileSync(src, dst + '.tmp');
  fs.renameSync(dst + '.tmp', dst);
  copied.push(name);
  return true;
};

const setup = describe(setupName);
copy(setupName);
copy(setupName + '.blockmap');
const portable = fs.existsSync(path.join(distDir, portableName)) ? describe(portableName) : null;
if (portable) copy(portableName);
copy('latest.yml'); // só existe quando o build foi feito com PAPO_UPDATE_URL

const latest = { version, ...setup, ...(portable ? { portable } : {}), publishedAt: new Date().toISOString() };
const latestFile = path.join(outDir, 'latest.json');
fs.writeFileSync(latestFile + '.tmp', JSON.stringify(latest, null, 2) + '\n');
fs.renameSync(latestFile + '.tmp', latestFile);

console.log(`Publicado na pasta: ${outDir}`);
for (const n of copied) console.log('  ' + n);
console.log('  latest.json');
console.log(`Versão ${version} · instalador ${(setup.size / 1048576).toFixed(1)} MB · SHA-256 ${setup.sha256}`);
