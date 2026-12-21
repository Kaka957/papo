// Rich Presence com imagens, em navegador real:
//  - "Jogando Factorio" (jogo do catálogo) aparece para outra pessoa com a capa oficial, servida pelo servidor do Papo
//    (o executor usa uma "loja" falsa local no lugar do CDN da Steam);
//  - jogo fora do catálogo: sem imagem inventada, só o ícone do Papo;
//  - imagem enviada (ícone do programa / capa do álbum, como o app do Windows faz) aparece no cartão;
//  - cartões sem quebrar o layout em telas pequenas.
//   npm run test:e2e -- activity-art.e2e.mjs
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function person(username) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => (await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data })).json();
  return { ctx, call, me: me.user, page: await ctx.newPage() };
}
// Define a atividade pelo mesmo módulo que o app usa (como a detecção do app do Windows faria).
const setActivity = (page, a) => page.evaluate((x) => import('/js/activity.js').then((m) => m.setManual(x)), a);
const cardArt = (page) => page.evaluate(() => {
  const box = document.querySelector('[data-testid="profile-card"] .ac-art');
  const img = box?.querySelector('img');
  return { has: !!img, cover: box?.classList.contains('cover') || false, loaded: !!img && img.complete && img.naturalWidth > 0, src: img?.getAttribute('src') || '', icon: !!box?.querySelector('svg') };
});
const openCard = async (b, id) => {
  await b.keyboard.press('Escape');
  await b.click(`[data-testid="member-${id}"]`);
  await b.waitForSelector('[data-testid="profile-card"] .activity-card');
};

try {
  const ana = await person('art_ana_' + sfx);
  const bia = await person('art_bia_' + sfx);
  const { server } = await ana.call('POST', '/api/servers', { name: 'Capas ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  const a = ana.page;
  const b = bia.page;
  await a.goto(`${BASE}/app/${server.id}/${text.id}`);
  await b.goto(`${BASE}/app/${server.id}/${text.id}`);
  await a.waitForSelector('[data-testid="me-button"]');
  await b.waitForSelector(`[data-testid="member-${ana.me.id}"]`);

  // jogo do catálogo: capa oficial
  await setActivity(a, { type: 'playing', name: 'Factorio', startedAt: Date.now() - 60_000 });
  await b.waitForFunction((id) => (document.querySelector(`[data-testid="member-${id}"] .activity-line`)?.textContent || '').includes('Factorio'), ana.me.id, { timeout: 8000 });
  await openCard(b, ana.me.id);
  await b.waitForFunction(() => document.querySelector('[data-testid="profile-card"] .ac-art img')?.complete, null, { timeout: 8000 }).catch(() => {});
  let art = await cardArt(b);
  check('jogo do catálogo: o cartão mostra a capa oficial, carregada pelo servidor do Papo', art.has && art.cover && art.loaded && art.src === '/api/art/steam/427520', JSON.stringify(art));

  // jogo fora do catálogo: nada de imagem "parecida"
  await setActivity(a, { type: 'playing', name: 'Meu Jogo Indie ' + sfx });
  await b.waitForFunction((id) => (document.querySelector(`[data-testid="member-${id}"] .activity-line`)?.textContent || '').includes('Indie'), ana.me.id, { timeout: 8000 });
  await openCard(b, ana.me.id);
  art = await cardArt(b);
  check('jogo fora do catálogo: sem imagem inventada (ícone do Papo)', !art.has && art.icon, JSON.stringify(art));

  // imagem enviada (ícone do programa), como o app do Windows faz
  await setActivity(a, { type: 'using', name: 'Blender', startedAt: Date.now(), image: PNG, source: 'auto' });
  await b.waitForFunction((id) => (document.querySelector(`[data-testid="member-${id}"] .activity-line`)?.textContent || '').includes('Usando Blender'), ana.me.id, { timeout: 8000 });
  await openCard(b, ana.me.id);
  await b.waitForFunction(() => document.querySelector('[data-testid="profile-card"] .ac-art img')?.complete, null, { timeout: 8000 }).catch(() => {});
  art = await cardArt(b);
  check('"Usando Blender" com o ícone do programa enviado pelo app', art.has && !art.cover && art.loaded && /^\/api\/activity-art\/[a-f0-9]{32}$/.test(art.src), JSON.stringify(art));

  // música com capa do álbum
  await setActivity(a, { type: 'listening', name: 'Aquarela', details: 'de Toquinho', app: 'Spotify', image: PNG, source: 'auto' });
  await b.waitForFunction((id) => (document.querySelector(`[data-testid="member-${id}"] .activity-line`)?.textContent || '').includes('Aquarela'), ana.me.id, { timeout: 8000 });
  await openCard(b, ana.me.id);
  art = await cardArt(b);
  const cardText = await b.innerText('[data-testid="profile-card"] .activity-card');
  check('música: capa do álbum, nome e artista; sem barra de tempo quando o app não informa a duração',
    art.has && cardText.includes('Aquarela') && cardText.includes('Toquinho') && (await b.locator('[data-testid="profile-card"] .ac-progress').count()) === 0, cardText.replace(/\s+/g, ' '));

  // telas pequenas: o cartão não estoura a largura
  await setActivity(a, { type: 'playing', name: 'Factorio', startedAt: Date.now() - 60_000 });
  for (const [w, h] of [[390, 800], [1280, 720]]) {
    await a.setViewportSize({ width: w, height: h });
    await a.goto(`${BASE}/app/${server.id}/${text.id}`);
    await a.waitForSelector('[data-testid="me-button"]', { state: 'attached' });
    const overflow = await a.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(`${w}x${h}: sem rolagem lateral com a atividade com capa`, !overflow);
  }
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
