'use strict';
// Detecção automática de atividade (Rich Presence) no Windows. Quem liga/desliga é a janela do Papo (Configurações >
// Atividades: ligada por padrão, respeitando quem desligou); este detector só roda enquanto estiver ligado.
//
// - Jogos: a cada 15 s lê a lista de processos (tasklist) e compara com uma lista de executáveis de jogos conhecidos
//   + os jogos que a pessoa adicionar. A lista de processos NUNCA sai do computador: só o nome do jogo reconhecido
//   é entregue à janela do Papo.
// - Música: lê as sessões de mídia do Windows (as mesmas dos controles de mídia do sistema, "SMTC") por um processo
//   do PowerShell que fica aberto enquanto a detecção estiver ligada. Por padrão só aplicativos de música contam;
//   navegadores e outros apps só entram se a pessoa permitir (o título de um vídeo pode ser algo pessoal).
// - Aplicativos: alguns programas conhecidos (VS Code, Blender, OBS…) pela mesma lista de processos. Só "está aberto":
//   o título das janelas (que pode ter nome de arquivo, conversa etc.) nunca é lido.
// - Imagens (se a pessoa deixar): ícone do próprio programa detectado e a capa do álbum que o Windows informa para a
//   música tocando. As funções que leem e reduzem as imagens vêm do processo principal (Electron), por injeção.
// Sem dependências novas: usa o tasklist e o PowerShell que já vêm no Windows.
const { execFile, spawn } = require('node:child_process');

// Executável (minúsculo) -> nome do jogo. Lista própria do Papo; dá para adicionar mais pela tela de configurações.
const KNOWN_GAMES = {
  'cs2.exe': 'Counter-Strike 2', 'csgo.exe': 'Counter-Strike: Global Offensive', 'valorant-win64-shipping.exe': 'VALORANT',
  'league of legends.exe': 'League of Legends', 'dota2.exe': 'Dota 2', 'fortniteclient-win64-shipping.exe': 'Fortnite',
  'r5apex.exe': 'Apex Legends', 'r5apex_dx12.exe': 'Apex Legends', 'overwatch.exe': 'Overwatch 2', 'gta5.exe': 'Grand Theft Auto V',
  'gta5_enhanced.exe': 'Grand Theft Auto V', 'rdr2.exe': 'Red Dead Redemption 2', 'minecraft.windows.exe': 'Minecraft',
  'robloxplayerbeta.exe': 'Roblox', 'rocketleague.exe': 'Rocket League', 'eldenring.exe': 'Elden Ring', 'cyberpunk2077.exe': 'Cyberpunk 2077',
  'witcher3.exe': 'The Witcher 3', 'rainbowsix.exe': 'Rainbow Six Siege', 'rainbowsix_vulkan.exe': 'Rainbow Six Siege',
  'tslgame.exe': 'PUBG: Battlegrounds', 'destiny2.exe': 'Destiny 2', 'warframe.x64.exe': 'Warframe', 'eurotrucks2.exe': 'Euro Truck Simulator 2',
  'amtrucks.exe': 'American Truck Simulator', 'factorio.exe': 'Factorio', 'terraria.exe': 'Terraria', 'stardew valley.exe': 'Stardew Valley',
  'hollow_knight.exe': 'Hollow Knight', 'among us.exe': 'Among Us', 'fallguys_client_game.exe': 'Fall Guys', 'rustclient.exe': 'Rust',
  'deadbydaylight-win64-shipping.exe': 'Dead by Daylight', 'cod.exe': 'Call of Duty', 'bg3.exe': "Baldur's Gate 3", 'bg3_dx11.exe': "Baldur's Gate 3",
  'helldivers2.exe': 'Helldivers 2', 'palworld-win64-shipping.exe': 'Palworld', 'sonsoftheforest.exe': 'Sons of the Forest', 'valheim.exe': 'Valheim',
  'starfield.exe': 'Starfield', 'skyrimse.exe': 'The Elder Scrolls V: Skyrim', 'fallout4.exe': 'Fallout 4', 'fc25.exe': 'EA SPORTS FC 25',
  'fc24.exe': 'EA SPORTS FC 24', 'hearthstone.exe': 'Hearthstone', 'wow.exe': 'World of Warcraft', 'diablo iv.exe': 'Diablo IV',
  'sc2_x64.exe': 'StarCraft II', 'osu!.exe': 'osu!', 'genshinimpact.exe': 'Genshin Impact', 'starrail.exe': 'Honkai: Star Rail',
  'zenlesszonezero.exe': 'Zenless Zone Zero', 'marvel-win64-shipping.exe': 'Marvel Rivals', 'lostark.exe': 'Lost Ark',
  'pathofexile_x64.exe': 'Path of Exile', 'pathofexile_x64steam.exe': 'Path of Exile', 'brawlhalla.exe': 'Brawlhalla',
  'tf_win64.exe': 'Team Fortress 2', 'left4dead2.exe': 'Left 4 Dead 2', 'arma3_x64.exe': 'Arma 3', 'phasmophobia.exe': 'Phasmophobia',
  'lethal company.exe': 'Lethal Company', 'dayz_x64.exe': 'DayZ', 'escapefromtarkov.exe': 'Escape from Tarkov', 'forzahorizon5.exe': 'Forza Horizon 5',
  'sekiro.exe': 'Sekiro: Shadows Die Twice', 'darksoulsiii.exe': 'Dark Souls III', 'hogwartslegacy.exe': 'Hogwarts Legacy',
  'cities2.exe': 'Cities: Skylines II', 'cities.exe': 'Cities: Skylines', 'ts4_x64.exe': 'The Sims 4', 'monsterhunterwilds.exe': 'Monster Hunter Wilds',
  'monsterhunterworld.exe': 'Monster Hunter: World', 'fsd-win64-shipping.exe': 'Deep Rock Galactic',
};

