'use strict';
// Detecção automática de atividade (desktop/activity.js): leitura de processos, jogos, música e liga/desliga.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ActivityDetector, parseTasklist, detectGame, detectApp, pickMusic, mediaApp, KNOWN_APPS } = require('../activity.js');

const TASKLIST = [
  '"System Idle Process","0","Services","0","8 K"',
  '"svchost.exe","1234","Services","0","12.345 K"',
  '"cs2.exe","4321","Console","1","2.000.000 K"',
  '"Spotify.exe","555","Console","1","300.000 K"',
  '"MeuJogo.exe","777","Console","1","100.000 K"',
  '"svchost.exe","1235","Services","0","9.999 K"',
].join('\r\n');

test('lê a lista de processos do Windows (tasklist /fo csv /nh)', () => {
  assert.deepEqual(parseTasklist(TASKLIST), ['system idle process', 'svchost.exe', 'cs2.exe', 'spotify.exe', 'meujogo.exe']);
  assert.deepEqual(parseTasklist(''), []);
  assert.deepEqual(parseTasklist('INFORMAÇÕES: nenhuma tarefa'), []);
});

test('reconhece jogos conhecidos; jogos adicionados pela pessoa têm prioridade', () => {
  const procs = parseTasklist(TASKLIST);
  assert.deepEqual(detectGame(procs), { name: 'Counter-Strike 2', exe: 'cs2.exe' });
  assert.deepEqual(detectGame(procs, [{ exe: 'MeuJogo.exe', name: 'Meu Jogo Indie' }]), { name: 'Meu Jogo Indie', exe: 'meujogo.exe' });
  assert.equal(detectGame(['notepad.exe', 'chrome.exe']), null);
});

test('identifica o aplicativo de mídia', () => {
  assert.deepEqual(mediaApp('Spotify.exe'), { name: 'Spotify', kind: 'music' });
  assert.deepEqual(mediaApp('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify'), { name: 'Spotify', kind: 'music' });
  assert.deepEqual(mediaApp('Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic'), { name: 'Media Player', kind: 'music' });
  assert.deepEqual(mediaApp('chrome.exe'), { name: 'Google Chrome', kind: 'browser' });
  assert.equal(mediaApp('C:\\Apps\\TocadorX.exe').kind, 'other');
});

test('música: só apps de música por padrão; navegadores só com permissão; pausado não conta; tempo calculado', () => {
  const now = 1_800_000_000_000;
  const chrome = { app: 'chrome.exe', title: 'Vídeo pessoal', artist: 'Canal', status: 'Playing', position: 10, duration: 60, updated: now };
  const spotify = { app: 'Spotify.exe', title: 'Garota de Ipanema', artist: 'Tom Jobim', album: 'Getz/Gilberto', status: 'Playing', position: 30, duration: 300, updated: now - 2000 };
  assert.equal(pickMusic([chrome], { now }), null, 'navegador fica de fora por padrão (o título de um vídeo pode ser pessoal)');
  assert.equal(pickMusic([chrome], { now, includeOthers: true }).app, 'Google Chrome');
  const m = pickMusic([chrome, spotify], { now, includeOthers: true });
  assert.equal(m.app, 'Spotify', 'app de música tem preferência');
  assert.equal(m.name, 'Garota de Ipanema');
  assert.equal(m.artist, 'Tom Jobim');
  assert.equal(m.album, 'Getz/Gilberto');
  assert.equal(m.startedAt, now - 2000 - 30_000);
  assert.equal(m.endsAt, m.startedAt + 300_000);
  assert.equal(pickMusic([{ ...spotify, status: 'Paused' }], { now }), null, 'pausado não conta');
  assert.equal(pickMusic([{ ...spotify, title: '   ' }], { now }), null, 'sem título não conta');
  const semTempo = pickMusic([{ ...spotify, duration: 0 }], { now });
  assert.equal(semTempo.startedAt, null);
  assert.equal(pickMusic('lixo', { now }), null);
});

function fakePs() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stdout.setEncoding = () => {};
  c.killed = false;
  c.kill = () => { c.killed = true; c.emit('exit', null); };
  return c;
}

