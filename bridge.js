// Ponte Lobby <-> Discord: os canais de texto do Lobby viram os canais de texto de um servidor do Discord.
// Mensagens do Lobby vao por webhook (com nome e foto de quem mandou); mensagens do Discord chegam pelo bot.
import { Client, GatewayIntentBits, ChannelType, PermissionFlagsBits, Events } from "discord.js";

const NEEDED = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.ManageWebhooks,
];
export const PREFIX = "dc-";
const toLobbyId = (id) => PREFIX + id;
export const toDiscordId = (id) => (String(id).startsWith(PREFIX) ? String(id).slice(PREFIX.length) : null);

// nome do webhook: 1-80 letras e o Discord nao aceita "discord"/"clyde" no nome
const safeName = (n) => (String(n || "Lobby").replace(/discord/gi, "dlscord").replace(/clyde/gi, "clyd3").slice(0, 80).trim() || "Lobby");

/**
 * opts: { token, guildId, log, authorOf(messageId) -> uid|null, rememberAuthor(messageId, uid),
 *         onMessage(msg), onUpdate(msg), onDelete({channelId,id}), onChannels(list), onTyping({channelId,name}) }
 */
export async function startBridge(opts) {
  const log = opts.log || console.log;
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageTyping,
    ],
  });
  const hooks = new Map(); // channelId -> Webhook
  const cache = new Map(); // channelId -> [lobby msgs] (memoria, so para nao buscar toda hora)
  const sentByUs = new Set(); // ids de mensagens que o Lobby acabou de mandar

  await new Promise((resolve, reject) => {
    client.once(Events.ClientReady, resolve);
    client.login(opts.token).catch(reject);
  });
  const guild = client.guilds.cache.get(opts.guildId) || (await client.guilds.fetch(opts.guildId).catch(() => null));
  if (!guild) {
    client.destroy();
    throw new Error("O bot não está nesse servidor do Discord. Convide ele primeiro.");
  }
  log(`Ponte com o Discord ligada: ${guild.name} (bot ${client.user.tag})`);

  function channels() {
    const me = guild.members.me;
    return [...guild.channels.cache.values()]
      .filter((c) => (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement) && c.permissionsFor(me)?.has(NEEDED))
      .sort((a, b) => (a.parent?.position ?? -1) - (b.parent?.position ?? -1) || a.position - b.position)
      .map((c) => ({ id: toLobbyId(c.id), name: c.name, type: "text", group: c.parent?.name || "Canais de texto", topic: c.topic || "", discord: true }));
  }

  function convert(m) {
    const ourHook = m.webhookId && hooks.get(m.channelId)?.id === m.webhookId;
    const fromLobby = !!(ourHook || sentByUs.has(m.id));
    const media = [];
    for (const a of m.attachments.values()) {
      if (a.contentType?.startsWith("image/")) media.push({ url: a.url });
      else if (a.contentType?.startsWith("video/")) media.push({ url: a.url, video: true });
      else media.push({ url: a.url, file: a.name });
    }
    for (const e of m.embeds) {
      if (e.data.type === "gifv" && e.video?.url) media.push({ url: e.video.url, video: true, gif: true });
      else if (e.data.type === "image" && (e.image?.url || e.thumbnail?.url)) media.push({ url: e.image?.url || e.thumbnail.url });
      else if (e.image?.url) media.push({ url: e.image.url });
    }
    for (const s of m.stickers.values()) if (s.format !== 3) media.push({ url: s.url, sticker: true });
    let text = m.cleanContent || "";
    // link de GIF/imagem que ja virou midia nao precisa aparecer escrito
    if (media.some((x) => x.gif) && /^https?:\/\/\S+$/.test(text.trim())) text = "";
    const hex = m.member?.displayHexColor;
    return {
      id: m.id,
      channelId: toLobbyId(m.channelId),
      authorKey: fromLobby ? opts.authorOf(m.id) || "wh:" + m.author.username : "d:" + m.author.id,
      author: fromLobby ? m.author.username : m.member?.displayName || m.author.globalName || m.author.username,
      color: !fromLobby && hex && hex !== "#000000" ? hex : fromLobby ? "mauve" : "blue",
      avatar: fromLobby ? m.author.displayAvatarURL({ size: 64 }) : (m.member || m.author).displayAvatarURL({ size: 64 }),
      text,
      media,
      at: m.createdTimestamp,
      edited: !!m.editedTimestamp,
      source: fromLobby ? "lobby" : "discord",
      bot: m.author.bot && !m.webhookId,
    };
  }

  async function hookFor(channelId) {
    if (hooks.has(channelId)) return hooks.get(channelId);
    const ch = await guild.channels.fetch(channelId);
    const list = await ch.fetchWebhooks();
    let wh = list.find((w) => w.owner?.id === client.user.id && w.name === "Lobby");
    if (!wh) wh = await ch.createWebhook({ name: "Lobby", reason: "Ponte com o app Lobby" });
    hooks.set(channelId, wh);
    return wh;
  }
  // descobre os webhooks ja existentes para reconhecer mensagens antigas do Lobby
  for (const c of channels()) hookFor(toDiscordId(c.id)).catch(() => {});

  async function history(lobbyChannelId) {
    const id = toDiscordId(lobbyChannelId);
    if (!id) return [];
    if (cache.has(id)) return cache.get(id);
    await hookFor(id).catch(() => {});
    const ch = await guild.channels.fetch(id);
    const got = await ch.messages.fetch({ limit: 100 });
    const list = [...got.values()].reverse().filter((m) => !m.system).map(convert);
    cache.set(id, list);
    return list;
  }

  const pushCache = (msg) => {
    const list = cache.get(toDiscordId(msg.channelId));
    if (!list || list.some((x) => x.id === msg.id)) return;
    list.push(msg);
    if (list.length > 300) list.splice(0, list.length - 300);
  };

  async function send({ channelId, uid, name, avatarUrl, text, file }) {
    const id = toDiscordId(channelId);
    const wh = await hookFor(id);
    const payload = {
      content: text || undefined,
      username: safeName(name),
      avatarURL: avatarUrl || undefined,
      allowedMentions: { parse: ["users"] },
    };
    if (file) payload.files = [{ attachment: file.buffer, name: file.name }];
    const m = await wh.send(payload);
    sentByUs.add(m.id);
    opts.rememberAuthor(m.id, uid);
    // a resposta do webhook e uma mensagem crua; busca a completa para converter igual as outras
    const full = await (await guild.channels.fetch(id)).messages.fetch(m.id).catch(() => null);
    const msg = full ? convert(full) : null;
    if (msg) pushCache(msg);
    return msg;
  }

  async function remove(lobbyChannelId, messageId) {
    const id = toDiscordId(lobbyChannelId);
    const wh = await hookFor(id);
    await wh.deleteMessage(messageId);
  }

  client.on(Events.MessageCreate, (m) => {
    if (m.guildId !== guild.id || m.system) return;
    if (sentByUs.has(m.id)) return; // o Lobby ja mostrou
    if (!channels().some((c) => c.id === toLobbyId(m.channelId))) return;
    const msg = convert(m);
    pushCache(msg);
    opts.onMessage(msg);
  });
  client.on(Events.MessageUpdate, async (_old, m) => {
    if (m.guildId !== guild.id) return;
    if (m.partial) m = await m.fetch().catch(() => null);
    if (!m) return;
    const msg = convert(m);
    const list = cache.get(m.channelId);
    if (list) { const i = list.findIndex((x) => x.id === m.id); if (i >= 0) list[i] = msg; }
    opts.onUpdate(msg);
  });
  client.on(Events.MessageDelete, (m) => {
    if (m.guildId !== guild.id) return;
    const list = cache.get(m.channelId);
    if (list) { const i = list.findIndex((x) => x.id === m.id); if (i >= 0) list.splice(i, 1); }
    opts.onDelete({ channelId: toLobbyId(m.channelId), id: m.id });
  });
  client.on(Events.TypingStart, (t) => {
    if (t.guild?.id !== guild.id || t.user.bot) return;
    opts.onTyping({ channelId: toLobbyId(t.channel.id), name: t.member?.displayName || t.user.globalName || t.user.username });
  });
  const refresh = () => opts.onChannels(channels());
  for (const ev of [Events.ChannelCreate, Events.ChannelDelete, Events.ChannelUpdate, Events.GuildRoleUpdate, Events.GuildMemberUpdate]) client.on(ev, refresh);
  client.on(Events.Error, (e) => log("Discord: " + e.message));

  return {
    guildName: guild.name,
    channels,
    history,
    send,
    remove,
    stop: () => client.destroy(),
  };
}

