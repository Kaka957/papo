// Central de downloads do SITE institucional (site/index.html#baixar) em navegador real, servida por um servidor
// estático local com a mesma CSP do site publicado (site/vercel.json). Nada vai para a internet:
//  - config.js é trocado para apontar o app para o PAPO de teste local (PAPO_URL);
//  - a consulta ao GitHub Releases é SIMULADA (resposta fixa, no formato da API) ou derrubada de propósito.
// Confere: cartões de Android e iPhone com botões que levam a /instalar do app (e a página abre), status certos,
// aviso para iPhone fora do Safari, dica no celular, bloco do Windows com versão/tamanho/SHA-256 e o plano B sem
// a API, perguntas atualizadas, links internos, imagens, sem erro de JavaScript nem violação de CSP, e as larguras
// 360, 390, 430, 768, 1024, 1366, 1440 e 1920 sem rolagem lateral. SHOTS=pasta salva capturas.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'site');
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false }); };

// Cabeçalhos do site publicado (vercel.json), para a CSP valer igual.
const vercel = JSON.parse(fs.readFileSync(path.join(SITE, 'vercel.json'), 'utf8'));
const HEADERS = Object.fromEntries(vercel.headers.find((x) => x.source === '/(.*)').headers.map((x) => [x.key, x.value]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.json': 'application/json', '.xml': 'application/xml' };
const site = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/config.js') { // o app do teste, em vez do endereço oficial
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES['.js'] });
    return res.end(`window.PAPO_SITE = { appUrl: ${JSON.stringify(BASE)}, supportEmail: '' };`);
  }
  const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
  const full = path.resolve(SITE, '.' + rel);
  if (!full.startsWith(SITE + path.sep) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404, HEADERS); return res.end('404'); }
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const S = `http://127.0.0.1:${site.address().port}`;

// Resposta no formato da GitHub Releases API (SIMULADA: números de exemplo, não são da versão publicada).
const RELEASE = {
  tag_name: 'v9.9.9', published_at: '2026-12-01T12:00:00Z',
  assets: [
    { name: 'Papo-Setup-9.9.9.exe', size: 83886080, browser_download_url: 'https://github.com/Kaka957/papo/releases/download/v9.9.9/Papo-Setup-9.9.9.exe', digest: 'sha256:' + 'a'.repeat(64) },
    { name: 'Papo-portatil-9.9.9.exe', size: 83000000, browser_download_url: 'https://github.com/Kaka957/papo/releases/download/v9.9.9/Papo-portatil-9.9.9.exe', digest: 'sha256:' + 'b'.repeat(64) },
  ],
};
const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1',
};

const browser = await launch();
const errors = [];
async function open({ ua, width = 1366, github = 'ok' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', ...(ua ? { userAgent: ua, isMobile: true, hasTouch: true } : {}) });
  await ctx.route('https://api.github.com/**', (route) => (github === 'ok'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(RELEASE) })
    : route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"indisponível"}' })));
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('console', (m) => { if (m.type() === 'error' && !/Erro ao carregar o download do PAPO|Failed to load resource: the server responded with a status of 503/.test(m.text())) errors.push(m.text()); });
  await pg.goto(S + '/#baixar');
  return { ctx, pg };
}
const noSideScroll = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const showAll = (pg) => pg.evaluate(() => { for (const e of document.querySelectorAll('.reveal')) e.classList.add('in'); });

