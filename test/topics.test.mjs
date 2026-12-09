// Topics with no setup: the proof. A fake Telegram group (test/fakegroup.mjs) with a pinned list; every "server" has its own memory.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { group } from "./fakegroup.mjs";

// An app with no WATCHTOWER_APP and a package.json called "my-shop": its name comes from there.
const dir = mkdtempSync(join(tmpdir(), "wt-"));
writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@acme/my-shop" }));
process.chdir(dir);
for (const k of ["WATCHTOWER_APP", "WATCHTOWER_TOPIC_ID", "TELEGRAM_TOPIC_ID"]) delete process.env[k];
const { createWatchtower } = await import("../dist/index.js");
const { createMonitor } = await import("../dist/monitor.js");

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const quiet = () => { const real = [console.error, console.warn]; console.error = () => {}; console.warn = () => {}; return () => ([console.error, console.warn] = real); };
const first = (t) => t.split("\n")[0];
// One server of an app: its own fetch function, so its own memory, in the same group.
const server = (g, o = {}) => createWatchtower({ token: "t", chatId: "-100", fetch: g.server(), retryMs: [15], topicSettleMs: 10, ...o });
const registryText = (g) => g.registry().split("\n").slice(1).join(" | ");

test("two deploys and two server starts of one app post into the same topic, and no setting is needed", async () => {
  const back = quiet();
  const g = group();
  const keep = process.env.VERCEL_URL;
  const seen = [];
  for (const deployment of ["shop-aaa111-team.vercel.app", "shop-bbb222-team.vercel.app"]) {
    process.env.VERCEL_URL = deployment; // a different address every deploy
    for (const start of [1, 2]) {
      const w = server(g, { app: "Passa" }); // the app passes its own site name
      w.reportError("POST /api/cart", new Error(`deploy ${deployment} start ${start}`));
      await settle(80);
      seen.push({ deployment, start, ...g.sent.at(-1) });
    }
  }
  if (keep === undefined) delete process.env.VERCEL_URL; else process.env.VERCEL_URL = keep;
  assert.equal(g.sent.length, 4);
  assert.equal(new Set(g.sent.map((m) => m.message_thread_id)).size, 1, "all four in one topic");
  assert.ok(g.sent[0].message_thread_id > 1);
  assert.deepEqual(g.created, [{ name: "Passa", id: g.sent[0].message_thread_id }], "the topic was made once, named Passa, not an address");
  assert.ok(g.sent.every((m) => /^<b>Passa<\/b> · /.test(m.text)));
  console.log(`\nTWO DEPLOYS x TWO STARTS: ${seen.map((s) => `[${s.deployment.split("-")[1]} start ${s.start}: topic ${s.message_thread_id}]`).join(" ")}; topics made: ${g.created.length}; list: ${registryText(g)}`);
  back();
});

test("a new app gets its own topic with no settings at all, and is written in the list", async () => {
  const back = quiet();
  const g = group();
  server(g, { app: "Passa" }).reportError("POST /api/cart", new Error("passa"));
  await settle();
  server(g, { app: "Sellyard" }).reportError("POST /api/cart", new Error("sellyard"));
  await settle();
  const [a, b] = g.sent;
  assert.notEqual(a.message_thread_id, b.message_thread_id);
  assert.match(first(b.text), /^<b>Sellyard<\/b> · /);
  assert.deepEqual(g.created.map((c) => c.name), ["Passa", "Sellyard"]);
  assert.match(g.registry(), /Passa: \d+\nSellyard: \d+$/);
  assert.equal(g.calls.filter((c) => c.method === "pinChatMessage").length, 1, "the list is pinned once, then edited");
  console.log(`\nNEW APP: Sellyard -> topic ${b.message_thread_id}; list: ${registryText(g)}`);
  back();
});

test("with no name given, the name comes from package.json (never the address)", async () => {
  const back = quiet();
  const g = group();
  process.env.VERCEL_URL = "whatever-123.vercel.app";
  server(g).reportError("POST /api/cart", new Error("x")); // no app option, no WATCHTOWER_APP
  await settle();
  delete process.env.VERCEL_URL;
  assert.match(first(g.sent[0].text), /^<b>My Shop<\/b> · /);
  assert.deepEqual(g.created.map((c) => c.name), ["My Shop"]);
  back();
});