// Executável -> [nome, tipo]. developing = programando (editores de código / IDEs); using = "Usando <programa>".
// Só programas em que "estar aberto" já diz o que a pessoa está fazendo; nada de apps que ficam abertos em segundo
// plano (Discord, Steam, navegadores…). A ordem define a prioridade quando há mais de um aberto.
const KNOWN_APPS = {
  'code.exe': ['Visual Studio Code', 'developing'], 'cursor.exe': ['Cursor', 'developing'], 'devenv.exe': ['Visual Studio', 'developing'],
  'idea64.exe': ['IntelliJ IDEA', 'developing'], 'pycharm64.exe': ['PyCharm', 'developing'], 'webstorm64.exe': ['WebStorm', 'developing'],
  'rider64.exe': ['Rider', 'developing'], 'clion64.exe': ['CLion', 'developing'], 'goland64.exe': ['GoLand', 'developing'],
  'phpstorm64.exe': ['PhpStorm', 'developing'], 'studio64.exe': ['Android Studio', 'developing'], 'sublime_text.exe': ['Sublime Text', 'developing'],
  'zed.exe': ['Zed', 'developing'], 'unity.exe': ['Unity', 'developing'], 'unrealeditor.exe': ['Unreal Editor', 'developing'], 'godot.exe': ['Godot', 'developing'],
  'blender.exe': ['Blender', 'using'], 'photoshop.exe': ['Adobe Photoshop', 'using'], 'illustrator.exe': ['Adobe Illustrator', 'using'],
  'afterfx.exe': ['Adobe After Effects', 'using'], 'adobe premiere pro.exe': ['Adobe Premiere Pro', 'using'], 'resolve.exe': ['DaVinci Resolve', 'using'],
  'figma.exe': ['Figma', 'using'], 'krita.exe': ['Krita', 'using'], 'gimp-2.10.exe': ['GIMP', 'using'], 'gimp-3.0.exe': ['GIMP', 'using'],
  'aseprite.exe': ['Aseprite', 'using'], 'fl64.exe': ['FL Studio', 'using'], 'ableton live 12 suite.exe': ['Ableton Live', 'using'],
  'reaper.exe': ['REAPER', 'using'], 'audacity.exe': ['Audacity', 'using'], 'obs64.exe': ['OBS Studio', 'using'],
};

/** Primeiro aplicativo reconhecido entre os processos (na ordem da lista). */
function detectApp(processNames) {
  const running = new Set(processNames.map((n) => n.toLowerCase()));
  for (const [exe, [name, type]] of Object.entries(KNOWN_APPS)) if (running.has(exe)) return { name, type, exe };
  return null;
}