test('detector: desligado por padrão; liga só o que foi pedido; desliga e encerra o PowerShell', async () => {
  let tasklist = TASKLIST;
  const spawned = [];
  const states = [];
  const d = new ActivityDetector({
    platform: 'win32', onChange: (s) => states.push(s),
    runTasklist: async () => tasklist,
    spawnSmtc: () => { const c = fakePs(); spawned.push(c); return c; },
  });
  assert.equal(d.state().enabled, false);
  assert.equal(d.state().game, null);
  assert.equal(spawned.length, 0, 'nada roda antes de a pessoa ligar');

  d.configure({ enabled: true, games: true, music: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(d.state().game.name, 'Counter-Strike 2');
  assert.equal(spawned.length, 0, 'música desligada: PowerShell não é aberto');
  const startedAt = d.state().game.startedAt;
  await d.pollGames();
  assert.equal(d.state().game.startedAt, startedAt, 'o mesmo jogo aberto mantém a hora de início');
  tasklist = '"notepad.exe","1","Console","1","1 K"';
  await d.pollGames();
  assert.equal(d.state().game, null, 'fechou o jogo: some');

  d.configure({ enabled: true, games: false, music: true });
  assert.equal(spawned.length, 1);
  spawned[0].stdout.emit('data', JSON.stringify([{ app: 'Spotify.exe', title: 'Aquarela', artist: 'Toquinho', status: 'Playing', position: 5, duration: 200, updated: Date.now() }]) + '\n');
  assert.equal(d.state().music.name, 'Aquarela');
  assert.equal(states.at(-1).music.artist, 'Toquinho');
  spawned[0].stdout.emit('data', '[]\n');
  assert.equal(d.state().music, null, 'parou de tocar: some');
  spawned[0].stdout.emit('data', '{"error":"x"}\n');
  assert.match(d.state().error, /sessões de mídia/);

  d.configure({ enabled: false });
  assert.equal(spawned[0].killed, true, 'desligar encerra o PowerShell');
  assert.equal(d.state().music, null);
  assert.equal(d.state().game, null);
  assert.equal(d.gameTimer, null);
  d.dispose();
});

test('detector: fora do Windows não roda nada; opções desconhecidas e jogos inválidos são descartados', async () => {
  let ran = false;
  const d = new ActivityDetector({ platform: 'linux', runTasklist: async () => { ran = true; return ''; }, spawnSmtc: () => { ran = true; return fakePs(); } });
  const s = d.configure({ enabled: true, games: true, music: true });
  assert.equal(s.supported, false);
  assert.equal(s.enabled, false);
  assert.equal(ran, false);
  assert.deepEqual(await d.processNames(), []);
  const w = new ActivityDetector({ platform: 'win32', runTasklist: async () => TASKLIST, spawnSmtc: fakePs });
  w.configure({ enabled: false, customGames: [{ exe: 'bom.exe', name: 'Bom' }, { exe: 'semexe', name: 'X' }, { exe: 'ruim.exe', name: '  ' }, 'lixo'] });
  assert.deepEqual(w.opts.customGames, [{ exe: 'bom.exe', name: 'Bom' }]);
  const names = await w.processNames();
  assert.ok(names.includes('cs2.exe') && names.includes('meujogo.exe'));
  assert.ok(!names.includes('svchost.exe'), 'processos do sistema ficam de fora da lista de escolha');
  w.dispose();
});

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const PNG_URL = 'data:image/png;base64,iVBORw0KGgo=';

test('aplicativos: reconhece programas conhecidos (programando / usando); apps de segundo plano não contam', () => {
  assert.deepEqual(detectApp(['explorer.exe', 'Code.exe']), { name: 'Visual Studio Code', type: 'developing', exe: 'code.exe' });
  assert.deepEqual(detectApp(['blender.exe']), { name: 'Blender', type: 'using', exe: 'blender.exe' });
  assert.equal(detectApp(['discord.exe', 'steam.exe', 'chrome.exe', 'spotify.exe']), null);
  for (const [exe, [name, type]] of Object.entries(KNOWN_APPS)) {
    assert.match(exe, /^[a-z0-9 _.+-]+\.exe$/, exe);
    assert.ok(name && ['developing', 'using'].includes(type), exe);
  }
});

test('detector: jogo tem prioridade sobre aplicativo; cada um com o ícone do programa (buscado uma vez)', async () => {
  let tasklist = '"blender.exe","1","Console","1","1 K"\r\n"cs2.exe","2","Console","1","1 K"';
  const asked = [];
  const d = new ActivityDetector({
    platform: 'win32', runTasklist: async () => tasklist, spawnSmtc: fakePs,
    getIcon: async (exe) => { asked.push(exe); return exe === 'cs2.exe' ? PNG_URL : 'http://nao-e-data-url' },
  });
  d.configure({ enabled: true, music: false });
  await tick();
  let s = d.state();
  assert.equal(s.game.name, 'Counter-Strike 2');
  assert.equal(s.app.name, 'Blender');
  assert.equal(s.game.icon, PNG_URL);
  assert.equal(s.app.icon, null, 'ícone que não é PNG em data URL é descartado');
  await d.pollGames();
  assert.deepEqual(asked.sort(), ['blender.exe', 'cs2.exe'], 'o mesmo programa aberto não busca o ícone de novo');
  tasklist = '"blender.exe","1","Console","1","1 K"';
  await d.pollGames();
  assert.equal(d.state().game, null);
  assert.equal(d.state().app.name, 'Blender');
  d.configure({ enabled: true, music: false, apps: false });
  await tick();
  assert.equal(d.state().app, null, 'Aplicativos desligado: some');
  d.configure({ enabled: true, music: false, images: false });
  tasklist = '"cs2.exe","9","Console","1","1 K"';
  asked.length = 0;
  d.icons.clear();
  await d.pollGames();
  assert.equal(d.state().game.icon, null);
  assert.equal(asked.length, 0, 'Mostrar imagens desligado: nem busca o ícone');
  d.dispose();
});

test('detector: capa do álbum vem do Windows uma vez por faixa, é reduzida e some com "Mostrar imagens" desligado', async () => {
  const ps = fakePs();
  const thumbs = [];
  const d = new ActivityDetector({
    platform: 'win32', runTasklist: async () => '', spawnSmtc: () => ps,
    processThumb: async (buf) => { thumbs.push(buf.length); return 'data:image/jpeg;base64,/9j/AA=='; },
  });
  d.configure({ enabled: true, games: false, apps: false });
  const track = { app: 'Spotify.exe', title: 'Aquarela', artist: 'Toquinho', album: 'Aquarela', status: 'Playing', position: 10, duration: 200, updated: Date.now() };
  ps.stdout.emit('data', JSON.stringify([{ ...track, thumb: Buffer.from('imagem-original').toString('base64') }]) + '\n');
  await tick();
  assert.equal(d.state().music.name, 'Aquarela');
  assert.equal(d.state().music.cover, 'data:image/jpeg;base64,/9j/AA==');
  assert.equal('key' in d.state().music, false, 'detalhes internos não saem do detector');
  assert.deepEqual(thumbs, [15]);
  ps.stdout.emit('data', JSON.stringify([track]) + '\n');
  await tick();
  assert.equal(d.state().music.cover, 'data:image/jpeg;base64,/9j/AA==', 'a capa continua nas leituras seguintes (sem reenviar a imagem)');
  ps.stdout.emit('data', JSON.stringify([{ ...track, title: 'Outra' }]) + '\n');
  await tick();
  assert.equal(d.state().music.cover, null, 'faixa nova sem capa: nada de reaproveitar a capa da anterior');
  d.configure({ enabled: true, games: false, apps: false, images: false });
  ps.stdout.emit('data', JSON.stringify([track]) + '\n');
  assert.equal(d.state().music.cover, null);
  d.dispose();
});

test('música sem duração informada: não inventa tempo nem barra de progresso', () => {
  const m = pickMusic([{ app: 'Spotify.exe', title: 'Ao vivo', status: 'Playing', position: 0.02, duration: -0.000001, updated: Date.now() }]);
  assert.equal(m.startedAt, null);
  assert.equal(m.endsAt, null);
});