test("my first app is back in its own topic: the monitor writes what it remembered into the list, and the app finds it", async () => {
  const back = quiet();
  const g = group();
  g.topics.set(9, "Passa"); // the topic Passa has always used
  g.nextTopic = 40;
  // What the monitor remembered from before the list existed (the real names it had stored).
  const mem = { state: { registered: {}, topics: { "joinpassa.vercel.app": 3, Passa: 9, "buy.atrady.com": 39 } } };
  const store = { load: () => structuredClone(mem.state), save: (s) => { mem.state = structuredClone(s); } };
  const m = createMonitor({ token: "t", chatId: "-100", key: "k", fetch: g.server(), store, digestHour: 99, topicSettleMs: 10 });
  await m.tick();
  assert.match(g.registry(), /^🗂.*\nPassa: 9$/, "only the app name goes in, not the two web addresses");
  assert.equal(mem.state.topicsAdopted, true);
  // Passa, started with no setting at all, posts into topic 9 and makes nothing.
  server(g, { app: "Passa" }).reportError("POST /api/orders", new Error("back in its own topic"));
  await settle();
  assert.equal(g.sent.at(-1).message_thread_id, 9);
  assert.deepEqual(g.created, [], "no topic was made");
  // And the monitor lists it for the key holder.
  const res = await m.handle(new Request("https://monitor.test/api/watchtower/topics", { headers: { "x-watchtower-key": "k" } }));
  assert.deepEqual(await res.json(), { forum: true, topics: [{ name: "Passa", id: 9 }] });
  console.log(`\nFIRST APP BACK: list: ${registryText(g)}; alert went to topic ${g.sent.at(-1).message_thread_id}; topics made: ${g.created.length}`);
  back();
});

test("an older setting for the topic is still honoured, and is added to the list", async () => {
  const back = quiet();
  const g = group();
  g.topics.set(55, "Passa");
  const w = server(g, { app: "Passa", topicId: 55 });
  w.reportError("POST /api/cart", new Error("x"));
  await settle();
  assert.equal(g.sent[0].message_thread_id, 55);
  assert.match(g.registry(), /Passa: 55/);
  assert.deepEqual(g.created, []);
  process.env.WATCHTOWER_TOPIC_ID = "55";
  const w2 = server(g, { app: "Passa" });
  w2.reportError("POST /api/cart", new Error("y"));
  await settle();
  delete process.env.WATCHTOWER_TOPIC_ID;
  assert.equal(g.sent[1].message_thread_id, 55);
  back();
});

test("two servers making the same new app's topic at the same moment end with the lowest, and the extra topic is deleted", async () => {
  const back = quiet();
  const g = group({ createDelay: 20 });
  const a = server(g, { app: "Passa" });
  const b = server(g, { app: "Passa" });
  a.reportError("POST /api/cart", new Error("from a"));
  b.reportError("POST /api/cart", new Error("from b"));
  await settle(500);
  assert.equal(g.created.length, 2, "both made one, at the same moment");
  const kept = Math.min(...g.created.map((c) => c.id));
  assert.deepEqual(g.deleted, [Math.max(...g.created.map((c) => c.id))], "the higher one was deleted");
  assert.deepEqual([...g.topics.keys()], [kept], "one topic is left");
  assert.match(g.registry(), new RegExp(`Passa: ${kept}$`));
  assert.deepEqual(g.sent.map((m) => m.message_thread_id), [kept, kept], "both alerts are in the kept topic");
  console.log(`\nSAME MOMENT: made ${g.created.map((c) => c.id).join(" and ")}; kept ${kept}; deleted ${g.deleted.join(",")}`);
  back();
});

test("only when Telegram itself fails does an alert go to General, and it says why", async () => {
  const back = quiet();
  const g = group({ failMethod: "getChat" });
  server(g, { app: "Passa" }).reportError("POST /api/cart", new Error("x"));
  await settle();
  assert.equal(g.sent.length, 1, "the alert still arrives");
  assert.equal(g.sent[0].message_thread_id, undefined, "in General");
  assert.match(g.sent[0].text, /Sent here, not in the Passa topic: could not read the group: forced failure of getChat/);
  const h = group({ failMethod: "createForumTopic" });
  server(h, { app: "Passa" }).reportError("POST /api/cart", new Error("y"));
  await settle();
  assert.match(h.sent[0].text, /could not make the topic: forced failure/);
  back();
});

test("a group without topics gets the alert in the chat, silently", async () => {
  const back = quiet();
  const g = group({ forum: false });
  server(g, { app: "Passa" }).reportError("POST /api/cart", new Error("x"));
  await settle();
  assert.equal(g.sent[0].message_thread_id, undefined);
  assert.doesNotMatch(g.sent[0].text, /Sent here/);
  back();
});

test("a topic somebody deleted: the alert still arrives, and the list is read again next time", async () => {
  const back = quiet();
  const g = group();
  const w = server(g, { app: "Passa" });
  w.reportError("POST /api/cart", new Error("one"));
  await settle();
  const id = g.sent[0].message_thread_id;
  g.topics.delete(id); // deleted in Telegram, still in the list
  w.reportError("GET /api/other", new Error("two"));
  await settle(120);
  assert.match(g.sent.at(-1).text, /two/);
  assert.equal(g.sent.at(-1).message_thread_id, undefined, "General, not nowhere");
  assert.ok(id > 1);
  back();
});
