import { test } from "node:test";
import assert from "node:assert/strict";
import { createWatchtower } from "../dist/index.js";
import { createMonitor } from "../dist/monitor.js";

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const at = (day, hour, minute = 0) => Date.UTC(2026, 11, day, hour, minute); // December 2026, Accra time is UTC
const plain = (html) => html.replace(/<[^>]+>/g, "");

function quiet() {
  const real = [console.error, console.warn];
  console.error = () => {};
  console.warn = () => {};
  return () => ([console.error, console.warn] = real);
}

// Samuella's group (chat -100) with topics, a monitor with a store, and an app called Passa that can send WhatsApp messages.
function world({ canNotify = true, allowedUsers } = {}) {
  const calls = [];
  const sentToCustomers = [];
  const made = { Passa: 101 }; // the topic id saved as WATCHTOWER_TOPIC_ID for Passa
  const created = [];
  const box = [];
  const mem = { state: { registered: { Passa: { url: "https://passa.test/api/health", topic: 101, at: 0, notify: "https://passa.test/api/watchtower/notify" } } } };
  const clock = { t: at(7, 14) };
  const store = {
    load: () => (mem.state ? structuredClone(mem.state) : undefined),
    save: (s) => { mem.state = structuredClone(s); },
    inbox: { add: (i) => { box.push(structuredClone(i)); }, take: () => box.splice(0) },
  };
  let monitor;
  let passaApp;
  let nextMessage = 1000;
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://api.telegram.org/")) {
      const method = u.split("/").pop();
      const body = JSON.parse(init.body);
      if (method === "createForumTopic") {
        created.push(body.name); // never expected
        return new Response(JSON.stringify({ ok: true, result: { message_thread_id: 999 } }));
      }
      calls.push({ method, ...body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: nextMessage++ } }));
    }
    if (u.startsWith("https://monitor.test/")) return monitor.handle(new Request(u, init));
    if (u === "https://passa.test/api/watchtower/notify") {
      if (!canNotify) return new Response("not found", { status: 404 });
      return passaApp.__notify(new Request(u, init));
    }
    throw new Error("no such address");
  };
  monitor = createMonitor({ token: "t", chatId: "-100", key: "k", fetch, now: () => clock.t, store, topics: made, digestHour: 8, timeZone: "Africa/Accra", allowedUsers });
  const app = (name) => {
    const w = createWatchtower({ app: name, topicId: made[name], token: "t", chatId: "-100", monitorUrl: "https://monitor.test/api/watchtower", monitorKey: "k", fetch, now: () => clock.t, timeZone: "Africa/Accra", retryMs: [15] });
    // Passa's own route, app/api/watchtower/notify/route.ts: it sends with its own WhatsApp or SMS account.
    w.__notify = w.notifyHandler(async ({ who, text, channel }) => {
      if (who.Phone === "+233000000000") throw new Error("number not reachable");
      sentToCustomers.push({ to: who.WhatsApp ?? who.Phone, channel, text });
    });
    if (name === "Passa") passaApp = w;
    return w;
  };
  const messages = () => calls.filter((c) => c.method === "sendMessage");
  const tg = (update) => monitor.handle(new Request("https://monitor.test/api/watchtower/telegram", { method: "POST", headers: { "x-telegram-bot-api-secret-token": "k", "content-type": "application/json" }, body: JSON.stringify(update) }));
  const tap = (data, o = {}) => tg({ callback_query: { id: `cb${nextMessage++}`, data, from: { id: o.from ?? 5 }, message: { message_id: o.message ?? 7, message_thread_id: o.thread, chat: { id: o.chat ?? "-100" } } } });
  const say = (text, o = {}) => tg({ message: { message_id: nextMessage++, text, from: { id: o.from ?? 5 }, chat: { id: o.chat ?? "-100" }, message_thread_id: o.thread, reply_to_message: o.replyTo ? { message_id: o.replyTo } : undefined } });
  const toasts = () => calls.filter((c) => c.method === "answerCallbackQuery" && c.text).map((c) => c.text);
  const buttons = (m) => (m.reply_markup?.inline_keyboard ?? []).flat();
  return { calls, messages, sentToCustomers, made, created, monitor, app, clock, mem, tap, say, toasts, buttons };
}

