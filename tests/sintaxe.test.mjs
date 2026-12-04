// Sintaxe de todo o codigo (02-12-2026): um erro de digitacao no launcher.html (um comentario que engoliu um "}")
// deixava o Inicio inteiro sem funcionar. Este teste confere cada <script> dos .html do app de PC e cada .js/.mjs/.cjs.
// Rodar: node tests/sintaxe.test.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lobby-sintaxe-"));
let fails = 0;
const confere = (arquivo, nome) => {
  try { execFileSync(process.execPath, ["--check", arquivo], { stdio: "pipe" }); console.log("  ok   " + nome); }
  catch (e) { fails++; console.log("  FALHA " + nome + "\n" + String(e.stderr || e.message).split("\n").slice(0, 6).join("\n")); }
};
for (const f of ["server.js", "central.js", "bridge.js", "atalho.js", "electron/main.mjs", "electron/preload.cjs", "electron/games.mjs", "public/app.js", "public/theme.js", "public/music.js", "public/canais.js", "public/ui-dialog.js"]) {
  if (fs.existsSync(path.join(ROOT, f))) confere(path.join(ROOT, f), f);
}
for (const f of fs.readdirSync(path.join(ROOT, "electron")).filter((x) => x.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(ROOT, "electron", f), "utf8");
  [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].forEach((m, i) => {
    const out = path.join(tmp, `${f}-${i}.js`);
    fs.writeFileSync(out, m[1]);
    confere(out, `electron/${f} (script ${i + 1})`);
  });
}
console.log(fails ? `\n${fails} FALHA(S)` : "\nTudo ok");
process.exit(fails ? 1 : 0);
