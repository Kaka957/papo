// Chamada de verdade entre dois navegadores (WebRTC): confere que o áudio e o vídeo CHEGAM de um lado ao outro.
// Usa câmera e microfone de teste do Chrome. Rode com:  PAPO_URL=http://127.0.0.1:3000 node test/e2e/webrtc.e2e.mjs
// Limite: os dois navegadores estão na mesma máquina (conexão direta local). Isto NÃO prova que chamadas atravessam NAT/firewall:
// isso depende do coturn configurado (veja docs/PUBLICACAO.md).
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch({ fakeMedia: true });
const H = { 'X-Papo': '1', Origin: BASE };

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
  return { ctx, call };
}

try {
  const ana = await person('ana_' + sfx);
  const bia = await person('bia_' + sfx);
  const { server } = await ana.call('POST', '/api/servers', { name: 'Teste de chamada' });
  const voice = server.channels.find((c) => c.type === 'voice');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});

  const open = async (p) => {
    const page = await p.ctx.newPage();
    await page.goto(`${BASE}/app/${server.id}/${server.channels.find((c) => c.type === 'text').id}`);
    await page.waitForSelector(`[data-testid="channel-${voice.id}"]`, { timeout: 15000 });
    return page;
  };
  const a = await open(ana);
  const b = await open(bia);
  await a.click(`[data-testid="channel-${voice.id}"]`);
  await a.waitForSelector('[data-testid="voice-panel"]', { timeout: 10000 });
  await b.click(`[data-testid="channel-${voice.id}"]`);
  await b.waitForSelector('[data-testid="voice-panel"]', { timeout: 10000 });

  const connected = (p) => p.waitForFunction(() => {
    const i = window.__papo?.voice.info();
    return i && i.peers.length === 1 && i.peers[0].state === 'connected';
  }, null, { timeout: 25000 });
  await connected(a);
  await connected(b);
  check('ligação P2P conectada entre as duas pessoas (ICE/DTLS)', true);

  await a.waitForTimeout(2500);
  const sa = await a.evaluate(() => window.__papo.voice.stats());
  const sb = await b.evaluate(() => window.__papo.voice.stats());
  check('áudio chega para a primeira pessoa', sa[0].audioIn > 2000, 'bytes=' + sa[0].audioIn);
  check('áudio chega para a segunda pessoa', sb[0].audioIn > 2000, 'bytes=' + sb[0].audioIn);

  // Espera o lado `p` decodificar mais de `min` quadros de vídeo vindos da outra pessoa.
  const frames = async (p, min = 5) => {
    let s;
    for (let i = 0; i < 40; i++) {
      s = (await p.evaluate(() => window.__papo.voice.stats()))[0];
      if (s && s.videoFrames > min) break;
      await p.waitForTimeout(500);
    }
    return s;
  };
  const liveVideoStreams = (p) => p.evaluate(() => window.__papo.voice.info().peers[0].streams.filter((s) => s.video > 0).length);
  const bId = await b.evaluate(() => window.__papo.S.me.id);

  // 1) Ana liga a câmera; Bia continua SEM câmera e recebe (a resposta "só recebe" dela precisa ser aceita).
  await a.click('[data-testid="toggle-camera"]');
  const vb = await frames(b);
  check('quem recebe está sem câmera ligada', (await b.evaluate(() => window.__papo.voice.info().cam)) === false);
  check('vídeo da câmera é decodificado do outro lado', vb.videoFrames > 5, `quadros=${vb.videoFrames} ${vb.frameW}x${vb.frameH}`);

  // 2) Bia (ainda sem câmera) compartilha a tela; Ana recebe e o bloco "Tela de …" toca no palco.
  await b.click('[data-testid="toggle-screen"]');
  const va = await frames(a);
  check('tela compartilhada por quem está sem câmera chega do outro lado', va.videoFrames > 5, `quadros=${va.videoFrames} ${va.frameW}x${va.frameH}`);
  const tile = `[data-testid="tile-${bId}:screen"] video`;
  await a.waitForSelector(tile, { timeout: 15000 });
  const tw = await a.waitForFunction((sel) => document.querySelector(sel)?.videoWidth || 0, tile, { timeout: 15000 }).then((h) => h.jsonValue()).catch(() => 0);
  check('o palco mostra a tela compartilhada tocando', tw > 0, `largura=${tw}`);

  // 3) Bia liga também a câmera: Ana passa a receber os dois vídeos (câmera + tela) dela.
  await b.click('[data-testid="toggle-camera"]');
  let streams = 0;
  for (let i = 0; i < 30 && streams < 2; i++) { streams = await liveVideoStreams(a); if (streams < 2) await a.waitForTimeout(500); }
  check('câmera e tela da mesma pessoa chegam juntas', streams >= 2, `fluxos de vídeo=${streams}`);

  // 4) Bia para de compartilhar a tela: o bloco some do palco da Ana.
  await b.click('[data-testid="toggle-screen"]');
  const gone = await a.waitForSelector(`[data-testid="tile-${bId}:screen"]`, { state: 'detached', timeout: 15000 }).then(() => true, () => false);
  check('parar o compartilhamento remove a tela do palco', gone);

  // 5) Volume individual: Bia abaixa a Ana para 30% e depois silencia só para ela. Na Ana nada muda.
  const aId = await a.evaluate(() => window.__papo.S.me.id);
  const audioOf = (p) => p.evaluate(() => window.__papo.voice.info().peers[0].audio[0]);
  const camTile = `[data-testid="tile-${aId}:cam"]`;
  await b.hover(camTile);
  await b.click(`${camTile} .tile-tool[aria-label^="Volume de"]`);
  await b.waitForSelector('[data-testid="user-volume"]');
  await b.fill('[data-testid="user-volume"]', '30');
  const volB = await audioOf(b);
  const volA = await audioOf(a);
  check('volume individual muda o áudio da pessoa só neste aparelho', Math.abs(volB.volume - 0.3) < 0.01 && volA.volume === 1, `Bia ouve a Ana em ${volB.volume}; Ana ouve a Bia em ${volA.volume}`);
  await b.click('.vol-menu .check');
  const mutedB = await audioOf(b);
  check('"silenciar para mim" silencia só no aparelho de quem pediu', mutedB.muted === true && (await audioOf(a)).muted === false);
  check('a escolha de volume fica guardada para as próximas chamadas', (await b.evaluate((id) => JSON.parse(localStorage.getItem('papo.voice.volumes') || '{}')[id], aId))?.m === true);
  await b.click('.vol-reset');
  const reset = await audioOf(b);
  check('"voltar ao padrão" restaura 100% e o som', reset.volume === 1 && reset.muted === false);
  await b.keyboard.press('Escape');

  // 6) Palco: tela compartilhada ganha destaque sozinha; "grade" mostra todos; fixar escolhe quem fica em destaque.
  await b.click('[data-testid="toggle-screen"]');
  await a.waitForSelector(`.call-stage.focus .stage-spotlight [data-testid="tile-${bId}:screen"]`, { timeout: 15000 });
  check('tela compartilhada aparece em destaque automaticamente', true);
  await a.click('.stage-layout-btn');
  check('"ver todos em grade" tira o destaque', await a.waitForSelector('.call-stage:not(.focus) .stage-grid', { timeout: 5000 }).then(() => true, () => false));
  await a.hover(`[data-testid="tile-${bId}:cam"]`);
  await a.click(`[data-testid="tile-${bId}:cam"] .tile-tool[aria-label="Destacar"]`);
  check('fixar um participante o coloca em destaque', await a.waitForSelector(`.call-stage.focus .stage-spotlight [data-testid="tile-${bId}:cam"]`, { timeout: 5000 }).then(() => true, () => false));
  await b.click('[data-testid="toggle-screen"]');

  // 7) Qualidade da conexão: ping real lido das estatísticas do WebRTC.
  const ping = await a.waitForFunction(() => /\d+ ms/.test(document.querySelector('.stage-ping [data-ping]')?.textContent || ''), null, { timeout: 10000 })
    .then(() => a.textContent('.stage-ping [data-ping]'), () => '');
  check('o palco mostra o ping real da conexão', /\d+ ms/.test(ping), ping);
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