const ama = { Name: "Ama Test", Phone: "+233241234567", WhatsApp: "+233241234567", Account: "ama-test", Open: "https://passa.test/admin/users/ama-test" };
const kofi = { Name: "Kofi Boateng", Phone: "+233201112222", Account: "kofi" };
const esi = { Name: "Esi Owusu", Phone: "+233551234567", Account: "esi" };

// ---- 1. buttons under an alert ------------------------------------------------------------------------------------------------------

test("1. buttons: an alert that names one person has Call, WhatsApp, Admin, Contacted, Handled, Fixed and Mute, two to a row so they fit a phone", async () => {
  const back = quiet();
  const w = world();
  w.app("Passa").reportError("POST /api/orders", new Error("boom"), { who: ama });
  await settle(200);
  const alert = w.messages()[0];
  const rows = alert.reply_markup.inline_keyboard;
  assert.deepEqual(rows.map((r) => r.map((b) => b.text)), [["📞 Call", "💬 WhatsApp"], ["🔗 Admin", "📱 Contacted"], ["✅ Handled", "🛠 Fixed"], ["🔕 Mute 1h"]]);
  const flat = rows.flat();
  assert.equal(flat.find((b) => /WhatsApp/.test(b.text)).url, "https://wa.me/233241234567", "one tap opens WhatsApp");
  assert.equal(flat.find((b) => /Admin/.test(b.text)).url, "https://passa.test/admin/users/ama-test");
  assert.match(flat.find((b) => /Call/.test(b.text)).callback_data, /^ca:[a-z0-9]{8}$/);
  for (const b of flat) assert.ok((b.callback_data ?? "").length <= 64, "within Telegram's limit");
  back();
});

test("1. buttons: nobody named, no buttons; a note names people and gets only the contact buttons and Mute", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  passa.reportError("POST /api/orders", new Error("nobody here"));
  passa.reportSlow("GET /api/feed", 9000, { who: kofi });
  await settle(250);
  const none = w.messages().find((m) => /nobody here/.test(m.text));
  const slow = w.messages().find((m) => /SLOW/.test(m.text));
  assert.equal(none.reply_markup, undefined);
  assert.deepEqual(slow.reply_markup.inline_keyboard.map((r) => r.map((b) => b.text)), [["📞 Call", "💬 WhatsApp"], ["🔕 Mute 1h"]]);
  back();
});

test("1. buttons: with several people, Call and WhatsApp give everyone's links in one message (Telegram has no phone-link buttons)", async () => {
  const back = quiet();
  const w = world();
  w.app("Passa").reportError("POST /api/orders", new Error("two hit"), { who: ama, affected: [kofi] });
  await settle(200);
  const alert = w.messages()[0];
  const call = w.buttons(alert).find((b) => /Call/.test(b.text));
  const wa = w.buttons(alert).find((b) => /WhatsApp/.test(b.text));
  assert.ok(wa.callback_data && !wa.url);
  await w.tap(call.callback_data);
  const reply = w.messages().at(-1);
  assert.match(reply.text, /<a href="tel:\+233241234567">/);
  assert.match(reply.text, /<a href="tel:\+233201112222">/);
  assert.match(reply.text, /Ama Test/);
  await w.tap(wa.callback_data);
  assert.match(w.messages().at(-1).text, /https:\/\/wa\.me\/233201112222/);
  back();
});

// ---- 2 and 3. follow-ups, and telling everyone it is fixed: the whole loop ----------------------------------------------------------------

