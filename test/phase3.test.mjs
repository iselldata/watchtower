import { test } from "node:test";
import assert from "node:assert/strict";
import { createWatchtower } from "../dist/index.js";
import { createMonitor } from "../dist/monitor.js";

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const first = (text) => text.split("\n")[0];
const at = (day, hour, minute = 0) => Date.UTC(2026, 11, day, hour, minute); // December 2026, Accra time is UTC

function quiet() {
  const real = [console.error, console.warn];
  console.error = () => {};
  console.warn = () => {};
  return () => ([console.error, console.warn] = real);
}

// An app on its own, with a clock and no monitor. Everything it sends is kept.
function lone(options = {}) {
  const sent = [];
  const clock = { t: at(8, 12) };
  const fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response("{}");
  };
  const w = createWatchtower({ app: "Passa", token: "t", chatId: "1", fetch, now: () => clock.t, ...options });
  return { w, sent, clock };
}

// The whole thing, in one process: a Telegram group with topics, a monitor with a store, and apps that talk to the monitor.
function world({ topics = true } = {}) {
  const calls = [];
  const made = { Passa: 101, Sellyard: 102 }; // each app's fixed topic id (its WATCHTOWER_TOPIC_ID)
  const created = [];
  const gone = new Set();
  const box = [];
  const mem = { state: undefined };
  const clock = { t: at(7, 14) };
  const store = {
    load: () => (mem.state ? structuredClone(mem.state) : undefined),
    save: (s) => { mem.state = structuredClone(s); },
    inbox: { add: (i) => { box.push(structuredClone(i)); }, take: () => box.splice(0) },
  };
  let monitor;
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/")) {
      const method = u.split("/").pop();
      const body = JSON.parse(init.body);
      if (method === "createForumTopic") {
        created.push(body.name); // nothing should ever make a topic while running
        return new Response(JSON.stringify({ ok: true, result: { message_thread_id: 999 } }));
      }
      if (method === "sendMessage" && body.message_thread_id && (!topics || gone.has(body.message_thread_id))) return new Response(JSON.stringify({ ok: false }), { status: 400 });
      calls.push({ method, ...body });
      return new Response(JSON.stringify({ ok: true }));
    }
    if (u.startsWith("https://monitor.test/")) return monitor.handle(new Request(u, init));
    throw new Error("no such address");
  };
  monitor = createMonitor({ token: "t", chatId: "-100", key: "k", fetch, now: () => clock.t, store, topics: made, digestHour: 8, timeZone: "Africa/Accra" });
  const app = (name, o = {}) => createWatchtower({ app: name, topicId: made[name], token: "t", chatId: "-100", monitorUrl: "https://monitor.test/api/watchtower", monitorKey: "k", fetch, now: () => clock.t, timeZone: "Africa/Accra", retryMs: [15], ...o });
  const messages = () => calls.filter((c) => c.method === "sendMessage");
  return { calls, messages, made, created, gone, monitor, app, clock, mem, box };
}

const ama = { Name: "Ama Mensah", Phone: "+233241234567", Account: "ama" };
const kofi = { Name: "Kofi Boateng", Phone: "+233201112222", Account: "kofi" };
const esi = { Name: "Esi Owusu", Phone: "+233551234567", Account: "esi" };

// ---- 1. severity ---------------------------------------------------------------------------------------------------------------------

