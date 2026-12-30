// Avatar e banner em navegador real: enviar pela tela de Perfil, salvar, recarregar, ver de outro aparelho,
// trocar (a imagem nova aparece, sem a antiga presa no cache), erros claros (formato e tamanho) e remover.
// Desde a Etapa 6 toda imagem parada passa pela janela de recorte ("Aplicar") e vai como WebP gerado no aparelho.
//   npm run test:e2e -- profile.e2e.mjs
import zlib from 'node:zlib';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };

/** PNG de verdade, w×h, de uma cor só (para conferir que a imagem certa aparece). */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function person(username) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  return { ctx, me: me.user };
}
const openProfile = async (page) => {
  await page.locator('.me-tools .icon-btn').last().click();
  await page.waitForSelector('.settings-overlay');
  await page.click('.settings-tab[data-tab="perfil"]');
  await page.waitForSelector('[data-testid="avatar-input"]', { state: 'attached' });
};
/** Confirma a janela de recorte (Etapa 6) com o enquadramento sugerido. */
const applyCrop = async (page) => {
  await page.waitForSelector('[data-testid="crop-area"]');
  await page.click('.crop-modal .modal-foot button:has-text("Aplicar")');
  await page.waitForSelector('.crop-modal', { state: 'detached' });
};
/** A imagem recortada é recodificada (WebP): a cor pode variar alguns pontos. */
const near = (got, want, tol = 14) => typeof got === 'string' && got.split(',').every((v, i) => Math.abs(Number(v) - want[i]) <= tol);
/** Cor do pixel central da imagem do avatar na barra do usuário (confirma que a imagem certa carregou). */
const avatarColor = (page) => page.evaluate(async () => {
  const scope = document.querySelector('.user-panel') || document;
  const img = [...scope.querySelectorAll('.avatar img')].find((i) => i.src.includes('/files/'));
  if (!img) return null;
  if (!img.complete || !img.naturalWidth) await new Promise((r) => { img.onload = r; img.onerror = r; setTimeout(r, 4000); });
  if (!img.naturalWidth) return 'quebrada';
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const x = c.getContext('2d'); x.drawImage(img, img.naturalWidth / 2, img.naturalHeight / 2, 1, 1, 0, 0, 1, 1);
  return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(',');
});

try {
  const ana = await person('perfil_' + sfx);
  const a = await ana.ctx.newPage();
  await a.goto(BASE + '/app');
  await a.waitForSelector('.me-tools');
  await openProfile(a);

  // ---- erros claros, sem enviar nada
  await a.setInputFiles('[data-testid="avatar-input"]', { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('olá') });
  check('arquivo que não é imagem: erro claro na hora', (await a.innerText('[data-testid="avatar-status"]')).includes('Formato não aceito'));
  await a.setInputFiles('[data-testid="avatar-input"]', { name: 'grande.png', mimeType: 'image/png', buffer: Buffer.alloc(9 * 1048576, 1) });
  check('imagem grande demais: erro claro com o limite', /grande demais .* máximo é 8 MB/.test(await a.innerText('[data-testid="avatar-status"]')));
  await a.setInputFiles('[data-testid="avatar-input"]', { name: 'falsa.png', mimeType: 'image/png', buffer: Buffer.from('isto não é um png de verdade') });
  await a.waitForFunction(() => !/Enviando/.test(document.querySelector('[data-testid="avatar-status"]').innerText));
  const bad = await a.innerText('[data-testid="avatar-status"]');
  check('arquivo corrompido: recusado com mensagem clara no campo', /imagem|formato|arquivo/i.test(bad) && !bad.includes('Pronto'), bad);

  // ---- enviar avatar vermelho e banner azul, salvar
  await a.setInputFiles('[data-testid="avatar-input"]', { name: 'vermelho.png', mimeType: 'image/png', buffer: png(64, 64, [220, 30, 30]) });
  await applyCrop(a);
  await a.waitForFunction(() => document.querySelector('[data-testid="avatar-status"]').innerText.includes('Pronto'));
  await a.setInputFiles('[data-testid="banner-input"]', { name: 'azul.png', mimeType: 'image/png', buffer: png(300, 120, [30, 60, 220]) });
  await applyCrop(a);
  await a.waitForFunction(() => document.querySelector('[data-testid="banner-status"]').innerText.includes('Pronto'));
  check('prévia mostra o banner novo antes de salvar', await a.evaluate(() => !!document.querySelector('.profile-preview .pc-banner img')));
  await a.click('[data-testid="save-profile"]');
  await a.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
  const me1 = await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json();
  check('salvar grava o avatar e o banner na conta', !!me1.user.avatar && !!me1.user.banner);
  await a.keyboard.press('Escape');
  check('avatar novo aparece na hora', near(await avatarColor(a), [220, 30, 30]), await avatarColor(a));

  // ---- recarregar e abrir em outro aparelho
  await a.reload();
  await a.waitForSelector('.me-tools');
  check('depois de recarregar, o avatar continua', near(await avatarColor(a), [220, 30, 30]));
  const other = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const lg = await other.request.post(BASE + '/api/auth/login', { headers: H, data: { username: ana.me.username, password: 'senha-forte-123' } });
  const o = await other.newPage();
  await o.goto(BASE + '/app');
  await o.waitForSelector('.me-tools');
  check('em outro aparelho (nova sessão), o avatar aparece', lg.ok() && near(await avatarColor(o), [220, 30, 30]));
  const banner = await o.request.get(BASE + '/files/' + me1.user.banner);
  check('o banner é servido pelo servidor (não depende de arquivo local)', banner.ok() && /^image\/(webp|png|jpeg)/.test(banner.headers()['content-type'] || ''));

  // ---- trocar o avatar: a imagem nova aparece (id novo, sem cache velho) e a antiga deixa de existir
  await openProfile(a);
  await a.setInputFiles('[data-testid="avatar-input"]', { name: 'verde.png', mimeType: 'image/png', buffer: png(64, 64, [30, 200, 60]) });
  await applyCrop(a);
  await a.waitForFunction(() => document.querySelector('[data-testid="avatar-status"]').innerText.includes('Pronto'));
  await a.click('[data-testid="save-profile"]');
  await a.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
  await a.keyboard.press('Escape');
  check('trocar o avatar: a imagem nova aparece neste aparelho', near(await avatarColor(a), [30, 200, 60]));
  const newId = (await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json()).user.avatar;
  const swapped = await o.waitForFunction((id) => !!document.querySelector(`.user-panel .avatar img[src*="${id}"]`), newId, { timeout: 8000 }).then(() => true, () => false);
  check('trocar o avatar: o outro aparelho recebe a imagem nova sem recarregar', swapped && near(await avatarColor(o), [30, 200, 60]), await avatarColor(o));
  const old = await o.request.get(BASE + '/files/' + me1.user.avatar);
  check('a imagem antiga foi apagada do armazenamento', old.status() === 404, String(old.status()));

  // ---- remover
  await openProfile(a);
  await a.click('.image-drop >> nth=0 >> text=Remover');
  await a.click('[data-testid="save-profile"]');
  await a.waitForFunction(() => document.querySelector('.save-bar')?.classList.contains('hidden'));
  const me2 = await (await ana.ctx.request.get(BASE + '/api/me', { headers: H })).json();
  check('remover o avatar volta ao padrão', me2.user.avatar === null && !!me2.user.banner);
  check('sem avatar, o botão "Remover" some', await a.evaluate(() => document.querySelector('.image-drop .btn.link').classList.contains('hidden')));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