// Processos do sistema que não fazem sentido na lista "escolher entre os programas abertos".
const SYSTEM_PROCESSES = new Set(['system', 'system idle process', 'registry', 'smss.exe', 'csrss.exe', 'wininit.exe', 'services.exe', 'lsass.exe',
  'svchost.exe', 'fontdrvhost.exe', 'winlogon.exe', 'dwm.exe', 'explorer.exe', 'taskhostw.exe', 'sihost.exe', 'ctfmon.exe', 'conhost.exe',
  'runtimebroker.exe', 'searchhost.exe', 'searchindexer.exe', 'startmenuexperiencehost.exe', 'shellexperiencehost.exe', 'textinputhost.exe',
  'dllhost.exe', 'spoolsv.exe', 'audiodg.exe', 'wmiprvse.exe', 'tasklist.exe', 'powershell.exe', 'cmd.exe', 'msmpeng.exe', 'securityhealthservice.exe',
  'securityhealthsystray.exe', 'smartscreen.exe', 'lsaiso.exe', 'memory compression', 'secure system', 'applicationframehost.exe',
  'systemsettings.exe', 'useroobebroker.exe', 'backgroundtaskhost.exe', 'widgets.exe', 'widgetservice.exe', 'phoneexperiencehost.exe',
  'crossdeviceresume.exe', 'nissrv.exe', 'sgrmbroker.exe', 'mpdefendercoreservice.exe', 'electron.exe', 'papo.exe']);

/** Lê a saída de `tasklist /fo csv /nh` e devolve os nomes dos executáveis (minúsculos, sem repetição). */
function parseTasklist(csv) {
  const names = new Set();
  for (const raw of String(csv || '').split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(raw.trim());
    if (m) names.add(m[1].toLowerCase());
  }
  return [...names];
}

/** Primeiro jogo reconhecido entre os processos: os adicionados pela pessoa têm prioridade sobre a lista conhecida. */
function detectGame(processNames, customGames = []) {
  const running = new Set(processNames.map((n) => n.toLowerCase()));
  for (const g of customGames) {
    const exe = String(g?.exe || '').toLowerCase();
    if (exe && running.has(exe)) return { name: String(g.name || exe).slice(0, 80), exe };
  }
  for (const exe of running) if (KNOWN_GAMES[exe]) return { name: KNOWN_GAMES[exe], exe };
  return null;
}

// Identificador do app de mídia no Windows (AppUserModelId) -> nome amigável e tipo.
const MEDIA_APPS = [
  [/spotify/i, 'Spotify', 'music'], [/zunemusic|mediaplayer/i, 'Media Player', 'music'], [/applemusic/i, 'Apple Music', 'music'],
  [/itunes/i, 'iTunes', 'music'], [/deezer/i, 'Deezer', 'music'], [/tidal/i, 'TIDAL', 'music'], [/amazon.?music/i, 'Amazon Music', 'music'],
  [/foobar2000/i, 'foobar2000', 'music'], [/musicbee/i, 'MusicBee', 'music'], [/aimp/i, 'AIMP', 'music'], [/winamp/i, 'Winamp', 'music'],
  [/vlc/i, 'VLC', 'music'], [/soundcloud/i, 'SoundCloud', 'music'], [/youtube.?music/i, 'YouTube Music', 'music'],
  [/chrome/i, 'Google Chrome', 'browser'], [/msedge|microsoftedge/i, 'Microsoft Edge', 'browser'], [/firefox/i, 'Firefox', 'browser'],
  [/opera/i, 'Opera', 'browser'], [/brave/i, 'Brave', 'browser'], [/vivaldi/i, 'Vivaldi', 'browser'],
];
function mediaApp(aumid) {
  const id = String(aumid || '');
  for (const [re, name, kind] of MEDIA_APPS) if (re.test(id)) return { name, kind };
  const base = id.split(/[!\\/]/).pop().replace(/\.exe$/i, '').replace(/_[a-z0-9]{10,}$/i, '');
  return { name: base.slice(0, 40) || 'Outro aplicativo', kind: 'other' };
}

/** Identifica a faixa (app + título + artista): a capa do álbum é guardada por faixa. */
const musicKey = (s) => `${s.app}|${s.title}|${s.artist || ''}`;

/**
 * Escolhe a música que está tocando entre as sessões de mídia do Windows.
 * `includeOthers`: aceita navegadores e apps que não são de música (desligado por padrão).
 */
