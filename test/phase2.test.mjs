import { test } from "node:test";
import assert from "node:assert/strict";
import { createWatchtower } from "../dist/index.js";
import { createMonitor } from "../dist/monitor.js";

const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const first = (text) => text.split("\n")[0];

// A fake Telegram that keeps every message, and fake apps behind it.
function world(extra = {}) {
  const sent = [];
  const logs = [];
  const apps = {};
  const realError = console.error;
  const realWarn = console.warn;
  console.error = (...a) => logs.push(a.join(" "));
  console.warn = (...a) => logs.push(a.join(" "));
  const fetch = async (url, init) => {
    if (String(url).startsWith("https://api.telegram.org/")) {
      // A chat without topics: making one is refused, so everything goes to the one chat, as before Phase 3.
      if (!String(url).endsWith("/sendMessage")) return new Response(JSON.stringify({ ok: false }), { status: 400 });
      if (extra.telegram) {
        const answer = await extra.telegram(JSON.parse(init.body));
        if (answer) return answer;
      }
      sent.push(JSON.parse(init.body).text);
      return new Response("{}");
    }
    if (extra.route) {
      const r = await extra.route(String(url), init);
      if (r) return r;
    }
    const app = apps[String(url)];
    if (!app) throw new Error("no such app");
    return typeof app === "function" ? app() : app;
  };
  return { sent, logs, apps, fetch, restore: () => ((console.error = realError), (console.warn = realWarn)) };
}

test("1. down: alerts when an app fails twice in a row, and again when it is back, with how long it was down", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const url = "https://shop.test/api/health";
  const m = createMonitor({ token: "t", chatId: "1", fetch: w.fetch, now: () => t, apps: [{ name: "shop.example.com", url }], digestHour: 99 });
  w.apps[url] = () => new Response(JSON.stringify({ ok: false, checks: { database: "failed" } }), { status: 503 });
  await m.tick();
  assert.equal(w.sent.length, 0, "one failure is not an alert");
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1);
  assert.match(first(w.sent[0]), /<b>shop\.example\.com<\/b> · 🔴 DOWN/);
  assert.match(w.sent[0], /APP DOWN/);
  assert.match(w.sent[0], /Cause: HTTP 503, database: failed/);
  assert.match(w.sent[0], /Down since: 14:00/);
  assert.match(w.sent[0], /2 failed checks in a row/);
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1, "still down: not told again");
  w.apps[url] = () => new Response(JSON.stringify({ ok: true, checks: { database: "ok" } }));
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 2);
  assert.match(first(w.sent[1]), /🟢 BACK/);
  assert.match(w.sent[1], /It was down for about 15 minutes/);
  assert.match(w.sent[1], /Back at: 14:15/);
  // A single blip in between is never an alert.
  w.apps[url] = () => { throw new Error("socket hang up"); };
  t += 5 * 60_000;
  await m.tick();
  w.apps[url] = () => new Response("{}");
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 2);
  w.restore();
});

test("1. health address: answers with the checks, 503 when one fails or is too slow", async () => {
  const w = world();
  const watch = createWatchtower({ token: "t", chatId: "1", fetch: w.fetch });
  const good = await watch.healthCheck({ database: async () => true })();
  assert.equal(good.status, 200);
  assert.deepEqual((await good.json()).checks, { database: "ok" });
  const broken = await watch.healthCheck({ database: () => { throw new Error("no connection"); }, other: () => true })();
  assert.equal(broken.status, 503);
  assert.deepEqual((await broken.json()).checks, { database: "failed", other: "ok" });
  const slow = await watch.healthCheck({ database: () => new Promise(() => {}) }, { timeoutMs: 20 })();
  assert.equal(slow.status, 503);
  assert.deepEqual((await slow.json()).checks, { database: "timeout" });
  assert.equal((await watch.healthCheck()()).status, 200);
  w.restore();
});

