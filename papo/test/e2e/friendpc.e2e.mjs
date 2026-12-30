// Friend-PC (Etapa 10) em navegador real: três pessoas na mesma chamada (Chrome), com conexões WebRTC de verdade.
//
// O QUE É REAL aqui: conexões e canais de dados WebRTC, vídeo da tela enviado e decodificado, ponteiros e
// marcações desenhados de verdade no canvas, pausa do vídeo por pessoa, regras do servidor (interação, bloqueio,
// permissão de transmitir), saída, troca de canal, recarregar a página e voltar.
// O QUE É SIMULADO (e onde):
//  - a captura de tela e o "som do computador" vêm do seletor falso do Chrome (--use-fake-ui-for-media-stream).
//    O som falso é silencioso: aqui só se prova o CAMINHO do som (faixa, envio, volume, silenciar, fim), não o som
//    em si. O som real (e sem eco) é provado no app do Windows: desktop/test/friendpc.e2e.mjs;
//  - "permissão negada pelo sistema", "cancelou" e "o aparelho não deixou capturar" trocando getDisplayMedia por um
//    que falha com o mesmo erro do navegador;
//  - "a janela compartilhada fechou" disparando o evento "ended" da faixa (no app do Windows é uma janela de verdade);
//  - aba escondida: a visibilidade da página é trocada à força (o Chrome sem janela não esconde abas);
//  - conexão ruim: o envio da tela é limitado de propósito (debug) e o WebRTC reage como a uma internet fraca.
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
const THEMES = [['Escuro', null], ['Meia-noite', 'darker'], ['Claro', 'light']];
const jsErrors = [];

// Guarda as faixas capturadas (para conferir que TODAS terminam) e deixa simular falhas do seletor.
const REC = () => {
  window.__dm = [];
  window.__dmFail = null;
  const md = navigator.mediaDevices;
  const orig = md.getDisplayMedia.bind(md);
  md.getDisplayMedia = async (c) => {
    window.__dmReq = JSON.parse(JSON.stringify(c || {}));
    if (window.__dmFail) { const f = window.__dmFail; window.__dmFail = null; throw new DOMException(f.message, f.name); }
    const s = await orig(c);
    window.__dm.push(...s.getTracks());
    return s;
  };
};
// Medidor de contraste (o mesmo do teste do Design System, resumido).
const DS = () => {
  const cv = document.createElement('canvas'); cv.width = 1; cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const alphaOf = (c) => { if (!c || c === 'transparent') return 0; let m = /rgba?\(([^)]+)\)/.exec(c); if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) * (p[3].endsWith('%') ? 0.01 : 1) : 1; } m = /color\([a-z0-9-]+\s+([^)]+)\)/.exec(c); if (m) { const q = m[1].split('/'); return q[1] ? parseFloat(q[1]) : 1; } return 1; };
  const comp = (layers) => { cx.globalAlpha = 1; cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillRect(0, 0, 1, 1); for (const l of layers) { const [color, op = 1] = Array.isArray(l) ? l : [l]; cx.fillStyle = color; cx.globalAlpha = op; cx.fillRect(0, 0, 1, 1); cx.globalAlpha = 1; } const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
  const stack = (el) => { const chain = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const bc = getComputedStyle(e).backgroundColor; if (alphaOf(bc) > 0) { chain.unshift(bc); if (alphaOf(bc) >= 0.999) return chain; } } return [getComputedStyle(document.body).backgroundColor, ...chain]; };
  const opacityOf = (el) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  window.__ds = {
    audit(sel) {
      const fails = []; let n = 0;
      for (const root of document.querySelectorAll(sel)) {
        for (const el of [root, ...root.querySelectorAll('*')]) {
          const isIcon = el.tagName === 'svg' && el.classList.contains('icon');
          const text = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join('').trim();
          if (!isIcon && !text) continue;
          const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
          if (r.width < 1 || r.height < 1 || cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[aria-disabled="true"],[disabled]')) continue;
          const op = opacityOf(el.closest('.fpc-tools') ? el.closest('.fpc-tools').parentElement : el) * (el.closest('.fpc-tools') ? 1 : 1);
          const s = stack(el); const c = ratio(comp([...s, [cs.color, op]]), comp(s));
          const need = isIcon ? 3 : 4.5; n++;
          if (c < need) fails.push(`${(el.closest('[data-testid]')?.dataset.testid || el.className?.baseVal || el.className || el.tagName)}: ${c}<${need}`);
        }
      }
      return { n, fails };
    },
  };
};

async function person(username, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  await ctx.addInitScript(REC);
  await ctx.addInitScript(DS);
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const call = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    if (!x.ok()) throw new Error(`${method} ${url} -> ${x.status()} ${await x.text()}`);
    return x.json().catch(() => ({}));
  };
  return { ctx, call, id: me.user.id, name: username };
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 240)); }
}
const info = (p) => p.evaluate(() => window.__papo.voice.info());
const fstate = (p) => p.evaluate(() => window.__papo.fpc.state());
const until = (p, fn, arg, ms = 12000) => p.waitForFunction(fn, arg, { timeout: ms, polling: 150 }).then(() => true, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const peerOf = (i, uid) => i?.peers.find((p) => p.userId === uid);
const screenOf = (st, sharer) => st.screens.find((s) => s.sharer === sharer);
const marksBy = (st, sharer, author) => screenOf(st, sharer)?.marks.find((m) => m.author === author)?.kinds || [];
const dropped = async (p) => (await fstate(p)).stats.dropped;
const lastToast = (p) => p.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));

