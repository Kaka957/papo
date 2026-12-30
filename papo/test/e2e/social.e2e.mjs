// Experiência social em navegador real: atividade (Rich Presence) com privacidade, amigos e perfil completo.
// Duas contas, dois navegadores: o que uma faz, a outra vê em tempo real. Rode com:
//   PAPO_URL=http://127.0.0.1:3000 node test/e2e/social.e2e.mjs      (SHOTS_DIR=/pasta salva capturas)
import fs from 'node:fs';
import path from 'node:path';
import { launch, reporter, BASE } from './browser.mjs';

const { check, ok } = reporter();
const sfx = Date.now().toString(36).slice(-5);
const browser = await launch();
const H = { 'X-Papo': '1', Origin: BASE };
const errors = [];
const SHOTS = process.env.SHOTS_DIR || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (pg, name) => { if (SHOTS) { await pg.waitForTimeout(400); await pg.screenshot({ path: path.join(SHOTS, name + '.png') }); } };

async function person(username, displayName) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, locale: 'pt-BR' });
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
  page.on('console', (m) => { if (m.type() === 'error' && !/Permissions-Policy/.test(m.text())) errors.push(`[${username}] ${m.text()}`); });
  return { ctx, call, me: me.user, page };
}

try {
  const ana = await person('soc_ana_' + sfx, 'Ana Social');
  const bia = await person('soc_bia_' + sfx, 'Bia Social');
  const caio = await person('soc_caio_' + sfx, 'Caio Social');
  const { server } = await ana.call('POST', '/api/servers', { name: 'Social ' + sfx });
  const text = server.channels.find((c) => c.type === 'text');
  const { invite } = await ana.call('POST', `/api/servers/${server.id}/invites`, {});
  await bia.call('POST', `/api/invites/${invite.code}`, {});
  await ana.call('POST', '/api/friends/request', { userId: bia.me.id });
  await bia.call('POST', `/api/friends/${ana.me.id}/accept`);
  await caio.call('POST', '/api/friends/request', { userId: bia.me.id });
  await caio.call('POST', `/api/servers/${server.id}/invites`, {}).catch(() => {}); // (Caio não está no servidor)

  const a = ana.page;
  const b = bia.page;
  await a.goto(`${BASE}/app/${server.id}/${text.id}`);
  await b.goto(`${BASE}/app/${server.id}/${text.id}`);
  await a.waitForSelector('[data-testid="me-button"]');
  await b.waitForSelector(`[data-testid="member-${ana.me.id}"]`);

  // ---------------------------------------------------------------- definir atividade pelo menu de status
  await a.click('[data-testid="me-button"]');
  await a.click('[data-testid="set-activity"]');
  await a.click('[data-testid="activity-type-playing"]');
  await a.fill('[data-testid="activity-name"]', 'Xadrez Online');
  await a.fill('[data-testid="activity-details"]', 'Partida ranqueada');
  await a.click('.modal button:has-text("Salvar")');
  const seen = await b.waitForFunction((id) => document.querySelector(`[data-testid="member-${id}"] .activity-line`)?.textContent || '', ana.me.id, { timeout: 8000 })
    .then((x) => x.jsonValue()).catch(() => '');
  check('atividade definida aparece em tempo real na lista de membros de outra pessoa', seen.includes('Jogando Xadrez Online'), seen);
  await shot(b, 'membros-com-atividade');
  await b.click(`[data-testid="member-${ana.me.id}"]`);
  await b.waitForSelector('[data-testid="profile-card"] .activity-card');
  const t1 = await b.textContent('[data-testid="profile-card"] .ac-time');
  await b.waitForTimeout(1300);
  const t2 = await b.textContent('[data-testid="profile-card"] .ac-time');
  check('cartão de perfil mostra a atividade com o tempo correndo', /decorrido/.test(t1) && t1 !== t2, `${t1} → ${t2}`);
  await shot(b, 'perfil-com-atividade');
  await b.click('[data-testid="open-full-profile"]');
  await b.waitForSelector('.profile-modal .fp-server');
  const fpText = await b.textContent('.profile-modal');
  check('perfil completo abre com a atividade e os servidores em comum', (await b.locator('.profile-modal .activity-card').count()) === 1 && fpText.includes('Social ' + sfx));
  check('perfil completo sem textos soltos ("null"/"undefined")', !/\bnull\b|\bundefined\b/.test(fpText));
  await shot(b, 'perfil-completo');
  await b.keyboard.press('Escape');

  // ---------------------------------------------------------------- amigos: atividade, "Ativo agora", busca e grupos
  await b.click('[data-testid="home"]');
  await b.waitForSelector(`[data-testid="friend-${ana.me.username}"]`);
  check('lista de amigos mostra o que a pessoa está fazendo', (await b.textContent(`[data-testid="friend-${ana.me.username}"] .friend-sub`)).includes('Xadrez Online'));
  check('coluna "Ativo agora" mostra a atividade do amigo', (await b.locator('.active-now .now-card').count()) === 1);
  await shot(b, 'amigos-ativo-agora');
  await b.click('[data-testid="tab-all"]');
  check('aba "Todos" agrupa por presença (nome do grupo + contador)', await b.evaluate(() => [...document.querySelectorAll('.friends-list .friends-count')].some((e) => e.firstChild?.textContent === 'Online' && e.querySelector('.members-count')?.textContent === '1')));
  await b.fill('[data-testid="friends-search"]', 'zzz-ninguem');
  check('busca na lista de amigos filtra', (await b.locator('.friends-list .friend-row').count()) === 0 && (await b.textContent('.friends-list')).includes('Nenhum amigo encontrado'));
  await b.fill('[data-testid="friends-search"]', 'ana soc');
  check('busca ignora maiúsculas e encontra pelo nome', (await b.locator('.friends-list .friend-row').count()) === 1);
  await b.click('[data-testid="tab-pending"]');
  await b.waitForSelector(`[data-testid="friend-${caio.me.username}"] [data-testid="friend-accept"]`);
  check('pedido recebido aparece em "Pendentes" com aceitar/recusar', true);
  await b.click(`[data-testid="friend-${caio.me.username}"] [data-testid="friend-accept"]`);
  await b.waitForSelector(`[data-testid="friend-${caio.me.username}"]`, { state: 'detached', timeout: 8000 });
  check('aceitar o pedido tira da lista de pendentes', true);
  // volta para "Online", onde a linha da Ana (com a atividade) aparece
  await b.click('[data-testid="tab-online"]');
  await b.waitForSelector(`[data-testid="friend-${ana.me.username}"] .activity-line`);

  // ---------------------------------------------------------------- privacidade
  await a.locator('.me-tools .icon-btn').last().click();
  await a.click('.settings-tab[data-tab="atividade"]');
  await a.waitForSelector('[data-testid="activity-share"]', { state: 'attached' });
  check('na web, a detecção automática explica que é do app do Windows (sem opção que não funciona)', (await a.textContent('.settings-content')).includes('Disponível no app do Papo para Windows') && (await a.locator('[data-testid="activity-auto"]').count()) === 0);
  await shot(a, 'config-atividades-web');
  await a.click('.toggle-row:has([data-testid="activity-share"])');
  const gone = await b.waitForFunction((u) => !document.querySelector(`[data-testid="friend-${u}"] .activity-line`), ana.me.username, { timeout: 8000 }).then(() => true, () => false);
  check('desligar "Mostrar minha atividade" faz a atividade sumir para os outros', gone);
  await a.click('.toggle-row:has([data-testid="activity-share"])');
  const back = await b.waitForFunction((u) => !!document.querySelector(`[data-testid="friend-${u}"] .activity-line`), ana.me.username, { timeout: 8000 }).then(() => true, () => false);
  check('religar faz a atividade voltar', back);
  await a.keyboard.press('Escape');
  await a.waitForSelector('.settings-overlay', { state: 'detached' });

  await a.click('[data-testid="me-button"]');
  await a.click('[data-testid="presence-invisible"]');
  // O que a Bia RECEBEU (não só o que está desenhado): presença offline e nenhuma atividade.
  const hidden = await b.waitForFunction((id) => { const u = window.__papo.S.users.get(id); return u && u.presence === 'offline' && !u.activity; }, ana.me.id, { timeout: 8000 }).then(() => true, () => false);
  await b.click('[data-testid="tab-all"]');
  const row = await b.textContent(`[data-testid="friend-${ana.me.username}"] .friend-sub`);
  check('no modo invisível ninguém vê a atividade (nem nos dados recebidos)', hidden && !row.includes('Xadrez'), row);
  await b.click('[data-testid="tab-online"]');
  await a.click('[data-testid="me-button"]');
  await a.click('[data-testid="presence-online"]');
  await b.waitForFunction((u) => !!document.querySelector(`[data-testid="friend-${u}"] .activity-line`), ana.me.username, { timeout: 8000 });

  // ---------------------------------------------------------------- fechar/recarregar
  await a.reload();
  await a.waitForSelector('[data-testid="me-button"]');
  const again = await b.waitForFunction((u) => !!document.querySelector(`[data-testid="friend-${u}"] .activity-line`), ana.me.username, { timeout: 10000 }).then(() => true, () => false);
  check('ao recarregar, a atividade definida neste aparelho volta sozinha', again);
  await a.close();
  const closed = await b.waitForFunction((u) => !document.querySelector(`[data-testid="friend-${u}"] .activity-line`), ana.me.username, { timeout: 10000 }).then(() => true, () => false);
  check('fechar o app/aba faz a atividade sumir', closed);

  check('sem erros de JavaScript nas páginas', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
await browser.close();
process.exit(ok() ? 0 : 1);
