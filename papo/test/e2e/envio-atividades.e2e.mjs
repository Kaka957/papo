// Mensagens que não se perdem e registro de atividades do servidor, em navegador real (Etapa 9):
//  - rascunho por conversa: trocar de canal e recarregar a página não apagam o que estava escrito; lápis na lista;
//    enviar apaga o rascunho;
//  - mensagem que falha continua na conversa depois de recarregar a página; alerta na lista de canais; o Papo manda
//    sozinho quando a rede volta (ao abrir de novo e ao reconectar) e a outra pessoa recebe uma vez só;
//  - reconexão não some com mensagens pendentes (antes, recarregar as conversas apagava as que tinham falhado);
//  - mensagem que o servidor já tinha recebido (a resposta se perdeu) não é duplicada ao tentar de novo;
//  - sair da conta avisa das mensagens não enviadas e apaga a fila e os rascunhos deste aparelho;
//  - registro de atividades: aba só para quem pode ver; filtros; frases legíveis; estados vazio e de erro;
//    canal privado escondido de quem não o vê; telas de celular sem rolagem lateral.
//   npm run test:e2e -- envio-atividades.e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const PW = 'senha-forte-123';
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const jsErrors = [];

async function person(username, viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-BR' });
  const r = await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username, displayName: username, password: PW, acceptTerms: true, confirmAdult: true } });
  if (!r.ok()) throw new Error('cadastro falhou: ' + (await r.text()));
  const me = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  const api = async (method, url, data) => {
    const x = await ctx.request.fetch(BASE + url, { method, headers: { ...H, 'X-CSRF-Token': me.csrf }, data });
    const t = await x.text();
    let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; }
    return { status: x.status(), body };
  };
  return { ctx, api, me: me.user, username };
}
const watch = (page, label) => { page.on('pageerror', (e) => jsErrors.push(`[${label}] ${e.message}`)); return page; };
const openApp = async (p, url, label = p.username) => {
  const page = watch(await p.ctx.newPage(), label);
  await page.goto(BASE + url);
  await page.waitForSelector('[data-testid="composer"], .me-tools');
  return page;
};
const text = (page, sel) => page.locator(sel).first().innerText();
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const countText = async (p, channelId, needle) => {
  const r = await p.api('GET', `/api/channels/${channelId}/messages?limit=50`);
  return r.body.messages.filter((m) => m.content === needle).length;
};
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, String(e.message).split('\n')[0].slice(0, 260)); }
}