try {
  const ana = await person('ana_' + sfx, { width: 1440, height: 900 });
  const bia = await person('bia_' + sfx, { width: 1280, height: 800 });
  const caio = await person('caio_' + sfx, { width: 900, height: 760 }); // outra proporção de tela
  const { server } = await ana.call('POST', '/api/servers', { name: 'Friend-PC' });
  const voice = server.channels.find((c) => c.type === 'voice');
  const text = server.channels.find((c) => c.type === 'text');
  const voice2 = (await ana.call('POST', `/api/servers/${server.id}/channels`, { name: 'Sala 2', type: 'voice' })).channel;
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  await caio.call('POST', `/api/invites/${invite.code}`, {});

  const open = async (p) => {
    const page = await p.ctx.newPage();
    page.on('pageerror', (e) => jsErrors.push(`[${p.name}] ${e.message}`));
    await page.goto(`${BASE}/app/${server.id}/${text.id}`);
    await page.waitForSelector(`[data-testid="channel-${voice.id}"]`, { timeout: 15000 });
    return page;
  };
  const a = await open(ana);
  const b = await open(bia);
  const c = await open(caio);
  // Espera a sessão estar NA sala pedida (ao trocar de sala, o painel da sala anterior ainda está na tela).
  const join = async (p, ch = voice) => { await p.click(`[data-testid="channel-${ch.id}"]`); await p.waitForSelector('[data-testid="voice-panel"]', { timeout: 10000 }); await until(p, (id) => window.__papo?.voice.info()?.channelId === id, ch.id, 15000); };
  const linked = (p, n) => until(p, (k) => { const i = window.__papo?.voice.info(); return i && i.peers.length === k && i.peers.every((x) => x.state === 'connected' && x.dc === 'open' && x.dcLive === 'open'); }, n, 30000);
  for (const p of [a, b, c]) await join(p);
  const allLinked = (await linked(a, 2)) && (await linked(b, 2)) && (await linked(c, 2));
  check('três pessoas conectadas, cada uma com os 2 canais de dados do Friend-PC abertos', allLinked);

  const tileSel = (uid) => `[data-testid="tile-${uid}:screen"]`;
  const canvasSel = (uid) => `[data-testid="fpc-layer-${uid}"] canvas`;
  const playing = (p, uid) => until(p, (sel) => (document.querySelector(sel + ' video')?.videoWidth || 0) > 0, tileSel(uid), 20000);

  // ------------------------------------------------------------------ 1. começar a compartilhar (com som)
  await step('compartilhar a tela com som', async () => {
    await a.click('[data-testid="toggle-screen"]');
    await a.waitForSelector('[data-testid="fpc-sharebar"]', { timeout: 10000 });
    const req = await a.evaluate(() => window.__dmReq);
    check('o pedido de captura inclui o som sem o tratamento de voz (sem cancelamento de eco, ruído e volume automático)',
      req.audio && req.audio.echoCancellation === false && req.audio.noiseSuppression === false && req.audio.autoGainControl === false && req.audio.restrictOwnAudio === true, JSON.stringify(req.audio));
    check('o pedido de captura respeita o limite do plano (até 720p a 30 qps no Grátis)', req.video?.height?.max === 720 && req.video?.frameRate?.max === 30, JSON.stringify(req.video));
    const ia = await info(a);
    check('quem compartilha recebeu uma faixa de som da tela (seletor falso do Chrome)', ia.screenAudio?.live === true, JSON.stringify(ia.screenAudio));
    // O som falso do Chrome não é de uma aba e o navegador não confirma que deixou a página de fora: risco de eco.
    check('som do navegador sem garantia contra eco começa PAUSADO (não manda as vozes de volta)', ia.screenAudio.status === 'echo-risk' && ia.screenAudio.muted && !ia.screenAudio.enabled && !ia.screenAudio.sending, JSON.stringify(ia.screenAudio));
    check('a barra mostra o som pausado com o motivo', (await a.getAttribute('[data-testid="fpc-audio"]', 'data-state')) === 'echo-risk' && /vozes da chamada/.test(await a.getAttribute('[data-testid="fpc-audio"]', 'data-tip') || ''));
    check('a barra diz o que está sendo compartilhado', /Compartilhando/.test(await a.textContent('[data-testid="fpc-what"]')));
    check('Bia vê a tela da Ana tocando', await playing(b, ana.id));
    check('Caio vê a tela da Ana tocando', await playing(c, ana.id));
    check('o bloco da tela mostra AO VIVO, a foto de quem transmite e "sem som"', await until(b, (sel) => {
      const t = document.querySelector(sel); return !!t?.querySelector('.live-badge') && !!t.querySelector('.fpc-label-avatar') && t.querySelector('.fpc-audio-ind')?.dataset.state === 'off';
    }, tileSel(ana.id)));
    const pb = peerOf(await info(b), ana.id);
    const kinds = pb.audio.map((x) => x.kind).sort();
    check('Bia recebe a voz e o som da tela da Ana em players separados (um de cada, sem duplicar)', JSON.stringify(kinds) === '["mic","screen"]', JSON.stringify(pb.audio));
    const scr = pb.audio.find((x) => x.kind === 'screen');
    const st = await b.evaluate((id) => window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(id), ana.id);
    check('o som da tela chega na MESMA transmissão do vídeo da tela', scr.stream === st.screenStream);
    await shot(a, 'fpc-01-ana-compartilhando');
  });

  await step('mandar o som mesmo com o aviso, pausar e voltar', async () => {
    await a.click('[data-testid="fpc-audio"]');
    await a.waitForSelector('.modal-backdrop:not(.out) .modal', { timeout: 5000 });
    check('enviar com risco de eco pede confirmação explicando o motivo', /própria voz/.test(await a.textContent('.modal-backdrop:not(.out) .modal')));
    await a.click('.modal-backdrop:not(.out) .modal button:has-text("Enviar mesmo assim")');
    check('confirmado: o som passa a ser enviado', await until(a, () => window.__papo.voice.info().screenAudio?.sending === true));
    check('quem assiste vê "com som" no bloco da tela', await until(b, (sel) => document.querySelector(sel + ' .fpc-audio-ind')?.dataset.state === 'on', tileSel(ana.id)));
    await a.click('[data-testid="fpc-audio"]');
    check('pausar o som: a faixa manda silêncio e o servidor avisa os outros', await until(a, () => { const s = window.__papo.voice.info().screenAudio; return s.sending === false && s.enabled === false; })
      && await until(c, (sel) => document.querySelector(sel + ' .fpc-audio-ind')?.dataset.state === 'off', tileSel(ana.id)));
    await a.click('[data-testid="fpc-audio"]');
    await a.click('.modal-backdrop:not(.out) .modal button:has-text("Enviar mesmo assim")');
    check('voltar a enviar o som', await until(c, (sel) => document.querySelector(sel + ' .fpc-audio-ind')?.dataset.state === 'on', tileSel(ana.id)));
  });

  await step('volume do som da tela separado da voz (só para quem ouve)', async () => {
    await b.hover(tileSel(ana.id));
    await b.click(`[data-testid="screen-audio-${ana.id}"]`);
    await b.waitForSelector('[data-testid="screen-volume"]');
    await b.fill('[data-testid="screen-volume"]', '40');
    const pb = peerOf(await info(b), ana.id);
    const scr = pb.audio.find((x) => x.kind === 'screen');
    const mic = pb.audio.find((x) => x.kind === 'mic');
    check('abaixar o som da tela não abaixa a voz da pessoa', Math.abs(scr.volume - 0.4) < 0.01 && mic.volume === 1, JSON.stringify(pb.audio));
    await b.click('[data-testid="screen-local-mute"]');
    const pb2 = peerOf(await info(b), ana.id);
    check('silenciar o som da tela para mim não silencia a voz', pb2.audio.find((x) => x.kind === 'screen').muted === true && pb2.audio.find((x) => x.kind === 'mic').muted === false);
    const pc = peerOf(await info(c), ana.id);
    check('para o Caio nada mudou', pc.audio.every((x) => x.volume === 1 && x.muted === false));
    await b.click('[data-testid="screen-local-mute"]');
    await b.fill('[data-testid="screen-volume"]', '100');
    await b.keyboard.press('Escape');
  });

  // ------------------------------------------------------------------ 2. interação: pedir, liberar, ponteiros, marcações
  await step('interação começa desligada e é pedida e liberada', async () => {
    check('interação começa desligada (consentimento explícito de quem compartilha)', (await info(a)).screenInteract === false);
    await b.hover(tileSel(ana.id));
    check('Bia vê "Interação desligada" e o botão de pedir', await until(b, (id) => !!document.querySelector(`[data-testid="fpc-tools-${id}"] [data-testid="fpc-request"]`), ana.id));
    check('sem interação, nenhuma ferramenta aparece', !(await b.$(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-pointer"]`)));
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-request"]`);
    check('Ana recebe o pedido da Bia na barra', await until(a, (id) => !!document.querySelector(`[data-testid="fpc-request-${id}"]`), bia.id));
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-request"]`).catch(() => {});
    await sleep(400);
    const nReq = (await a.$$('.fpc-request')).length; const toast = await lastToast(b);
    check('pedir de novo logo em seguida não chega de novo (limite de 10 s)', nReq === 1 && /já pediu/.test(toast), `pedidos na barra=${nReq} · aviso="${toast.slice(0, 80)}"`);
    await a.click('[data-testid="fpc-request-allow"]');
    check('Permitir liga a interação (o servidor avisa a todos)', await until(b, (id) => window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(id)?.screenInteract === true, ana.id));
    check('Bia passa a ver as ferramentas', await until(b, (id) => !!document.querySelector(`[data-testid="fpc-tools-${id}"] [data-testid="fpc-tool-pointer"]`), ana.id));
    check('Caio também (ninguém bloqueado)', await until(c, (id) => !!document.querySelector(`[data-testid="fpc-tools-${id}"] [data-testid="fpc-tool-pointer"]`), ana.id));
  });

  // Mede o canvas DENTRO da página e espera a medida parar de mudar (o palco pode se reorganizar
  // logo depois de um clique). Deslocamentos vistos ficam registrados para o relatório.
  const shifts = [];
  const box = async (p, uid) => {
    let prev = null;
    for (let i = 0; i < 25; i++) {
      const r = await p.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const q = e.getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height, vw: innerWidth, vh: innerHeight }; }, canvasSel(uid));
      if (r && prev && Math.abs(r.x - prev.x) < 0.5 && Math.abs(r.y - prev.y) < 0.5 && Math.abs(r.width - prev.width) < 0.5 && Math.abs(r.height - prev.height) < 0.5) return r;
      if (r && prev) shifts.push(`${Math.round(r.x - prev.x)},${Math.round(r.y - prev.y)},${Math.round(r.width - prev.width)}x${Math.round(r.height - prev.height)}`);
      prev = r; await sleep(80);
    }
    return prev;
  };
  const at = (bx, fx, fy) => [bx.x + bx.width * fx, bx.y + bx.height * fy];
  const ptrOf = (p, sh, author) => p.evaluate(([s, x]) => { const q = window.__papo.fpc.state().screens.find((z) => z.sharer === s)?.pointers.find((z) => z.author === x); return q ? `${q.x.toFixed(3)},${q.y.toFixed(3)}` : 'nenhum'; }, [sh, author]);

  await step('dois ponteiros, coordenadas iguais em telas de proporções diferentes', async () => {
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-pointer"]`);
    await c.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-pointer"]`);
    let bb = await box(b, ana.id);
    let cb = await box(c, ana.id);
    check('a imagem da tela tem tamanhos diferentes para Bia e Caio (janelas de proporções diferentes; a imagem mantém a proporção do vídeo)', Math.abs(bb.width / bb.height - cb.width / cb.height) < 0.05 && Math.abs(bb.width - cb.width) > 50, `Bia ${Math.round(bb.width)}x${Math.round(bb.height)} em ${bb.vw}x${bb.vh} · Caio ${Math.round(cb.width)}x${Math.round(cb.height)} em ${cb.vw}x${cb.vh}`);
    check('a imagem inteira está dentro da janela de quem aponta', [bb, cb].every((q) => q.x >= 0 && q.y >= 0 && q.x + q.width <= q.vw && q.y + q.height <= q.vh), JSON.stringify([bb, cb]));
    await b.mouse.move(...at(bb, 0.25, 0.4), { steps: 4 });
    cb = await box(c, ana.id);
    await c.mouse.move(...at(cb, 0.7, 0.65), { steps: 4 });
    const both = await until(a, ([sh, x, y]) => {
      const s = window.__papo.fpc.state().screens.find((q) => q.sharer === sh);
      const pb = s?.pointers.find((q) => q.author === x);
      const pc = s?.pointers.find((q) => q.author === y);
      return pb && pc && Math.abs(pb.x - 0.25) < 0.02 && Math.abs(pb.y - 0.4) < 0.02 && Math.abs(pc.x - 0.7) < 0.02 && Math.abs(pc.y - 0.65) < 0.02;
    }, [ana.id, bia.id, caio.id]);
    check('Ana vê os dois ponteiros no ponto certo da imagem (coordenadas normalizadas)', both, `Bia=${await ptrOf(a, ana.id, bia.id)} (esperado 0.250,0.400) · Caio=${await ptrOf(a, ana.id, caio.id)} (esperado 0.700,0.650)`);
    const onCaio = await until(c, ([sh, x]) => { const p = window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.pointers.find((q) => q.author === x); return p && Math.abs(p.x - 0.25) < 0.02 && Math.abs(p.y - 0.4) < 0.02; }, [ana.id, bia.id]);
    check('Caio vê o ponteiro da Bia no mesmo ponto da imagem, com outra proporção de tela', onCaio, `Bia=${await ptrOf(c, ana.id, bia.id)}`);
    const painted = await c.evaluate(([sel, fx, fy]) => {
      const cv = document.querySelector(sel); const g = cv.getContext('2d');
      const x = Math.round(cv.width * fx); const y = Math.round(cv.height * fy);
      const d = g.getImageData(x, y, 14, 14).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n;
    }, [canvasSel(ana.id), 0.25, 0.4]);
    check('o ponteiro da Bia é desenhado de verdade no canvas do Caio', painted > 10, `pixels=${painted}`);
    // Frequência: um movimento rápido não vira uma enxurrada de mensagens.
    const before = (await fstate(b)).stats.sentPointer;
    bb = await box(b, ana.id);
    const t0 = Date.now();
    await b.mouse.move(...at(bb, 0.1, 0.5));
    await b.mouse.move(...at(bb, 0.9, 0.5), { steps: 120 });
    const secs = (Date.now() - t0) / 1000;
    await sleep(150);
    const sent = (await fstate(b)).stats.sentPointer - before;
    check('ponteiro limitado a 30 envios por segundo', sent >= 2 && sent / secs <= 33, `${sent} envios em ${secs.toFixed(2)} s para 121 movimentos`);
    check('a posição final do ponteiro chega mesmo com o limite', await until(a, ([sh, x]) => Math.abs((window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.pointers.find((q) => q.author === x)?.x ?? 0) - 0.9) < 0.02, [ana.id, bia.id]), `Bia=${await ptrOf(a, ana.id, bia.id)} (esperado x=0.900)`);
    const still = (await fstate(b)).stats.sentPointer;
    await sleep(600);
    check('ponteiro parado não manda nada', (await fstate(b)).stats.sentPointer === still);
    await b.mouse.move(5, 5);
    check('ponteiro some para os outros quando sai da imagem', await until(a, ([sh, x]) => !window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.pointers.some((q) => q.author === x), [ana.id, bia.id]));
  });

  await step('desenhar, destacar uma área, apontar e limpar', async () => {
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-draw"]`);
    let bb = await box(b, ana.id);
    await b.mouse.move(...at(bb, 0.2, 0.2));
    await b.mouse.down();
    await b.mouse.move(...at(bb, 0.5, 0.35), { steps: 20 });
    await b.mouse.up();
    check('o traço da Bia chega para Ana e Caio', await until(a, ([sh, x]) => window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.find((m) => m.author === x)?.points > 5, [ana.id, bia.id])
      && await until(c, ([sh, x]) => window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.find((m) => m.author === x)?.points > 5, [ana.id, bia.id]));
    const pts = (await fstate(c)).screens.find((q) => q.sharer === ana.id).marks.find((m) => m.author === bia.id).points;
    check('o traço chega inteiro em poucos lotes (não um envio por movimento)', pts >= 10, `pontos=${pts}`);
    const painted = await c.evaluate(([sel]) => { const cv = document.querySelector(sel); const d = cv.getContext('2d').getImageData(Math.round(cv.width * 0.35) - 8, Math.round(cv.height * 0.275) - 8, 16, 16).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; }, [canvasSel(ana.id)]);
    check('o traço é desenhado de verdade no canvas do Caio', painted > 5, `pixels=${painted}`);
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-rect"]`);
    bb = await box(b, ana.id);
    await b.mouse.move(...at(bb, 0.6, 0.6));
    await b.mouse.down();
    await b.mouse.move(...at(bb, 0.85, 0.8), { steps: 6 });
    await b.mouse.up();
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-ping"]`);
    bb = await box(b, ana.id);
    await b.mouse.click(...at(bb, 0.4, 0.7));
    check('destaque de área e sinal chegam com a autoria da Bia', await until(a, ([sh, x]) => { const k = window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.find((m) => m.author === x)?.kinds || []; return k.includes('d') && k.includes('r') && k.includes('a'); }, [ana.id, bia.id]));
    // Caio também marca: duas pessoas, cores diferentes.
    await c.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-ping"]`);
    const cb = await box(c, ana.id);
    await c.mouse.click(...at(cb, 0.6, 0.45)); // longe da legenda (canto de baixo) e das ferramentas (canto de cima)
    const caioMark = (p) => until(p, ([sh, x]) => (window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.find((m) => m.author === x)?.kinds || []).includes('a'), [ana.id, caio.id]);
    check('a marca do Caio chega para Ana e Bia', await caioMark(a) && await caioMark(b));
    // Caio tenta apagar as marcações de todos (só o dono da tela pode): forja a mensagem.
    const before = (await dropped(a))['sem-permissao'] || 0;
    await c.evaluate((sh) => window.__papo.fpc.sendRaw(JSON.stringify({ v: 1, t: 'c', s: sh, all: true })), ana.id);
    check('"limpar tudo" forjado por quem não é o dono é recusado', await until(a, (n) => (window.__papo.fpc.state().stats.dropped['sem-permissao'] || 0) > n, before)
      && marksBy(await fstate(a), ana.id, bia.id).length > 0);
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-clear-mine"]`);
    check('"limpar as minhas" apaga só as da Bia, em todos', await until(a, ([sh, x, y]) => { const s = window.__papo.fpc.state().screens.find((q) => q.sharer === sh); return !s?.marks.some((m) => m.author === x) && !!s?.marks.some((m) => m.author === y); }, [ana.id, bia.id, caio.id], 4000));
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-ping"]`);
    bb = await box(b, ana.id);
    await b.mouse.click(...at(bb, 0.5, 0.5));
    await until(a, ([sh, x]) => !!window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.some((m) => m.author === x), [ana.id, bia.id]);
    await a.click('[data-testid="fpc-clear-all-bar"]');
    const empty = (p) => until(p, (sh) => !window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.length, ana.id, 4000);
    check('Ana (dona da tela) limpa as marcações de todos, para todos', await empty(a) && await empty(b) && await empty(c));
    await b.keyboard.press('Escape');
    check('Esc sai da ferramenta sem parar a transmissão', (await fstate(b)).tool === null && (await info(a)).screen === true);
  });

  await step('marcações temporárias somem sozinhas e não ficam na memória', async () => {
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-draw"]`);
    const bb = await box(b, ana.id);
    await b.mouse.move(...at(bb, 0.3, 0.3)); await b.mouse.down(); await b.mouse.move(...at(bb, 0.4, 0.5), { steps: 5 }); await b.mouse.up();
    await b.keyboard.press('Escape');
    check('o traço existe logo depois', marksBy(await fstate(c), ana.id, bia.id).length > 0);
    check('depois de ~9,5 s ele sumiu (esmaece e sai da memória)', await until(c, ([sh, x]) => !window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.some((m) => m.author === x), [ana.id, bia.id], 13000));
    check('sem marcações, a animação do canvas para (não gasta processador)', await until(c, () => window.__papo.fpc.state().drawing === false, null, 3000));
  });

  // ------------------------------------------------------------------ 3. permissões
  await step('tirar a interação de uma pessoa', async () => {
    await a.click('[data-testid="fpc-viewers"]');
    await a.waitForSelector('[data-testid="fpc-viewers-list"]');
    check('a lista mostra quem está vendo', /Vendo agora/.test(await a.textContent('[data-testid="fpc-viewers-list"]')));
    await a.click(`[data-testid="fpc-allow-${caio.id}"]`);
    await a.keyboard.press('Escape');
    check('o servidor guarda e avisa: Caio bloqueado na tela da Ana', await until(b, ([sh, x]) => (window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(sh)?.screenBlocked || []).includes(x), [ana.id, caio.id]));
    check('Caio perde as ferramentas e vê o motivo', await until(c, (sh) => !!document.querySelector(`[data-testid="fpc-tools-${sh}"] [data-testid="fpc-blocked"]`) && window.__papo.fpc.state().tool === null, ana.id));
    const before = (await dropped(b))['sem-permissao'] || 0;
    await c.evaluate((sh) => window.__papo.fpc.sendRaw(JSON.stringify({ v: 1, t: 'd', s: sh, id: 77, pts: [0.5, 0.5, 0.6, 0.6] })), ana.id);
    check('marcação forjada por quem foi bloqueado é descartada por todos', await until(b, (n) => (window.__papo.fpc.state().stats.dropped['sem-permissao'] || 0) > n, before)
      && !marksBy(await fstate(b), ana.id, caio.id).length && !marksBy(await fstate(a), ana.id, caio.id).length);
    check('Bia continua podendo interagir', !!(await b.$(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-pointer"]`)));
  });

  await step('desligar a interação tira as ferramentas de todos', async () => {
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-pointer"]`);
    await a.click('[data-testid="fpc-interact"]');
    check('a ferramenta ligada da Bia é desligada', await until(b, () => window.__papo.fpc.state().tool === null));
    check('Bia é avisada', /desligou a interação/.test(await lastToast(b)));
    const before = (await dropped(a))['sem-permissao'] || 0;
    await b.evaluate((sh) => window.__papo.fpc.sendRaw(JSON.stringify({ v: 1, t: 'a', s: sh, x: 0.5, y: 0.5 })), ana.id);
    check('com a interação desligada, até marcação de quem tinha permissão é descartada', await until(a, (n) => (window.__papo.fpc.state().stats.dropped['sem-permissao'] || 0) > n, before));
    await a.click('[data-testid="fpc-interact"]');
    check('religar devolve as ferramentas (o bloqueio do Caio continua)', await until(b, (sh) => !!document.querySelector(`[data-testid="fpc-tools-${sh}"] [data-testid="fpc-tool-pointer"]`), ana.id)
      && await until(c, (sh) => !!document.querySelector(`[data-testid="fpc-tools-${sh}"] [data-testid="fpc-blocked"]`), ana.id));
  });

  await step('mensagens inválidas, enormes, fora da sessão e em excesso', async () => {
    const d0 = await dropped(a);
    const s0 = await fstate(a);
    const send = (m) => b.evaluate((x) => window.__papo.fpc.sendRaw(x), m);
    await send('isto não é json');
    await send(JSON.stringify({ v: 2, t: 'p', s: ana.id, x: 0.1, y: 0.1, n: 1 }));
    await send(JSON.stringify({ v: 1, t: 'd', s: ana.id, id: 1, pts: [1.5, 0.2] }));
    await send(JSON.stringify({ v: 1, t: 'r', s: ana.id, id: 5, x: 0.9, y: 0.9, w: 0.5, h: 0.5 }));
    await send(JSON.stringify({ v: 1, t: 'd', s: ana.id, id: 2, pts: Array.from({ length: 300 }, () => 0.5) }));
    await send(JSON.stringify({ v: 1, t: 'zz', s: ana.id }));
    await send(JSON.stringify({ v: 1, t: 'a', s: ana.id, x: 'meio', y: 0.5 }));
    await send('x'.repeat(9000));
    await send(JSON.stringify({ v: 1, t: 'd', s: caio.id, id: 3, pts: [0.1, 0.1] })); // Caio não está compartilhando
    const got = await until(a, (d) => { const x = window.__papo.fpc.state().stats.dropped; return (x.formato || 0) >= (d.formato || 0) + 7 && (x.tamanho || 0) >= (d.tamanho || 0) + 1 && (x['sem-permissao'] || 0) >= (d['sem-permissao'] || 0) + 1; }, d0, 6000);
    const d1 = await dropped(a);
    check('7 mensagens malformadas, 1 enorme e 1 para uma tela que não existe: todas descartadas', got, JSON.stringify({ antes: d0, depois: d1 }));
    check('nenhuma delas virou marcação', !marksBy(await fstate(a), ana.id, bia.id).length && !screenOf(await fstate(a), caio.id)?.marks.length);
    // Rajada: 400 mensagens válidas de uma vez. O limite (90/s, folga de 180) segura o excesso.
    await b.evaluate((sh) => { for (let i = 0; i < 400; i++) window.__papo.fpc.sendRaw(JSON.stringify({ v: 1, t: 'c', s: sh })); }, ana.id);
    check('rajada de 400 mensagens: o excesso é descartado', await until(a, (n) => (window.__papo.fpc.state().stats.dropped.excesso || 0) > n + 150, d1.excesso || 0, 6000), `aceitas antes=${s0.stats.accepted}`);
    await sleep(2500); // o limite se recupera sozinho
    await b.click(`[data-testid="fpc-tools-${ana.id}"] [data-testid="fpc-tool-ping"]`);
    const bb = await box(b, ana.id);
    await b.mouse.click(...at(bb, 0.5, 0.5));
    await b.keyboard.press('Escape');
    check('passada a rajada, a Bia volta a marcar normalmente', await until(a, ([sh, x]) => (window.__papo.fpc.state().screens.find((q) => q.sharer === sh)?.marks.find((m) => m.author === x)?.kinds || []).includes('a'), [ana.id, bia.id], 5000));
  });

  // ------------------------------------------------------------------ 4. desempenho: vídeo pausado para quem não está olhando
  await step('vídeo pausado para quem não está olhando (o som continua)', async () => {
    const bytes = async (p) => (await p.evaluate(() => window.__papo.voice.stats()))[0];
    await b.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    check('Bia avisa que não está vendo', await until(b, (sh) => window.__papo.fpc.state().watching[sh] === false, ana.id, 5000));
    check('depois de 3 s a Ana pausa o vídeo só para a Bia', await until(a, (x) => window.__papo.voice.info().peers.find((p) => p.userId === x)?.screenPaused === true, bia.id, 8000)
      && !peerOf(await info(a), caio.id).screenPaused);
    const pb = peerOf(await info(b), ana.id);
    const b1 = await bytes(b); const c1 = (await c.evaluate(() => window.__papo.voice.stats())).find((x) => x.userId === ana.id);
    await sleep(2500);
    const b2 = await bytes(b); const c2 = (await c.evaluate(() => window.__papo.voice.stats())).find((x) => x.userId === ana.id);
    const bFrames = b2.videoFrames - b1.videoFrames; const cFrames = c2.videoFrames - c1.videoFrames;
    check('a Bia para de receber quadros da tela; o Caio continua recebendo', bFrames <= 2 && cFrames > 10, `Bia +${bFrames} quadros · Caio +${cFrames}`);
    check('o som da tela continua indo para a Bia', b2.audioIn > b1.audioIn && pb.audio.some((x) => x.kind === 'screen'));
    check('a barra da Ana mostra a Bia como "não está olhando"', await until(a, () => /^1$/.test(document.querySelector('[data-testid="fpc-viewers"] .fpc-count')?.textContent || '')));
    await b.evaluate(() => { delete document.visibilityState; delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    check('Bia volta a olhar: o vídeo volta na hora', await until(a, (x) => window.__papo.voice.info().peers.find((p) => p.userId === x)?.screenPaused === false, bia.id, 5000));
    const b3 = await bytes(b); await sleep(2000); const b4 = await bytes(b);
    check('quadros voltam a chegar para a Bia', b4.videoFrames - b3.videoFrames > 10, `+${b4.videoFrames - b3.videoFrames}`);
  });

  // ------------------------------------------------------------------ 5. qualidade
  await step('qualidade: economia, automática e conexão ruim (simulada)', async () => {
    await a.click('[data-testid="fpc-quality"]');
    await a.click('.menu button.menu-item:has-text("Economia")');
    await until(a, () => (window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').at(-1)?.getSettings().frameRate || 99) <= 15, null, 5000);
    const settings = await a.evaluate(() => window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').at(-1)?.getSettings());
    check('Economia limita a captura a 15 qps e até 720p', settings && settings.frameRate <= 15 && settings.height <= 720, JSON.stringify({ fps: settings?.frameRate, h: settings?.height }));
    check('Economia também limita o envio (estatística real do WebRTC)', await until(a, () => { const o = window.__papo.voice.info().screenOut; return o && o.fps > 0 && o.fps <= 16; }, null, 12000), JSON.stringify((await info(a)).screenOut));
    check('a escolha fica guardada neste aparelho', (await a.evaluate(() => JSON.parse(localStorage.getItem('papo.voice')).screenQuality)) === 'saver');
    await a.click('[data-testid="fpc-quality"]');
    await a.click('.menu button.menu-item:has-text("Automática")');
    check('Automática volta ao limite do plano', await until(a, () => (window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').at(-1)?.getSettings().frameRate || 0) > 15, null, 6000));
    await a.evaluate(() => window.__papo.voice.capScreen(90_000));
    const reduced = await until(a, () => { const o = window.__papo.voice.info().screenOut; return o && o.limit === 'bandwidth'; }, null, 20000);
    check('internet apertada: o WebRTC reduz a qualidade e o motivo aparece', reduced && /reduzida pela conexão/.test(await a.textContent('[data-testid="fpc-now"]') || ''), JSON.stringify((await info(a)).screenOut));
    await shot(a, 'fpc-02-qualidade-reduzida');
    await a.evaluate(() => window.__papo.voice.capScreen(null));
    check('a internet volta: a qualidade se recupera sozinha', await until(a, () => { const o = window.__papo.voice.info().screenOut; return o && o.limit === 'none'; }, null, 30000), JSON.stringify((await info(a)).screenOut));
  });

  // ------------------------------------------------------------------ 6. trocar o que compartilha
  await step('trocar a janela sem parar a transmissão', async () => {
    const before = await b.evaluate((id) => window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(id).screenStream, ana.id);
    const oldTrack = await a.evaluate(() => window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').length);
    await a.click('[data-testid="fpc-switch"]');
    check('troca feita', await until(a, () => /Transmissão trocada/.test([...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' '))));
    const after = await b.evaluate((id) => window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(id).screenStream, ana.id);
    check('a mesma transmissão continua (quem assiste não perde a conexão)', before === after);
    const live = await a.evaluate(() => window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').length);
    check('a captura antiga foi encerrada (só uma faixa de vídeo ligada)', live === 1 && oldTrack === 1, `antes=${oldTrack} depois=${live}`);
    const s1 = (await b.evaluate(() => window.__papo.voice.stats())).find((x) => x.userId === ana.id);
    await sleep(2000);
    const s2 = (await b.evaluate(() => window.__papo.voice.stats())).find((x) => x.userId === ana.id);
    check('a Bia continua recebendo quadros depois da troca', s2.videoFrames - s1.videoFrames > 10);
    const kinds = peerOf(await info(b), ana.id).audio.filter((x) => x.kind === 'screen').length;
    check('o som da tela não duplicou com a troca', kinds <= 1, `players de som da tela=${kinds}`);
  });

  // ------------------------------------------------------------------ 7. saída, retorno, troca de canal, remoção
  await step('recarregar a página no meio da chamada e voltar (sem conexões duplicadas)', async () => {
    await b.reload();
    await b.waitForSelector(`[data-testid="channel-${voice.id}"]`, { timeout: 15000 });
    check('quem recarregou sai da sessão para os outros', await until(a, (x) => !window.__papo.voice.info().peers.some((p) => p.userId === x), bia.id, 15000));
    await join(b);
    check('volta com conexões e canais de dados novos', await linked(b, 2) && await linked(a, 2));
    check('Ana tem exatamente 2 conexões (nenhuma duplicada)', (await info(a)).peers.length === 2);
    check('a Bia volta a ver a tela da Ana', await playing(b, ana.id));
    const pb = peerOf(await info(b), ana.id);
    check('um player de voz e um de som da tela (sem duplicar)', pb.audio.filter((x) => x.kind === 'screen').length === 1 && pb.audio.filter((x) => x.kind === 'mic').length === 1, JSON.stringify(pb.audio.map((x) => x.kind)));
    check('a Bia volta com as ferramentas (interação continua ligada)', await until(b, (sh) => !!document.querySelector(`[data-testid="fpc-tools-${sh}"] [data-testid="fpc-tool-pointer"]`), ana.id));
  });

  await step('trocar de canal de voz: nada da tela anterior fica', async () => {
    await join(b, voice2);
    check('Bia sai da sala da Ana', await until(a, (x) => !window.__papo.voice.info().peers.some((p) => p.userId === x), bia.id, 10000));
    const st = await fstate(b);
    const ib = await info(b);
    check('nenhuma marcação, camada ou conexão da sala anterior na Bia', !st.screens.length && !st.layers.length && ib.peers.length === 0, JSON.stringify({ screens: st.screens.length, layers: st.layers, peers: ib.peers.length }));
    await join(b, voice);
    check('volta para a sala da Ana', await linked(b, 2));
  });

  await step('quem sai da chamada para de enviar interações', async () => {
    await c.click('[data-testid="voice-panel"] .vp-leave');
    check('Caio saiu (Ana fecha a conexão com ele)', await until(a, (x) => !window.__papo.voice.info().peers.some((p) => p.userId === x), caio.id, 10000));
    const sent = await c.evaluate((sh) => window.__papo.fpc.sendRaw(JSON.stringify({ v: 1, t: 'a', s: sh, x: 0.5, y: 0.5 })), ana.id);
    check('fora da chamada não existe canal para enviar nada', sent === 0);
    check('fora da chamada não fica nada na memória do Caio', !(await fstate(c)).screens.length);
    await join(c);
    await linked(c, 2);
    check('ao voltar, o bloqueio do Caio na tela da Ana continua', await until(c, (sh) => !!document.querySelector(`[data-testid="fpc-tools-${sh}"] [data-testid="fpc-blocked"]`), ana.id));
  });

  // ------------------------------------------------------------------ 8. duas telas ao mesmo tempo e permissão revogada
  await step('revogar a permissão de transmitir no meio da transmissão', async () => {
    await b.click('[data-testid="toggle-screen"]');
    await b.waitForSelector('[data-testid="fpc-sharebar"]', { timeout: 10000 });
    check('duas pessoas compartilhando ao mesmo tempo: Caio vê as duas telas', await playing(c, ana.id) && await playing(c, bia.id));
    await ana.call('PATCH', `/api/channels/${voice.id}`, { permissionOverwrites: [{ targetType: 'user', targetId: String(bia.id), allow: 0, deny: 32 }] });
    check('a transmissão da Bia para sozinha', await until(b, () => window.__papo.voice.info().screen === false, null, 10000));
    check('todas as faixas capturadas pela Bia terminaram', await until(b, () => window.__dm.every((t) => t.readyState === 'ended'), null, 5000));
    check('Caio deixa de ver a tela da Bia, e a da Ana continua', await until(c, (sel) => !document.querySelector(sel), tileSel(bia.id), 10000) && await playing(c, ana.id));
    check('a Bia é avisada', /não tem mais permissão para compartilhar/.test(await lastToast(b)));
    await ana.call('PATCH', `/api/channels/${voice.id}`, { permissionOverwrites: [] });
  });

  // ------------------------------------------------------------------ 9. visual: tamanhos de tela e temas
  await step('tamanhos de tela: nada cortado, nenhuma rolagem para o lado', async () => {
    const sizes = [[1920, 1080], [1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [360, 740]];
    for (const [w, hgt] of sizes) {
      await a.setViewportSize({ width: w, height: hgt });
      await b.setViewportSize({ width: w, height: hgt });
      await sleep(500);
      const ra = await a.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const bar = document.querySelector('[data-testid="fpc-sharebar"]');
        const out = [...(bar?.querySelectorAll('button') || [])].filter((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > vw + 1); }).map((x) => x.dataset.testid || x.textContent);
        return { scroll: document.documentElement.scrollWidth - vw, bar: !!bar && bar.getBoundingClientRect().width > 0, out, junk: /\b(null|undefined|NaN)\b/.test(bar?.textContent || '') };
      });
      const rb = await b.evaluate((sh) => {
        const vw = document.documentElement.clientWidth;
        const tools = document.querySelector(`[data-testid="fpc-tools-${sh}"]`);
        const tile = tools?.closest('.tile');
        const tr = tools?.getBoundingClientRect(); const tl = tile?.getBoundingClientRect();
        const inside = !!tr && !!tl && tr.left >= tl.left - 1 && tr.right <= tl.right + 1 && tr.top >= tl.top - 1 && tr.bottom <= tl.bottom + 1;
        const btns = [...(tools?.querySelectorAll('button') || [])].filter((x) => x.getBoundingClientRect().width > 0);
        return { scroll: document.documentElement.scrollWidth - vw, inside, btns: btns.length, junk: /\b(null|undefined|NaN)\b/.test((tools?.textContent || '') + (tile?.querySelector('.tile-label')?.textContent || '')) };
      }, ana.id);
      check(`${w}px: barra de quem compartilha e ferramentas de quem assiste inteiras, sem rolagem lateral e sem texto quebrado (null/undefined)`, ra.scroll <= 1 && ra.bar && !ra.out.length && !ra.junk && rb.scroll <= 1 && rb.inside && rb.btns >= 4 && !rb.junk, JSON.stringify({ ra, rb }));
      await shot(a, `fpc-03-${w}-ana`);
      await shot(b, `fpc-03-${w}-bia`);
    }
    await a.setViewportSize({ width: 1440, height: 900 });
    await b.setViewportSize({ width: 1280, height: 800 });
  });

  await step('três temas: contraste da barra e das ferramentas', async () => {
    await b.hover(tileSel(ana.id));
    for (const [nome, attr] of THEMES) {
      for (const p of [a, b]) await p.evaluate((x) => { if (x) document.documentElement.dataset.theme = x; else delete document.documentElement.dataset.theme; }, attr);
      await sleep(400);
      const ra = await a.evaluate(() => window.__ds.audit('[data-testid="fpc-sharebar"]'));
      const rb = await b.evaluate((sh) => window.__ds.audit(`[data-testid="fpc-tools-${sh}"], [data-testid="tile-${sh}:screen"] .tile-label`), ana.id);
      check(`${nome}: contraste AA na barra (${ra.n} itens) e nas ferramentas sobre o vídeo (${rb.n} itens)`, ra.n > 5 && rb.n > 4 && !ra.fails.length && !rb.fails.length, [...ra.fails, ...rb.fails].slice(0, 6).join(' · '));
      await shot(a, `fpc-04-tema-${attr || 'dark'}-ana`);
      await shot(b, `fpc-04-tema-${attr || 'dark'}-bia`);
    }
    for (const p of [a, b]) await p.evaluate(() => { delete document.documentElement.dataset.theme; });
  });

  // ------------------------------------------------------------------ 10. parar, erros do seletor e fim inesperado
  await step('parar: nenhuma faixa ligada, nada sobra em quem assistia', async () => {
    await a.click('[data-testid="stop-screen"]');
    check('a Ana para na hora', await until(a, () => window.__papo.voice.info().screen === false, null, 5000));
    check('todas as faixas de vídeo e de som capturadas pela Ana terminaram', await until(a, () => window.__dm.length > 0 && window.__dm.every((t) => t.readyState === 'ended'), null, 5000), String(await a.evaluate(() => window.__dm.map((t) => t.kind + ':' + t.readyState).join(','))));
    const ia = await info(a);
    check('nenhum envio de tela ou de som sobrou nas conexões', ia.peers.every((p) => !p.senders.screen && !p.senders.screenAudio));
    const gone = async (p) => until(p, (sh) => !window.__papo.fpc.state().screens.some((s) => s.sharer === sh) && !window.__papo.fpc.state().layers.includes(sh)
      && !window.__papo.voice.info().peers.find((x) => x.userId === sh)?.audio.some((x) => x.kind === 'screen'), ana.id, 8000);
    check('Bia e Caio: a camada, as marcações e o player do som da tela da Ana sumiram', await gone(b) && await gone(c));
    check('o servidor zera o som, a interação e os bloqueios da transmissão', await until(b, (sh) => { const s = window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(sh); return s && !s.screen && !s.screenAudio && !s.screenInteract && !(s.screenBlocked || []).length; }, ana.id));
  });

  await step('permissão negada, cancelada e captura indisponível', async () => {
    const tries = [
      ['NotAllowedError', 'Permission denied by system', /O sistema bloqueou a captura/],
      ['NotAllowedError', 'Permission denied', null],
      ['NotReadableError', 'Could not start video source', /Não foi possível compartilhar a tela/],
    ];
    for (const [name, message, expect] of tries) {
      await a.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
      await a.evaluate((f) => { window.__dmFail = f; }, { name, message });
      await a.click('[data-testid="toggle-screen"]');
      await sleep(800);
      const toasts = await lastToast(a);
      const ia = await info(a);
      const srv = await b.evaluate((sh) => window.__papo.S.voice.get(window.__papo.voice.info().channelId).get(sh)?.screen, ana.id);
      check(`${name} ("${message}"): ${expect ? 'aviso claro' : 'cancelar não mostra erro'} e nada fica "compartilhando"`, (expect ? expect.test(toasts) : !/Não foi possível|bloqueou/.test(toasts)) && !ia.screen && !srv, toasts);
    }
  });

  await step('a captura termina sozinha (janela fechada, simulado)', async () => {
    await a.click('[data-testid="toggle-screen"]');
    await a.waitForSelector('[data-testid="fpc-sharebar"]', { timeout: 10000 });
    await playing(b, ana.id);
    await a.evaluate(() => window.__dm.filter((t) => t.kind === 'video' && t.readyState === 'live').at(-1).dispatchEvent(new Event('ended')));
    check('a transmissão para e avisa o motivo', await until(a, () => !window.__papo.voice.info().screen, null, 5000) && /compartilhamento terminou/.test(await lastToast(a)));
    check('quem assistia deixa de ver a tela', await until(b, (sel) => !document.querySelector(sel), tileSel(ana.id), 10000));
    check('nenhuma faixa ficou ligada', await a.evaluate(() => window.__dm.every((t) => t.readyState === 'ended')));
  });

  await step('sair da chamada compartilhando: tudo termina', async () => {
    await a.click('[data-testid="toggle-screen"]');
    await a.waitForSelector('[data-testid="fpc-sharebar"]', { timeout: 10000 });
    await a.click('[data-testid="fpc-interact"]');
    await playing(b, ana.id);
    await a.click('[data-testid="voice-panel"] .vp-leave');
    check('sair da chamada encerra a transmissão e todas as faixas', await until(a, () => window.__dm.every((t) => t.readyState === 'ended'), null, 5000));
    check('quem fica não guarda nada da tela de quem saiu', await until(b, (sh) => !window.__papo.fpc.state().screens.some((s) => s.sharer === sh) && !window.__papo.fpc.state().layers.includes(sh), ana.id, 8000));
    check('a página da Ana não guarda marcações depois de sair', (await fstate(a)).screens.length === 0 && (await fstate(a)).layers.length === 0);
  });

  console.log(`  (diagnóstico) deslocamentos do canvas vistos ao medir: ${shifts.length ? shifts.join(' ') : 'nenhum'}`);
  check('nenhum erro de JavaScript nas três páginas', !jsErrors.length, jsErrors.slice(0, 4).join(' | '));
} catch (e) {
  check('execução do roteiro', false, String(e.message).split('\n')[0]);
} finally {
  await browser.close();
}
process.exit(ok() ? 0 : 1);