function pickMusic(sessions, { includeOthers = false, now = Date.now() } = {}) {
  const playing = (Array.isArray(sessions) ? sessions : []).filter((s) => s && s.status === 'Playing' && String(s.title || '').trim());
  const candidates = playing.map((s) => ({ s, app: mediaApp(s.app) })).filter((x) => x.app.kind === 'music' || includeOthers);
  candidates.sort((a, b) => (a.app.kind === 'music' ? 0 : 1) - (b.app.kind === 'music' ? 0 : 1));
  const c = candidates[0];
  if (!c) return null;
  const { s, app } = c;
  const out = { name: String(s.title).trim().slice(0, 80), artist: String(s.artist || '').trim().slice(0, 100) || null, album: String(s.album || '').trim().slice(0, 100) || null, app: app.name, startedAt: null, endsAt: null, key: musicKey(s) };
  // Posição e duração (quando o app informa): calcula quando a música começou e quando termina.
  const pos = Number(s.position);
  const dur = Number(s.duration);
  const upd = Number(s.updated) || now;
  if (Number.isFinite(pos) && pos >= 0 && Number.isFinite(dur) && dur > 1 && dur < 24 * 3600) {
    const startedAt = Math.round(upd - pos * 1000);
    if (startedAt <= now + 1000) { out.startedAt = startedAt; out.endsAt = Math.round(startedAt + dur * 1000); }
  }
  return out;
}

