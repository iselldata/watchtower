import { test } from "node:test";
import assert from "node:assert/strict";
import { createWatchtower } from "../dist/index.js";

const quiet = () => {
  console.error = () => {};
  console.warn = () => {};
};

function make(options = {}) {
  const sent = [];
  const w = createWatchtower({ token: "t", chatId: "42", app: "shop.example.com", fetch: async (_url, init) => (sent.push(JSON.parse(init.body).text), new Response("{}")), ...options });
  return { w, sent };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test("a refused request names the field and never the value", async () => {
  quiet();
  const { w, sent } = make();
  w.reportRejected("POST /api/orders", [{ path: ["whatsappNumber"], message: "String must contain at least 1 character(s)" }]);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /REFUSED a request/);
  assert.match(sent[0], /shop\.example\.com/);
  assert.match(sent[0], /Fields: whatsappNumber: String must contain/);
});

test("the same problem is sent once and then counted", async () => {
  quiet();
  const { w, sent } = make({ quietMs: 50 });
  for (let i = 0; i < 30; i++) w.reportError("GET /a", new Error("Boom"));
  await settle();
  assert.equal(sent.length, 1);
  await new Promise((r) => setTimeout(r, 60));
  w.reportError("GET /a", new Error("Boom"));
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Also happened 29 more times/);
});

test("no more than perMinute messages go out", async () => {
  quiet();
  const { w, sent } = make({ perMinute: 5 });
  for (let i = 0; i < 20; i++) w.reportError(`GET /r${i}`, new Error(`Different ${i}`));
  await settle();
  assert.equal(sent.length, 5);
});

test("without keys nothing is sent", async () => {
  quiet();
  const sent = [];
  const w = createWatchtower({ fetch: async (_u, init) => (sent.push(init), new Response("{}")) });
  delete process.env.TELEGRAM_BOT_TOKEN;
  w.reportError("x", new Error("silent"));
  await settle();
  assert.equal(sent.length, 0);
});

test("the browser report route trims junk and always answers 204", async () => {
  quiet();
  const { w, sent } = make();
  const big = await w.handleBrowserErrorReport(new Request("http://x/api/report-error", { method: "POST", body: "x".repeat(5000) }));
  const junk = await w.handleBrowserErrorReport(new Request("http://x/api/report-error", { method: "POST", body: "not json" }));
  const real = await w.handleBrowserErrorReport(new Request("http://x/api/report-error", { method: "POST", headers: { "user-agent": "Pixel" }, body: JSON.stringify({ where: "/start", message: "Crash" }) }));
  await settle();
  assert.deepEqual([big.status, junk.status, real.status], [204, 204, 204]);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /CRASH on a phone/);
  assert.match(sent[0], /Device: Pixel/);
});

test("the test page needs the chat id", async () => {
  const { w, sent } = make();
  assert.equal((await w.handleErrorReportTest(new Request("http://x/api/report-error?test=nope"))).status, 404);
  assert.equal((await w.handleErrorReportTest(new Request("http://x/api/report-error?test=42"))).status, 200);
  assert.equal(sent.length, 1);
});

test("watchConsole reports a logged Error once, and ignores its own lines and plain messages", async () => {
  const original = { error: console.error, warn: console.warn };
  const { w, sent } = make();
  console.error = () => {};
  console.warn = () => {};
  w.watchConsole();
  console.error("Failed to create order:", new Error("Mongo went away"));
  console.error("Failed to create order:", new Error("Mongo went away"));
  console.error("just a message with no error in it");
  console.error("[error] {\"where\":\"x\"}", new Error("ours"));
  await settle();
  console.error = original.error;
  console.warn = original.warn;
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Feature: Failed to create order/);
  assert.match(sent[0], /Mongo went away/);
});

test("the same error from two places is one message", async () => {
  quiet();
  const { w, sent } = make();
  w.reportError("GET /a", new Error("Same thing"));
  w.reportError("Failed to load:", new Error("Same thing"));
  await settle();
  assert.equal(sent.length, 1);
});