test("1. severity: every alert is urgent, a problem or a note, and says so", async () => {
  const back = quiet();
  const { w, sent } = lone();
  // Sign in, payments and messages are urgent when they fail.
  w.reportError("POST /api/auth/login", new Error("Cannot read properties of undefined"), { who: ama });
  // An ordinary failure that stopped someone is a problem.
  w.reportError("POST /api/cart", new Error("Something odd happened in the cart"), { who: kofi });
  // A phone's translator is a problem for that person, not an emergency.
  w.reportBrowserError({ where: "/shop", message: "Failed to execute 'removeChild' on 'Node'" }, "ua");
  // A database hiccup that passed by itself, a customer's mistake and a slow page are notes.
  w.reportError("GET /api/feed", new Error("MongoServerSelectionError: connect ECONNREFUSED"));
  w.reportRejected("POST /api/signup", [{ path: ["email"], message: "Invalid email" }]);
  w.reportSlow("GET /api/feed", 9000);
  await settle();
  const labels = sent.map((m) => m.text.split("\n")[1]);
  assert.deepEqual(labels, [
    "🚨 URGENT · ERROR on the server",
    "⚠️ PROBLEM · ERROR on the server",
    "⚠️ PROBLEM · CRASH on a phone or browser",
    "📝 NOTE · ERROR on the server",
    "📝 NOTE · REFUSED a request",
    "📝 NOTE · SLOW page or route",
  ]);
  console.log("\n" + sent[0].text.replace(/<[^>]+>/g, "").split("\n").slice(0, 4).join("\n"));
  back();
});

test("1. severity: an app can set it on an alert, on an explanation, or with one rule for everything", async () => {
  const back = quiet();
  const a = lone();
  a.w.reportError("POST /api/auth/login", new Error("boom"), { severity: "note" });
  a.w.reportError("GET /api/thing", new Error("nothing special"), { severity: "urgent" });
  await settle();
  assert.match(a.sent[0].text, /\n📝 NOTE · ERROR/);
  assert.match(a.sent[1].text, /\n🚨 URGENT · ERROR/);

  const b = lone({ explain: [{ match: /Shop closed/, means: "The shop is shut.", severity: "urgent" }] });
  b.w.reportError("GET /api/thing", new Error("Shop closed today"));
  await settle();
  assert.match(b.sent[0].text, /\n🚨 URGENT · ERROR/);

  const c = lone({ severity: ({ where }) => (where.startsWith("POST /api/orders") ? "urgent" : undefined) });
  c.w.reportError("POST /api/orders/create", new Error("one"));
  c.w.reportError("GET /api/other", new Error("two"));
  await settle();
  assert.match(c.sent[0].text, /\n🚨 URGENT/);
  assert.match(c.sent[1].text, /\n⚠️ PROBLEM/);
  back();
});

// ---- 2. quiet hours ---------------------------------------------------------------------------------------------------------------------

test("2. quiet hours: from 22:00 to 07:00 only urgent alerts go out at once, the rest are kept for the morning", async () => {
  const back = quiet();
  const events = [];
  const { w, sent, clock } = lone({ recorder: (e) => events.push(e) });
  clock.t = at(8, 23);
  w.reportError("POST /api/auth/login", new Error("Login broke"), { who: ama });
  w.reportError("POST /api/cart", new Error("Cart broke"), { who: kofi });
  w.reportRejected("POST /api/signup", [{ path: ["email"], message: "Invalid email" }]);
  await settle();
  assert.equal(sent.length, 1, "only the urgent one");
  assert.match(sent[0].text, /Login broke/);
  const held = events.filter((e) => e.type === "event" && e.held);
  assert.equal(held.length, 2, "the other two are kept, with who they hit");
  assert.equal(held[0].severity, "problem");
  assert.equal(held[0].people[0].id, "a:kofi");

  clock.t = at(9, 6, 59);
  w.reportError("POST /api/cart", new Error("Cart broke again, a different way"));
  await settle();
  assert.equal(sent.length, 1, "06:59 is still the night");
  clock.t = at(9, 7, 0);
  w.reportError("POST /api/cart", new Error("Cart broke the third way"));
  await settle();
  assert.equal(sent.length, 2, "07:00 and it is sent at once again");
  back();
});