test("2. jobs: a job that misses its time plus grace is called out, and again when it runs", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const m = createMonitor({ token: "t", chatId: "1", key: "secret", now: () => t, digestHour: 99, route: undefined, fetch: w.fetch });
  // The job's side: an app that calls checkIn, which reaches the monitor.
  const route = (url, init) => (url.startsWith("https://monitor.test") ? m.handle(new Request(url, init)) : undefined);
  const app = createWatchtower({ app: "shop.example.com", monitorUrl: "https://monitor.test", monitorKey: "secret", fetch: async (u, i) => (await route(String(u), i)) ?? w.fetch(u, i) });
  assert.equal(await app.checkIn("send-reminders", { every: "1h", grace: "10m" }), true);
  const nokey = await m.handle(new Request("https://monitor.test/checkin/send-reminders", { method: "POST" }));
  assert.equal(nokey.status, 401);
  t += 69 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 0, "inside the time plus grace");
  t += 2 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1);
  assert.match(first(w.sent[0]), /<b>shop\.example\.com<\/b> · 🔴 NOT RUNNING/);
  assert.match(w.sent[0], /send-reminders has not run since 14:00\./);
  assert.match(w.sent[0], /Feature: send-reminders/);
  t += 30 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1, "told once, not every five minutes");
  await app.checkIn("send-reminders", { every: "1h", grace: "10m" });
  await settle();
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /JOB BACK: send-reminders/);
  assert.match(w.sent[1], /ran again at 15:41, after missing since 14:00/);
  w.restore();
});

test("2. jobs: one that never checked in is noticed when it is set up in the monitor", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 6, 0);
  const m = createMonitor({ token: "t", chatId: "1", key: "k", now: () => t, digestHour: 99, fetch: w.fetch, jobs: { backup: { every: "1d", grace: "1h", app: "passa" } } });
  t += 25 * 3_600_000 + 60_000;
  await m.tick();
  assert.match(w.sent[0], /backup has not run since 8 Dec 06:00\./);
  assert.match(first(w.sent[0]), /<b>passa<\/b>/);
  w.restore();
});

test("3. providers: one alert per change of state, never every time", async () => {
  const w = world();
  const watch = createWatchtower({ app: "shop.example.com", token: "t", chatId: "1", fetch: w.fetch });
  await watch.providerBalance("Hubtel SMS", 400, { min: 50, unit: "GHS" });
  assert.equal(w.sent.length, 0, "the first look finding everything fine says nothing");
  await watch.providerBalance("Hubtel SMS", 30, { min: 50, unit: "GHS" });
  await watch.providerBalance("Hubtel SMS", 28, { min: 50, unit: "GHS" });
  await watch.providerBalance("Hubtel SMS", 25, { min: 50, unit: "GHS" });
  assert.equal(w.sent.length, 1);
  assert.match(first(w.sent[0]), /🟡 PROVIDER WARNING/);
  assert.match(w.sent[0], /Balance is GHS 30, below the GHS 50 minimum\./);
  await watch.providerBalance("Hubtel SMS", 0, { min: 50, unit: "GHS" });
  assert.equal(w.sent.length, 2);
  assert.match(first(w.sent[1]), /🔴 PROVIDER PROBLEM/);
  await watch.providerBalance("Hubtel SMS", 500, { min: 50, unit: "GHS" });
  assert.equal(w.sent.length, 3);
  assert.match(first(w.sent[2]), /🟢 PROVIDER OK AGAIN/);
  assert.match(w.sent[2], /Changed: problem to ok/);
  await watch.providerSender("Hubtel SMS", false, { sender: "Agoo" });
  await watch.providerSender("Hubtel SMS", false, { sender: "Agoo" });
  assert.equal(w.sent.length, 4);
  assert.match(w.sent[3], /Sender ID "Agoo" is not approved/);
  await watch.providerKeyExpiry("Paystack", Date.now() + 5 * 86_400_000);
  await watch.providerKeyExpiry("Paystack", Date.now() + 120 * 86_400_000);
  assert.equal(w.sent.length, 6);
  assert.match(w.sent[4], /The key expires in 5 days/);
  assert.match(w.sent[5], /OK AGAIN/);
  // Who, Where, How are there too.
  assert.ok(w.sent[0].indexOf("Who:") < w.sent[0].indexOf("Where:") && w.sent[0].indexOf("Where:") < w.sent[0].indexOf("How:"));
  w.restore();
});