test("2+3. THE LOOP: alert, Call, contacted, fixed, the approved message goes to the test person", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  const log = [];
  const show = (title, text) => log.push(`--- ${title}\n${plain(text)}`);

  // 1. Something breaks for the test person.
  passa.reportError("POST /api/orders/messages", new Error("Order message failed"), { who: ama, tell: "with your order messages", where: { Page: "/orders/ama" } });
  await settle(250);
  const alert = w.messages()[0];
  show("ALERT (in Passa's topic)", alert.text);
  assert.equal(alert.message_thread_id, w.made.Passa);
  const id = w.buttons(alert).find((b) => /Fixed/.test(b.text)).callback_data.split(":")[1];

  // 2. /followups lists her as new.
  await w.say("/followups", { thread: w.made.Passa });
  const list1 = w.messages().at(-1);
  show("/followups", list1.text);
  assert.match(plain(list1.text), /OPEN FOLLOW-UPS \(1\)/);
  assert.match(plain(list1.text), /1\. 🆕 Ama Test/);

  // 3. Call.
  await w.tap(`ca:${id}`, { thread: w.made.Passa });
  const called = w.messages().at(-1);
  show("tap 📞 Call", called.text);
  assert.match(called.text, /<a href="tel:\+233241234567">\+233241234567<\/a>/);

  // 4. She called Ama: Contacted.
  await w.tap(`st:c:${id}`, { thread: w.made.Passa });
  show("tap 📱 Contacted (popup)", w.toasts().at(-1));
  assert.match(w.toasts().at(-1), /Marked contacted: 1 person/);
  await w.say("/followups", { thread: w.made.Passa });
  assert.match(plain(w.messages().at(-1).text), /1\. 📞 Ama Test/);

  // 5. The bug is fixed: tap Fixed. Nothing goes to Ama yet; she is shown the exact words.
  await w.tap(`fx:${id}`, { thread: w.made.Passa });
  const proposal = w.messages().at(-1);
  show("tap 🛠 Fixed", proposal.text);
  assert.match(plain(proposal.text), /“Hi Ama, the problem with your order messages is fixed\. Sorry for the trouble\.”/);
  assert.equal(w.sentToCustomers.length, 0, "nothing is sent before she approves");
  const send = w.buttons(proposal).find((b) => /Send to 1 person/.test(b.text));

  // 6. She approves: it goes out from Passa, by WhatsApp.
  await w.tap(send.callback_data, { thread: w.made.Passa });
  const done = w.messages().at(-1);
  show("tap ✅ Send", done.text);
  assert.deepEqual(w.sentToCustomers, [{ to: "+233241234567", channel: "whatsapp", text: "Hi Ama, the problem with your order messages is fixed. Sorry for the trouble." }]);
  assert.match(plain(done.text), /TOLD THEM IT IS FIXED/);
  assert.match(plain(done.text), /Sent to 1 of 1: Ama/);

  // 7. She is no longer open, and a second tap sends nothing more.
  await w.say("/followups", { thread: w.made.Passa });
  assert.match(plain(w.messages().at(-1).text), /None\. Everyone is looked after/);
  await w.tap(send.callback_data, { thread: w.made.Passa });
  assert.equal(w.sentToCustomers.length, 1);
  assert.match(w.toasts().at(-1), /Already sent/);
  const item = Object.values(w.mem.state.followups)[0];
  assert.equal(item.status, "told");
  assert.equal(w.mem.state.drafts[Object.keys(w.mem.state.drafts)[0]].text, "", "the words are not kept after they were sent");
  console.log("\n" + log.join("\n\n"));
  back();
});

test("3. approval: she can change the text first, or cancel, and an app with no notify route is told so, not pretended", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  passa.reportError("POST /api/orders/messages", new Error("failed"), { who: ama, affected: [kofi], tell: "with your order messages" });
  await settle(250);
  const id = w.buttons(w.messages()[0]).find((b) => /Fixed/.test(b.text)).callback_data.split(":")[1];
  await w.tap(`fx:${id}`);
  const first = w.messages().at(-1);
  assert.match(plain(first.text), /2 people can be messaged/);
  // Change the text: she is asked, replies, and sees the new version before anything is sent.
  await w.tap(w.buttons(first).find((b) => /Change the text/.test(b.text)).callback_data);
  const prompt = w.messages().at(-1);
  assert.match(prompt.text, /Reply to this message/);
  const sentMessage = w.mem.state.drafts[Object.keys(w.mem.state.drafts)[0]].prompt;
  assert.ok(sentMessage, "the prompt was noted");
  await w.say("Hi {name}, your order messages work again now. Thank you for waiting.", { replyTo: sentMessage });
  const second = w.messages().at(-1);
  assert.match(plain(second.text), /“Hi Ama, your order messages work again now\. Thank you for waiting\.”/);
  assert.equal(w.sentToCustomers.length, 0);
  // A reply to something else changes nothing.
  await w.say("hello", { replyTo: 5 });
  assert.equal(w.messages().at(-1), second);
  // Cancel: nothing is ever sent.
  await w.tap(w.buttons(second).find((b) => /Cancel/.test(b.text)).callback_data);
  await w.tap(w.buttons(second).find((b) => /Send to/.test(b.text)).callback_data);
  assert.equal(w.sentToCustomers.length, 0);
  back();

  // An app that has no notify route yet.
  const back2 = quiet();
  const n = world({ canNotify: false });
  n.app("Passa").reportError("POST /api/orders/messages", new Error("failed"), { who: ama });
  await settle(250);
  const nid = n.buttons(n.messages()[0]).find((b) => /Fixed/.test(b.text)).callback_data.split(":")[1];
  await n.tap(`fx:${nid}`);
  await n.tap(n.buttons(n.messages().at(-1)).find((b) => /Send to/.test(b.text)).callback_data);
  assert.match(plain(n.messages().at(-1).text), /Passa cannot send messages yet: add app\/api\/watchtower\/notify\/route\.ts/);
  assert.equal(Object.values(n.mem.state.followups)[0].status, "new", "she is not marked as told when nothing was sent");
  back2();
});

