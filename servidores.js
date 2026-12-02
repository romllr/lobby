// Servidores criados pelo Lobby (aprovado em 01-12-2026): qualquer pessoa do app cria o seu, 1 por pessoa,
// e ele mora sempre aqui (na VPS), nunca no PC de ninguem. Cada servidor e um server.js com pasta e porta proprias.
// A dona e a pessoa que criou, pela identidade dela NAQUELE servidor (o app calcula com o segredo dela e manda
// pronta; ninguem consegue se passar por ela). A lista de quem criou o que fica em servidores.json.
import fs from "node:fs";
import path from "node:path";
import { startServer } from "./server.js";

const CODIGO_RE = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/;
const OWNER_RE = /^u:[0-9a-f]{20}$/;
const texto = (id, name, extra = {}) => ({ id, name, type: "text", ...extra });
const voz = (id, name, extra = {}) => ({ id, name, type: "voice", ...extra });

// modelos da tela "Crie seu servidor" (como no Discord)
export const MODELOS = {
  meu: { nome: "Criar o meu", canais: [texto("geral", "geral"), texto("memes", "memes"), voz("voz-1", "Sala de Voz")] },
  jogos: { nome: "Jogos", canais: [texto("geral", "geral"), texto("clipes", "clipes"), texto("procurando-grupo", "procurando-grupo"), voz("voz-1", "Jogatina"), voz("voz-2", "Sala de espera")] },
  amigos: { nome: "Amigos", canais: [texto("geral", "geral"), texto("memes", "memes"), texto("fotos", "fotos"), voz("voz-1", "Resenha"), voz("voz-2", "Sala de Voz")] },
  estudos: { nome: "Grupo de estudos", canais: [texto("geral", "geral"), texto("duvidas", "dúvidas"), texto("materiais", "materiais"), voz("voz-1", "Sala de estudo"), voz("voz-2", "Foco")] },
  musica: { nome: "Música e DJ", canais: [texto("geral", "geral"), texto("pedidos", "pedidos", { dj: true }), texto("playlists", "playlists"), voz("voz-1", "Sala do DJ"), voz("voz-2", "Sala de Voz")] },
};

// opts: dir (pasta dos servidores), portaBase, url(codigo, porta) (endereco publico de cada um), limite (total), log
export function fabrica(opts = {}) {
  const dir = opts.dir;
  const log = opts.log || console.log;
  const limite = Number(opts.limite || 20);
  const urlDe = opts.url || ((_codigo, porta) => `http://localhost:${porta}`);
  const lista = path.join(dir, "servidores.json");
  fs.mkdirSync(dir, { recursive: true });
  let reg = {};
  try { reg = JSON.parse(fs.readFileSync(lista, "utf8")); } catch {}
  const salvar = () => { const tmp = lista + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(reg, null, 2)); fs.renameSync(tmp, lista); };
  const rodando = new Map(); // codigo -> instancia do server.js

  async function ligar(codigo) {
    const r = reg[codigo];
    if (!r || rodando.has(codigo)) return rodando.get(codigo) || null;
    const pasta = path.join(dir, codigo);
    const configPath = path.join(pasta, "config.json");
    if (!fs.existsSync(configPath)) {
      fs.mkdirSync(pasta, { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify({ nomeDoServidor: r.nome, senha: "", porta: r.porta, codigo }, null, 2));
    }
    const seed = r.semente ? { ownerUid: r.dona, channels: MODELOS[r.modelo]?.canais, icone: r.semente.icone || null } : undefined;
    const inst = await startServer({ configPath, dataDir: path.join(pasta, "data"), port: r.porta, publicUrl: urlDe(codigo, r.porta), tunnel: false, seed, log: (m) => log(`[${codigo}] ${m}`) });
    if (r.semente) { delete r.semente; salvar(); } // a foto ja foi para o servidor; nao fica guardada aqui
    rodando.set(codigo, inst);
    return inst;
  }

  return {
    MODELOS,
    meu: (guid) => { const e = Object.entries(reg).find(([, r]) => r.criador === guid); return e ? { codigo: e[0], nome: e[1].nome, url: urlDe(e[0], e[1].porta) } : null; },
    async criar(guid, { codigo, ownerUid, nome, modelo, icone } = {}) {
      if (!CODIGO_RE.test(String(codigo || ""))) return { ok: false, erro: "Código inválido." };
      if (!OWNER_RE.test(String(ownerUid || ""))) return { ok: false, erro: "Identidade inválida." };
      if (!MODELOS[modelo]) return { ok: false, erro: "Modelo inválido." };
      const n = String(nome ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 40);
      if (!n) return { ok: false, erro: "Dê um nome para o servidor." };
      if (Object.values(reg).some((r) => r.criador === guid)) return { ok: false, erro: "Você já tem um servidor. Por enquanto é um por pessoa." };
      if (Object.keys(reg).length >= limite) return { ok: false, erro: "O Lobby atingiu o limite de servidores. Tente novamente mais tarde." };
      if (reg[codigo]) return { ok: false, erro: "Este código já existe. Tente novamente." };
      const usadas = new Set(Object.values(reg).map((r) => r.porta));
      let porta = Number(opts.portaBase || 3200);
      while (usadas.has(porta)) porta++;
      const ic = typeof icone === "string" && /^data:image\/(png|jpeg|gif|webp);base64,/.test(icone) ? icone : null;
      reg[codigo] = { criador: guid, dona: ownerUid, nome: n, modelo, porta, criadoEm: Date.now(), semente: { icone: ic } };
      salvar();
      try { await ligar(codigo); }
      catch (e) { log("Nao deu para ligar o servidor " + codigo + ": " + e.message); delete reg[codigo]; salvar(); return { ok: false, erro: "Não foi possível criar agora. Tente novamente." }; }
      log(`Servidor criado: ${codigo} (${modelo}) por ${guid}`);
      return { ok: true, codigo, nome: n, url: urlDe(codigo, porta) };
    },
    // ao ligar a central: liga de novo todos os servidores que ja existem
    async ligarTodos() { for (const c of Object.keys(reg)) { try { await ligar(c); } catch (e) { log("Nao deu para ligar " + c + ": " + e.message); } } },
    fechar() { for (const s of rodando.values()) { try { s.close(); } catch {} } rodando.clear(); },
  };
}