test("a message names who it happened to, and a repeat lists the others", async () => {
  quiet();
  let n = 0;
  const people = [{ Shop: "Ama's Gadgets", Person: "Ama Mensah", Email: "ama@example.com" }, { Shop: "Kofi Store", Person: "Kofi Boateng", Email: "kofi@example.com" }];
  const { w, sent } = make({ quietMs: 50, who: () => people[n++ % 2] });
  w.reportError("POST /api/upload", new Error("Cut off"));
  await settle();
  w.reportError("POST /api/upload", new Error("Cut off"));
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Shop: Ama's Gadgets/);
  assert.match(sent[0], /Person: Ama Mensah/);
  assert.match(sent[0], /Email: .*ama@example\.com/);
  await new Promise((r) => setTimeout(r, 60));
  w.reportError("POST /api/upload", new Error("Cut off"));
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Also happened 1 more time since the last message, to: Kofi Store, Kofi Boateng/);
});

test("a who that fails or is slow does not stop the message", async () => {
  quiet();
  const { w, sent } = make({ who: () => { throw new Error("no session"); } });
  w.reportError("GET /x", new Error("Broke"));
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Cause: Broke/);
});

test("a known problem leads with what it means and what to do, in plain words, before the technical part", async () => {
  const sent = [];
  const { reportBrowserError } = createWatchtower({ token: "t", chatId: "c", app: "x", fetch: async (_url, init) => { sent.push(JSON.parse(init.body).text); return new Response("{}"); } });
  reportBrowserError({ where: "/start", message: "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node." }, "Android");
  await new Promise((r) => setTimeout(r, 30));
  const lines = sent[0].split("\n");
  assert.equal(lines[2], "👤 Not known");
  assert.match(lines[3], /^What it means: .*translator/);
  assert.match(lines[4], /^What to do: Ask them to switch off Translate/);
  assert.ok(lines.findIndex((l) => l.startsWith("Where:")) > 4, "Where and the rest are folded under Details");
  assert.ok(lines[5].startsWith("<blockquote expandable>Details:"));
});

test("a problem nobody has explained yet says so, and a refused request is told apart", async () => {
  const sent = [];
  const { reportError, reportRejected } = createWatchtower({ token: "t", chatId: "c", app: "x", fetch: async (_url, init) => { sent.push(JSON.parse(init.body).text); return new Response("{}"); } });
  reportError("GET /x", new Error("Something entirely new"));
  reportRejected("POST /y", [{ path: ["name"], message: "Required" }]);
  await new Promise((r) => setTimeout(r, 30));
  assert.match(sent[0], /What it means: Not one we know yet\./);
  assert.match(sent[1], /What it means: A request was turned away/);
});

test("an app's own explanation is used before the common ones", async () => {
  const sent = [];
  const { reportError } = createWatchtower({ token: "t", chatId: "c", app: "x", explain: [{ match: /Paystack/, means: "Paystack did not answer.", todo: "Try again in a minute." }], fetch: async (_url, init) => { sent.push(JSON.parse(init.body).text); return new Response("{}"); } });
  reportError("POST /pay", new Error("Paystack timed out, Cannot read properties of undefined"));
  await new Promise((r) => setTimeout(r, 30));
  assert.match(sent[0], /What it means: Paystack did not answer\./);
});

const ama = { Name: "Ama Mensah", Role: "Owner", Shop: "Ama's Gadgets", Phone: "+233 24 123 4567", WhatsApp: "+233241234567", Email: "ama@example.com", Account: "acc_ama", Open: "https://admin.example.com/shops/ama" };
const kofi = { Name: "Kofi Boateng", Shop: "Kofi Store", Phone: "+233 20 765 4321", Account: "acc_kofi" };

test("extra.who is the alert's Who block, with tappable contact details, and wins over setWho", async () => {
  quiet();
  const { w, sent } = make({ who: () => ({ Name: "From setWho" }) });
  w.reportError("POST /api/upload", new Error("Cut off"), { who: ama, secret: "never-in-telegram", orderTotal: 99 });
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Who:\nName: Ama Mensah/);
  assert.doesNotMatch(sent[0], /From setWho/);
  assert.match(sent[0], /Phone: <a href="tel:\+233241234567">\+233 24 123 4567<\/a>/);
  assert.match(sent[0], /WhatsApp: <a href="https:\/\/wa\.me\/233241234567">/);
  assert.match(sent[0], /Email: <a href="mailto:ama@example\.com">ama@example\.com<\/a>/);
  assert.match(sent[0], /Open: <a href="https:\/\/admin\.example\.com\/shops\/ama">/);
  assert.doesNotMatch(sent[0], /never-in-telegram|orderTotal|99/);
});

