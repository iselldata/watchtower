// A fake Telegram group with topics, for the tests: topics, a pinned message, edits, deletes. Each call to server() is a separate fetch function,
// so two "servers" share the group but not memory.
import { MARK } from "../dist/registry.js";

export function group({ forum = true, createDelay = 0, failMethod } = {}) {
  const g = { topics: new Map(), deleted: [], nextTopic: 3, nextMsg: 500, texts: new Map(), pinned: undefined, sent: [], calls: [], created: [] };
  // topics: id -> name (two topics may have the same name). made: name -> the lowest id with that name.
  const byName = (name) => { const ids = [...g.topics].filter(([, n]) => n === name).map(([id]) => id); return ids.length ? Math.min(...ids) : undefined; };
  g.made = new Proxy({}, { get: (_, name) => byName(String(name)), ownKeys: () => [...new Set(g.topics.values())], getOwnPropertyDescriptor: (_, name) => (byName(String(name)) !== undefined ? { enumerable: true, configurable: true, value: byName(String(name)) } : undefined) });
  g.registry = () => (g.pinned ? g.texts.get(g.pinned) : undefined);
  const json = (o) => new Response(JSON.stringify(o));
  g.handle = async (url, init) => {
    const method = String(url).split("/").pop();
    const body = JSON.parse(init.body);
    g.calls.push({ method, ...body });
    if (failMethod === method) return json({ ok: false, description: `forced failure of ${method}` });
    if (method === "getChat") return json({ ok: true, result: { id: body.chat_id, is_forum: forum, ...(g.pinned ? { pinned_message: { message_id: g.pinned, text: g.texts.get(g.pinned) } } : {}) } });
    if (method === "createForumTopic") {
      if (!forum) return json({ ok: false, description: "not a forum" });
      if (createDelay) await new Promise((r) => setTimeout(r, createDelay));
      const id = g.nextTopic++;
      g.topics.set(id, body.name);
      g.created.push({ name: body.name, id });
      return json({ ok: true, result: { message_thread_id: id, name: body.name } });
    }
    if (method === "deleteForumTopic") {
      g.topics.delete(body.message_thread_id);
      g.deleted.push(body.message_thread_id);
      return json({ ok: true, result: true });
    }
    if (method === "editMessageText") {
      if (!g.texts.has(body.message_id)) return json({ ok: true, result: true }); // a message the test itself made up
      if (g.texts.get(body.message_id) === body.text) return json({ ok: false, description: "message is not modified" });
      g.texts.set(body.message_id, body.text);
      return json({ ok: true, result: true });
    }
    if (method === "pinChatMessage") {
      g.pinned = body.message_id;
      return json({ ok: true, result: true });
    }
    if (method === "sendMessage") {
      if (body.message_thread_id && !g.topics.has(body.message_thread_id)) return new Response(JSON.stringify({ ok: false, description: "message thread not found" }), { status: 400 });
      const id = g.nextMsg++;
      g.texts.set(id, body.text);
      if (!String(body.text).startsWith(MARK)) g.sent.push({ method, ...body });
      return json({ ok: true, result: { message_id: id } });
    }
    return json({ ok: true, result: {} });
  };
  // A separate server: its own fetch function (so its own memory of topics), the same group. Other addresses go to `others`.
  g.server = (others = async () => { throw new Error("no such address"); }) => async (url, init) => (String(url).startsWith("https://api.telegram.org/") ? g.handle(url, init) : others(url, init));
  return g;
}