test("2. quiet hours: the times can be changed or turned off, and without a monitor nothing is kept back, so nothing is lost", async () => {
  const back = quiet();
  // No monitor and no recorder: nowhere to keep it, so it is sent, as it always was.
  const a = lone();
  a.clock.t = at(8, 23);
  a.w.reportError("POST /api/cart", new Error("Cart broke"));
  await settle();
  assert.equal(a.sent.length, 1);
  // Turned off.
  const events = [];
  const b = lone({ recorder: (e) => events.push(e), quietHours: false });
  b.clock.t = at(8, 23);
  b.w.reportError("POST /api/cart", new Error("Cart broke"));
  await settle();
  assert.equal(b.sent.length, 1);
  // Other hours.
  const c = lone({ recorder: (e) => events.push(e), quietHours: { from: 20, to: 6 } });
  c.clock.t = at(8, 20, 30);
  c.w.reportError("POST /api/cart", new Error("Cart broke"));
  await settle();
  assert.equal(c.sent.length, 0);
  back();
});

// ---- 3. one topic per app ------------------------------------------------------------------------------------------------------------

test("3. topics: each app posts in its own fixed topic, and its name is the first word of every alert", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  const sellyard = w.app("Sellyard");
  passa.reportError("POST /api/cart", new Error("Passa cart"));
  sellyard.reportError("POST /api/cart", new Error("Sellyard cart"));
  passa.reportError("GET /api/other", new Error("Passa other"));
  await settle(120);
  const m = w.messages();
  assert.equal(m.length, 3);
  const of = (text) => m.find((x) => x.text.includes(text));
  assert.notEqual(of("Passa cart").message_thread_id, of("Sellyard cart").message_thread_id, "not mixed");
  assert.equal(of("Passa cart").message_thread_id, of("Passa other").message_thread_id, "the same topic every time");
  assert.deepEqual(w.created, [], "no topic was made while running");
  assert.equal(of("Passa cart").message_thread_id, 101);
  assert.equal(of("Sellyard cart").message_thread_id, 102);
  assert.match(first(of("Passa cart").text), /^<b>Passa<\/b> · /);
  assert.match(first(of("Sellyard cart").text), /^<b>Sellyard<\/b> · /);
  // What the monitor says about an app goes to that app's topic too.
  w.monitor.state().registered.Passa = { url: "https://passa.test/api/health", at: 0, topic: 101 };
  await w.monitor.watch.announce({ project: "Passa", severity: "urgent", status: "🔴 DOWN", label: "APP DOWN", means: "x", how: [] });
  assert.equal(w.messages().at(-1).message_thread_id, w.made.Passa);
  back();
});

test("3. topics: a group without topics, or a topic that was deleted, still gets the alert in the main chat", async () => {
  const back = quiet();
  const a = world({ topics: false });
  a.app("Passa").reportError("POST /api/cart", new Error("No topics here"));
  await settle(120);
  assert.equal(a.messages().length, 1);
  assert.equal(a.messages()[0].message_thread_id, undefined);

  const b = world();
  const passa = b.app("Passa");
  passa.reportError("POST /api/cart", new Error("first"));
  await settle(120);
  b.gone.add(101); // somebody deleted the topic
  passa.reportError("GET /api/other", new Error("second"));
  await settle(150);
  const last = b.messages().at(-1);
  assert.match(last.text, /second/);
  assert.equal(last.message_thread_id, undefined, "it went to the main chat, not nowhere");
  back();
});

test("3. topics: with no topic id the alert goes to General with the app name first, and says once that the topic is not set up", async () => {
  const back = quiet();
  const w = world();
  const bare = w.app("Passa", { topicId: undefined });
  bare.reportError("POST /api/cart", new Error("one"));
  await settle(60);
  bare.reportError("GET /api/other", new Error("two"));
  await settle(60);
  const m = w.messages();
  assert.equal(m.length, 2);
  assert.ok(m.every((x) => x.message_thread_id === undefined), "General");
  assert.match(m[0].text, /^<b>Passa<\/b> · /);
  assert.match(m[0].text, /no Telegram topic yet/);
  assert.match(m[0].text, /watchtower-topic create Passa/);
  assert.doesNotMatch(m[1].text, /no Telegram topic yet/, "said once");
  assert.deepEqual(w.created, []);
  back();
});