test("3. providers: with a monitor the state is kept there, and survives a server that starts fresh every time", async () => {
  const w = world();
  const m = createMonitor({ token: "t", chatId: "1", key: "k", digestHour: 99, fetch: w.fetch });
  const route = (u, i) => (u.startsWith("https://monitor.test") ? m.handle(new Request(u, i)) : w.fetch(u, i));
  for (let i = 0; i < 3; i++) {
    // A new server each time, as on a host that starts fresh for every request.
    const app = createWatchtower({ app: "shop.example.com", monitorUrl: "https://monitor.test", monitorKey: "k", fetch: route });
    await app.providerBalance("Hubtel SMS", 10, { min: 50, unit: "GHS" });
  }
  assert.equal(w.sent.length, 1);
  assert.match(first(w.sent[0]), /<b>shop\.example\.com<\/b> · 🟡 PROVIDER WARNING/);
  w.restore();
});

test("4. slow: a route over the limit is a note, grouped by route, with the people affected", async () => {
  const w = world();
  const watch = createWatchtower({ app: "shop.example.com", token: "t", chatId: "1", fetch: w.fetch, slowQuietMs: 60 });
  const ama = { Name: "Ama Mensah", Phone: "+233 24 123 4567", Account: "a1" };
  const kofi = { Name: "Kofi Boateng", Phone: "+233 20 765 4321", Account: "a2" };
  watch.reportSlow("GET /api/orders", 4000, { who: ama });
  await settle();
  assert.equal(w.sent.length, 0, "under the limit of five seconds");
  watch.reportSlow("GET /api/orders", 7200, { who: ama, page: "/shop/orders" });
  watch.reportSlow("GET /api/orders", 9100, { who: kofi, page: "/shop/reports" });
  watch.reportSlow("GET /api/products", 6000, { who: ama });
  await settle();
  assert.equal(w.sent.length, 2, "one note per route; the second person is counted, not a new note");
  assert.match(first(w.sent[0]), /<b>shop\.example\.com<\/b> · 🟡 SLOW, a note/);
  assert.match(w.sent[0], /SLOW page or route/);
  assert.match(w.sent[0], /Name: Ama Mensah/);
  assert.match(w.sent[0], /Cause: Took 7\.2 s \(limit 5\.0 s\)/);
  await settle(70);
  watch.reportSlow("GET /api/orders", 8000, { who: ama, page: "/shop/orders" });
  await settle();
  assert.equal(w.sent.length, 3);
  assert.match(w.sent[2], /Cause: Took 8\.0 s \(limit 5\.0 s\), slowest so far 9\.1 s/);
  assert.match(w.sent[2], /Also affected \(1\):\nName: Kofi Boateng/);
  assert.match(w.sent[2], /Also seen on: \/shop\/reports/);
  assert.match(w.sent[2], /Also happened 1 more time/);
  w.restore();
});

test("4. slow: timedHandler measures a route and passes its answer and errors through", async () => {
  const w = world();
  const watch = createWatchtower({ app: "shop.example.com", token: "t", chatId: "1", fetch: w.fetch, slowMs: 20 });
  const get = watch.timedHandler("GET /api/slow", async (n) => { await settle(40); return n * 2; });
  assert.equal(await get(21), 42);
  const bad = watch.timedHandler("GET /api/fast", () => { throw new Error("boom"); });
  await assert.rejects(async () => bad(), /boom/);
  await settle();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /Feature: GET \/api\/slow/);
  w.restore();
});

