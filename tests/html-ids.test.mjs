// Regressao (01-12-2026): tela vazia ao abrir o servidor. O app.js novo foi para o servidor sem o index.html
// novo: `$("#kbSave").onclick = ...` (codigo que roda ao carregar) achou null e o app parou no "carregando".
// Confere que todo `$("#id").on... =` / `.addEventListener` no nivel de cima do app.js tem o elemento no index.html.
// Rodar contra o git:      node tests/html-ids.test.mjs
// Contra o que esta no ar: node tests/html-ids.test.mjs https://189-24-35-144.sslip.io   (rode ANTES/DEPOIS de subir)
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.argv[2];
const get = async (f) => base ? (await fetch(base.replace(/\/$/, "") + "/" + f)).text() : readFileSync(path.join(ROOT, "public", f), "utf8");
const [app, html] = await Promise.all([get("app.js"), get("index.html")]);

// so linhas sem indentacao (rodam ao carregar a pagina; dentro de funcoes o elemento pode ser criado depois)
const ids = new Set();
for (const line of app.split("\n")) {
  const m = /^\$\("#([\w-]+)"\)\??\.(on\w+\s*=|addEventListener\()/.exec(line);
  if (m) ids.add(m[1]);
}
const missing = [...ids].filter((id) => !new RegExp(`id=["']${id}["']`).test(html));
console.log(`${base || "git"}: ${ids.size} elementos usados ao carregar, ${missing.length} faltando no index.html`);
if (missing.length) console.log("faltando:", missing.join(", "));
console.log(missing.length ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(missing.length ? 1 : 0);