test("3. topics: the app's name never comes from the deployment's address", async () => {
  const back = quiet();
  const keep = { ...process.env };
  process.env.VERCEL_URL = "passa-abc123-team.vercel.app";
  process.env.VERCEL_PROJECT_PRODUCTION_URL = "joinpassa.vercel.app";
  delete process.env.WATCHTOWER_APP;
  const { w, sent } = lone({ app: undefined });
  w.reportError("POST /api/cart", new Error("x"));
  await settle();
  assert.doesNotMatch(sent[0].text, /vercel\.app/);
  assert.match(sent[0].text, /^<b>Unnamed app<\/b> · /);
  process.env.WATCHTOWER_APP = "Passa";
  const b = lone({ app: undefined });
  b.w.reportError("POST /api/cart", new Error("y"));
  await settle();
  assert.match(b.sent[0].text, /^<b>Passa<\/b> · /);
  for (const k of ["VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL", "WATCHTOWER_APP"]) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
  back();
});

test("3. topics: an app can be given its topic by hand", async () => {
  const back = quiet();
  const { w, sent } = lone({ topicId: 55 });
  w.reportError("POST /api/cart", new Error("x"));
  await settle();
  assert.equal(sent[0].message_thread_id, 55);
  back();
});

// ---- 4. the morning digest ------------------------------------------------------------------------------------------------------------

async function aDayAndANight() {
  const w = world();
  const passa = w.app("Passa");
  const sellyard = w.app("Sellyard");
  w.clock.t = at(7, 14);
  passa.reportBrowserError({ where: "/shop", message: "Failed to execute 'removeChild' on 'Node'", who: esi }, "ua");
  passa.reportError("POST /api/cart", new Error("Cart total was empty"), { who: esi });
  w.clock.t = at(7, 23);
  passa.reportError("POST /api/cart", new Error("Cart total was empty"), { who: ama });
  passa.reportError("POST /api/pay", new Error("Paystack did not answer"), { who: kofi });
  passa.reportRejected("POST /api/signup", [{ path: ["email"], message: "Invalid email" }]);
  await settle(200);
  return { w, passa, sellyard };
}

test("4. morning digest: at 08:00 each app gets what broke, how many people, what waited, and who still needs a call, in its own topic", async () => {
  const back = quiet();
  const { w } = await aDayAndANight();
  const before = w.messages().length;
  w.clock.t = at(8, 7, 55);
  await w.monitor.tick();
  assert.equal(w.messages().length, before, "not before 08:00");
  w.clock.t = at(8, 8, 0);
  await w.monitor.tick();
  const digest = w.messages().slice(before);
  const passa = digest.find((m) => /MORNING DIGEST/.test(m.text));
  assert.equal(passa.message_thread_id, w.made.Passa);
  assert.match(first(passa.text), /^<b>Passa<\/b> · 🌅 MORNING DIGEST/);
  const text = passa.text.replace(/<[^>]+>/g, "");
  console.log("\n" + text);
  assert.match(text, /What broke yesterday \(7 Dec\) and overnight/);
  assert.match(text, /🚨 Error in POST \/api\/pay: once, 1 person\n/);
  assert.match(text, /⚠️ Error in POST \/api\/cart: 2 times, 2 people \(1 at night\)/);
  assert.match(text, /📝 A form was turned away: POST \/api\/signup: once/);
  assert.match(text, /Alerts that waited for this digest: 3/);
  assert.match(text, /People hit: 3/);
  assert.match(text, /Follow-ups still open \(3\)/);
  for (const name of ["Ama Mensah", "Kofi Boateng", "Esi Owusu"]) assert.ok(text.includes(name), name);
  assert.match(passa.text, /<a href="tel:\+233201112222">/, "the phone numbers can be tapped");
  // The line that proves Watchtower works comes with it, in the main chat.
  const alive = digest.find((m) => /Watchtower is alive/.test(m.text));
  assert.ok(alive && alive.message_thread_id === undefined);
  assert.ok(digest.indexOf(passa) < digest.indexOf(alive));
  // Only once a day.
  w.clock.t = at(8, 8, 5);
  await w.monitor.tick();
  assert.equal(w.messages().length, before + digest.length);
  back();
});