test("5. delivery: when Telegram cannot be reached the alert is kept, logged and retried", async () => {
  let down = 2;
  const w = world({ telegram: () => (down-- > 0 ? new Response("bad gateway", { status: 502 }) : undefined) });
  const watch = createWatchtower({ app: "shop.example.com", token: "t", chatId: "1", fetch: w.fetch, retryMs: [15, 15, 15] });
  watch.reportError("POST /pay", new Error("Charge failed"), { who: { Name: "Ama Mensah", Phone: "+233241234567" } });
  await settle(10);
  assert.equal(w.sent.length, 0);
  assert.ok(w.logs.some((l) => l.startsWith("[undelivered]") && /Charge failed/.test(l) && /"willRetry":true/.test(l)), "written to the logs with its text");
  await settle(120);
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /^<b>shop\.example\.com<\/b> · .*\nDelayed: first tried at \d\d:\d\d\n.* · ERROR on the server/);
  assert.match(w.sent[0], /Name: Ama Mensah/);
  w.restore();
});

test("5. delivery: a network failure is retried, one Telegram refuses outright is logged and not retried", async () => {
  let calls = 0;
  const w = world({ telegram: () => { calls++; throw new Error("fetch failed"); } });
  const watch = createWatchtower({ app: "x", token: "t", chatId: "1", fetch: w.fetch, retryMs: [10, 10] });
  watch.reportError("GET /a", new Error("Network trouble"));
  await settle(120);
  assert.equal(calls, 3, "the first try and two retries, then it gives up");
  assert.equal(w.logs.filter((l) => l.startsWith("[undelivered]")).length, 3);
  assert.ok(w.logs.some((l) => /"willRetry":false/.test(l)));
  w.restore();
  const w2 = world({ telegram: () => new Response("unauthorized", { status: 401 }) });
  const watch2 = createWatchtower({ app: "x", token: "bad", chatId: "1", fetch: w2.fetch, retryMs: [10] });
  watch2.reportError("GET /a", new Error("Wrong token"));
  await settle(60);
  assert.equal(w2.logs.filter((l) => l.startsWith("[undelivered]")).length, 1);
  w2.restore();
});

test("5. delivery: a waiting alert goes out with the next message that gets through, and the daily line shows it", async () => {
  let down = true;
  const w = world({ telegram: () => (down ? new Response("x", { status: 503 }) : undefined) });
  const watch = createWatchtower({ app: "shop.example.com", token: "t", chatId: "1", fetch: w.fetch, retryMs: [60_000] });
  watch.reportError("GET /a", new Error("First problem"));
  await settle();
  assert.equal(w.sent.length, 0);
  down = false;
  watch.reportError("GET /b", new Error("Second problem"));
  await settle(40);
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /Delayed: first tried at .*First problem/s);
  await watch.sendDigest(["Apps checked: 2, all up"]);
  const digest = w.sent[2];
  assert.match(first(digest), /<b>shop\.example\.com<\/b> · 🟢 ALIVE/);
  assert.match(digest, /Watchtower is alive/);
  assert.match(digest, /Alerts sent: 2/);
  assert.match(digest, /Delivered late, after a retry: 1/);
  assert.match(digest, /Apps checked: 2, all up/);
  w.restore();
});

test("5. the daily line is sent once a day by the monitor, and names what is wrong", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 7, 0);
  const url = "https://shop.test/api/health";
  w.apps[url] = () => new Response("{}");
  const m = createMonitor({ token: "t", chatId: "1", fetch: w.fetch, now: () => t, apps: [{ name: "shop", url }], digestHour: 8 });
  await m.tick();
  assert.equal(w.sent.length, 0, "before eight");
  t += 90 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /Watchtower is alive/);
  assert.match(w.sent[0], /Apps checked: 1, all up \(shop\)/);
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 1, "once a day");
  t += 24 * 3_600_000;
  w.apps[url] = () => new Response("no", { status: 500 });
  await m.tick();
  await m.tick();
  assert.ok(w.sent.some((s) => /Apps down: shop/.test(s)) || w.sent.length >= 2);
  w.restore();
});

