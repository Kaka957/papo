// Palco da chamada em navegador real: modos (chamada/acoplado/mini), redimensionar e "maximizar" a janela,
// tela cheia, compartilhamento de tela em destaque, microfone refletido do outro lado, recarregar a página no meio
// da chamada e sair ao fechar a janela.
//   PAPO_URL=http://127.0.0.1:3000 node test/e2e/call-layout.e2e.mjs      (ou: npm run test:e2e -- call-layout.e2e.mjs)
// SHOTS=pasta salva capturas de tela de cada tamanho (para conferir o visual).
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch({ fakeMedia: true });
const H = { 'X-Papo': '1', Origin: BASE };
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };

async function person(username) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, call, me: me.user };
}

/** Geometria do palco: todos os blocos dentro da área, proporção 16:9 (ou a do vídeo em destaque), vídeos visíveis. */
const geometry = (page) => page.evaluate(() => {
  const stage = document.querySelector('.call-stage');
  const body = stage.querySelector('.stage-body').getBoundingClientRect();
  const tiles = [...stage.querySelectorAll('.tile')].map((t) => {
    const r = t.getBoundingClientRect();
    const v = t.querySelector('video');
    return {
      key: t.dataset.key, w: r.width, h: r.height, x: r.left, y: r.top, r: r.right, b: r.bottom,
      inSpot: !!t.closest('.stage-spotlight'), inStrip: !!t.closest('.stage-strip'),
      video: v ? { vw: v.videoWidth, vh: v.videoHeight, ew: v.getBoundingClientRect().width, eh: v.getBoundingClientRect().height, paused: v.paused } : null,
    };
  });
  const grid = stage.querySelector('.stage-grid');
  return {
    body: { x: body.left, y: body.top, r: body.right, b: body.bottom, w: body.width, h: body.height },
    stageH: stage.getBoundingClientRect().height,
    mainH: document.querySelector('.main').getBoundingClientRect().height,
    chatVisible: !!document.querySelector('.main-body') && getComputedStyle(document.querySelector('.main-body')).display !== 'none',
    scrolls: grid ? grid.scrollHeight > grid.clientHeight + 2 : false,
    tiles,
  };
});
/** Texto "null"/"undefined"/"NaN" vazado na interface da chamada (ex.: append nativo com item condicional vazio). */
const junk = (page) => page.evaluate(() => {
  const roots = [document.querySelector('.call-stage'), document.querySelector('[data-testid="voice-panel"]')].filter(Boolean);
  return roots.map((r) => r.innerText).join(' ').match(/\b(null|undefined|NaN)\b/g) || [];
});
const near = (a, b, tol = 0.04) => Math.abs(a - b) / b <= tol;
/** Vídeo em tela cheia: caixa, imagem desenhada (object-fit: contain, centralizada) e quadros chegando (não congelou). */
const fsVideo = (page) => page.evaluate(async () => {
  const fe = document.fullscreenElement; const v = fe?.querySelector('video');
  if (!v) return null;
  const r = v.getBoundingClientRect(); const cs = getComputedStyle(v);
  const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
  const cw = v.videoWidth * s; const ch = v.videoHeight * s; // área onde a imagem aparece
  let frames = 0;
  await new Promise((res) => { const t0 = performance.now(); const step = () => { frames++; if (performance.now() - t0 < 1000) v.requestVideoFrameCallback(step); else res(); }; v.requestVideoFrameCallback(step); setTimeout(res, 1500); });
  // Camada de marcações do Friend-PC (Etapa 10): fica de propósito sobre a imagem, para as marcações aparecerem também em
  // tela cheia. Só é aceita se estiver TRANSPARENTE (nenhum pixel pintado, já que ninguém marcou nada) e sem pegar cliques
  // (nenhuma ferramenta ligada); senão conta como algo cobrindo a imagem.
  const layer = fe.querySelector('.fpc-layer'); const lc = layer?.querySelector('canvas');
  let layerClear = !!layer && getComputedStyle(layer).pointerEvents === 'none' && (!lc || getComputedStyle(lc).pointerEvents === 'none');
  if (layerClear && lc?.width && lc.height) { const d = lc.getContext('2d').getImageData(0, 0, lc.width, lc.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) { layerClear = false; break; } }
  // outros elementos por cima do vídeo (barra de ferramentas e nome podem aparecer; a camada transparente acima; nada mais)
  const others = [...fe.querySelectorAll('*')].filter((e) => e !== v && !e.closest('.tile-tools, .tile-label, .tile-badges') && !(layerClear && e.closest('.fpc-layer')) && e.getBoundingClientRect().width > r.width * 0.5 && e.getBoundingClientRect().height > r.height * 0.5 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity !== '0' && !e.contains(v));
  return {
    box: [Math.round(r.width), Math.round(r.height)], screen: [innerWidth, innerHeight], video: [v.videoWidth, v.videoHeight],
    fit: cs.objectFit, pos: cs.objectPosition, filled: Math.max(cw / r.width, ch / r.height) > 0.995,
    ratio: Math.abs(cw / ch - v.videoWidth / v.videoHeight) < 0.01, frames, paused: v.paused, covering: others.map((e) => e.className).slice(0, 3),
  };
});