test("4. morning digest: an app with nothing to say is not given a message, only named as quiet", async () => {
  const back = quiet();
  const w = world();
  w.mem.state = { registered: { Sellyard: { url: "https://monitor.test/sellyard/health", at: 0 } } };
  w.clock.t = at(8, 8, 0);
  await w.monitor.tick();
  const text = w.messages().map((m) => m.text).join("\n");
  assert.doesNotMatch(text, /MORNING DIGEST/);
  assert.match(text, /Quiet yesterday: Sellyard/);
  back();
});

test("4. morning digest: what the monitor saw at night (an app back up) waits for it too", async () => {
  const back = quiet();
  const url = "https://passa.test/api/health";
  let up = false;
  const calls = [];
  const fetch = async (u, init) => {
    if (String(u) === url) return up ? new Response("{}") : new Response("no", { status: 503 });
    const body = JSON.parse(init.body);
    calls.push(body);
    return new Response("{}");
  };
  let t = at(7, 23, 0);
  const m = createMonitor({ token: "t", chatId: "-100", key: "k", fetch, now: () => t, digestHour: 8, timeZone: "Africa/Accra", apps: [{ name: "Passa", url }], topics: { Passa: 9 } });
  m.state().digestDay = "2026-12-07"; // yesterday's digest has been sent
  await m.tick();
  t += 5 * 60_000;
  await m.tick();
  assert.equal(calls.length, 1, "down at night is urgent: sent at once");
  assert.match(calls[0].text, /APP DOWN/);
  assert.equal(calls[0].message_thread_id, 9);
  up = true;
  t += 5 * 60_000;
  await m.tick();
  assert.equal(calls.length, 1, "back up at night is only a note: it waits");
  t = at(8, 8, 0);
  await m.tick();
  const digest = calls.find((c) => /MORNING DIGEST/.test(c.text));
  assert.match(digest.text, /📝 APP BACK: once \(1 at night\)/);
  assert.match(digest.text, /🚨 APP DOWN: once/);
  back();
});

// ---- the button that closes a follow-up ------------------------------------------------------------------------------------------------