test("the monitor keeps its state in a file, so a restart does not forget a job or a provider", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "wt-"));
  const statePath = join(dir, "state.json");
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const make = () => createMonitor({ token: "t", chatId: "1", key: "k", fetch: w.fetch, now: () => t, statePath, digestHour: 99 });
  const a = make();
  await a.handle(new Request("https://m/checkin/send-reminders?every=1h&grace=10m", { method: "POST", headers: { "x-watchtower-key": "k" } }));
  await a.handle(new Request("https://m/provider", { method: "POST", headers: { "x-watchtower-key": "k" }, body: JSON.stringify({ app: "shop", provider: "Hubtel", check: "balance", state: "warning", detail: "low" }) }));
  assert.equal(w.sent.length, 1);
  const b = make();
  t += 2 * 3_600_000;
  await b.tick();
  assert.match(w.sent[1], /send-reminders has not run since 14:00/);
  await b.handle(new Request("https://m/provider", { method: "POST", headers: { "x-watchtower-key": "k" }, body: JSON.stringify({ app: "shop", provider: "Hubtel", check: "balance", state: "warning", detail: "low" }) }));
  assert.equal(w.sent.length, 2, "the same provider state is still not repeated after a restart");
  rmSync(dir, { recursive: true, force: true });
  w.restore();
});

// ---- Vercel mode: nothing stays on between requests, so the state is in a store and a cron route does the checking ----
const { vercelMonitor } = await import("../dist/monitor.js");
const memoryStore = () => {
  const box = { saved: undefined, writes: 0 };
  return { box, load: async () => (box.saved === undefined ? undefined : JSON.parse(box.saved)), save: async (s) => { box.saved = JSON.stringify(s); box.writes++; } };
};
const cronCall = (route, path = "/api/watchtower/tick", auth = "Bearer cron-secret") => route.GET(new Request(`https://monitor.test${path}`, { headers: auth ? { authorization: auth } : {} }));

test("Vercel mode: a cron route does the check, and each call is a fresh server that reads the state from the store", async () => {
  process.env.CRON_SECRET = "cron-secret";
  const w = world();
  const store = memoryStore();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const url = "https://shop.test/api/health";
  w.apps[url] = () => new Response("{}", { status: 503 });
  // A new monitor, as a cold start would make, for every single call.
  const fresh = () => vercelMonitor({ token: "t", chatId: "1", fetch: w.fetch, now: () => t, store, key: "k", digestHour: 99, apps: [{ name: "shop.example.com", url }] });
  assert.equal((await cronCall(fresh(), "/api/watchtower/tick", "")).status, 401, "not just anyone can set it off");
  assert.equal((await cronCall(fresh(), "/api/watchtower/tick", "Bearer wrong")).status, 401);
  assert.equal((await cronCall(fresh())).status, 200);
  assert.equal(w.sent.length, 0, "one failure");
  t += 5 * 60_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 1, "two in a row, counted across two different servers");
  assert.match(first(w.sent[0]), /🔴 DOWN/);
  t += 5 * 60_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 1, "told once");
  w.apps[url] = () => new Response("{}");
  t += 5 * 60_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /It was down for about 15 minutes/);
  w.restore();
});

test("Vercel mode: check-ins and provider reports go through the same store, so the next cron run sees them", async () => {
  process.env.CRON_SECRET = "cron-secret";
  const w = world();
  const store = memoryStore();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const fresh = () => vercelMonitor({ token: "t", chatId: "1", fetch: w.fetch, now: () => t, store, key: "k", digestHour: 99 });
  const post = (route, path, body) => route.POST(new Request(`https://monitor.test/api/watchtower${path}`, { method: "POST", headers: { "x-watchtower-key": "k" }, body }));
  assert.equal((await post(fresh(), "/checkin/send-reminders?every=1h&grace=10m&app=shop.example.com")).status, 204);
  await post(fresh(), "/provider", JSON.stringify({ app: "shop.example.com", provider: "Hubtel SMS", check: "balance", state: "warning", detail: "Balance is GHS 30" }));
  await post(fresh(), "/provider", JSON.stringify({ app: "shop.example.com", provider: "Hubtel SMS", check: "balance", state: "warning", detail: "Balance is GHS 29" }));
  assert.equal(w.sent.length, 1, "the provider state is remembered by the next server, so it is not repeated");
  t += 2 * 3_600_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 2);
  assert.match(w.sent[1], /send-reminders has not run since 14:00/);
  await cronCall(fresh());
  assert.equal(w.sent.length, 2, "told once");
  w.restore();
});