test("3. approval: one person the app could not reach is said so, the others are told, and the message waits to be tried again", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  const lost = { Name: "Yaw Lost", Phone: "+233000000000", Account: "yaw" };
  passa.reportError("POST /api/orders/messages", new Error("failed"), { who: ama, affected: [lost] });
  await settle(250);
  const id = w.buttons(w.messages()[0]).find((b) => /Fixed/.test(b.text)).callback_data.split(":")[1];
  await w.tap(`fx:${id}`);
  const proposal = w.messages().at(-1);
  await w.tap(w.buttons(proposal).find((b) => /Send to/.test(b.text)).callback_data);
  const result = plain(w.messages().at(-1).text);
  assert.match(result, /PART SENT/);
  assert.match(result, /Sent to 1 of 2: Ama/);
  assert.match(result, /Yaw \(number not reachable\)/);
  assert.equal(w.sentToCustomers.length, 1);
  const states = Object.values(w.mem.state.followups).map((i) => `${nameOf(i)}:${i.status}`).sort();
  assert.deepEqual(states, ["Ama Test:told", "Yaw Lost:new"]);
  back();
});
const nameOf = (i) => i.who.Name;

test("3. approval: people with no phone number are skipped and counted, not forgotten", async () => {
  const back = quiet();
  const w = world();
  w.app("Passa").reportError("POST /api/orders/messages", new Error("failed"), { who: ama, affected: [{ Name: "No Number", Account: "nn" }] });
  await settle(250);
  const id = w.buttons(w.messages()[0]).find((b) => /Fixed/.test(b.text)).callback_data.split(":")[1];
  await w.tap(`fx:${id}`);
  assert.match(plain(w.messages().at(-1).text), /1 person can be messaged; 1 person has no number and is skipped/);
  back();
});

// ---- mute -----------------------------------------------------------------------------------------------------------------------------

test("1. mute: Mute 1 hour silences that problem for an hour, still counts it, and only that problem", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  w.clock.t = at(7, 14);
  passa.reportError("POST /api/orders", new Error("Orders failed"), { who: ama });
  await settle(250);
  const id = w.buttons(w.messages()[0]).find((b) => /Mute/.test(b.text)).callback_data.split(":")[1];
  await w.tap(`mu:${id}`);
  assert.match(w.toasts().at(-1), /Muted for 1 hour/);
  const before = w.messages().length;
  w.clock.t = at(7, 14, 30);
  passa.reportError("POST /api/orders", new Error("Orders failed"), { who: kofi }); // the same problem, to somebody new
  passa.reportError("POST /api/cart", new Error("Cart failed"), { who: kofi }); // a different problem
  await settle(300);
  const sent = w.messages().slice(before).map((m) => m.text);
  assert.equal(sent.length, 1, "only the other problem");
  assert.match(sent[0], /Cart failed|Error in POST \/api\/cart/);
  // It was still counted, so the digest knows.
  assert.equal(Object.values(w.mem.state.days.Passa["2026-12-07"]).find((b) => b.t === "Error in POST /api/orders").n, 2);
  // An hour later it speaks again.
  w.clock.t = at(7, 15, 1);
  passa.reportError("POST /api/orders", new Error("Orders failed"), { who: esi });
  await settle(250);
  assert.match(w.messages().at(-1).text, /Esi Owusu/);
  back();
});

// ---- 4. remember people ----------------------------------------------------------------------------------------------------------------

