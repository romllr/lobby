// "Jogando ..." como no Discord: olha os programas abertos no PC e reconhece jogos conhecidos.
// A lista de programas NUNCA sai do PC: so o nome e o icone do jogo vao para o servidor.
import { execFile } from "node:child_process";

// nome do .exe (sem .exe, minusculo) -> nome do jogo
export const KNOWN_GAMES = {
  "valorant-win64-shipping": "VALORANT", "league of legends": "League of Legends", "cs2": "Counter-Strike 2", "csgo": "Counter-Strike: Global Offensive",
  "minecraft.windows": "Minecraft", "minecraftlauncher": "Minecraft Launcher", "fortniteclient-win64-shipping": "Fortnite", "robloxplayerbeta": "Roblox",
  "gta5": "Grand Theft Auto V", "gta5_enhanced": "Grand Theft Auto V", "rdr2": "Red Dead Redemption 2", "r5apex": "Apex Legends", "r5apex_dx12": "Apex Legends",
  "overwatch": "Overwatch 2", "rocketleague": "Rocket League", "dota2": "Dota 2", "genshinimpact": "Genshin Impact", "yuanshen": "Genshin Impact",
  "starrail": "Honkai: Star Rail", "zenlesszonezero": "Zenless Zone Zero", "eldenring": "Elden Ring", "cyberpunk2077": "Cyberpunk 2077",
  "witcher3": "The Witcher 3", "rainbowsix": "Rainbow Six Siege", "rainbowsix_vulkan": "Rainbow Six Siege", "fallguys_client_game": "Fall Guys",
  "among us": "Among Us", "terraria": "Terraria", "stardew valley": "Stardew Valley", "hollow_knight": "Hollow Knight", "sonsoftheforest": "Sons of the Forest",
  "lethal company": "Lethal Company", "phasmophobia": "Phasmophobia", "destiny2": "Destiny 2", "fc25": "EA SPORTS FC 25", "fc24": "EA SPORTS FC 24",
  "cod": "Call of Duty", "tslgame": "PUBG: BATTLEGROUNDS", "warframe.x64": "Warframe", "pathofexile_x64": "Path of Exile", "pathofexilesteam": "Path of Exile",
  "pathofexile2": "Path of Exile 2", "diablo iv": "Diablo IV", "hearthstone": "Hearthstone", "wow": "World of Warcraft", "lostark": "Lost Ark",
  "marvel-win64-shipping": "Marvel Rivals", "project8": "Deadlock", "hades2": "Hades II", "bg3": "Baldur's Gate 3", "bg3_dx11": "Baldur's Gate 3",
  "palworld-win64-shipping": "Palworld", "helldivers2": "HELLDIVERS 2", "ts4_x64": "The Sims 4", "osu!": "osu!", "brawlhalla": "Brawlhalla",
  "sotgame": "Sea of Thieves", "valheim": "Valheim", "rustclient": "Rust", "deadbydaylight-win64-shipping": "Dead by Daylight", "efootball": "eFootball",
  "content warning": "Content Warning", "repo": "R.E.P.O.", "balatro": "Balatro", "peak": "PEAK", "nba2k25": "NBA 2K25", "forzahorizon5": "Forza Horizon 5",
  "acshadows": "Assassin's Creed Shadows", "monsterhunterwilds": "Monster Hunter Wilds", "thefinals": "THE FINALS", "deltaforce-win64-shipping": "Delta Force",
  "wuthering waves": "Wuthering Waves", "client-win64-shipping": "Wuthering Waves", "silksong": "Hollow Knight: Silksong", "geometrydash": "Geometry Dash",
};

const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => res(err ? "" : String(out))));

// nomes dos programas abertos (rapido: tasklist)
export async function runningExes() {
  const out = await run("tasklist", ["/fo", "csv", "/nh"]);
  const set = new Set();
  for (const line of out.split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(line);
    if (m) set.add(m[1].replace(/\.exe$/i, "").toLowerCase());
  }
  return set;
}

// Spotify do PC (beta-ui item 12, 04-12-2026): tocando, o titulo da janela e "Artista - Musica"; pausado e
// "Spotify"/"Spotify Premium". null = Spotify fechado. chcp 65001 = acentos certos. So o titulo e lido.
export async function spotifyNow() {
  const out = await new Promise((res) => execFile("cmd.exe", ["/d", "/c", 'chcp 65001>nul & tasklist /fi "imagename eq Spotify.exe" /fo csv /nh /v'],
    { windowsHide: true, windowsVerbatimArguments: true, timeout: 8000 }, (err, o) => res(err ? "" : String(o))));
  if (!/^"Spotify\.exe"/im.test(out)) return null;
  for (const line of out.split(/\r?\n/)) {
    const t = /"([^"]*)"\s*$/.exec(line)?.[1] || "";
    const i = t.indexOf(" - ");
    if (i > 0 && !/^spotify\b/i.test(t)) return { artist: t.slice(0, i).trim().slice(0, 120), title: t.slice(i + 3).trim().slice(0, 120) };
  }
  return { artist: "", title: "" }; // aberto, mas pausado
}

// programas com janela aberta (para "adicionar jogo"), com o caminho do .exe
export async function windowedPrograms() {
  const ps = "Get-Process | Where-Object { $_.MainWindowTitle -and $_.Path } | Select-Object ProcessName, MainWindowTitle, Path | ConvertTo-Json -Compress";
  const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps]);
  try {
    const j = JSON.parse(out || "[]");
    return (Array.isArray(j) ? j : [j]).map((p) => ({ exe: String(p.ProcessName).toLowerCase(), title: p.MainWindowTitle, path: p.Path }));
  } catch { return []; }
}

export async function exePath(exe) {
  const safe = exe.replace(/'/g, "''");
  const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Name '${safe}' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1).Path`]);
  return out.trim() || null;
}

// Jogo aberto pela Steam: a propria Steam grava o codigo do jogo em RunningAppID (0 = nenhum).
// O nome vem do registro (ou do appmanifest) e o icone do cache da biblioteca da Steam. Nada sai do PC alem disso.
const STEAM_KEY = "HKCU\\Software\\Valve\\Steam";
export async function steamRunningId() {
  const out = await run("reg", ["query", STEAM_KEY, "/v", "RunningAppID"]);
  const m = /RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
  return m ? parseInt(m[1], 16) : 0;
}
export async function steamGame(id) {
  id = Number(id) || 0;
  if (!id) return null;
  // PowerShell le o nome com acentos certos (o reg.exe usa a pagina de codigo antiga do console)
  const ps = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $s=Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam' -EA 0; $a=Get-ItemProperty 'HKCU:\\Software\\Valve\\Steam\\Apps\\${id}' -EA 0; @{ name=$a.Name; path=$s.SteamPath } | ConvertTo-Json -Compress`;
  let name = null, steamPath = null;
  try { const j = JSON.parse(await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps]) || "{}"); name = j.name || null; steamPath = j.path || null; } catch {}
  return { id, name, steamPath };
}
