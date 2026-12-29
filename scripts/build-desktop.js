'use strict';
// Gera o instalador do Papo Desktop (Windows).
//
//   PAPO_API_URL=https://papo.seudominio.com.br  node scripts/build-desktop.js
//
// Variáveis (todas opcionais):
//   PAPO_API_URL      servidor embutido no instalador. Sem isso, o app usa o servidor oficial (desktop/appurl.js: OFFICIAL_SERVER).
//   PAPO_LOCK_SERVER  1 = o app só abre esse servidor (ignora PAPO_API_URL na hora de abrir). Exige PAPO_API_URL.
//   PAPO_ADMIN_KEY_HASH  hash (SHA-256, 64 letras/números) da senha do dono: libera o menu e as ferramentas do dono. Gere com: npm run chave-dono -- SUA_SENHA
//   PAPO_UPDATE_URL   de onde o app instalado busca atualizações (pasta https com latest.yml + instalador), ou "off".
//                     Sem isso: build oficial (sem PAPO_API_URL) usa o canal oficial, o GitHub Releases do projeto
//                     (desktop/updater.js: OFFICIAL_UPDATE_URL); build para outro servidor fica sem atualização automática.
// Argumento: --dir  só empacota a pasta (dist/win-unpacked), sem gerar instaladores (mais rápido, para testes).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { normalizeAppUrl, OFFICIAL_SERVER } = require('../desktop/appurl.js');
const { resolveBuildUpdateUrl } = require('../desktop/updater.js');

const root = path.join(__dirname, '..');
const cfgFile = path.join(root, 'app-config.json');
const original = fs.readFileSync(cfgFile, 'utf8');
const die = (m) => { console.error('\nERRO: ' + m + '\n'); process.exit(1); };

const cfg = { appUrl: '', updateUrl: '', lockServer: false, adminKeyHash: '' };
if (process.env.PAPO_API_URL) {
  try { cfg.appUrl = normalizeAppUrl(process.env.PAPO_API_URL); } catch (e) { die('PAPO_API_URL: ' + e.message); }
  if (/^http:/.test(cfg.appUrl)) console.warn('AVISO: o servidor embutido usa http://localhost: serve só para testes, não para distribuir.');
}
let update;
try { update = resolveBuildUpdateUrl(process.env); } catch (e) { die(e.message); }
cfg.updateUrl = update.url;
if (process.env.PAPO_LOCK_SERVER === '1') {
  if (!cfg.appUrl) die('PAPO_LOCK_SERVER=1 exige PAPO_API_URL.');
  cfg.lockServer = true;
}

if (process.env.PAPO_ADMIN_KEY_HASH) {
  const hsh = process.env.PAPO_ADMIN_KEY_HASH.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hsh)) die('PAPO_ADMIN_KEY_HASH precisa ter 64 letras/números (gere com: npm run chave-dono -- SUA_SENHA).');
  cfg.adminKeyHash = hsh;
}

const args = ['--win'];
if (process.argv.includes('--dir')) args.push('--dir');
if (cfg.updateUrl) args.push('-c.publish.provider=generic', `-c.publish.url=${cfg.updateUrl}`);

console.log('Servidor embutido :', cfg.appUrl || `(nenhum: usa o servidor oficial ${OFFICIAL_SERVER})`);
console.log('Atualização auto. :', {
  official: `canal oficial (GitHub Releases): ${cfg.updateUrl}`,
  env: cfg.updateUrl,
  off: '(desligada: PAPO_UPDATE_URL=off)',
  'custom-server': '(desligada: build para outro servidor; defina PAPO_UPDATE_URL para ligar)',
}[update.source]);
console.log('Servidor travado  :', cfg.lockServer ? 'sim' : 'não');
console.log('Menu do dono      :', cfg.adminKeyHash ? 'liberável com a senha do dono (PAPO_ADMIN_KEY)' : 'desligado para todos');

fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
let status = 1;
try {
  // Chama o CLI pelo Node (sem shell): funciona mesmo com espaços no caminho da pasta.
  const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  if (!fs.existsSync(cli)) die('electron-builder não encontrado. Rode "npm install" nesta pasta primeiro.');
  status = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' }).status ?? 1;
} finally {
  fs.writeFileSync(cfgFile, original); // não deixa o endereço "assado" no repositório
}
process.exit(status);
