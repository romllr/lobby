// Rodape padronizado (beta-ui item 8): Inicio (launcher) e pagina do servidor com os mesmos
// icones, alturas (voz 56px, conta 64px) e botoes (32px, icone 18px).
import { readFileSync } from "node:fs";
const L = readFileSync(new URL("../electron/launcher.html", import.meta.url), "utf8");
const H = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const C = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const A = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const M = readFileSync(new URL("../electron/main.mjs", import.meta.url), "utf8");
const P = readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8");
let falhas = 0;
const check = (nome, ok) => { console.log((ok ? "  ok   " : "  FALHA ") + nome); if (!ok) falhas++; };

check("servidor: soundboard com ph-waveform", /id="vbSb"[^>]*>\s*<i class="ph ph-waveform"/.test(H));
check("servidor: sair da call com ph-phone-disconnect", /id="vbLeave"[^>]*>\s*<i class="ph ph-phone-disconnect"/.test(H));
check("servidor: engrenagem ph-gear-six", /id="settingsBtn"[^>]*>\s*<i class="ph ph-gear-six"/.test(H));
check("servidor: microfone/fone em contorno", A.includes("'<i class=\"ph ph-microphone\"></i>'") && A.includes("'<i class=\"ph ph-headphones\"></i>'"));
check("servidor: \"Sala · Servidor\"", /vbChannel"\)\.textContent = c \? \[c\.name, [^\]]+\]\.filter\(Boolean\)\.join\(" · "\)/.test(A));
check("servidor: voz 56px e conta 64px", /\.voice-bar \{ min-height: 56px/.test(C) && /\.me-panel \{ min-height: 64px; height: 64px/.test(C));
check("servidor: botoes 32px / icone 18px", /\.me-panel \.icon-btn,[\s\S]{0,60}width: 32px; height: 32px/.test(C) && /icon-btn i \{ font-size: 18px/.test(C));
check("servidor: nome 14px (o span do nome nao cai no fs-sm do .me-name span)", /\.me-panel #meName \{ font-size: 14px/.test(C) && /\.me-panel #meName \.nick \{ font-size: inherit/.test(C) && !/\.me-panel \.me-name span \{ font-size: 12px/.test(C));
check("servidor: microfone mudo vermelho", /\.me-panel \.icon-btn\.off \{ color: var\(--red\)/.test(C));

check("Inicio: soundboard com ph-waveform antes do telefone", /id="hvSb"[^>]*><i class="ph ph-waveform"><\/i><\/button>\s*<button class="hico danger" id="hvLeave"[^>]*><i class="ph ph-phone-disconnect">/.test(L));
check("Inicio: \"Sala · Servidor\"", /hvWhere"\)\.textContent = \[st\.canal, st\.servidor\]\.filter\(Boolean\)\.join\(" · "\)/.test(L));
check("Inicio: voz 56px e conta 64px", /\.hvoice \{ min-height: 56px/.test(L) && /\.hme \{ height: 64px/.test(L));
check("Inicio: botoes 32px / icone 18px", /\.hme \.hico, \.hvoice \.hico \{ width: 32px; height: 32px; min-width: 32px; border-radius: 8px; font-size: 18px/.test(L));
check("Inicio: icones em contorno (ph) e gear-six", L.includes('b.innerHTML = `<i class="ph ${icon}"></i>`') && L.includes('mk("ph-gear-six"'));
check("Inicio: recado do perfil ou status", L.includes("fullProfile?.perfil?.sub"));
check("Inicio: soundboard abre a call com o painel de sons", L.includes("voiceOpen?.({ soundboard: true })") && P.includes('invoke("voice:open", { soundboard: !!o?.soundboard })') && /if \(o\?\.soundboard\)[^\n]*getElementById\("vbSb"\)\?\.click\(\)/.test(M));

console.log(falhas ? `RESULTADO: FALHOU (${falhas})` : "RESULTADO: OK");
process.exit(falhas ? 1 : 0);