try {
  const ana = await person('ana_' + sfx);
  const bia = await person('bia_' + sfx);
  const { server } = await ana.call('POST', '/api/servers', { name: 'Palco ' + sfx });
  const voice = server.channels.find((c) => c.type === 'voice');
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});

  const open = async (p) => {
    const page = await p.ctx.newPage();
    await page.goto(`${BASE}/app/${server.id}/${text.id}`);
    await page.waitForSelector(`[data-testid="channel-${voice.id}"]`, { timeout: 15000 });
    return page;
  };
  const a = await open(ana);
  let b = await open(bia);
  const connected = (p) => p.waitForFunction(() => {
    const i = window.__papo?.voice.info();
    return i && i.peers.length === 1 && i.peers[0].state === 'connected';
  }, null, { timeout: 25000 });

  // ---- 1) entrar: a chamada ocupa a área principal (modo "chamada")
  await a.click(`[data-testid="channel-${voice.id}"]`);
  await b.click(`[data-testid="channel-${voice.id}"]`);
  await connected(a); await connected(b);
  let g = await geometry(a);
  check('ao entrar no canal de voz a chamada ocupa a área principal', !g.chatVisible && g.stageH > g.mainH * 0.8, `palco=${Math.round(g.stageH)} main=${Math.round(g.mainH)}`);
  check('nenhum "null/undefined" escrito na chamada (modo chamada)', !(await junk(a)).length, (await junk(a)).join(','));
  check('o estado mostra "conectado" quando a ligação fecha', (await a.evaluate(() => window.__papo.voice.info().status)) === 'ok');

  // ---- 2) câmeras ligadas + redimensionar/maximizar: blocos em 16:9, dentro da área, vídeos tocando
  await a.click('[data-testid="toggle-camera"]');
  await b.click('[data-testid="toggle-camera"]');
  await a.waitForFunction(() => [...document.querySelectorAll('.call-stage .tile video')].filter((v) => v.videoWidth > 0).length >= 2, null, { timeout: 20000 });
  for (const [w, h] of [[1280, 800], [820, 560], [1920, 1040], [1024, 700], [3840, 2000]]) {
    await a.setViewportSize({ width: w, height: h });
    await a.waitForTimeout(350);
    g = await geometry(a);
    const inside = g.tiles.every((t) => t.x >= g.body.x - 1 && t.r <= g.body.r + 1 && (g.scrolls || (t.y >= g.body.y - 1 && t.b <= g.body.b + 1)));
    const ratio = g.tiles.every((t) => near(t.w / t.h, 16 / 9));
    const playing = g.tiles.every((t) => !t.video || (t.video.vw > 0 && t.video.ew > 0 && t.video.eh > 0 && !t.video.paused));
    const big = g.tiles.every((t) => t.w >= Math.min(200, g.body.w - 30));
    check(`janela ${w}x${h}: blocos dentro da área, em 16:9, vídeos tocando`, inside && ratio && playing && big,
      g.tiles.map((t) => `${t.key}:${Math.round(t.w)}x${Math.round(t.h)}`).join(' '));
    await shot(a, `grade-${w}x${h}`);
  }
  await a.setViewportSize({ width: 1280, height: 800 });

  // ---- 3) microfone: silenciar aparece do outro lado
  const anaId = ana.me.id;
  const biaId = bia.me.id;
  await a.keyboard.press('Control+Shift+M');
  const mutedSeen = await b.waitForSelector(`[data-testid="tile-${anaId}:cam"] .tile-label .icon.red`, { timeout: 8000 }).then(() => true, () => false);
  check('silenciar (Ctrl+Shift+M) aparece no bloco do outro lado', mutedSeen);
  await a.keyboard.press('Control+Shift+M');
  const unmutedSeen = await b.waitForSelector(`[data-testid="tile-${anaId}:cam"] .tile-label .icon.red`, { state: 'detached', timeout: 8000 }).then(() => true, () => false);
  check('reativar o microfone também aparece do outro lado', unmutedSeen);

  // ---- 4) compartilhar tela: destaque na proporção do vídeo, em qualquer tamanho de janela
  await b.click('[data-testid="toggle-screen"]');
  await a.waitForSelector(`.stage-spotlight [data-testid="tile-${biaId}:screen"] video`, { timeout: 20000 });
  await a.waitForFunction((k) => document.querySelector(`[data-testid="tile-${k}:screen"] video`)?.videoWidth > 0, biaId, { timeout: 15000 });
  for (const [w, h] of [[1280, 800], [900, 600], [1920, 1040]]) {
    await a.setViewportSize({ width: w, height: h });
    await a.waitForTimeout(400);
    g = await geometry(a);
    const spot = g.tiles.find((t) => t.inSpot);
    const vr = spot.video.vw / spot.video.vh;
    const fits = spot.x >= g.body.x - 1 && spot.r <= g.body.r + 1 && spot.y >= g.body.y - 1 && spot.b <= g.body.b + 1;
    check(`tela em destaque ${w}x${h}: na proporção real (${spot.video.vw}x${spot.video.vh}) e dentro da área`, fits && near(spot.w / spot.h, vr, 0.03) && spot.w > 300,
      `${Math.round(spot.w)}x${Math.round(spot.h)}`);
    await shot(a, `tela-destaque-${w}x${h}`);
    if (w === 1280) check('nenhum "null/undefined" escrito na chamada (com tela em destaque)', !(await junk(a)).length, (await junk(a)).join(','));
  }
  await a.setViewportSize({ width: 1280, height: 800 });

  // ---- 5) tela cheia do bloco e fim do compartilhamento enquanto em tela cheia
  const screenTile = `[data-testid="tile-${biaId}:screen"]`;
  await a.hover(screenTile);
  await a.click(`${screenTile} .tile-tool[aria-label="Tela cheia"]`);
  const fsOn = await a.waitForFunction((k) => document.fullscreenElement?.dataset.key === `${k}:screen`, biaId, { timeout: 5000 }).then(() => true, () => false);
  check('tela cheia do compartilhamento', fsOn);
  if (fsOn) {
    const fsGeo = await a.evaluate(() => { const r = document.fullscreenElement.getBoundingClientRect(); const v = document.fullscreenElement.querySelector('video').getBoundingClientRect(); return { w: r.width, h: r.height, vw: v.width, vh: v.height, iw: innerWidth, ih: innerHeight }; });
    check('em tela cheia o vídeo ocupa a tela inteira', fsGeo.w >= fsGeo.iw - 2 && fsGeo.h >= fsGeo.ih - 2 && fsGeo.vw >= fsGeo.iw - 2, JSON.stringify(fsGeo));
    await shot(a, 'tela-cheia-bloco');
    let fv = await fsVideo(a);
    check('tela cheia: a imagem preenche a tela na proporção original, centralizada, sem esticar nem cortar',
      fv && fv.fit === 'contain' && fv.pos === '50% 50%' && fv.filled && fv.ratio && fv.box[0] >= fv.screen[0] - 2 && fv.box[1] >= fv.screen[1] - 2, JSON.stringify(fv));
    check('tela cheia: o vídeo continua chegando (sem congelar) e nada cobre a imagem', fv && fv.frames >= 8 && !fv.paused && !fv.covering.length, JSON.stringify({ frames: fv?.frames, covering: fv?.covering }));
    const fsLabel = await a.getAttribute(`${screenTile} .tile-tool.fs-tool`, 'aria-label');
    check('tela cheia: o botão do bloco vira "Sair da tela cheia"', fsLabel === 'Sair da tela cheia', fsLabel);
    for (const [w, h] of [[900, 600], [1920, 1080], [1366, 768]]) {
      await a.setViewportSize({ width: w, height: h });
      await a.waitForTimeout(350);
      fv = await fsVideo(a);
      check(`tela cheia + janela muda para ${w}x${h}: continua preenchendo na proporção`, fv && fv.filled && fv.ratio && fv.box[0] >= w - 2 && fv.box[1] >= h - 2 && fv.frames >= 8, JSON.stringify(fv));
    }
    await a.setViewportSize({ width: 1280, height: 800 });
    // sair da tela cheia pelo botão: volta para a chamada com a tela em destaque, tocando
    await a.click(`${screenTile} .tile-tool.fs-tool`);
    await a.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
    await a.waitForTimeout(350);
    g = await geometry(a);
    const back = g.tiles.find((t) => t.inSpot);
    const moving = await a.evaluate((k) => new Promise((res) => { const v = document.querySelector(`[data-testid="tile-${k}:screen"] video`); let n = 0; const t0 = performance.now(); const step = () => { n++; if (performance.now() - t0 < 1000) v.requestVideoFrameCallback(step); else res(n); }; v.requestVideoFrameCallback(step); setTimeout(() => res(n), 1500); }), biaId);
    check('sair da tela cheia: volta à chamada com a tela em destaque, na proporção e tocando', back?.key === `${biaId}:screen` && near(back.w / back.h, back.video.vw / back.video.vh, 0.03) && moving >= 8 && !(await a.evaluate(() => document.body.innerText.includes('Sair da tela cheia'))),
      `${Math.round(back?.w)}x${Math.round(back?.h)} quadros=${moving}`);

    // tela cheia "dentro" da tela cheia: chamada inteira -> só o bloco -> volta para a chamada -> sai
    await a.click('.stage-fs-btn');
    await a.waitForFunction(() => document.fullscreenElement?.classList.contains('call-stage'), null, { timeout: 5000 });
    await a.hover(screenTile);
    await a.click(`${screenTile} .tile-tool.fs-tool`);
    const nestedIn = await a.waitForFunction((k) => document.fullscreenElement?.dataset.key === `${k}:screen`, biaId, { timeout: 5000 }).then(() => true, () => false);
    fv = await fsVideo(a);
    await a.click(`${screenTile} .tile-tool.fs-tool`);
    const nestedBack = await a.waitForFunction(() => document.fullscreenElement?.classList.contains('call-stage'), null, { timeout: 5000 }).then(() => true, () => false);
    await a.click('.stage-fs-btn');
    const nestedOut = await a.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 }).then(() => true, () => false);
    check('tela cheia aninhada: chamada → bloco (ocupa tudo) → volta à chamada → sai', nestedIn && fv?.filled && nestedBack && nestedOut, JSON.stringify({ nestedIn, nestedBack, nestedOut, filled: fv?.filled }));
  }
  // quem compartilha a tela inteira não vê a própria tela dentro dela (efeito "espelho infinito"): prévia escondida
  const own = `[data-testid="tile-${biaId}:screen"]`;
  const ownOff = await b.evaluate((sel) => { const t = document.querySelector(sel); return t ? { off: t.classList.contains('preview-off'), video: !!t.querySelector('video'), btn: !!t.querySelector('[data-testid="show-own-preview"]') } : null; }, own);
  if (ownOff?.off) {
    check('quem compartilha a tela inteira: a própria prévia fica escondida, com "Mostrar prévia"', ownOff.btn, JSON.stringify(ownOff));
    await b.click('[data-testid="show-own-preview"]');
    const shown = await b.waitForFunction((sel) => !document.querySelector(sel)?.classList.contains('preview-off') && !!document.querySelector(sel + ' video'), own, { timeout: 5000 }).then(() => true, () => false);
    check('"Mostrar prévia" mostra a própria tela', shown);
    await b.hover(own);
    await b.click(`${own} .tile-tool[aria-label="Esconder a prévia"]`);
    check('"Esconder a prévia" volta a esconder', await b.waitForFunction((sel) => document.querySelector(sel)?.classList.contains('preview-off'), own, { timeout: 5000 }).then(() => true, () => false));
  } else console.log('INFO a captura de teste não se apresenta como "tela inteira":', JSON.stringify(ownOff));
  // acoplada e baixa: os participantes vão para uma coluna ao lado e a tela em destaque fica maior
  await a.click('.stage-mode-btn');
  await a.setViewportSize({ width: 1280, height: 640 });
  await a.waitForTimeout(400);
  const side = await a.evaluate(() => { const f = document.querySelector('.stage-focus'); const s = document.querySelector('.stage-spotlight .tile')?.getBoundingClientRect(); return { side: !!f?.classList.contains('side'), w: Math.round(s?.width || 0), h: Math.round(s?.height || 0) }; });
  await shot(a, 'acoplado-com-tela');
  check('acoplada e baixa: participantes ao lado e destaque legível', side.side && side.w >= 300, JSON.stringify(side));
  await a.setViewportSize({ width: 1280, height: 800 });
  await a.click('.stage-mode-btn');
  await b.click('[data-testid="toggle-screen"]');
  const fsOff = await a.waitForFunction(() => !document.fullscreenElement, null, { timeout: 8000 }).then(() => true, () => false);
  const gone = await a.waitForSelector(screenTile, { state: 'detached', timeout: 8000 }).then(() => true, () => false);
  check('quando a pessoa para de compartilhar, sai da tela cheia e o bloco some', fsOff && gone);

  // ---- 6) tela cheia da chamada inteira
  await a.click('.stage-fs-btn');
  const stageFs = await a.waitForFunction(() => document.fullscreenElement?.classList.contains('call-stage'), null, { timeout: 5000 }).then(() => true, () => false);
  if (stageFs) {
    await a.waitForTimeout(300);
    g = await geometry(a);
    check('chamada em tela cheia: blocos dentro e em 16:9', g.tiles.every((t) => near(t.w / t.h, 16 / 9) && t.r <= g.body.r + 1 && t.b <= g.body.b + 1));
    await shot(a, 'tela-cheia-chamada');
    await a.click('.stage-fs-btn');
    await a.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 }).catch(() => {});
  } else check('chamada em tela cheia', false);

  // ---- 7) modos: mostrar a conversa (acoplado), clicar num canal de texto, mini e voltar
  await a.click('.stage-mode-btn');
  g = await geometry(a);
  check('"mostrar a conversa": a chamada fica acima da conversa', g.chatVisible && g.stageH < g.mainH * 0.75, `palco=${Math.round(g.stageH)} main=${Math.round(g.mainH)}`);
  await shot(a, 'acoplado');
  check('nenhum "null/undefined" escrito na chamada (acoplada)', !(await junk(a)).length, (await junk(a)).join(','));
  await a.click('.stage-mode-btn'); // volta ao modo chamada
  await a.click(`[data-testid="channel-${text.id}"]`).catch(async () => { await a.click(`text=${text.name}`); });
  await a.waitForTimeout(200);
  check('ir para um canal de texto deixa a chamada acoplada', (await a.evaluate(() => window.__papo.voice.info().mode)) === 'docked');
  // altura do modo acoplado ajustável pela borda
  const before = (await geometry(a)).stageH;
  const handle = await a.locator('.stage-resize').boundingBox();
  await a.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await a.mouse.down(); await a.mouse.move(handle.x + handle.width / 2, handle.y + 120, { steps: 5 }); await a.mouse.up();
  const after = (await geometry(a)).stageH;
  check('arrastar a borda aumenta a altura da chamada acoplada', after > before + 80, `${Math.round(before)} -> ${Math.round(after)}`);
  await a.click('.stage-min-btn');
  // Espera o palco terminar de encolher (a medição logo após o clique às vezes pegava a altura antiga).
  await a.waitForFunction(() => window.__papo.voice.info().mode === 'mini'
    && document.querySelector('.call-stage').getBoundingClientRect().height < 260, null, { timeout: 3000 }).catch(() => {});
  check('minimizar deixa a chamada compacta', (await a.evaluate(() => window.__papo.voice.info().mode)) === 'mini' && (await geometry(a)).stageH < 260);
  await shot(a, 'mini');
  check('nenhum "null/undefined" escrito na chamada (minimizada)', !(await junk(a)).length, (await junk(a)).join(','));
  await a.click(`[data-testid="channel-${voice.id}"]`);
  check('clicar no canal de voz de novo volta para a chamada grande', (await a.evaluate(() => window.__papo.voice.info().mode)) === 'full');

  // ---- 8) recarregar a página no meio da chamada e entrar de novo: liga de novo sem travar
  await b.reload();
  await b.waitForSelector(`[data-testid="channel-${voice.id}"]`, { timeout: 15000 });
  const left = await a.waitForFunction(() => (window.__papo.voice.info()?.peers.length ?? 1) === 0, null, { timeout: 8000 }).then(() => true, () => false);
  check('recarregar a página tira a pessoa da chamada na hora (sem "fantasma")', left);
  await b.click(`[data-testid="channel-${voice.id}"]`);
  await connected(a); await connected(b);
  const vb = await b.waitForFunction(() => [...document.querySelectorAll('.call-stage .tile video')].some((v) => v.videoWidth > 0), null, { timeout: 15000 }).then(() => true, () => false);
  check('depois de recarregar e entrar de novo, a ligação volta e o vídeo de quem está com câmera aparece', vb);

  // ---- 9) fechar a janela sai da chamada imediatamente
  await b.close();
  const closed = await a.waitForFunction(() => (window.__papo.voice.info()?.peers.length ?? 1) === 0, null, { timeout: 4000 }).then(() => true, () => false);
  check('fechar a janela tira a pessoa da chamada em poucos segundos', closed);
  b = null;
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