test("the message is sent as HTML and anything a name can hold is escaped", async () => {
  quiet();
  const bodies = [];
  const w = createWatchtower({ token: "t", chatId: "1", app: "a<b>", fetch: async (_u, init) => (bodies.push(JSON.parse(init.body)), new Response("{}")) });
  w.reportError("GET /x", new Error("a <b>bold</b> & <a href=x>"), { who: { Name: "<script>alert(1)</script> & \"Ama\"", Phone: "<b>1</b>", Email: "x\"><y@z.com", Open: "javascript:alert(1)", WhatsApp: "https://x.com/\"onclick=1" } });
  await settle();
  assert.equal(bodies[0].parse_mode, "HTML");
  const t = bodies[0].text;
  assert.match(t, /Name: &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; "Ama"/);
  assert.match(t, /Phone: &lt;b&gt;1&lt;\/b&gt;/);
  assert.match(t, /Email: x"&gt;&lt;y@z\.com/);
  assert.match(t, /Open: javascript:alert\(1\)/);
  assert.doesNotMatch(t, /href="javascript/);
  assert.match(t, /Cause: a &lt;b&gt;bold&lt;\/b&gt; &amp; &lt;a href=x&gt;/);
  // Every tag left in the message is one of ours.
  assert.deepEqual([...t.matchAll(/<[^>]*>/g)].map((m) => m[0]).filter((x) => !/^<\/?(a( href="[^"<>]*")?|b|blockquote( expandable)?)>$/.test(x)), []);
});

test("every value is cut to 200 characters", async () => {
  quiet();
  const { w, sent } = make();
  w.reportError("GET /x", new Error("Long"), { who: { Name: "n".repeat(500) } });
  await settle();
  assert.match(sent[0], new RegExp(`Name: n{200}\\n`));
  assert.doesNotMatch(sent[0], /n{201}/);
});

test("a repeat from a new person is shown at once, and the same person is only counted", async () => {
  quiet();
  const { w, sent } = make({ quietMs: 100 });
  w.reportError("POST /api/upload", new Error("Cut off"), { who: ama });
  await settle();
  w.reportError("POST /api/upload", new Error("Cut off"), { who: ama });
  w.reportError("POST /api/upload", new Error("Cut off"), { who: { ...ama, Name: "same account" } });
  await settle();
  assert.equal(sent.length, 1);
  w.reportError("POST /api/upload", new Error("Cut off"), { who: kofi });
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Same problem again, to someone new\./);
  assert.match(sent[1], /Who:\nName: Kofi Boateng/);
  assert.match(sent[1], /Also happened 2 more times since the last message\./);
  // Ama again: already named, so counted, not sent.
  w.reportError("POST /api/upload", new Error("Cut off"), { who: ama });
  await settle();
  assert.equal(sent.length, 2);
});

test("people are told apart by Account, else by Phone", async () => {
  quiet();
  const { w, sent } = make({ quietMs: 100 });
  w.reportError("GET /p", new Error("Phone only"), { who: { Name: "A", Phone: "+233 24 111 2222" } });
  w.reportError("GET /p", new Error("Phone only"), { who: { Name: "A again", Phone: "0233241112222".slice(1) } });
  w.reportError("GET /p", new Error("Phone only"), { who: { Name: "B", Phone: "+233 24 999 0000" } });
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Name: B/);
});

test("a repeat message lists each person held back, with contact lines, up to 10, then 'and N more'", async () => {
  quiet();
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    const { w, sent } = make({ quietMs: 1000, perMinute: 2 });
    w.reportError("GET /o", new Error("Outage"), { who: { Name: "P0", Account: "a0", Phone: "+233240000000" } });
    await settle();
    w.reportError("GET /other", new Error("Something else"));
    await settle();
    assert.equal(sent.length, 2);
    // The minute's limit is spent, so these 13 people are held, not sent.
    for (let i = 1; i <= 13; i++) w.reportError("GET /o", new Error("Outage"), { who: { Name: `P${i}`, Phone: `+23324000${String(i).padStart(4, "0")}` } });
    await settle();
    assert.equal(sent.length, 2);
    now += 61_000;
    w.reportError("GET /o", new Error("Outage"), { who: { Name: "P0", Account: "a0", Phone: "+233240000000" } });
    await settle();
    assert.equal(sent.length, 3);
    assert.match(sent[2], /Also happened 13 more times since the last message\./);
    assert.match(sent[2], /Also affected \(13\):/);
    assert.match(sent[2], /Name: P1\nPhone: <a href="tel:\+233240000001">/);
    assert.match(sent[2], /Name: P10\n/);
    assert.doesNotMatch(sent[2], /Name: P11\n/);
    assert.match(sent[2], /and 3 more/);
  } finally {
    Date.now = realNow;
  }
});

test("affected: a list of people in one alert, up to 10, then 'and N more'", async () => {
  quiet();
  const { w, sent } = make();
  const many = Array.from({ length: 13 }, (_, i) => ({ Name: `Person ${i + 1}`, Phone: `+23324000${String(i).padStart(4, "0")}` }));
  w.reportError("POST /api/bulk", new Error("Bulk failed"), { affected: many });
  await settle();
  assert.match(sent[0], /Affected \(13\):/);
  assert.match(sent[0], /Name: Person 10\n/);
  assert.doesNotMatch(sent[0], /Person 11/);
  assert.match(sent[0], /and 3 more/);
  assert.match(sent[0], /<a href="tel:\+233240000000">/);
  assert.ok(sent[0].length <= 4096);
});

test("a huge who and affected still fit in one message, and what does not fit is counted", async () => {
  quiet();
  const { w, sent } = make();
  const full = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`Field${i}`, "v".repeat(300)]));
  w.reportError("POST /api/bulk", new Error("Big & <bad>"), { who: full, affected: Array.from({ length: 30 }, () => full) });
  await settle();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].length <= 3800);
  assert.match(sent[0], /Affected \(30\):/);
  assert.match(sent[0], /and \d+ more/);
});

