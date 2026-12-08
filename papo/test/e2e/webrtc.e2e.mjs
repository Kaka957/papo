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

  await a.click('[data-testid="toggle-camera"]');
  let vb;
  for (let i = 0; i < 40; i++) {
    vb = await b.evaluate(() => window.__papo.voice.stats());
    if (vb[0] && vb[0].videoFrames > 5) break;
    await b.waitForTimeout(500);
  }
  check('vídeo da câmera é decodificado do outro lado', vb[0].videoFrames > 5, `quadros=${vb[0].videoFrames} ${vb[0].frameW}x${vb[0].frameH}`);
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