test("4. follow-ups: Handled under the alert closes it, and the digest stops listing those people", async () => {
  const back = quiet();
  const { w } = await aDayAndANight();
  const urgent = w.messages().find((m) => /Paystack did not answer/.test(m.text));
  const buttons = urgent.reply_markup.inline_keyboard.flat();
  const handled = buttons.find((b) => /Handled/.test(b.text)).callback_data;
  assert.match(handled, /^st:h:[a-z0-9]{8}$/);
  const note = w.messages().find((m) => /A form was turned away|REFUSED/.test(m.text));
  assert.equal(note, undefined, "a note was kept for the morning, so it has no button to need");

  const tap = (secret, chat = "-100") => w.monitor.handle(new Request("https://monitor.test/api/watchtower/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret, "content-type": "application/json" }, body: JSON.stringify({ callback_query: { id: "cb1", data: handled, from: { id: 5 }, message: { message_id: 7, chat: { id: chat } } } }) }));
  assert.equal((await tap("wrong")).status, 401, "only Telegram, with the secret, may tap");
  const before = w.calls.length;
  assert.equal((await tap("k", "999")).status, 200);
  assert.ok(!w.calls.slice(before).some((c) => c.text), "a tap from another chat is ignored, with no answer that says anything");
  assert.equal((await tap("k")).status, 200);
  assert.match(w.calls.find((c) => c.method === "answerCallbackQuery" && c.text).text, /Marked helped: 1 person/);

  w.clock.t = at(8, 8, 0);
  const n = w.messages().length;
  await w.monitor.tick();
  const text = w.messages().slice(n).find((m) => /MORNING DIGEST/.test(m.text)).text.replace(/<[^>]+>/g, "");
  assert.match(text, /Follow-ups still open \(2\)/);
  assert.ok(!text.includes("Kofi Boateng"), "Kofi was helped");
  assert.ok(text.includes("Ama Mensah") && text.includes("Esi Owusu"));
  back();
});

test("4. follow-ups: an app can say it reached someone itself, and somebody hit again after that is open again", async () => {
  const back = quiet();
  const { w, passa } = await aDayAndANight();
  assert.equal(await passa.followedUp([ama, esi]), true);
  w.clock.t = at(8, 8, 0);
  const n = w.messages().length;
  await w.monitor.tick();
  let text = w.messages().slice(n).find((m) => /MORNING DIGEST/.test(m.text)).text.replace(/<[^>]+>/g, "");
  assert.match(text, /Follow-ups still open \(1\)/);
  assert.ok(text.includes("Kofi Boateng"));
  // Esi is hit again the next day.
  w.clock.t = at(8, 15);
  passa.reportError("POST /api/cart", new Error("Cart total was empty"), { who: esi });
  await settle(100);
  w.clock.t = at(9, 8, 0);
  const m = w.messages().length;
  await w.monitor.tick();
  text = w.messages().slice(m).find((x) => /MORNING DIGEST/.test(x.text)).text.replace(/<[^>]+>/g, "");
  assert.match(text, /Follow-ups still open \(2\)/);
  assert.ok(text.includes("Esi Owusu") && text.includes("Kofi Boateng"));
  back();
});

// ---- 5. the Monday summary ------------------------------------------------------------------------------------------------------------

test("5. weekly: on Monday, per app, the top five problems, how many people, how many followed up and what is still open", async () => {
  const back = quiet();
  const { w, passa } = await aDayAndANight(); // Monday 7 Dec
  await passa.followedUp([kofi]);
  w.clock.t = at(8, 8, 0);
  await w.monitor.tick(); // the first morning: the monitor has now been running a while
  // Five more kinds of problem across the week, so the top five has to choose.
  for (let i = 1; i <= 5; i++) {
    w.clock.t = at(8 + i, 11);
    for (let n = 0; n < i; n++) passa.reportError(`POST /api/thing${i}`, new Error(`Thing ${i} failed`), { who: { Name: `Person ${i}-${n}`, Account: `p${i}-${n}` } });
    await settle(60);
  }
  w.clock.t = at(14, 7, 59);
  await w.monitor.tick();
  assert.ok(!w.messages().some((m) => /WEEKLY SUMMARY/.test(m.text)), "not before 08:00 on Monday");
  const n = w.messages().length;
  w.clock.t = at(14, 8, 0);
  await w.monitor.tick();
  const mine = w.messages().slice(n).find((m) => /Passa<\/b> · 📅 WEEKLY SUMMARY/.test(m.text));
  assert.equal(mine.message_thread_id, w.made.Passa);
  const text = mine.text.replace(/<[^>]+>/g, "");
  console.log("\n" + text);
  const rows = text.split("\n").filter((l) => /^\d\. /.test(l));
  assert.equal(rows.length, 5, "the top five");
  assert.match(rows[0], /^1\. 🚨 Error in POST \/api\/pay/, "the worst first");
  assert.match(rows[1], /^2\. .*Error in POST \/api\/thing5: 5 times, 5 people/);
  assert.match(text, /People affected: 18/);
  assert.match(text, /Followed up: 1/);
  assert.match(text, /Still open: 17/);
  const overview = w.messages().slice(n).find((m) => /<b>Watchtower<\/b> · 📅 WEEKLY SUMMARY/.test(m.text));
  assert.match(overview.text, /Passa: 20 alerts, 18 people, 1 followed up, 17 open/);
  // Once, and not on other days.
  const all = w.messages().length;
  w.clock.t = at(14, 8, 10);
  await w.monitor.tick();
  w.clock.t = at(15, 8, 0);
  await w.monitor.tick();
  assert.equal(w.messages().slice(all).filter((m) => /WEEKLY SUMMARY/.test(m.text)).length, 0);
  back();
});

// ---- several servers at once (what happened on the first deploy: five topics and five "new app" messages) -------------------------------------

test("3. topics: two deploys and five servers starting at once, all post into the same topic, no topic is made, and the app is announced once", async () => {
  const back = quiet();
  const created = [];
  const sent = [];
  const claims = new Map();
  let doc;
  const store = {
    load: async () => { await settle(5); return doc ? structuredClone(doc) : undefined; },
    save: async (s) => { await settle(5); doc = structuredClone(s); },
    shared: {
      claim: async (key, ttl) => { const t = Date.now(); if ((claims.get(key) ?? 0) > t) return false; claims.set(key, t + ttl); return true; },
      get: async () => undefined,
      set: async () => {},
    },
  };
  const fetch = async (u, init) => {
    const body = JSON.parse(init.body);
    if (String(u).endsWith("createForumTopic")) { created.push(body.name); return new Response(JSON.stringify({ ok: true, result: { message_thread_id: 999 } })); }
    sent.push(body);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  };
  const servers = Array.from({ length: 5 }, () => createMonitor({ token: "t", chatId: "-100", key: "k", fetch, store, timeZone: "Africa/Accra", digestHour: 99 }));
  const post = (m, path, body) => m.handle(new Request(`https://monitor.test/api/watchtower/${path}`, { method: "POST", headers: { "x-watchtower-key": "k", "content-type": "application/json" }, body: JSON.stringify(body) }));
  await Promise.all(servers.map((m) => post(m, "register", { app: "Passa", url: "https://passa.test/api/health", topic: 101 })));
  assert.deepEqual(created, [], "no topic was made");
  assert.equal(sent.filter((m) => /NEW APP/.test(m.text)).length, 1, "the new app was announced once");
  assert.ok(sent.filter((m) => /NEW APP/.test(m.text)).every((m) => m.message_thread_id === 101));

  // Two deploys of the same app: different deployment addresses, same settings. Both post into topic 101.
  const posts = [];
  const f2 = async (u, init) => { const b = JSON.parse(init.body); if (!String(u).endsWith("createForumTopic")) posts.push(b); else created.push(b.name); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); };
  const keep = { ...process.env };
  process.env.WATCHTOWER_APP = "Passa";
  process.env.WATCHTOWER_TOPIC_ID = "101";
  for (const deployment of ["passa-aaa111-team.vercel.app", "passa-bbb222-team.vercel.app"]) {
    process.env.VERCEL_URL = deployment;
    const deploy = createWatchtower({ token: "t", chatId: "-100", fetch: f2, retryMs: [15] });
    deploy.reportError("POST /api/cart", new Error(`from ${deployment}`));
    await settle(60);
  }
  for (const k of ["VERCEL_URL", "WATCHTOWER_APP", "WATCHTOWER_TOPIC_ID"]) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.map((p) => p.message_thread_id), [101, 101], "both deploys: the same topic");
  assert.ok(posts.every((p) => /^<b>Passa<\/b> · /.test(p.text)), "named Passa, not the deployment address");
  assert.deepEqual(created, [], "still no topic made");
  console.log("\nTWO DEPLOYS: " + posts.map((p, i) => `deploy ${i + 1}: topic ${p.message_thread_id}, first word "${p.text.match(/^<b>(.*?)<\/b>/)[1]}"`).join(" | "));
  back();
});