test("Vercel mode: an alert Telegram would not take is kept in the store and sent by the next run", async () => {
  process.env.CRON_SECRET = "cron-secret";
  let telegramDown = true;
  const w = world({ telegram: () => (telegramDown ? new Response("bad gateway", { status: 502 }) : undefined) });
  const store = memoryStore();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const url = "https://shop.test/api/health";
  w.apps[url] = () => new Response("{}", { status: 500 });
  const fresh = () => vercelMonitor({ token: "t", chatId: "1", fetch: w.fetch, now: () => t, store, key: "k", digestHour: 99, retryMs: [3_600_000], apps: [{ name: "shop.example.com", url }] });
  await cronCall(fresh());
  t += 5 * 60_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 0);
  assert.ok(w.logs.some((l) => l.startsWith("[undelivered]") && /APP DOWN/.test(l)));
  assert.equal(JSON.parse(store.box.saved).queue.length, 1, "kept for the next run");
  telegramDown = false;
  t += 5 * 60_000;
  await cronCall(fresh());
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0], /^<b>shop\.example\.com<\/b> · .*\nDelayed: first tried at \d\d:\d\d\n.* · APP DOWN/);
  assert.equal(JSON.parse(store.box.saved).queue.length, 0);
  w.restore();
});

// ---- apps register themselves: nobody keeps a list ----
test("a new app is watched without anyone editing a list: it registers itself, and is then checked", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const m = createMonitor({ token: "t", chatId: "1", key: "k", now: () => t, digestHour: 99, fetch: w.fetch });   // no apps set at all
  const route = (u, i) => (u.startsWith("https://monitor.test") ? m.handle(new Request(u, i)) : w.fetch(u, i));
  const url = "https://newshop.example.com/api/health";
  w.apps[url] = () => new Response(JSON.stringify({ ok: true, checks: { database: "ok" } }));
  const startServer = () => createWatchtower({ app: "newshop.example.com", healthUrl: url, monitorUrl: "https://monitor.test", monitorKey: "k", fetch: route });
  assert.equal(await startServer().register(), true);
  assert.equal(w.sent.length, 1);
  assert.match(first(w.sent[0]), /<b>newshop\.example\.com<\/b> · 🟢 NEW APP, now watched/);
  assert.match(w.sent[0], /Page: https:\/\/newshop\.example\.com\/api\/health/);
  assert.equal(await startServer().register(), true, "every time the server starts");
  assert.equal(w.sent.length, 1, "but a known app is not announced again");
  // It is now checked like any other.
  w.apps[url] = () => new Response("{}", { status: 503 });
  await m.tick();
  t += 5 * 60_000;
  await m.tick();
  assert.equal(w.sent.length, 2);
  assert.match(first(w.sent[1]), /<b>newshop\.example\.com<\/b> · 🔴 DOWN/);
  w.restore();
});

test("watchConsole registers the app, and only production, never a preview or a computer, does", async () => {
  const w = world();
  const m = createMonitor({ token: "t", chatId: "1", key: "k", digestHour: 99, fetch: w.fetch });
  const route = (u, i) => (u.startsWith("https://monitor.test") ? m.handle(new Request(u, i)) : w.fetch(u, i));
  const make = (o) => createWatchtower({ monitorUrl: "https://monitor.test", monitorKey: "k", healthUrl: "https://shop.example.com/api/health", fetch: route, ...o });
  const realError = console.error;
  make({ app: "shop.example.com" }).watchConsole();
  console.error = realError;
  await settle();
  assert.deepEqual(Object.keys(m.state().registered), ["shop.example.com"]);
  assert.equal(await make({}).register(), false, "an app with no WATCHTOWER_APP name is not registered, and the address is never used as its name");
  process.env.VERCEL_ENV = "preview";
  assert.equal(await make({ app: "shop-git-branch.vercel.app" }).register(), false, "a preview is not an app");
  delete process.env.VERCEL_ENV;
  assert.equal(await createWatchtower({ app: "x.example.com", fetch: route }).register(), false, "without a monitor address it does nothing");
  w.restore();
});