test("reporting never throws, whatever it is given", async () => {
  quiet();
  const { w, sent } = make();
  const circular = {};
  circular.self = circular;
  assert.doesNotThrow(() => w.reportError("x", new Error("a"), null));
  assert.doesNotThrow(() => w.reportError("x", new Error("circular"), { circular, who: "not an object", affected: "nope" }));
  assert.doesNotThrow(() => w.reportError("x", new Error("getter"), { get who() { throw new Error("no"); } }));
  assert.doesNotThrow(() => w.reportError("x", undefined, { who: { Name: 5, Phone: null, Open: {}, A: ["x"] }, affected: [null, 3, { B: "ok" }] }));
  assert.doesNotThrow(() => w.onRequestError(new Error("hook"), undefined, undefined));
  await settle();
  assert.ok(sent.length >= 1);
});

test("if Telegram refuses the formatted message the same words are sent as plain text", async () => {
  quiet();
  const bodies = [];
  const w = createWatchtower({ token: "t", chatId: "1", app: "x", fetch: async (_u, init) => { const b = JSON.parse(init.body); bodies.push(b); return new Response("{}", { status: bodies.length === 1 ? 400 : 200 }); } });
  w.reportError("GET /x", new Error("Broke"), { who: ama });
  await settle();
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].parse_mode, undefined);
  assert.match(bodies[1].text, /Phone: \+233 24 123 4567/);
  assert.doesNotMatch(bodies[1].text, /<a /);
});

test("setWho people with an account are told apart too", async () => {
  quiet();
  let n = 0;
  const { w, sent } = make({ quietMs: 100, who: () => (n++ === 0 ? ama : kofi) });
  w.reportError("GET /s", new Error("Via setWho"));
  await settle();
  w.reportError("GET /s", new Error("Via setWho"));
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Name: Kofi Boateng/);
});

