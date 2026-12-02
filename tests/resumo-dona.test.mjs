// Regressao (02-12-2026): no Inicio da dona, o destaque do proprio servidor mostrava "0 pessoas agora" (com 4 na chamada)
// e nada de "na voz"/"Acontecendo agora". O resumo do "meu servidor" so era pedido quando ele roda no PC (srv);
// com o servidor no Lobby (VPS, config.servidorRemoto) ele ficava de fora.
// Testa o trecho de verdade de fetchResumos (electron/main.mjs). Rodar: node tests/resumo-dona.test.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const main = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../electron/main.mjs"), "utf8");
const ini = main.indexOf("async function fetchResumos()");
const a = main.indexOf("const alvos = [];", ini), b = main.indexOf("const out = {};", ini);
if (ini < 0 || a < 0 || b < 0) throw new Error("nao achei fetchResumos/alvos em main.mjs");
const alvosDe = new Function("srv", "cfg", "remoteHome", "p", main.slice(a, b) + "\nreturn alvos;");

let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok    " : "FALHOU") + " " + msg); if (!ok) fail++; };
const cfg = { codigo: "xa49-uwwj-5dhd" };
const amigo = { codigo: "abcd-efgh-ijkm", url: "https://amigo.exemplo" };
{
  const al = alvosDe(null, cfg, () => "https://189-24-35-144.sslip.io", { servers: [amigo] });
  const mine = al.find((x) => x.key === "mine");
  check(!!mine && mine.url === "https://189-24-35-144.sslip.io" && mine.scope === cfg.codigo, "servidor da dona no Lobby (VPS): o resumo dele é pedido no endereço da VPS");
  check(al.some((x) => x.key === amigo.codigo), "os outros servidores continuam na lista");
}
{
  const al = alvosDe({ port: 3000 }, cfg, () => null, { servers: [] });
  check(al.find((x) => x.key === "mine")?.url === "http://localhost:3000", "servidor ligado no PC: continua pedindo no próprio PC");
}
{
  const al = alvosDe(null, cfg, () => null, { servers: [] });
  check(!al.some((x) => x.key === "mine"), "sem servidor próprio ligado: não pede resumo dele");
}
console.log(fail ? "RESULTADO: FALHOU" : "RESULTADO: OK");
process.exit(fail ? 1 : 0);