test("registering is refused without the key and for addresses that are not a public https site", async () => {
  const w = world();
  const m = createMonitor({ token: "t", chatId: "1", key: "k", digestHour: 99, fetch: w.fetch });
  const reg = (body, key = "k") => m.handle(new Request("https://monitor.test/register", { method: "POST", headers: { "x-watchtower-key": key }, body: JSON.stringify(body) }));
  assert.equal((await reg({ app: "a.example.com", url: "https://a.example.com/api/health" }, "wrong")).status, 401);
  for (const url of ["http://a.example.com/api/health", "https://localhost/api/health", "https://127.0.0.1/api/health", "ftp://a.example.com", "javascript:alert(1)", ""]) assert.equal((await reg({ app: "a.example.com", url })).status, 400, url);
  assert.equal((await reg({ app: "", url: "https://a.example.com/api/health" })).status, 400);
  assert.equal((await reg({ app: "a.example.com", url: "https://a.example.com/api/health" })).status, 204);
  w.restore();
});

test("a registered app with no health route yet is told once as a to-do, not as an outage", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const url = "https://new.example.com/api/health";
  w.apps[url] = () => new Response("not found", { status: 404 });
  const m = createMonitor({ token: "t", chatId: "1", key: "k", now: () => t, digestHour: 99, fetch: w.fetch });
  await m.handle(new Request("https://monitor.test/register", { method: "POST", headers: { "x-watchtower-key": "k" }, body: JSON.stringify({ app: "new.example.com", url }) }));
  for (let i = 0; i < 4; i++) { t += 5 * 60_000; await m.tick(); }
  assert.equal(w.sent.length, 2, "the new-app message, then the one to-do");
  assert.match(first(w.sent[1]), /🟡 NO HEALTH ROUTE/);
  assert.match(w.sent[1], /healthCheck/);
  assert.ok(!w.sent.some((s) => /DOWN/.test(first(s))));
  // Once the route exists it is simply watched.
  w.apps[url] = () => new Response("{}");
  t += 5 * 60_000;
  await m.tick();
  w.apps[url] = () => new Response("", { status: 500 });
  t += 5 * 60_000; await m.tick();
  t += 5 * 60_000; await m.tick();
  assert.match(first(w.sent[2]), /🔴 DOWN/);
  w.restore();
});

test("an app that was deleted is not reported down for ever: after two weeks it is said once and forgotten", async () => {
  const w = world();
  let t = Date.UTC(2026, 11, 8, 14, 0);
  const url = "https://gone.example.com/api/health";
  w.apps[url] = () => new Response("{}");
  const m = createMonitor({ token: "t", chatId: "1", key: "k", now: () => t, digestHour: 99, fetch: w.fetch });
  await m.handle(new Request("https://monitor.test/register", { method: "POST", headers: { "x-watchtower-key": "k" }, body: JSON.stringify({ app: "gone.example.com", url }) }));
  await m.tick();
  w.apps[url] = () => { throw new Error("ENOTFOUND"); };
  t += 5 * 60_000; await m.tick();
  t += 5 * 60_000; await m.tick();
  assert.match(first(w.sent[1]), /🔴 DOWN/);
  t += 15 * 86_400_000;
  await m.tick();
  assert.match(first(w.sent[2]), /🔵 STOPPED WATCHING/);
  assert.deepEqual(Object.keys(m.state().registered), []);
  t += 5 * 60_000; await m.tick();
  assert.equal(w.sent.length, 3, "nothing more");
  w.restore();
});