test("every alert starts with the project and a status, then Who, Where, How in that order", async () => {
  quiet();
  const { w, sent } = make();
  w.reportError("POST /api/upload", new Error("Cut off"), { who: ama });
  await settle();
  const lines = sent[0].split("\n");
  assert.equal(lines[0], "<b>shop.example.com</b> · 🔴 STUCK, reach out now");
  assert.equal(lines[1], "⚠️ PROBLEM · ERROR on the server");
  const at = (h) => lines.indexOf(h);
  assert.ok(at("Who:") > 1 && at("Who:") < at("Where:") && at("Where:") < at("How:"));
  for (const l of ["App: shop.example.com", "Page: not known", "Feature: POST /api/upload"]) assert.ok(lines.includes(l), l);
  assert.match(sent[0], /Code: .*watchtower\.test\.mjs:\d+/);
  assert.match(sent[0], /Doing: Running POST \/api\/upload/);
  assert.match(sent[0], /Saw: The action did not go through/);
  assert.match(sent[0], /Cause: Cut off/);
  assert.match(sent[0], /How many: once, 1 person/);
});

test("with no person the Who block still stands, and says so", async () => {
  quiet();
  const { w, sent } = make();
  w.reportError("GET /x", new Error("Nobody known"));
  await settle();
  assert.match(sent[0], /Who:\nNot known\nWhere:/);
});

test("Where is filled from the request and the report, and extra.where sets it exactly", async () => {
  quiet();
  const { w, sent } = make();
  w.onRequestError(new Error("From next"), { path: "/shop/ama/products", method: "GET" }, { routePath: "/shop/[slug]/products" });
  w.reportBrowserError({ where: "/start", message: "Crash on start" }, "Pixel");
  w.reportError("POST /api/pay", new Error("Set by hand"), { where: { App: "Shop", Page: "Checkout", Feature: "Pay with MoMo", Code: "chargeCard in lib/pay.ts:42", Ignored: "x" } });
  await settle();
  assert.match(sent[0], /Page: \/shop\/ama\/products\nFeature: GET \/shop\/\[slug\]\/products/);
  assert.match(sent[1], /Page: \/start\n/);
  assert.match(sent[1], /Doing: Using the page \/start/);
  assert.match(sent[2], /App: Shop\nPage: Checkout\nFeature: Pay with MoMo\nCode: chargeCard in lib\/pay\.ts:42\n/);
  assert.doesNotMatch(sent[2], /Ignored/);
});

test("grouped repeats show each different page where it happened", async () => {
  quiet();
  const { w, sent } = make({ quietMs: 50 });
  w.reportBrowserError({ where: "/cart", message: "Same crash" }, "A");
  w.reportBrowserError({ where: "/checkout", message: "Same crash" }, "A");
  w.reportBrowserError({ where: "/profile", message: "Same crash" }, "A");
  await settle();
  assert.equal(sent.length, 1);
  await new Promise((r) => setTimeout(r, 60));
  w.reportBrowserError({ where: "/cart", message: "Same crash" }, "A");
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Page: \/cart\nAlso seen on: \/checkout, \/profile\n/);
});

test("the status is one of five, from the explanation, and a small problem that keeps happening is flagged", async () => {
  quiet();
  const { w, sent } = make({ quietMs: 50, explain: [{ match: /Harmless/, means: "Nothing.", status: "info" }] });
  w.reportBrowserError({ where: "/a", message: "Failed to execute 'removeChild' on 'Node'" }, "A");
  w.reportError("GET /db", new Error("MongoServerSelectionError: timed out"));
  w.reportRejected("POST /y", [{ path: ["name"], message: "Required" }]);
  w.reportError("GET /h", new Error("Harmless noise"));
  w.reportBrowserError({ where: "/a", message: "Something nobody explained" }, "A");
  w.reportError("GET /code", new Error("Cannot read properties of undefined"));
  await settle();
  const first = sent.map((m) => m.split("\n")[0].split(" · ")[1]);
  assert.deepEqual(first, ["🟡 HAD TROUBLE, check in with them", "🔵 BLIP, passed, no call needed", "🟢 FOR INFO, nothing to do", "🟢 FOR INFO, nothing to do", "🔴 STUCK, reach out now", "🔴 STUCK, reach out now"]);
  for (let i = 0; i < 6; i++) w.reportBrowserError({ where: "/a", message: "Failed to execute 'removeChild' on 'Node'" }, "A");
  await new Promise((r) => setTimeout(r, 60));
  w.reportBrowserError({ where: "/a", message: "Failed to execute 'removeChild' on 'Node'" }, "A");
  await settle();
  assert.match(sent[6].split("\n")[0], /🟠 SPREADING/);
});