try {
  const ana = await person('ana9_' + sfx);
  const bia = await person('bia9_' + sfx);
  const { server } = (await ana.api('POST', '/api/servers', { name: 'Envio ' + sfx })).body;
  const geral = server.channels.find((c) => c.type === 'text');
  const outro = (await ana.api('POST', `/api/servers/${server.id}/channels`, { type: 'text', name: 'outro' })).body.channel;
  const { invite } = (await ana.api('POST', `/api/servers/${server.id}/invites`, {})).body;
  await bia.api('POST', `/api/invites/${invite.code}`, {});
  // Só no teste: guarda as conexões de tempo real que a página abre, para derrubar uma e ver a reconexão.
  await ana.ctx.addInitScript(() => {
    const ES = window.EventSource;
    window.EventSource = class extends ES { constructor(...a) { super(...a); (window.__papoES ||= []).push(this); } };
  });
  const pa = await openApp(ana, `/app/${server.id}/${geral.id}`, 'ana');
  const pb = await openApp(bia, `/app/${server.id}/${geral.id}`, 'bia');

  // ---------------------------------------------------------------- rascunhos
  await step('rascunhos', async () => {
    await pa.fill('[data-testid="composer"]', 'rascunho do geral');
    await pa.click(`[data-testid="channel-${outro.id}"]`);
    await pa.waitForFunction((id) => location.pathname.endsWith('/' + id), outro.id);
    check('trocou de canal: lápis de rascunho no #geral', await pa.waitForSelector(`[data-testid="draft-${geral.id}"]`, { timeout: 5000 }).then(() => true, () => false));
    check('o lápis tem dica e o leitor de tela ouve "com rascunho"', (await pa.getAttribute(`[data-testid="channel-${geral.id}"]`, 'aria-label')).includes('com rascunho'));
    check('o outro canal começa com o campo vazio', (await pa.inputValue('[data-testid="composer"]')) === '');
    await pa.click(`[data-testid="channel-${geral.id}"]`);
    await pa.waitForFunction((id) => location.pathname.endsWith('/' + id), geral.id);
    check('voltou: o texto continua no campo do #geral', (await pa.inputValue('[data-testid="composer"]')) === 'rascunho do geral');
    await pa.waitForTimeout(600); // o rascunho é gravado 0,4 s depois de parar de digitar
    await pa.reload();
    await pa.waitForSelector('[data-testid="composer"]');
    check('recarregou a página: o rascunho volta no campo', (await pa.inputValue('[data-testid="composer"]')) === 'rascunho do geral');
    await pa.keyboard.press('End');
    await pa.click('[data-testid="composer"]');
    await pa.keyboard.press('Enter');
    await pb.waitForSelector('[data-testid="msg"]:has-text("rascunho do geral")');
    await pa.reload();
    await pa.waitForSelector('[data-testid="composer"]');
    check('enviou: o rascunho é apagado (campo vazio depois de recarregar)', (await pa.inputValue('[data-testid="composer"]')) === '');
  });

  // ---------------------------------------------------------------- falha, recarregar e enviar sozinho
  await step('fila de envio ao recarregar', async () => {
    await pa.route('**/api/channels/*/messages', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()));
    await pa.fill('[data-testid="composer"]', 'fila 1 ' + sfx);
    await pa.keyboard.press('Enter');
    await pa.waitForSelector('.msg.failed:has-text("fila 1")');
    await pa.click(`[data-testid="channel-${outro.id}"]`);
    check('lista de canais: alerta de mensagem não enviada no #geral', await pa.waitForSelector(`[data-testid="unsent-${geral.id}"]`, { timeout: 5000 }).then(() => true, () => false));
    await shot(pa, 'envio-alerta-na-lista');
    await pa.click(`[data-testid="channel-${geral.id}"]`);
    await pa.reload();
    await pa.waitForSelector('[data-testid="composer"]');
    check('recarregou ainda sem rede: a mensagem continua na conversa, marcada como não enviada',
      await pa.waitForSelector('.msg.failed:has-text("fila 1") [data-testid="msg-retry"]', { timeout: 6000 }).then(() => true, () => false));
    check('a outra pessoa ainda não recebeu', (await countText(bia, geral.id, 'fila 1 ' + sfx)) === 0);
    await pa.unroute('**/api/channels/*/messages');
    await pa.reload();
    await pa.waitForSelector('[data-testid="composer"]');
    const arrived = await pb.waitForSelector('[data-testid="msg"]:has-text("fila 1")', { timeout: 8000 }).then(() => true, () => false);
    check('rede de volta: ao abrir o Papo, a mensagem sai sozinha e chega para a outra pessoa', arrived);
    await pa.waitForSelector('.msg.failed', { state: 'detached', timeout: 8000 }).catch(() => {});
    check('a marca de erro some e fica uma cópia só', (await pa.locator('.msg.failed').count()) === 0 && (await countText(ana, geral.id, 'fila 1 ' + sfx)) === 1);
    check('a fila deste aparelho fica vazia', await pa.evaluate((id) => (JSON.parse(localStorage.getItem('papo.outbox.' + id) || '[]')).length === 0, ana.me.id));
  });

  // ---------------------------------------------------------------- reconexão
  await step('reconexão', async () => {
    await pa.route('**/api/channels/*/messages', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()));
    await pa.fill('[data-testid="composer"]', 'durante a queda ' + sfx);
    await pa.keyboard.press('Enter');
    await pa.waitForSelector('.msg.failed:has-text("durante a queda")');
    // A conexão de tempo real cai (fechada como o navegador faz quando a rede cai) e volta: o app recarrega as conversas.
    const drop = async () => {
      const n = await pa.evaluate(() => window.__papoES?.length || 0);
      const ok = await pa.evaluate(() => { const es = window.__papoES?.at(-1); if (!es) return false; es.close(); es.onerror?.(new Event('error')); return true; });
      if (!ok) return false;
      await pa.waitForFunction((k) => (window.__papoES?.length || 0) > k, n, { timeout: 20000 });
      await pa.waitForTimeout(2000); // recarregar as conversas e a nova tentativa automática
      return true;
    };
    if (!(await drop())) { check('reconexão: não foi possível derrubar a conexão de tempo real no navegador de teste', false); return; }
    check('reconectou ainda sem rede: a mensagem que falhou continua na conversa (antes sumia ao recarregar as conversas)',
      (await pa.locator('.msg.failed:has-text("durante a queda")').count()) === 1);
    // A rede volta, ninguém clica em "Tentar de novo" e a conexão cai de novo: o app manda sozinho ao reconectar.
    await pa.unroute('**/api/channels/*/messages');
    const back = await drop();
    const arrived = await pb.waitForSelector('[data-testid="msg"]:has-text("durante a queda")', { timeout: 15000 }).then(() => true, () => false);
    check('reconectou: a mensagem que falhou não sumiu e foi enviada sozinha', back && arrived);
    await pa.waitForSelector('.msg.failed', { state: 'detached', timeout: 8000 }).catch(() => {});
    check('depois da reconexão: uma cópia só e sem marca de erro', (await countText(ana, geral.id, 'durante a queda ' + sfx)) === 1 && (await pa.locator('.msg.failed').count()) === 0);
  });

  // ---------------------------------------------------------------- servidor já tinha recebido
  await step('sem duplicar', async () => {
    const n1 = 'e2edup' + sfx + 'a';
    const n2 = 'e2edup' + sfx + 'b';
    await ana.api('POST', `/api/channels/${geral.id}/messages`, { content: 'já chegou no geral ' + sfx, nonce: n1 });
    await ana.api('POST', `/api/channels/${outro.id}/messages`, { content: 'já chegou no outro ' + sfx, nonce: n2 });
    // como se a página tivesse fechado antes de a resposta chegar: as duas ainda estão na fila deste aparelho
    await pa.evaluate(({ id, list }) => localStorage.setItem('papo.outbox.' + id, JSON.stringify(list)), {
      id: ana.me.id,
      list: [
        { nonce: n1, channelId: geral.id, payload: { content: 'já chegou no geral ' + sfx, attachments: [] }, content: 'já chegou no geral ' + sfx, createdAt: Date.now() - 5000 },
        { nonce: n2, channelId: outro.id, payload: { content: 'já chegou no outro ' + sfx, attachments: [] }, content: 'já chegou no outro ' + sfx, createdAt: Date.now() - 4000 },
      ],
    });
    await pa.reload();
    await pa.waitForSelector('[data-testid="composer"]');
    await pa.waitForFunction((id) => (JSON.parse(localStorage.getItem('papo.outbox.' + id) || '[]')).length === 0, ana.me.id, { timeout: 8000 }).catch(() => {});
    check('conversa aberta: a mensagem que o servidor já tem não aparece como não enviada', (await pa.locator('.msg.failed').count()) === 0);
    check('conversa fechada: tentar de novo não cria outra cópia (o servidor reconhece o nonce)',
      (await countText(ana, geral.id, 'já chegou no geral ' + sfx)) === 1 && (await countText(ana, outro.id, 'já chegou no outro ' + sfx)) === 1);
    check('a fila esvazia', await pa.evaluate((id) => (JSON.parse(localStorage.getItem('papo.outbox.' + id) || '[]')).length === 0, ana.me.id));
  });

  // ---------------------------------------------------------------- celular
  await step('celular', async () => {
    await pa.fill('[data-testid="composer"]', 'rascunho no celular');
    await pa.waitForTimeout(500);
    await pa.setViewportSize({ width: 390, height: 844 });
    await pa.waitForTimeout(200);
    check('celular 390 px: conversa sem rolagem lateral', await noSideScroll(pa));
    await pa.setViewportSize({ width: 1280, height: 860 });
  });

  // ---------------------------------------------------------------- sair apaga a fila e os rascunhos
  await step('sair', async () => {
    await pa.route('**/api/channels/*/messages', (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue()));
    await pa.fill('[data-testid="composer"]', 'não enviada ao sair ' + sfx);
    await pa.keyboard.press('Enter');
    await pa.waitForSelector('.msg.failed:has-text("não enviada ao sair")');
    await pa.click('.me-tools .icon-btn:last-child');
    await pa.click('[data-testid="logout"]');
    await pa.waitForSelector('.modal-backdrop:not(.out) .modal .btn.danger');
    check('sair: o aviso diz que há mensagem não enviada', (await text(pa, '.modal-backdrop:not(.out) .modal')).includes('ainda não foi enviada'));
    await pa.click('.modal-backdrop:not(.out) .modal .btn.danger');
    await pa.waitForURL(/\/entrar/);
    const left = await pa.evaluate((id) => [localStorage.getItem('papo.outbox.' + id), localStorage.getItem('papo.drafts.' + id)], ana.me.id);
    check('depois de sair: fila e rascunhos apagados deste aparelho', left[0] === null && left[1] === null, JSON.stringify(left).slice(0, 120));
    await pa.unroute('**/api/channels/*/messages');
  });

  // ---------------------------------------------------------------- registro de atividades
  await step('registro de atividades', async () => {
    const dono = await person('dono9_' + sfx);
    const moder = await person('moder9_' + sfx);
    const memb = await person('memb9_' + sfx);
    const { server: s2 } = (await dono.api('POST', '/api/servers', { name: 'Registro ' + sfx })).body;
    const g2 = s2.channels.find((c) => c.type === 'text');
    const inv2 = (await dono.api('POST', `/api/servers/${s2.id}/invites`, {})).body.invite;
    await moder.api('POST', `/api/invites/${inv2.code}`, {});
    await memb.api('POST', `/api/invites/${inv2.code}`, {});
    await dono.api('PATCH', `/api/servers/${s2.id}/members/${moder.me.id}`, { role: 'mod' });
    // canal fechado para membros e moderadores do servidor (só o dono vê)
    const secret = (await dono.api('POST', `/api/servers/${s2.id}/channels`, { type: 'text', name: 'diretoria',
      permissionOverwrites: [{ targetType: 'role', targetId: 'member', allow: 0, deny: 1 }, { targetType: 'role', targetId: 'mod', allow: 0, deny: 1 }] })).body.channel;
    const ms = (await memb.api('POST', `/api/channels/${g2.id}/messages`, { content: 'conteúdo que não vai para o registro' })).body.message;
    await moder.api('DELETE', `/api/messages/${ms.id}`);
    await moder.api('DELETE', `/api/servers/${s2.id}/members/${memb.me.id}`);

    const pd = await openApp(dono, `/app/${s2.id}/${g2.id}`, 'dono');
    await pd.click('[data-testid="server-menu"]');
    await pd.click('.server-menu .menu-item:has-text("Configurações do servidor")');
    await pd.waitForSelector('.settings-overlay .settings-tab[data-tab="atividades"]');
    await pd.click('.settings-tab[data-tab="atividades"]');
    await pd.waitForSelector('[data-testid="audit-list"] .ra-item');
    const all = await text(pd, '[data-testid="audit-list"]');
    check('registro (dono): frases legíveis — expulsou, apagou uma mensagem em #geral, criou o canal',
      all.includes('expulsou') && /apagou uma mensagem de @memb9_\w+ em #geral/.test(all) && all.includes('criou o canal'), all.slice(0, 240));
    check('registro: sem o conteúdo da mensagem apagada e sem código de convite', !all.includes('conteúdo que não vai') && !all.includes(inv2.code));
    await pd.click('[data-testid="audit-filter-membros"]');
    await pd.waitForFunction(() => [...document.querySelectorAll('[data-testid="audit-list"] .ra-item')].every((x) => /expulsou|cargo/.test(x.innerText)), null, { timeout: 5000 });
    check('filtro "Membros" mostra só ações sobre membros', true);
    await pd.click('[data-testid="audit-filter-convites"]');
    await pd.waitForSelector('[data-testid="audit-list"] [data-testid="audit-invite-create"]');
    check('filtro "Convites": "criou um convite" com validade, sem o código', (await text(pd, '[data-testid="audit-list"]')).includes('criou um convite'));
    await shot(pd, 'registro-atividades');
    await pd.route('**/api/servers/*/audit*', (route) => route.abort('connectionrefused'));
    await pd.click('[data-testid="audit-filter-tudo"]');
    const err = await pd.waitForSelector('[data-testid="audit-list"] [role="alert"] button', { timeout: 5000 }).then(() => true, () => false);
    await pd.unroute('**/api/servers/*/audit*');
    if (err) await pd.click('[data-testid="audit-list"] [role="alert"] button');
    check('sem conexão: erro com "Tentar de novo", que carrega de novo', err && await pd.waitForSelector('[data-testid="audit-list"] .ra-item', { timeout: 5000 }).then(() => true, () => false));
    for (const w of [360, 390]) {
      await pd.setViewportSize({ width: w, height: 800 });
      await pd.waitForTimeout(200);
      check(`registro em ${w} px sem rolagem lateral`, await noSideScroll(pd));
      if (w === 390) await shot(pd, 'registro-atividades-390');
    }
    await pd.close();

    // moderador do servidor (pode expulsar): vê, mas não o que aconteceu no canal privado que ele não vê
    await dono.api('PATCH', `/api/channels/${secret.id}`, { name: 'diretoria-2' });
    const pmod = await openApp(moder, `/app/${s2.id}/${g2.id}`, 'moderador-servidor');
    await pmod.click('[data-testid="server-menu"]');
    await pmod.click('.server-menu .menu-item:has-text("Configurações do servidor")');
    await pmod.click('.settings-tab[data-tab="atividades"]');
    await pmod.waitForSelector('[data-testid="audit-list"] .ra-item');
    const modTxt = await text(pmod, '[data-testid="audit-list"]');
    check('moderador do servidor vê o registro, sem as ações do canal privado que ele não vê', modTxt.includes('expulsou') && !modTxt.includes('diretoria'), modTxt.slice(0, 200));
    await pmod.close();

    // membro comum: sem a aba (e a API recusa)
    const memb2 = await person('memb9b_' + sfx);
    await memb2.api('POST', `/api/invites/${inv2.code}`, {});
    const pm = await openApp(memb2, `/app/${s2.id}/${g2.id}`, 'membro');
    await pm.click('[data-testid="server-menu"]');
    const hasSettings = await pm.locator('.server-menu .menu-item:has-text("Configurações do servidor")').count();
    check('membro comum: sem "Configurações do servidor" (e, portanto, sem o registro)', hasSettings === 0);
    check('API: membro comum recebe 403 no registro', (await memb2.api('GET', `/api/servers/${s2.id}/audit`)).status === 403);
    await pm.close();
  });

  check('nenhum erro de JavaScript nas telas', !jsErrors.length, jsErrors.slice(0, 4).join(' | '));
} catch (e) {
  check('execução do roteiro', false, String(e.message).split('\n')[0].slice(0, 300));
}
await browser.close();
process.exit(ok() ? 0 : 1);