// ---------- ajudantes para a tela de configuracao (sem abrir conexao) ----------
export const BOT_PERMISSIONS = "536988672"; // ver canais, enviar, anexar, links, historico, gerenciar webhooks

export async function checkToken(token) {
  const h = { Authorization: "Bot " + token };
  const me = await fetch("https://discord.com/api/v10/users/@me", { headers: h });
  if (!me.ok) throw new Error("Token inválido.");
  const user = await me.json();
  const app = await (await fetch("https://discord.com/api/v10/applications/@me", { headers: h })).json().catch(() => ({}));
  const guilds = await (await fetch("https://discord.com/api/v10/users/@me/guilds", { headers: h })).json();
  // o "Message Content Intent" precisa estar ligado no portal (flag 1<<18 ou 1<<19)
  const flags = app.flags || 0;
  const contentIntent = !!(flags & (1 << 18) || flags & (1 << 19));
  return {
    bot: user.username,
    id: user.id,
    appId: app.id || user.id,
    contentIntent,
    guilds: Array.isArray(guilds) ? guilds.map((g) => ({ id: g.id, name: g.name })) : [],
    invite: `https://discord.com/oauth2/authorize?client_id=${app.id || user.id}&scope=bot&permissions=${BOT_PERMISSIONS}`,
  };
}
