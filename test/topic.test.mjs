import test from "node:test";
import assert from "node:assert/strict";
import { topicCommand } from "../dist/topic.js";
import { group } from "./fakegroup.mjs";
import { createRegistry } from "../dist/registry.js";

async function setup(entries = {}) {
  const g = group();
  const tg = async (m, b) => (await g.handle(`https://api.telegram.org/botx/${m}`, { body: JSON.stringify(b) })).json();
  const reg = createRegistry(tg, "-100", { settleMs: 1 });
  for (const [name, id] of Object.entries(entries)) { g.topics.set(id, name); await reg.ensure(name, { known: id }); }
  return g;
}
function run(g, argv, { env = {}, answer = "yes" } = {}) {
  const out = [];
  const io = { env: { TELEGRAM_BOT_TOKEN: "secret-token", TELEGRAM_CHAT_ID: "-100", ...env }, fetch: async (u, i) => g.handle(u, i), ask: async () => answer, print: (t) => out.push(t) };
  return topicCommand(argv, io).then((code) => ({ code, text: out.join("\n") }));
}

test("list: shows the topics in the list kept in Telegram, never the token", async () => {
  const g = await setup({ Passa: 9, Sellyard: 12 });
  const r = await run(g, ["list"]);
  assert.equal(r.code, 0);
  assert.match(r.text, /Passa: 9/);
  assert.match(r.text, /Sellyard: 12/);
  assert.doesNotMatch(r.text, /secret-token/);
  console.log("\n" + r.text);
});

test("add: puts an app's existing topic in the list", async () => {
  const g = await setup();
  const r = await run(g, ["add", "Passa", "9"]);
  assert.equal(r.code, 0);
  assert.match(g.registry(), /Passa: 9/);
  assert.equal((await run(g, ["add", "joinpassa.vercel.app", "3"])).code, 2, "never an address");
});

test("delete: asks first, deletes only after yes, and never General or a topic in the list", async () => {
  const g = await setup({ Passa: 9 });
  for (const n of [4, 5, 6]) g.topics.set(n, `dup${n}`);
  const no = await run(g, ["delete", "4", "5"], { answer: "no" });
  assert.equal(g.deleted.length, 0);
  assert.match(no.text, /Nothing was deleted/);
  const yes = await run(g, ["delete", "1", "4", "5", "9"]);
  assert.deepEqual(g.deleted, [4, 5]);
  assert.match(yes.text, /Topic 9 is in the list \(Passa\): kept/);
  assert.match(yes.text, /never deleted/);
});

test("needs the token and the chat, and a known command", async () => {
  const g = await setup();
  assert.equal((await run(g, ["list"], { env: { TELEGRAM_BOT_TOKEN: "" } })).code, 2);
  assert.equal((await run(g, ["nope"])).code, 2);
});
