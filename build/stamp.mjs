// Marca a versao deste .exe (data/hora do build). Os amigos comparam com a do dono do servidor
// e, se a deles for mais antiga, o app oferece a atualizacao.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
fs.writeFileSync(path.join(HERE, "..", "electron", "build.json"), JSON.stringify({ build: Date.now() }) + "\n");
console.log("build marcado");