try {
  // ------------------------------------------------------------------ computador, GitHub respondendo
  {
    const { ctx, pg } = await open();
    await pg.waitForSelector('[data-download] [data-ver]:not([hidden])', { timeout: 10000 });
    const win = await pg.evaluate(() => ({
      ver: document.querySelector('[data-ver]').textContent,
      setup: document.querySelector('[data-file="setup"] [data-dl]').href,
      info: document.querySelector('[data-file="setup"] [data-info]').textContent,
      hash: document.querySelector('[data-file="setup"] [data-hash]').textContent,
    }));
    check('Windows (GitHub simulado): versão, link direto do instalador, nome, tamanho e SHA-256', win.ver === 'versão 9.9.9' && win.setup === RELEASE.assets[0].browser_download_url && win.info.includes('Papo-Setup-9.9.9.exe') && win.info.includes('80,0 MB') && win.hash.includes('a'.repeat(64)), JSON.stringify(win));
    const st = await pg.evaluate(() => [...document.querySelectorAll('.dc-nav a')].map((a) => a.innerText.replace(/\s+/g, ' ').trim()));
    check('menu da central: Windows e Navegador "Disponível", Android "Pelo navegador", iPhone "Pelo Safari"', JSON.stringify(st) === JSON.stringify(['Windows Disponível', 'Navegador Disponível', 'Android Pelo navegador', 'iPhone Pelo Safari']), JSON.stringify(st));
    const body = await pg.locator('#baixar').innerText();
    check('não sobrou "Em desenvolvimento" nem "Em preparação" na central', !/Em desenvolvimento|Em preparação/.test(body));
    const links = await pg.evaluate(() => ({
      android: document.querySelector('#android .dc-app-get a').href,
      iphone: document.querySelector('#iphone .dc-app-get a').href,
      anchors: ['#windows', '#navegador', '#android', '#iphone', '#celular', '#verificar'].filter((a) => !document.querySelector(a)),
      navTargets: [...document.querySelectorAll('.dc-nav a')].map((a) => a.getAttribute('href')).filter((h) => !document.querySelector(h)),
      host: [...document.querySelectorAll('.dc-mobile-foot [data-app-host]')].map((e) => e.textContent),
    }));
    check('botões de Android e iPhone levam à página de instalação do app, já na aba de cada um (/instalar?aparelho=)', links.android === BASE + '/instalar?aparelho=android' && links.iphone === BASE + '/instalar?aparelho=iphone', JSON.stringify(links));
    check('âncoras da central existem (nenhum link interno quebrado)', links.anchors.length === 0 && links.navTargets.length === 0, JSON.stringify(links));
    check('endereço oficial do app escrito por extenso no rodapé dos cartões', links.host[0] === new URL(BASE).host, JSON.stringify(links.host));
    const imgs = await pg.evaluate(async () => {
      const list = [...document.querySelectorAll('#baixar img, .dc-preview img')];
      for (const i of list) { i.loading = 'eager'; if (!i.complete) await new Promise((r) => { i.onload = i.onerror = r; }); }
      return list.map((i) => [i.getAttribute('src'), i.naturalWidth]);
    });
    check('imagens da central carregam (ícone do app incluído)', imgs.length > 0 && imgs.every(([, w]) => w > 0) && imgs.some(([s]) => s === 'img/app-icon.png'), JSON.stringify(imgs));
    check('iPhone fora do celular: aviso de "outro navegador" escondido', !(await pg.isVisible('#iphone [data-ios-other]')));
    const faq = await pg.evaluate(() => [...document.querySelectorAll('details summary')].map((s) => s.textContent));
    check('perguntas novas: "Como instalo no celular?" e "O PAPO no celular se atualiza sozinho?"', faq.includes('Como instalo no celular?') && faq.includes('O PAPO no celular se atualiza sozinho?'));
    const mobileFaq = await pg.evaluate(() => [...document.querySelectorAll('details')].find((d) => d.querySelector('summary').textContent === 'Existe aplicativo para celular?').querySelector('p').textContent);
    check('"Existe aplicativo para celular?" responde com a instalação sem loja (e não mais "ainda não existe")', mobileFaq.startsWith('Sim, sem loja de aplicativos.') && !mobileFaq.includes('Ainda não existe'));
    // o botão leva mesmo à página do app
    await showAll(pg);
    await Promise.all([pg.waitForURL(BASE + '/instalar?aparelho=android'), pg.click('#android .dc-app-get a')]);
    check('tocar em "Instalar no Android" abre /instalar do app na aba Android (mesmo no computador)', (await pg.title()) === 'Instalar o PAPO' && (await pg.getAttribute('[data-tab="android"]', 'aria-pressed')) === 'true');
    await ctx.close();
  }

  // ------------------------------------------------------------------ GitHub fora do ar: plano B continua
  {
    const { ctx, pg } = await open({ github: 'falha' });
    await pg.waitForSelector('[data-state]:has-text("Não foi possível consultar")', { timeout: 10000 });
    const href = await pg.getAttribute('[data-file="setup"] [data-dl]', 'href');
    check('GitHub indisponível (simulado): botões levam à página oficial de versões, sem link quebrado', href === 'https://github.com/Kaka957/papo/releases/latest');
    await ctx.close();
  }

  // ------------------------------------------------------------------ celulares (identificação simulada)
  {
    const { ctx, pg } = await open({ ua: UA.android, width: 412 });
    check('Android: dica "Você está num celular" aparece com o link para os cartões do celular', await pg.isVisible('[data-mobile-hint]') && (await pg.getAttribute('[data-mobile-hint] a[href="#celular"]', 'href')) === '#celular');
    check('Android: o aviso do iPhone fica escondido', !(await pg.isVisible('#iphone [data-ios-other]')));
    await showAll(pg);
    await pg.locator('#android').scrollIntoViewIfNeeded();
    await shot(pg, 'site-android-412');
    await ctx.close();
  }
  for (const [nome, ua, warn] of [['Safari', UA.iphone, false], ['Chrome', UA.iphoneChrome, true]]) {
    const { ctx, pg } = await open({ ua, width: 390 });
    check(`iPhone no ${nome}: aviso "Abra este site no Safari" ${warn ? 'aparece' : 'não aparece'}`, (await pg.isVisible('#iphone [data-ios-other]')) === warn);
    if (warn) { await showAll(pg); await pg.locator('#iphone').scrollIntoViewIfNeeded(); await shot(pg, 'site-iphone-chrome-390'); }
    await ctx.close();
  }

  // ------------------------------------------------------------------ larguras
  {
    const { ctx, pg } = await open();
    await showAll(pg);
    for (const w of [360, 390, 430, 768, 1024, 1366, 1440, 1920]) {
      await pg.setViewportSize({ width: w, height: 900 });
      await pg.waitForTimeout(120);
      const cards = await pg.evaluate(() => ['#android', '#iphone'].map((id) => { const r = document.querySelector(id).getBoundingClientRect(); return r.width > 200 && r.left >= -1 && r.right <= window.innerWidth + 1; }));
      check(`site em ${w} px: sem rolagem lateral e cartões de Android e iPhone inteiros na tela`, await noSideScroll(pg) && cards.every(Boolean), JSON.stringify(cards));
      if ([360, 768, 1366, 1920].includes(w)) { await pg.locator('#celular').scrollIntoViewIfNeeded(); await shot(pg, `site-celular-${w}`); }
    }
    await ctx.close();
  }

  check('nenhum erro de JavaScript nem violação de CSP no site', errors.length === 0, errors.slice(0, 5).join(' | '));
} finally {
  await browser.close();
  site.close();
}
process.exit(ok() ? 0 : 1);
