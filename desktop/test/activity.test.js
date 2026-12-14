'use strict';
// Detecção automática de atividade (desktop/activity.js): leitura de processos, jogos, música e liga/desliga.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ActivityDetector, parseTasklist, detectGame, pickMusic, mediaApp } = require('../activity.js');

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
