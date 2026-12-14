// Mensagens em navegador real, com duas pessoas: reações rápidas, resposta, edição, mensagem que falha
// (tentar de novo / descartar), várias imagens em galeria, "Esc marca como lido" e atalhos de teclado.
//   PAPO_URL=http://127.0.0.1:3000 node test/e2e/messages.e2e.mjs      (SHOTS_DIR=/pasta salva capturas)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const errors = [];
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };

/** PNG de verdade (cor sólida), para testar o envio de imagens. */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function person(username, displayName) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${username}] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy|Failed to load resource/.test(m.text())) errors.push(`[${username}] ${m.text()}`); });
  return { call, me: me.user, page };
}
const lastMsg = (p) => p.locator('[data-testid="msg"]').last();

try {
  const ana = await person('msg_ana_' + sfx, 'Ana Mensagens');
  const bia = await person('msg_bia_' + sfx, 'Bia Mensagens');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Mensagens ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { channel: outro } = await ana.call('POST', `/api/servers/${server.id}/channels`, { name: 'outro', type: 'text', categoryId: null });
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  const a = ana.page;
  const b = bia.page;
  await a.goto(`${BASE}/app/${server.id}/${text.id}`);
  await b.goto(`${BASE}/app/${server.id}/${text.id}`);
  await a.waitForSelector('[data-testid="composer"]');
  await b.waitForSelector('[data-testid="composer"]');

  // ---------------------------------------------------------------- enviar
  check('botão de enviar escondido com o campo vazio', !(await a.isVisible('[data-testid="send-button"]')));
  await a.fill('[data-testid="composer"]', 'Oi, Bia! Tudo pronto para a reunião?');
  check('botão de enviar aparece quando há texto', await a.isVisible('[data-testid="send-button"]'));
  await a.click('[data-testid="send-button"]');
  await b.waitForSelector('[data-testid="msg"]:has-text("Tudo pronto para a reunião")');
  check('mensagem enviada pelo botão chega em tempo real', true);

  // ---------------------------------------------------------------- reações rápidas
  await b.hover('[data-testid="msg"]:has-text("Tudo pronto")');
  await b.locator('[data-testid="msg"]:has-text("Tudo pronto") [data-testid="quick-react"]').first().click();
  await a.waitForSelector('[data-testid="msg"]:has-text("Tudo pronto") .reaction:not(.add)');
  check('reação rápida aparece para a outra pessoa', (await a.textContent('[data-testid="msg"]:has-text("Tudo pronto") .reaction:not(.add) .count')) === '1');
  await b.hover('[data-testid="msg"]:has-text("Tudo pronto")');
  await b.locator('[data-testid="msg"]:has-text("Tudo pronto") [data-testid="quick-react"]').first().click();
  check('clicar de novo na reação rápida tira a reação', await a.waitForSelector('[data-testid="msg"]:has-text("Tudo pronto") .reaction:not(.add)', { state: 'detached', timeout: 5000 }).then(() => true, () => false));

  // ---------------------------------------------------------------- responder
  await b.hover('[data-testid="msg"]:has-text("Tudo pronto")');
  await b.click('[data-testid="msg"]:has-text("Tudo pronto") .msg-actions [aria-label="Responder"]');
  check('barra de resposta mostra um trecho da mensagem', (await b.textContent('.reply-bar')).includes('Tudo pronto para a reunião'));
  await b.fill('[data-testid="composer"]', 'Tudo pronto!');
  await b.keyboard.press('Enter');
  await a.waitForSelector('[data-testid="msg"]:has-text("Tudo pronto!") .msg-reply');
  check('resposta chega ligada à mensagem original', (await a.textContent('[data-testid="msg"]:has-text("Tudo pronto!") .msg-reply')).includes('Tudo pronto para a reunião'));

  // ---------------------------------------------------------------- editar (↑ no campo vazio)
  await b.click('[data-testid="composer"]');
  await b.keyboard.press('ArrowUp');
  await b.waitForSelector('.edit-box');
  await b.fill('.edit-box', 'Tudo pronto! Levo o café.');
  await b.keyboard.press('Enter');
  await a.waitForSelector('[data-testid="msg"]:has-text("Levo o café") .edited');
  check('↑ edita a última mensagem e a outra pessoa vê "(editado)"', true);
  check('depois de salvar, a caixa de edição fecha para quem editou', await b.waitForSelector('.edit-box', { state: 'detached', timeout: 5000 }).then(() => true, () => false)
    && (await b.textContent('[data-testid="msg"]:has-text("Levo o café") .msg-content')).includes('(editado)'));

  // ---------------------------------------------------------------- mensagem que falha
  let block = true;
  await a.route('**/api/channels/*/messages', (route) => (block && route.request().method() === 'POST' ? route.abort('failed') : route.continue()));
  await a.fill('[data-testid="composer"]', 'Esta vai falhar na primeira vez');
  await a.keyboard.press('Enter');
  await a.waitForSelector('.msg.failed [data-testid="msg-retry"]');
  check('mensagem que falha fica na conversa com o motivo e "Tentar de novo"', (await a.textContent('.msg.failed .msg-failed-bar')).includes('Não foi enviada'));
  await shot(a, 'mensagem-com-erro');
  check('mensagem com erro não aparece para a outra pessoa', (await b.locator('[data-testid="msg"]:has-text("vai falhar")').count()) === 0);
  block = false;
  await a.click('.msg.failed [data-testid="msg-retry"]');
  await b.waitForSelector('[data-testid="msg"]:has-text("vai falhar na primeira vez")');
  await a.waitForSelector('.msg.failed', { state: 'detached', timeout: 5000 });
  check('"tentar de novo" envia e a marca de erro some', (await a.locator('[data-testid="msg"]:has-text("vai falhar na primeira vez")').count()) === 1);
  block = true;
  await a.fill('[data-testid="composer"]', 'Esta vai ser descartada');
  await a.keyboard.press('Enter');
  await a.waitForSelector('.msg.failed [data-testid="msg-discard"]');
  await a.click('.msg.failed [data-testid="msg-discard"]');
  check('"descartar" tira a mensagem da conversa', (await a.locator('[data-testid="msg"]:has-text("vai ser descartada")').count()) === 0);
  block = false;
  await a.unroute('**/api/channels/*/messages');

  // ---------------------------------------------------------------- várias imagens = galeria
  const fileInput = a.locator('.composer-wrap input[type=file]');
  await fileInput.setInputFiles([
    { name: 'azul.png', mimeType: 'image/png', buffer: png(64, 48, [80, 120, 240]) },
    { name: 'verde.png', mimeType: 'image/png', buffer: png(64, 48, [60, 200, 120]) },
  ]);
  await a.waitForFunction(() => document.querySelectorAll('[data-testid="att-chip"]:not(.uploading)').length === 2, null, { timeout: 15000 });
  check('anexos mostram o envio e ficam prontos', true);
  await a.fill('[data-testid="composer"]', 'Duas imagens');
  await a.keyboard.press('Enter');
  await b.waitForSelector('[data-testid="msg"]:has-text("Duas imagens") .att-gallery.g2');
  const loaded = await b.waitForFunction(() => [...document.querySelectorAll('.att-gallery.g2 img')].every((i) => i.complete && i.naturalWidth > 0) && !document.querySelector('.att-gallery .att-image.loading'), null, { timeout: 10000 }).then(() => true, () => false);
  check('duas imagens aparecem em galeria e carregam do outro lado', loaded);
  await shot(b, 'galeria-e-resposta');

  // ---------------------------------------------------------------- "Esc" marca como lido
  await b.click(`[data-testid="channel-${outro.id}"]`);
  await b.waitForSelector('[data-testid="composer"]');
  await a.fill('[data-testid="composer"]', 'Mensagem nova enquanto a Bia estava fora');
  await a.keyboard.press('Enter');
  await b.waitForSelector(`.channel.unread [data-testid="channel-${text.id}"]`, { timeout: 8000 });
  await b.click(`[data-testid="channel-${text.id}"]`);
  await b.waitForSelector('.unread-divider');
  await b.click('[data-testid="composer"]');
  await b.keyboard.press('Escape');
  check('Esc com o campo vazio marca o canal como lido', await b.waitForSelector('.unread-divider', { state: 'detached', timeout: 5000 }).then(() => true, () => false));

  // ---------------------------------------------------------------- atalhos
  await b.keyboard.press('Control+/');
  await b.waitForSelector('.shortcuts-modal');
  check('Ctrl+/ mostra os atalhos de teclado', (await b.textContent('.shortcuts-modal')).includes('Troca rápida'));
  await b.keyboard.press('Escape');

  check('sem erros de JavaScript nas páginas', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
