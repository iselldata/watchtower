import test from "node:test";
import assert from "node:assert/strict";
import { topicCommand } from "../dist/topic.js";

function run(argv, { env = {}, answer = "yes", ok = true, files = {} } = {}) {
  const calls = [];
  const out = [];
  const fetch = async (u, init) => {
    const body = JSON.parse(init.body);
    calls.push({ method: String(u).split("/").pop(), ...body });
    return new Response(JSON.stringify(ok ? { ok: true, result: { message_thread_id: 321 } } : { ok: false, description: "not enough rights" }));
  };
  const io = { env: { TELEGRAM_BOT_TOKEN: "secret-token", TELEGRAM_CHAT_ID: "-100", ...env }, fetch, ask: async () => answer, print: (t) => out.push(t), readFile: (p) => files[p] };
  return topicCommand(argv, io).then((code) => ({ code, calls, text: out.join("\n") }));
}

test("create: makes the topic once, prints its id and the two settings, never the token", async () => {
  const r = await run(["create", "Passa"]);
  assert.equal(r.code, 0);
  assert.deepEqual(r.calls.map((c) => [c.method, c.name]), [["createForumTopic", "Passa"]]);
  assert.match(r.text, /WATCHTOWER_TOPIC_ID=321/);
  assert.match(r.text, /WATCHTOWER_APP=Passa/);
  assert.doesNotMatch(r.text, /secret-token/);
  console.log("\n" + r.text);
});

test("create: refuses to make a second topic when WATCHTOWER_TOPIC_ID is already set, even from .env.local", async () => {
  const a = await run(["create", "Passa"], { env: { WATCHTOWER_TOPIC_ID: "55" } });
  assert.equal(a.code, 1);
  assert.equal(a.calls.length, 0);
  const b = await run(["create", "Passa"], { files: { ".env.local": "WATCHTOWER_TOPIC_ID=55\n" } });
  assert.equal(b.calls.length, 0);
  const c = await run(["create", "Passa", "--force"], { env: { WATCHTOWER_TOPIC_ID: "55" } });
  assert.equal(c.calls.length, 1);
});

test("create: says what to check when Telegram refuses", async () => {
  const r = await run(["create", "Passa"], { ok: false });
  assert.equal(r.code, 1);
  assert.match(r.text, /not enough rights/);
  assert.match(r.text, /Topics/);
});

test("delete: asks first, deletes only after yes, and never General or the topic in WATCHTOWER_TOPIC_ID", async () => {
  const no = await run(["delete", "7", "8"], { answer: "no" });
  assert.equal(no.calls.length, 0);
  assert.match(no.text, /Nothing was deleted/);
  const yes = await run(["delete", "1", "7", "8", "55"], { env: { WATCHTOWER_TOPIC_ID: "55" } });
  assert.deepEqual(yes.calls.map((c) => [c.method, c.message_thread_id]), [["deleteForumTopic", 7], ["deleteForumTopic", 8]]);
  assert.match(yes.text, /Topic 55 is WATCHTOWER_TOPIC_ID here: kept/);
  assert.match(yes.text, /never deleted/);
});

test("needs the token and the chat, and a known command", async () => {
  assert.equal((await run(["create", "Passa"], { env: { TELEGRAM_BOT_TOKEN: "" } })).code, 2);
  assert.equal((await run(["nope"])).code, 2);
});

test("create: the topic is named after the app, never a web address", async () => {
  for (const bad of ["joinpassa.vercel.app", "https://passa.com", "passa.com"]) {
    const r = await run(["create", bad]);
    assert.equal(r.code, 2, bad);
    assert.equal(r.calls.length, 0);
  }
});
