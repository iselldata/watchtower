import {
  createRegistry,
  looksLikeAddress
} from "./chunk-JWV2TXF7.js";

// src/topic.ts
function fromFile(text) {
  const out = {};
  for (const line of (text ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}
async function topicCommand(argv, io) {
  const env = { ...fromFile(io.readFile?.(".env.local")), ...Object.fromEntries(Object.entries(io.env).filter(([, v]) => v !== void 0 && v !== "")) };
  const [command, ...rest] = argv;
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  const usage = () => {
    io.print("Usage:\n  watchtower-topic list                     the topics in the list kept in Telegram\n  watchtower-topic add <App> <id>          put an app's existing topic in the list\n  watchtower-topic delete <id> [<id> ...]  delete other topics you name (asks first)");
    return 2;
  };
  if (!["list", "add", "delete"].includes(command ?? "")) return usage();
  if (!token || !chat) {
    io.print("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed, in the environment or in .env.local here.");
    return 2;
  }
  const tg = async (method, body) => {
    try {
      const res = await io.fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return await res.json();
    } catch (e) {
      return { ok: false, description: `could not reach Telegram (${e?.name})` };
    }
  };
  const registry = createRegistry(tg, chat);
  const list = await registry.list();
  if (!list.ok) {
    io.print(`Could not read the topic list: ${list.why}`);
    return 1;
  }
  if (!list.forum) {
    io.print("That chat is not a group with Topics turned on, so there is nothing to list or delete.");
    return 1;
  }
  if (command === "list") {
    io.print(list.entries.length ? ["Topics in the list:", ...list.entries.map((e) => `  ${e.name}: ${e.id}`)].join("\n") : "The list is empty: each app is added the first time it speaks.");
    return 0;
  }
  if (command === "add") {
    const id = Number(rest[rest.length - 1]);
    const name = rest.slice(0, -1).join(" ").trim();
    if (!name || !Number.isInteger(id) || id < 2 || looksLikeAddress(name)) return usage();
    const r = await registry.ensure(name, { known: id });
    io.print(r.why ? `Could not add it: ${r.why}` : `Added ${name}: ${id}.`);
    return r.why ? 1 : 0;
  }
  const keep = /* @__PURE__ */ new Set([1, ...list.entries.map((e) => e.id)]);
  const wanted = [...new Set(rest.filter((a) => !a.startsWith("--")).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (!wanted.length) return usage();
  for (const n of wanted.filter((n2) => keep.has(n2))) io.print(n === 1 ? "Topic 1 is the group's General topic: never deleted." : `Topic ${n} is in the list (${list.entries.find((e) => e.id === n)?.name}): kept.`);
  const ids = wanted.filter((n) => !keep.has(n));
  if (!ids.length) return 1;
  io.print(`About to delete ${ids.length} topic${ids.length === 1 ? "" : "s"}, and everything in ${ids.length === 1 ? "it" : "them"}: ${ids.join(", ")}`);
  if ((await io.ask("Type yes to delete: ")).trim().toLowerCase() !== "yes") {
    io.print("Nothing was deleted.");
    return 1;
  }
  let failed = 0;
  for (const id of ids) {
    const r = await tg("deleteForumTopic", { chat_id: chat, message_thread_id: id });
    io.print(r.ok ? `Deleted topic ${id}.` : `Could not delete topic ${id}: ${r.description ?? "no answer"}.`);
    if (!r.ok) failed += 1;
  }
  return failed ? 1 : 0;
}
export {
  topicCommand
};
