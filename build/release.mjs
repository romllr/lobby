// Publica a versao atual no GitHub (Releases de romllr/lobby): tag "build-<numero>", Lobby.exe e Lobby.exe.sha256.
// O Lobby de todo mundo confere essa pagina e se atualiza sozinho.
// Usa o login do GitHub guardado pelo Git (Git Credential Manager). O token nunca aparece na tela nem vai para arquivo.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = "romllr/lobby";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXE = path.join(ROOT, "dist", "Lobby.exe");
const build = JSON.parse(fs.readFileSync(path.join(ROOT, "electron", "build.json"), "utf8")).build;
const notes = (() => { try { const n = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "patch-notes.json"), "utf8"))[0]; return n; } catch { return null; } })();

function token() {
  const r = spawnSync("git", ["credential", "fill"], { input: "protocol=https\nhost=github.com\n\n", encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  const t = /^password=(.+)$/m.exec(r.stdout || "")?.[1];
  if (!t) throw new Error("Sem login do GitHub guardado. Rode um 'git push' uma vez para entrar.");
  return t.trim();
}
const auth = token();
const gh = async (url, opts = {}) => {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${auth}`, Accept: "application/vnd.github+json", "User-Agent": "Lobby-release", ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
};

if (!fs.existsSync(EXE)) throw new Error("Falta o dist/Lobby.exe (rode npm run exe antes).");
const buf = fs.readFileSync(EXE);
const sha = crypto.createHash("sha256").update(buf).digest("hex");
const tag = `build-${build}`;
const title = notes?.v ? `Lobby v${notes.v}` : `Lobby ${new Date(build).toLocaleDateString("pt-BR")}`;
const body = [
  notes?.itens?.length ? "Novidades:\n" + notes.itens.map((x) => "- " + (typeof x === "string" ? x : x.t)).join("\n") : "",
  "",
  `SHA-256 do Lobby.exe: ${sha}`,
  "O Lobby se atualiza sozinho ao abrir. Para instalar a primeira vez, baixe o Lobby.exe aqui embaixo.",
].join("\n").trim();

const rel = await gh(`https://api.github.com/repos/${REPO}/releases`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tag_name: tag, target_commitish: "main", name: title, body, draft: false, prerelease: false, make_latest: "true" }),
});
const up = (name, data, type) => gh(`https://uploads.github.com/repos/${REPO}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": type, "Content-Length": String(data.length) }, body: data });
await up("Lobby.exe", buf, "application/vnd.microsoft.portable-executable");
await up("Lobby.exe.sha256", Buffer.from(`${sha}  Lobby.exe\n`), "text/plain");
console.log(`Publicado: ${rel.html_url}`);
// avisa na hora o Lobby de quem esta com o app aberto (ele confere o GitHub; o sinal sozinho nao instala nada)
try {
  const r = await fetch("https://ntfy.sh/lobby-app-versao-romllr", { method: "POST", body: String(build), headers: { Title: "lobby-versao" }, signal: AbortSignal.timeout(10000) });
  console.log(r.ok ? "Aviso em tempo real enviado." : "Aviso em tempo real falhou (" + r.status + ").");
} catch (e) { console.log("Aviso em tempo real falhou: " + e.message); }
