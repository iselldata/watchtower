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
    io.print("Usage:\n  watchtower-topic create <App name>      make the app's topic once and print its id\n  watchtower-topic delete <id> [<id> ...]  delete topics that should not exist (asks first)");
    return 2;
  };
  if (command !== "create" && command !== "delete") return usage();
  if (!token || !chat) {
    io.print("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed, in the environment or in .env.local here.");
    return 2;
  }
  const call = async (method, body) => {
    try {
      const res = await io.fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return await res.json();
    } catch (e) {
      return { ok: false, description: `could not reach Telegram (${e?.name})` };
    }
  };
  if (command === "create") {
    const force = rest.includes("--force");
    const name = (rest.filter((a) => !a.startsWith("--")).join(" ") || env.WATCHTOWER_APP || "").trim();
    if (!name) return usage();
    if (/^https?:\/\//i.test(name) || /\.(app|com|dev|io|net|org|co|gh|xyz)\b/i.test(name) || /\bvercel\b/i.test(name)) {
      io.print(`"${name}" looks like a web address. Name the topic after the app itself, for example: watchtower-topic create Passa`);
      return 2;
    }
    const existing = env.WATCHTOWER_TOPIC_ID;
    if (existing && !force) {
      io.print(`WATCHTOWER_TOPIC_ID is already ${existing} here, so no topic was made. Use --force only if that topic is gone.`);
      return 1;
    }
    const made = await call("createForumTopic", { chat_id: chat, name: name.slice(0, 128) });
    const id = Number(made.result?.message_thread_id);
    if (!made.ok || !Number.isInteger(id)) {
      io.print(`Telegram would not make the topic: ${made.description ?? "no answer"}.
Is the chat a group with Topics turned on, and is the bot an admin that may manage topics?`);
      return 1;
    }
    io.print([
      `Made the topic "${name}". Its id is ${id}.`,
      "Save these two settings for this app, in .env.local and in Vercel (Settings, Environment Variables, Production):",
      `  WATCHTOWER_APP=${name}`,
      `  WATCHTOWER_TOPIC_ID=${id}`,
      "Run this only once per app: a second run makes a second topic."
    ].join("\n"));
    return 0;
  }
  const keep = Number(env.WATCHTOWER_TOPIC_ID);
  const wanted = [...new Set(rest.filter((a) => !a.startsWith("--")).map(Number))].filter((n) => Number.isInteger(n) && n > 0);
  if (!wanted.length) return usage();
  const skipped = wanted.filter((n) => n === keep || n === 1);
  const ids = wanted.filter((n) => !skipped.includes(n));
  for (const n of skipped) io.print(n === 1 ? "Topic 1 is the group's General topic: never deleted." : `Topic ${n} is WATCHTOWER_TOPIC_ID here: kept.`);
  if (!ids.length) return 1;
  io.print(`About to delete ${ids.length} topic${ids.length === 1 ? "" : "s"}, and everything in ${ids.length === 1 ? "it" : "them"}: ${ids.join(", ")}`);
  if ((await io.ask("Type yes to delete: ")).trim().toLowerCase() !== "yes") {
    io.print("Nothing was deleted.");
    return 1;
  }
  let failed = 0;
  for (const id of ids) {
    const r = await call("deleteForumTopic", { chat_id: chat, message_thread_id: id });
    io.print(r.ok ? `Deleted topic ${id}.` : `Could not delete topic ${id}: ${r.description ?? "no answer"}.`);
    if (!r.ok) failed += 1;
  }
  return failed ? 1 : 0;
}
export {
  topicCommand
};