// Script do PowerShell: a cada 5 s escreve UMA linha JSON com as sessões de mídia ([] se não houver nenhuma).
const SMTC_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' } | Select-Object -First 1
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
# (chamado por reflexão: o PowerShell não acha a sobrecarga certa para um objeto COM do Windows)
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethod('AsStreamForRead', [Type[]]@([Windows.Storage.Streams.IInputStream]))
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$sent = @{}
while ($true) {
  $list = @()
  try {
    foreach ($s in $mgr.GetSessions()) {
      try {
        $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $i = $s.GetPlaybackInfo()
        $tl = $s.GetTimelineProperties()
        $o = [pscustomobject]@{ app = $s.SourceAppUserModelId; title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle; status = [string]$i.PlaybackStatus; position = $tl.Position.TotalSeconds; duration = $tl.EndTime.TotalSeconds; updated = $tl.LastUpdatedTime.ToUnixTimeMilliseconds() }
        # Capa do álbum: lida só uma vez por faixa (quando a faixa muda), e só se estiver tocando.
        $key = [string]$s.SourceAppUserModelId + '|' + [string]$p.Title + '|' + [string]$p.Artist
        if (([string]$i.PlaybackStatus) -eq 'Playing' -and $p.Thumbnail -and -not $sent.ContainsKey($key)) {
          $sent[$key] = 1
          try {
            $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
            $rd = $asStream.Invoke($null, @($st))
            $ms = New-Object System.IO.MemoryStream
            $buf = New-Object byte[] 65536
            while (($n = $rd.Read($buf, 0, $buf.Length)) -gt 0 -and $ms.Length -lt 3000000) { $ms.Write($buf, 0, $n) }
            if ($ms.Length -gt 0 -and $ms.Length -lt 3000000) { $o | Add-Member -NotePropertyName thumb -NotePropertyValue ([Convert]::ToBase64String($ms.ToArray())) }
            $ms.Dispose(); $rd.Dispose()
          } catch { }
        }
        $list += $o
      } catch { }
    }
    if ($sent.Count -gt 200) { $sent = @{} }
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject @($list) -Compress -Depth 3))
  } catch { [Console]::Out.WriteLine('{"error":"falha ao ler as sessões de mídia"}') }
  [Console]::Out.Flush()
  Start-Sleep -Seconds 5
}
`;

const DEFAULTS = { enabled: false, games: true, music: true, musicOthers: false, apps: true, images: true, customGames: [] };
const MAX_COVERS = 30;

/**
 * Detector: liga/desliga conforme as opções e avisa (onChange) quando o jogo ou a música mudam.
 * Estado entregue: { supported, enabled, game: {name, exe, startedAt} | null, music: {...} | null, error: string | null }
 */
class ActivityDetector {
  /**
   * getIcon(exe) -> Promise<data URL png | null>: ícone do programa (processo principal, app.getFileIcon).
   * processThumb(Buffer) -> Promise<data URL | null>: reduz a capa do álbum (processo principal, nativeImage).
   */
  constructor({ onChange = () => {}, platform = process.platform, runTasklist, spawnSmtc, getIcon = null, processThumb = null } = {}) {
    this.onChange = onChange;
    this.supported = platform === 'win32';
    this.opts = { ...DEFAULTS };
    this.game = null;
    this.app = null;
    this.music = null;
    this.getIcon = getIcon;
    this.processThumb = processThumb;
    this.icons = new Map(); // exe -> data URL | null (cache: o ícone do programa não muda)
    this.covers = new Map(); // faixa -> data URL | null
    this.musicError = null;
    this.gameTimer = null;
    this.ps = null;
    this.psRestarts = 0;
    this.runTasklist = runTasklist || (() => new Promise((resolve, reject) => {
      execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)));
    }));
    this.spawnSmtc = spawnSmtc || (() => spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SMTC_SCRIPT, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
  }

  state() {
    const music = this.music ? (({ key, ...m }) => ({ ...m, cover: this.opts.images ? this.covers.get(key) || null : null }))(this.music) : null;
    return { supported: this.supported, enabled: this.supported && this.opts.enabled, game: this.game, music, app: this.app, error: this.musicError };
  }

  emit() { try { this.onChange(this.state()); } catch { /* janela fechada */ } }

  /** Aplica as opções vindas das configurações (só campos conhecidos; a lista de jogos é limitada). */
  configure(raw = {}) {
    const o = {
      enabled: raw.enabled === true,
      games: raw.games !== false,
      music: raw.music !== false,
      musicOthers: raw.musicOthers === true,
      apps: raw.apps !== false,
      images: raw.images !== false,
      customGames: (Array.isArray(raw.customGames) ? raw.customGames : []).slice(0, 50)
        .map((g) => ({ exe: String(g?.exe || '').toLowerCase().slice(0, 120), name: String(g?.name || '').slice(0, 80) }))
        .filter((g) => /\.exe$/.test(g.exe) && g.name.trim()),
    };
    this.opts = o;
    const on = this.supported && o.enabled;
    if (on && (o.games || o.apps)) this.startGames(); else { this.stopGames(); this.game = null; this.app = null; }
    if (!o.games) this.game = null;
    if (!o.apps) this.app = null;
    if (on && o.music) this.startMusic(); else { this.stopMusic(); this.music = null; this.musicError = null; }
    if (o.images) { // ligou "Mostrar imagens" com algo já detectado: busca o ícone agora
      if (this.game && !this.game.icon) this.loadIcon(this.game);
      if (this.app && !this.app.icon) this.loadIcon(this.app);
    }
    this.emit();
    return this.state();
  }

  // ---------------------------------------------------------- jogos
  startGames() {
    if (this.gameTimer) { this.pollGames(); return; }
    this.pollGames();
    this.gameTimer = setInterval(() => this.pollGames(), 15_000);
    this.gameTimer.unref?.();
  }
  stopGames() { clearInterval(this.gameTimer); this.gameTimer = null; }
  async pollGames() {
    let names;
    try { names = parseTasklist(await this.runTasklist()); } catch { return; }
    if (!this.gameTimer) return; // desligado enquanto lia
    const game = this.opts.games ? detectGame(names, this.opts.customGames) : null;
    const app = this.opts.apps ? detectApp(names) : null;
    let changed = false;
    // O mesmo jogo/app continua aberto: mantém a hora de início (e o ícone).
    if (!(game && this.game && this.game.exe === game.exe)) {
      changed ||= JSON.stringify(this.game) !== JSON.stringify(game);
      this.game = game ? { ...game, startedAt: Date.now(), icon: null } : null;
      if (this.game) this.loadIcon(this.game);
    }
    if (!(app && this.app && this.app.exe === app.exe)) {
      changed ||= JSON.stringify(this.app) !== JSON.stringify(app);
      this.app = app ? { ...app, startedAt: Date.now(), icon: null } : null;
      if (this.app) this.loadIcon(this.app);
    }
    if (changed) this.emit();
  }

  /** Busca o ícone do programa (uma vez por executável) e avisa quando chegar. */
  loadIcon(target) {
    if (!this.getIcon || !this.opts.images) return;
    const apply = (url) => {
      if (!url) return;
      // ainda é o mesmo jogo/app? (pode ter fechado enquanto lia o ícone)
      if (this.game === target || this.app === target) { target.icon = url; this.emit(); }
    };
    if (this.icons.has(target.exe)) { target.icon = this.icons.get(target.exe); return; }
    Promise.resolve().then(() => this.getIcon(target.exe)).then((url) => {
      const ok = typeof url === 'string' && /^data:image\/png;base64,/.test(url) ? url : null;
      this.icons.set(target.exe, ok);
      if (this.icons.size > 100) this.icons.delete(this.icons.keys().next().value);
      apply(ok);
    }).catch(() => this.icons.set(target.exe, null));
  }

  // ---------------------------------------------------------- música
  startMusic() {
    if (this.ps) { this.applyMusic(this.lastSessions); return; }
    let child;
    try { child = this.spawnSmtc(); } catch { this.musicError = 'Não foi possível ler as sessões de mídia do Windows.'; return; }
    this.ps = child;
    let buf = '';
    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const lineText = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (lineText) this.onSmtcLine(lineText); }
    });
    child.on('exit', () => {
      if (this.ps !== child) return;
      this.ps = null;
      // Fechou sozinho (erro do PowerShell): tenta de novo algumas vezes, depois avisa na tela.
      if (this.supported && this.opts.enabled && this.opts.music && this.psRestarts < 3) {
        this.psRestarts++;
        setTimeout(() => { if (!this.ps && this.opts.enabled && this.opts.music) this.startMusic(); }, 5000 * this.psRestarts).unref?.();
      } else if (this.opts.enabled && this.opts.music) {
        this.musicError = 'A leitura de música do Windows parou. Desligue e ligue a detecção para tentar de novo.';
        this.music = null;
        this.emit();
      }
    });
    child.on('error', () => { /* tratado no exit */ });
  }
  stopMusic() {
    const c = this.ps;
    this.ps = null;
    this.psRestarts = 0;
    this.lastSessions = null;
    try { c?.kill(); } catch { /* já terminou */ }
  }
  onSmtcLine(lineText) {
    let data;
    try { data = JSON.parse(lineText); } catch { return; }
    if (data && !Array.isArray(data) && data.error) {
      this.musicError = 'Não foi possível ler as sessões de mídia do Windows.';
      this.emit();
      return;
    }
    this.musicError = null;
    this.psRestarts = 0;
    this.lastSessions = (Array.isArray(data) ? data : [data]).map((x) => {
      if (!x || typeof x.thumb !== 'string') return x;
      const { thumb, ...rest } = x;
      this.saveCover(musicKey(rest), thumb);
      return rest;
    });
    this.applyMusic(this.lastSessions);
  }

  /** Reduz e guarda a capa do álbum de uma faixa (vem do Windows uma vez por faixa). */
  saveCover(key, base64) {
    if (!this.processThumb || !this.opts.images || this.covers.has(key)) return;
    this.covers.set(key, null);
    let buf;
    try { buf = Buffer.from(base64, 'base64'); } catch { return; }
    if (!buf.length || buf.length > 3_000_000) return;
    Promise.resolve().then(() => this.processThumb(buf)).then((url) => {
      if (typeof url !== 'string' || !/^data:image\/(jpeg|png);base64,/.test(url)) return;
      this.covers.set(key, url);
      while (this.covers.size > MAX_COVERS) this.covers.delete(this.covers.keys().next().value);
      if (this.music?.key === key) this.emit();
    }).catch(() => {});
  }
  applyMusic(sessions) {
    const prev = this.music;
    this.music = sessions ? pickMusic(sessions, { includeOthers: this.opts.musicOthers }) : null;
    // Pequenas variações de posição (< 3 s) não contam como mudança: evita atualizar à toa.
    const key = (m) => (m ? JSON.stringify([m.name, m.artist, m.album, m.app, Math.round((m.startedAt || 0) / 3000), m.endsAt ? Math.round(m.endsAt / 3000) : 0]) : 'null');
    if (key(prev) !== key(this.music)) this.emit();
    else if (prev && this.music) this.music = prev;
  }

  /** Nomes dos programas abertos agora (para a pessoa escolher um jogo que não está na lista). Fica só neste PC. */
  async processNames() {
    if (!this.supported) return [];
    const names = parseTasklist(await this.runTasklist());
    return names.filter((n) => n.endsWith('.exe') && !SYSTEM_PROCESSES.has(n)).sort().slice(0, 400);
  }

  dispose() { this.stopGames(); this.stopMusic(); }
}

module.exports = { ActivityDetector, parseTasklist, detectGame, detectApp, pickMusic, mediaApp, KNOWN_GAMES, KNOWN_APPS, SMTC_SCRIPT };