test("4. memory: a person who has trouble again within 30 days is said so on the alert, so she gets extra care", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  const texts = [];
  for (const [day, what] of [[1, "Orders failed"], [6, "Photos failed"], [12, "Payments failed"]]) {
    w.clock.t = at(day, 12);
    passa.reportError(`POST /api/${what.split(" ")[0].toLowerCase()}`, new Error(what), { who: ama });
    await settle(250);
    texts.push(plain(w.messages().at(-1).text));
  }
  assert.ok(!/Repeat:/.test(texts[0]), "the first time says nothing");
  assert.match(texts[1], /Repeat: Second problem in 30 days, needs extra care/);
  assert.match(texts[2], /Repeat: Third problem in 30 days, needs extra care/);
  // The same problem all day is one problem, not many.
  w.clock.t = at(12, 15);
  passa.reportError("POST /api/payments", new Error("Payments failed"), { who: kofi });
  passa.reportError("POST /api/payments", new Error("Payments failed"), { who: kofi });
  await settle(250);
  assert.ok(!/Repeat:/.test(plain(w.messages().at(-1).text)), "somebody new");
  // After 30 days it is a fresh start.
  w.clock.t = at(12, 12) + 31 * 86_400_000;
  passa.reportError("POST /api/cart", new Error("Cart failed"), { who: ama });
  await settle(250);
  assert.ok(!/Repeat:/.test(plain(w.messages().at(-1).text)), "more than 30 days ago does not count");
  console.log("\n" + texts[2].split("\n").slice(0, 8).join("\n"));
  back();
});

// ---- 5. privacy ---------------------------------------------------------------------------------------------------------------------------

test("5. privacy: only Samuella's chat can use the bot, and anyone else gets no answer at all", async () => {
  const back = quiet();
  const w = world({ allowedUsers: [5] });
  w.app("Passa").reportError("POST /api/orders", new Error("boom"), { who: ama });
  await settle(250);
  const id = w.buttons(w.messages()[0]).find((b) => /Contacted/.test(b.text)).callback_data;
  const before = w.calls.length;
  await w.say("/followups", { chat: "999" });
  await w.tap(id, { chat: "999" });
  assert.deepEqual(w.calls.slice(before).filter((c) => c.method !== "answerCallbackQuery" || c.text), [], "a stranger's chat gets nothing");
  await w.say("/followups", { from: 77 });
  await w.tap(id, { from: 77 });
  assert.deepEqual(w.calls.slice(before).filter((c) => c.method !== "answerCallbackQuery" || c.text), [], "somebody else in the group, when allowedUsers is set, gets nothing");
  assert.equal(Object.values(w.mem.state.followups)[0].status, "new", "and nothing changed");
  await w.tap(id, { from: 5 });
  assert.equal(Object.values(w.mem.state.followups)[0].status, "contacted");
  // Without the secret Telegram would send, the address refuses.
  const res = await w.monitor.handle(new Request("https://monitor.test/api/watchtower/telegram", { method: "POST", body: "{}" }));
  assert.equal(res.status, 401);
  back();
});

test("5. privacy: follow-ups are deleted 90 days after they are closed, open ones stay, and nothing a customer typed is stored", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  passa.reportError("POST /api/orders", new Error("Order 8841 for ama@example.com: 'please call me about my secret'"), { who: ama, tell: "with your order" });
  passa.reportError("POST /api/cart", new Error("Cart failed"), { who: kofi });
  await settle(300);
  const a = w.buttons(w.messages()[0]).find((b) => /Handled/.test(b.text)).callback_data;
  await w.tap(a);
  const closedAt = w.clock.t;
  const stored = JSON.stringify(w.mem.state);
  assert.ok(!/secret|8841|ama@example/.test(stored), "the error's own words are not kept");
  assert.match(stored, /Error in POST \/api\/orders/);
  const names = () => Object.values(w.mem.state.followups).map((i) => i.who.Name).sort();
  w.clock.t = closedAt + 89 * 86_400_000;
  await w.monitor.tick();
  assert.deepEqual(names(), ["Ama Test", "Kofi Boateng"], "89 days: still there");
  w.clock.t = closedAt + 91 * 86_400_000;
  await w.monitor.tick();
  assert.deepEqual(names(), ["Kofi Boateng"], "91 days after it was closed it is gone; the open one stays");
  back();
});

test("5. privacy: the app's notify route refuses anyone without the shared key and sends only what it is given", async () => {
  const back = quiet();
  const w = world();
  const passa = w.app("Passa");
  const refused = await passa.__notify(new Request("https://passa.test/api/watchtower/notify", { method: "POST", body: JSON.stringify({ jobs: [{ id: "1", who: ama, text: "hi", channel: "sms" }] }) }));
  assert.equal(refused.status, 401);
  assert.equal(w.sentToCustomers.length, 0);
  back();
});
