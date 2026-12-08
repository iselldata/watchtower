import {
  clock,
  createWatchtower,
  esc,
  formatDuration,
  parseDuration,
  reach
} from "./chunk-A24G7QNJ.js";

// src/monitor.ts
import { createServer } from "http";
import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
var RANK = { urgent: 0, problem: 1, note: 2 };
var ICON = { urgent: "\u{1F6A8}", problem: "\u26A0\uFE0F", note: "\u{1F4DD}" };
var DAY = 864e5;
var safeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
var clean = (v, max = 80) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
function createMonitor(options = {}) {
  const now = options.now ?? (() => Date.now());
  const tz = options.timeZone ?? "UTC";
  const allApps = () => {
    const named = new Set((options.apps ?? []).map((a) => a.name));
    const skip = new Set(options.ignore ?? []);
    return [...options.apps ?? [], ...Object.entries(state.registered ?? {}).filter(([n]) => !named.has(n) && !skip.has(n)).map(([name, r]) => ({ name, url: r.url }))];
  };
  const failures = options.failures ?? 2;
  const checkEveryMs = options.checkEveryMs ?? 5 * 6e4;
  const key = () => options.key ?? process.env.WATCHTOWER_MONITOR_KEY ?? "";
  const call = options.fetch ?? ((...args) => fetch(...args));
  const token = () => options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  const chat = () => options.chatId ?? process.env.TELEGRAM_CHAT_ID;
  const watch = createWatchtower({
    app: "Watchtower",
    ...options,
    // The monitor writes what it says itself (down, jobs, providers) straight into its own state, and finds each app's topic itself.
    recorder: (e) => ingest(e),
    topicFor: (name) => topicFor(name),
    topicGone: (name, id) => {
      if (state.topics?.[name] === id) delete state.topics[name];
      void options.store?.shared?.set(`topic:${name}`, void 0);
    }
  });
  const empty = () => ({ apps: {}, jobs: {}, providers: {}, registered: {}, queue: [], days: {}, followups: {}, seenp: {}, mutes: {}, drafts: {}, alerts: {}, topics: {} });
  let state = empty();
  const seed = () => {
    for (const [name, job] of Object.entries(options.jobs ?? {})) {
      state.jobs[name] ??= { last: now(), every: parseDuration(job.every, 36e5), grace: parseDuration(job.grace, 6e5), app: job.app };
    }
  };
  function adopt(raw) {
    state = { ...empty(), ...raw && typeof raw === "object" ? raw : {} };
    watch.providerStates.clear();
    for (const [k, v] of Object.entries(state.providers ?? {})) watch.providerStates.set(k, v);
    watch.queue.length = 0;
    watch.queue.push(...Array.isArray(state.queue) ? state.queue : []);
    seed();
  }
  if (options.statePath && existsSync(options.statePath)) {
    try {
      adopt(JSON.parse(readFileSync(options.statePath, "utf8")));
    } catch {
      console.warn("[monitor] could not read the state file, starting fresh");
      seed();
    }
  } else seed();
  async function load() {
    if (!options.store) return;
    try {
      const raw = await options.store.load();
      if (raw) adopt(raw);
      else {
        state = empty();
        seed();
      }
    } catch {
      console.warn("[monitor] could not read the stored state");
    }
  }
  async function save() {
    try {
      state.providers = Object.fromEntries(watch.providerStates);
      state.queue = [...watch.queue];
      if (options.store) await options.store.save(state);
      else if (options.statePath) {
        writeFileSync(`${options.statePath}.tmp`, JSON.stringify(state));
        renameSync(`${options.statePath}.tmp`, options.statePath);
      }
    } catch {
      console.warn("[monitor] could not write the state");
    }
  }
  const dayOf = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const weekdayOf = (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short" }).format(ms);
  const nice = (day) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(Date.parse(`${day}T12:00:00Z`));
  const hash = (text) => {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0).toString(36);
  };
  const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  const pickOf = (who, label) => Object.entries(who).find(([k]) => k.toLowerCase() === label)?.[1];
  const nameOf = (who) => pickOf(who, "name") ?? Object.values(who).find((v) => !!v) ?? "someone";
  const firstName = (who) => (pickOf(who, "name") ?? "").trim().split(/\s+/)[0] || "there";
  const isOpen = (i) => i.status === "new" || i.status === "contacted";
  const ICONS = { new: "\u{1F195}", contacted: "\u{1F4DE}", helped: "\u2705", told: "\u{1F4E8}" };
  const WORDS = { new: "new", contacted: "contacted", helped: "helped", told: "told it is fixed" };
  const findItem = (app, pid, pk) => Object.values(state.followups).find((i) => i.app === app && i.pid === pid && i.pk === pk);
  const cleanWho = (raw) => Object.fromEntries(Object.entries(raw && typeof raw === "object" ? raw : {}).slice(0, 12).map(([k, v]) => [clean(k, 40), clean(v, 200)]));
  function remember(app, pid, day, pk) {
    const list = (state.seenp[app] ??= {})[pid] ??= [];
    const entry = `${day}:${pk}`;
    if (!list.includes(entry)) list.push(entry);
    if (list.length > 60) list.shift();
  }
  const recent = (app, pid) => {
    const since = dayOf(now() - 30 * DAY);
    return (state.seenp[app]?.[pid] ?? []).filter((e) => e.slice(0, 10) >= since).length;
  };
  function ingest(raw) {
    try {
      const e = raw;
      const app = clean(e.app);
      if (!app || !e || typeof e !== "object") return;
      const at = Number.isFinite(Number(e.at)) ? Number(e.at) : now();
      if (e.type === "event") {
        const ev = e;
        if (!["urgent", "problem", "note"].includes(ev.severity)) return;
        const day = dayOf(at);
        const byApp = (state.days[app] ??= {})[day] ??= {};
        const pk = hash(clean(ev.key, 300));
        const key2 = pk;
        const bucket = byApp[key2] ??= Object.keys(byApp).length >= 100 ? byApp["(other)"] ??= { t: "Other problems", s: ev.severity, n: 0, h: 0, ids: [] } : { t: clean(ev.title, 160), s: ev.severity, n: 0, h: 0, ids: [] };
        bucket.n += 1;
        if (ev.held) bucket.h += 1;
        if (RANK[ev.severity] < RANK[bucket.s]) bucket.s = ev.severity;
        for (const p of Array.isArray(ev.people) ? ev.people.slice(0, 20) : []) {
          const id = clean(p?.id, 90);
          if (!id) continue;
          if (!bucket.ids.includes(id) && bucket.ids.length < 100) bucket.ids.push(id);
          remember(app, id, day, pk);
          if (ev.severity === "note") continue;
          const who = cleanWho(p.who);
          const found = findItem(app, id, pk);
          if (found) {
            found.who = who;
            found.last = Math.max(found.last, at);
            found.count += 1;
            if (found.closedAt && at > found.closedAt) {
              found.status = "new";
              found.closedAt = void 0;
              found.fixed = false;
            }
          } else if (Object.keys(state.followups).length < 1e3) {
            const id2 = newId();
            state.followups[id2] = { id: id2, app, pid: id, pk, who, title: bucket.t, tell: clean(ev.tell, 80) || void 0, first: at, last: at, count: 1, status: "new" };
          }
        }
      } else if (e.type === "alert") {
        const a = e;
        const id = clean(a.id, 16);
        if (!id || !Array.isArray(a.ids)) return;
        const pk = hash(clean(a.key, 300));
        const ids = a.ids.slice(0, 200).map((x) => clean(x, 90));
        state.alerts[id] = { app, pk, ids, people: (Array.isArray(a.people) ? a.people : []).slice(0, 20).map(cleanWho), at };
        for (const pid of ids) remember(app, pid, dayOf(at), pk);
      } else if (e.type === "done") {
        const d = e;
        for (const pid of Array.isArray(d.ids) ? d.ids : []) for (const i of Object.values(state.followups)) if (i.app === app && i.pid === clean(pid, 90) && isOpen(i)) close(i, "helped", at);
      }
    } catch {
    }
  }
  function close(i, status, at = now()) {
    i.status = status;
    i.closedAt = at;
  }
  const answerAlert = (raw) => {
    const a = state.alerts[clean(raw?.id, 16)];
    if (!a) return { muted: false, repeats: {} };
    return { muted: (state.mutes[a.app]?.[a.pk] ?? 0) > now(), repeats: Object.fromEntries(a.ids.map((id) => [id, recent(a.app, id)])) };
  };
  function prune() {
    const t = now();
    const keep = new Set(Array.from({ length: 16 }, (_, i) => dayOf(t - i * DAY)));
    for (const [app, days] of Object.entries(state.days)) {
      for (const d of Object.keys(days)) if (!keep.has(d)) delete days[d];
      if (!Object.keys(days).length) delete state.days[app];
    }
    for (const [id, i] of Object.entries(state.followups)) if (i.closedAt && t - i.closedAt > 90 * DAY) delete state.followups[id];
    const since = dayOf(t - 35 * DAY);
    for (const [app, byPerson] of Object.entries(state.seenp)) {
      for (const [pid, list] of Object.entries(byPerson)) {
        const left = list.filter((e) => e.slice(0, 10) >= since);
        if (left.length) byPerson[pid] = left;
        else delete byPerson[pid];
      }
      if (!Object.keys(byPerson).length) delete state.seenp[app];
    }
    for (const [app, byKey] of Object.entries(state.mutes)) {
      for (const [pk, until] of Object.entries(byKey)) if (until < t) delete byKey[pk];
      if (!Object.keys(byKey).length) delete state.mutes[app];
    }
    for (const [id, d] of Object.entries(state.drafts)) if (t - d.at > 7 * DAY) delete state.drafts[id];
    for (const [id, a] of Object.entries(state.alerts)) if (t - a.at > 14 * DAY) delete state.alerts[id];
    const rest = Object.entries(state.alerts).sort((x, y) => x[1].at - y[1].at);
    for (const [id] of rest.slice(0, Math.max(0, rest.length - 500))) delete state.alerts[id];
  }
  async function drainInbox() {
    if (!options.store?.inbox) return;
    try {
      for (const item of await options.store.inbox.take()) ingest(item);
    } catch {
      console.warn("[monitor] could not read the inbox");
    }
  }
  const tg = async (method, body) => {
    try {
      const res = await call(`https://api.telegram.org/bot${token()}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(5e3) });
      return await res.json().catch(() => void 0);
    } catch {
      return void 0;
    }
  };
  const announced = /* @__PURE__ */ new Set();
  const making = /* @__PURE__ */ new Map();
  const topicKey = (name) => `topic:${name}`;
  function topicFor(name) {
    if (!name || name === "Watchtower" || !token() || !chat()) return Promise.resolve(void 0);
    const have = state.topics?.[name];
    if (have) return Promise.resolve(have);
    if (state.topicsOff && now() < state.topicsOff) return Promise.resolve(void 0);
    let work = making.get(name);
    if (!work) {
      work = makeTopic(name).finally(() => making.delete(name));
      making.set(name, work);
    }
    return work;
  }
  async function makeTopic(name) {
    const shared = options.store?.shared;
    if (shared) {
      const stored = Number(await shared.get(topicKey(name)));
      if (Number.isInteger(stored) && stored > 1) return (state.topics ??= {})[name] = stored;
      if (!await shared.claim(`${topicKey(name)}:making`, 3e4)) {
        for (let i = 0; i < 20; i++) {
          await new Promise((done) => setTimeout(done, 300));
          const got = Number(await shared.get(topicKey(name)));
          if (Number.isInteger(got) && got > 1) return (state.topics ??= {})[name] = got;
        }
        return void 0;
      }
    }
    const made = await tg("createForumTopic", { chat_id: chat(), name: name.slice(0, 128) });
    const id = Number(made?.result?.message_thread_id);
    if (made?.ok && Number.isInteger(id)) {
      (state.topics ??= {})[name] = id;
      state.topicsOff = void 0;
      await shared?.set(topicKey(name), String(id));
      return id;
    }
    state.topicsOff = now() + 36e5;
    console.warn(`[monitor] could not make a topic for ${name}: is the chat a group with topics, and may the bot manage them?`);
    return void 0;
  }
  const allowedUsers = () => (options.allowedUsers ?? (process.env.WATCHTOWER_ALLOWED_USERS ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
  const mine = (chatId, userId) => !!chat() && String(chatId) === String(chat()) && (!allowedUsers().length || allowedUsers().includes(String(userId)));
  const ago = (ms) => formatDuration(now() - ms);
  const linkOf = (label, value) => value ? reach(label, value) ?? esc(value) : void 0;
  function itemLines(i, n) {
    const phone = pickOf(i.who, "phone");
    const wa = pickOf(i.who, "whatsapp") ?? phone;
    const repeat = recent(i.app, i.pid);
    return [
      `${n ? `${n}. ` : ""}${ICONS[i.status]} ${esc(nameOf(i.who))}${phone ? ` \xB7 ${linkOf("phone", phone)}` : ""}${wa && wa !== phone ? ` \xB7 ${linkOf("whatsapp", wa)}` : ""}`,
      `${esc(i.title)} \xB7 ${ago(i.last)} ago${repeat >= 2 ? ` \xB7 problem number ${repeat} in 30 days` : ""}`
    ].join("\n");
  }
  const openItems = (app) => Object.values(state.followups).filter((i) => isOpen(i) && (!app || i.app === app)).sort((a, b) => b.last - a.last);
  function listFor(app) {
    const items = openItems(app);
    if (!items.length) return { text: `<b>${esc(app)}</b> \xB7 \u{1F4CB} OPEN FOLLOW-UPS
None. Everyone is looked after.` };
    const shown = items.slice(0, 8);
    return {
      text: [`<b>${esc(app)}</b> \xB7 \u{1F4CB} OPEN FOLLOW-UPS (${items.length})`, ...shown.map((i, n) => itemLines(i, n + 1)), items.length > shown.length ? `and ${items.length - shown.length} more` : "", "Tap a number to move it on."].filter(Boolean).join("\n\n").replace("\n\n\n", "\n\n"),
      markup: { inline_keyboard: shown.map((i, n) => [{ text: `\u{1F4F1} ${n + 1} Contacted`, callback_data: `fc:${i.id}` }, { text: `\u2705 ${n + 1} Handled`, callback_data: `fh:${i.id}` }]) }
    };
  }
  function proposal(d) {
    const items = d.items.map((id) => state.followups[id]).filter((i) => !!i && i.status !== "told");
    const sample = items[0];
    return {
      text: [
        `<b>${esc(d.app)}</b> \xB7 \u{1F6E0} FIXED, tell them?`,
        `Marked fixed: ${esc(d.title)}`,
        `${peopleWord(items.length)} can be messaged${d.skipped ? `; ${peopleWord(d.skipped)} ${d.skipped === 1 ? "has" : "have"} no number and ${d.skipped === 1 ? "is" : "are"} skipped` : ""}.`,
        "The message each one gets (nothing is sent until you tap Send):",
        sample ? `\u201C${esc(d.text.replace(/\{name\}/g, firstName(sample.who)))}\u201D` : esc(d.text),
        `It goes from ${esc(d.app)}, by WhatsApp where they have it, else SMS.`
      ].join("\n"),
      markup: { inline_keyboard: [[{ text: `\u2705 Send to ${peopleWord(items.length)}`, callback_data: `sd:${d.id}` }], [{ text: "\u270F\uFE0F Change the text", callback_data: `ed:${d.id}` }], [{ text: "Cancel", callback_data: `cx:${d.id}` }]] }
    };
  }
  async function tapped(update) {
    const u = update;
    if (u?.message) return said(u.message);
    const cb = u?.callback_query;
    if (!cb?.id) return;
    const toast = (text) => tg("answerCallbackQuery", { callback_query_id: cb.id, ...text ? { text } : {} });
    if (!mine(cb.message?.chat?.id, cb.from?.id)) {
      await toast();
      return;
    }
    const thread = cb.message?.message_thread_id;
    const reply = (text, markup) => tg("sendMessage", { chat_id: chat(), ...thread ? { message_thread_id: thread } : {}, text, parse_mode: "HTML", disable_web_page_preview: true, ...markup ? { reply_markup: markup } : {} });
    const data = String(cb.data ?? "");
    await load();
    await drainInbox();
    let m;
    if ((m = data.match(/^(ca|wa|op|mu|fx):([a-z0-9]{4,16})$/)) || (m = data.match(/^(st):([ch]):([a-z0-9]{4,16})$/))) {
      const kind = m[1];
      const a = state.alerts[kind === "st" ? m[3] : m[2]];
      if (!a) return void await toast("That alert is too old for its buttons.");
      if (kind === "ca" || kind === "wa" || kind === "op") {
        const label = kind === "ca" ? "phone" : kind === "wa" ? "whatsapp" : "open";
        const lines = a.people.flatMap((w) => {
          const v = kind === "ca" ? pickOf(w, "phone") ?? pickOf(w, "whatsapp") : kind === "wa" ? pickOf(w, "whatsapp") ?? pickOf(w, "phone") : pickOf(w, "open");
          return v ? [`${esc(nameOf(w))}: ${linkOf(label, v)}`] : [];
        });
        await toast(lines.length ? void 0 : "Nothing to show for these people.");
        if (lines.length) await reply([`${kind === "ca" ? "\u{1F4DE} Call" : kind === "wa" ? "\u{1F4AC} WhatsApp" : "\u{1F517} Open in admin"} (tap):`, ...lines].join("\n"));
        return;
      }
      if (kind === "mu") {
        (state.mutes[a.app] ??= {})[a.pk] = now() + 36e5;
        await save();
        await toast("Muted for 1 hour. Everything is still counted for the digest.");
        return;
      }
      if (kind === "st") {
        const to = m[2] === "c" ? "contacted" : "helped";
        let n = 0;
        for (const pid of a.ids) {
          const i = findItem(a.app, pid, a.pk);
          if (!i || !isOpen(i) || to === "contacted" && i.status !== "new") continue;
          if (to === "helped") close(i, "helped");
          else i.status = "contacted";
          n += 1;
        }
        await save();
        await toast(n ? `Marked ${WORDS[to]}: ${peopleWord(n)}.` : "Nothing to change.");
        return;
      }
      const items = Object.values(state.followups).filter((i) => i.app === a.app && i.pk === a.pk && i.status !== "told");
      for (const i of items) i.fixed = true;
      const withNumber = items.filter((i) => /\d{5,}/.test(pickOf(i.who, "whatsapp") ?? pickOf(i.who, "phone") ?? ""));
      const first = items[0];
      if (!first) {
        await toast("No follow-ups for this problem.");
        return;
      }
      if (!withNumber.length) {
        await save();
        await toast("Marked fixed.");
        await reply(`<b>${esc(a.app)}</b> \xB7 \u{1F6E0} FIXED
Marked fixed: ${esc(first.title)}
${peopleWord(items.length)} affected, but nobody has a phone number, so there is nobody to message.`);
        return;
      }
      const d = { id: newId(), app: a.app, title: first.title, items: withNumber.map((i) => i.id), skipped: items.length - withNumber.length, text: `Hi {name}, the problem ${first.tell ?? "you ran into"} is fixed. Sorry for the trouble.`, state: "draft", at: now() };
      state.drafts[d.id] = d;
      await save();
      await toast("Marked fixed. Read the message below, then send it.");
      const p = proposal(d);
      await reply(p.text, p.markup);
      return;
    }
    if (m = data.match(/^(sd|ed|cx):([a-z0-9]{4,16})$/)) {
      const d = state.drafts[m[2]];
      if (!d || d.state !== "draft") return void await toast(d?.state === "sent" ? "Already sent." : "That one is closed.");
      if (m[1] === "cx") {
        d.state = "cancelled";
        d.text = "";
        await save();
        await toast("Cancelled. Nothing was sent.");
        if (cb.message?.message_id) await tg("editMessageReplyMarkup", { chat_id: chat(), message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } });
        return;
      }
      if (m[1] === "ed") {
        const asked = await reply("Reply to this message with the new text. Use {name} where their first name goes. Nothing is sent until you tap Send on the new version.");
        d.prompt = Number(asked?.result?.message_id) || void 0;
        await save();
        await toast("Reply to the message that just came.");
        return;
      }
      await toast("Sending\u2026");
      await send(d, thread, cb.message?.message_id);
      return;
    }
    if (m = data.match(/^f([ch]):([a-z0-9]{4,16})$/)) {
      const i = state.followups[m[2]];
      if (!i) return void await toast("That one is gone.");
      if (m[1] === "h") close(i, "helped");
      else if (i.status === "new") i.status = "contacted";
      await save();
      await toast(`${nameOf(i.who)}: ${WORDS[i.status]}.`);
      const view = listFor(i.app);
      if (cb.message?.message_id) await tg("editMessageText", { chat_id: chat(), message_id: cb.message.message_id, text: view.text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: view.markup ?? { inline_keyboard: [] } });
      return;
    }
    await toast();
  }
  async function said(message) {
    if (!mine(message.chat?.id, message.from?.id)) return;
    const text = String(message.text ?? "").trim();
    const thread = message.message_thread_id;
    const reply = (html, markup, to2 = thread) => tg("sendMessage", { chat_id: chat(), ...to2 ? { message_thread_id: to2 } : {}, text: html, parse_mode: "HTML", disable_web_page_preview: true, ...markup ? { reply_markup: markup } : {} });
    await load();
    await drainInbox();
    if (/^\/followups(@\w+)?(\s|$)/i.test(text)) {
      const here = thread ? Object.entries(state.topics).find(([, id]) => id === thread)?.[0] : void 0;
      const apps = here ? [here] : [...new Set(openItems().map((i) => i.app))].sort();
      if (!apps.length) await reply("\u{1F4CB} No open follow-ups. Everyone is looked after.");
      for (const app of apps) {
        const view = listFor(app);
        await reply(view.text, view.markup);
      }
      return;
    }
    const to = Number(message.reply_to_message?.message_id);
    const d = Number.isInteger(to) ? Object.values(state.drafts).find((x) => x.prompt === to && x.state === "draft") : void 0;
    if (d) {
      if (text.length < 5 || text.length > 300) {
        await reply("The text should be between 5 and 300 characters. Reply to the message again with a new one.");
        return;
      }
      d.text = text;
      d.prompt = void 0;
      await save();
      const p = proposal(d);
      await reply(p.text, p.markup);
    }
  }
  async function send(d, thread, messageId) {
    const say = (html) => tg("sendMessage", { chat_id: chat(), ...thread ? { message_thread_id: thread } : {}, text: html, parse_mode: "HTML", disable_web_page_preview: true });
    d.state = "sending";
    const reg = state.registered[d.app];
    let url = reg?.notify;
    try {
      url ??= reg?.url ? `${new URL(reg.url).origin}/api/watchtower/notify` : void 0;
    } catch {
      url = void 0;
    }
    const jobs = d.items.flatMap((id) => {
      const i = state.followups[id];
      if (!i || i.status === "told") return [];
      return [{ id, who: i.who, channel: pickOf(i.who, "whatsapp") ? "whatsapp" : "sms", text: d.text.replace(/\{name\}/g, firstName(i.who)) }];
    });
    if (!url || !jobs.length) {
      d.state = "draft";
      await save();
      await say(`<b>${esc(d.app)}</b> \xB7 \u2757 NOT SENT
${url ? "Everyone on the list has already been told." : `${esc(d.app)} has not registered with the monitor, so there is nowhere to send this from.`}`);
      return;
    }
    let results = [];
    let why = "";
    try {
      const res = await call(url, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": key() }, body: JSON.stringify({ jobs }), signal: AbortSignal.timeout(25e3) });
      if (res.status === 404) why = `${d.app} cannot send messages yet: add app/api/watchtower/notify/route.ts (see the README, "Tell everyone it is fixed")`;
      else if (!res.ok) why = `${d.app} answered ${res.status}`;
      else results = (await res.json()).results ?? [];
    } catch (e) {
      why = `could not reach ${d.app} (${clean(e?.name, 40)})`;
    }
    const sent = results.filter((r) => r.ok);
    for (const r of sent) {
      const i = state.followups[r.id];
      if (i) close(i, "told");
    }
    const failed = jobs.filter((j) => !sent.some((r) => r.id === j.id));
    d.items = failed.map((j) => j.id);
    d.state = failed.length ? "draft" : "sent";
    if (!failed.length) d.text = "";
    await save();
    if (messageId && !failed.length) await tg("editMessageReplyMarkup", { chat_id: chat(), message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await say([
      `<b>${esc(d.app)}</b> \xB7 ${failed.length ? "\u2757 PART SENT" : "\u{1F4E8} TOLD THEM IT IS FIXED"}`,
      `Sent to ${sent.length} of ${jobs.length}: ${esc(sent.map((r) => firstName(state.followups[r.id]?.who ?? {})).join(", ") || "nobody")}.`,
      ...failed.length ? [why ? esc(why) : `Could not send to: ${esc(failed.map((j) => `${firstName(j.who)} (${results.find((r) => r.id === j.id)?.why ?? "no answer"})`).join(", "))}.`, "The same message is still waiting: tap Send on it to try again."] : []
    ].join("\n"));
  }
  function summed(app, days) {
    const merged = /* @__PURE__ */ new Map();
    for (const d of days) {
      for (const [k, b] of Object.entries(state.days[app]?.[d] ?? {})) {
        const m = merged.get(k) ?? { ...b, n: 0, h: 0, ids: [], people: /* @__PURE__ */ new Set() };
        m.n += b.n;
        m.h += b.h;
        if (RANK[b.s] < RANK[m.s]) m.s = b.s;
        for (const id of b.ids) m.people.add(id);
        merged.set(k, m);
      }
    }
    const kinds = [...merged.values()].sort((a, b) => RANK[a.s] - RANK[b.s] || b.n - a.n);
    const hit = new Set(kinds.flatMap((k) => [...k.people]));
    return { kinds, hit, total: kinds.reduce((n, k) => n + k.n, 0), held: kinds.reduce((n, k) => n + k.h, 0) };
  }
  const times = (n) => n === 1 ? "once" : `${n} times`;
  const peopleWord = (n) => `${n} ${n === 1 ? "person" : "people"}`;
  const open = (app) => openItems(app);
  async function morning(t) {
    const today = dayOf(t);
    const yesterday = dayOf(t - DAY);
    const quiet = [];
    for (const app of [.../* @__PURE__ */ new Set([...Object.keys(state.days), ...Object.values(state.followups).map((i) => i.app)])].sort()) {
      const sum = summed(app, [yesterday, today]);
      const waiting = open(app);
      if (!sum.total && !waiting.length) continue;
      const list = sum.kinds.slice(0, 8).map((k) => `${ICON[k.s]} ${esc(k.t)}: ${times(k.n)}${k.people.size ? `, ${peopleWord(k.people.size)}` : ""}${k.h ? ` (${k.h} at night)` : ""}`);
      const rows = [
        `<b>${esc(app)}</b> \xB7 \u{1F305} MORNING DIGEST`,
        `What broke yesterday (${nice(yesterday)}) and overnight`,
        ...sum.total ? ["What broke:", ...list, sum.kinds.length > 8 ? `and ${sum.kinds.length - 8} more kinds` : "", `Alerts that waited for this digest: ${sum.held}`, `People hit: ${sum.hit.size}`] : ["Nothing broke."],
        waiting.length ? `Follow-ups still open (${waiting.length}):` : "Follow-ups still open: none",
        ...waiting.slice(0, 8).map((i) => `${itemLines(i)}
`),
        waiting.length > 8 ? `and ${waiting.length - 8} more` : "",
        waiting.length ? "Move them on with the buttons under their alerts, or type /followups here." : "",
        Object.keys(state.followups).length >= 1e3 ? "\u2757 The follow-up list is full (1000). New people are not added until some are closed." : ""
      ];
      await watch.say(rows.join("\n"), { project: app });
    }
    for (const app of allApps().map((a) => a.name)) if (!summed(app, [yesterday, today]).total && !open(app).length) quiet.push(app);
    return quiet;
  }
  async function weekly(t) {
    const days = Array.from({ length: 7 }, (_, i) => dayOf(t - (i + 1) * DAY));
    const overview = [];
    for (const app of Object.keys(state.days).sort()) {
      const sum = summed(app, days);
      if (!sum.total) continue;
      const mineItems = Object.values(state.followups).filter((i) => i.app === app);
      const hit = [...sum.hit];
      const still = hit.filter((id) => mineItems.some((i) => i.pid === id && isOpen(i))).length;
      const followed = hit.filter((id) => mineItems.some((i) => i.pid === id) && !mineItems.some((i) => i.pid === id && isOpen(i))).length;
      const rows = [
        `<b>${esc(app)}</b> \xB7 \u{1F4C5} WEEKLY SUMMARY`,
        `The week to ${nice(days[0] ?? "")}`,
        "Top problems:",
        ...sum.kinds.slice(0, 5).map((k, i) => `${i + 1}. ${ICON[k.s]} ${esc(k.t)}: ${times(k.n)}${k.people.size ? `, ${peopleWord(k.people.size)}` : ""}`),
        `People affected: ${sum.hit.size}`,
        `Followed up: ${followed}`,
        `Still open: ${still}`
      ];
      overview.push(`${esc(app)}: ${sum.total} alert${sum.total === 1 ? "" : "s"}, ${peopleWord(sum.hit.size)}, ${followed} followed up, ${still} open`);
      await watch.say(rows.join("\n"), { project: app });
    }
    await watch.say([`<b>Watchtower</b> \xB7 \u{1F4C5} WEEKLY SUMMARY`, `The week to ${nice(days[0] ?? "")}`, ...overview.length ? overview : ["No app had a problem this week."]].join("\n"));
  }
  async function checkApp(target) {
    const t = now();
    let ok = false;
    let why = "";
    let status = 0;
    try {
      const res = await call(target.url, { signal: AbortSignal.timeout(1e4), headers: { "user-agent": "watchtower-monitor" }, cache: "no-store" });
      status = res.status;
      const text = await res.text().catch(() => "");
      let failed = "";
      try {
        const body = JSON.parse(text);
        if (body?.ok === false) failed = Object.entries(body.checks ?? {}).filter(([, v]) => v !== "ok").map(([k, v]) => `${k}: ${v}`).join(", ") || "reported not ok";
      } catch {
      }
      ok = res.ok && !failed;
      why = ok ? "" : [res.ok ? "" : `HTTP ${res.status}`, failed].filter(Boolean).join(", ");
    } catch (e) {
      why = e?.name === "TimeoutError" ? "no answer in 10 seconds" : `could not connect (${clean(e?.message, 80)})`;
    }
    const st = state.apps[target.name] ??= { fails: 0 };
    if (!ok && status === 404 && !st.lastOk && !st.down) {
      if (!st.missing) {
        st.missing = t;
        await watch.announce({
          project: target.name,
          severity: "problem",
          status: "\u{1F7E1} NO HEALTH ROUTE, add it so it can be watched",
          label: "APP NOT WATCHED YET",
          means: `${target.name} is registered, but ${target.url} answers "not found", so it cannot be checked.`,
          todo: "Add app/api/health/route.ts: export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });",
          everyone: `Everyone using ${target.name}`,
          place: { page: target.url, feature: "Health check, every 5 minutes" },
          how: [["Doing", `Opening ${target.url}`], ["Saw", "HTTP 404"], ["Cause", "The app has no health route yet"], ["How many", "not counted as down"]]
        });
      }
      return;
    }
    if (ok) {
      if (st.down) {
        await watch.announce({
          project: target.name,
          severity: "note",
          status: "\u{1F7E2} BACK, it works again",
          label: "APP BACK",
          means: `${target.name} answers its health check again.`,
          todo: "Nothing to fix. People who were stuck while it was down may need a message from you.",
          everyone: `Everyone using ${target.name}`,
          place: { page: target.url, feature: "Health check, every 5 minutes" },
          how: [["Doing", `Opening ${target.url}`], ["Saw", "A normal answer"], ["Cause", `It was down for about ${formatDuration(t - (st.firstFail ?? st.down))}`], ["Down since", clock(st.firstFail ?? st.down, tz, t)], ["Back at", clock(t, tz, t)]]
        });
      }
      state.apps[target.name] = { fails: 0, lastOk: t };
      return;
    }
    st.fails += 1;
    st.firstFail ??= t;
    st.why = why;
    if (st.fails >= failures && !st.down) {
      st.down = t;
      await watch.announce({
        project: target.name,
        severity: "urgent",
        status: "\u{1F534} DOWN, customers cannot use it",
        label: "APP DOWN",
        means: `${target.name} did not answer its health check ${st.fails} times in a row, so customers probably cannot use it.`,
        todo: "Open the app and the host's dashboard now. If the health check names the database, look at the database first.",
        everyone: `Everyone using ${target.name}`,
        place: { page: target.url, feature: "Health check, every 5 minutes" },
        how: [["Doing", `Opening ${target.url} every ${formatDuration(checkEveryMs)}`], ["Saw", why], ["Cause", why], ["Down since", clock(st.firstFail, tz, t)], ["How many", `${st.fails} failed checks in a row`]]
      });
    }
  }
  async function forgetGone() {
    const t = now();
    for (const [name, reg] of Object.entries(state.registered)) {
      const st = state.apps[name];
      if (!st?.down || t - st.down < 14 * 864e5) continue;
      delete state.registered[name];
      delete state.apps[name];
      await watch.announce({
        project: name,
        severity: "note",
        status: "\u{1F535} STOPPED WATCHING",
        label: "APP FORGOTTEN",
        means: `${name} has been down for 14 days, so Watchtower has stopped checking it.`,
        todo: "If the app was deleted, nothing to do. If it is still meant to run, bring it back; it is watched again when it next starts.",
        everyone: `Everyone using ${name}`,
        place: { page: reg.url, feature: "Health check, every 5 minutes" },
        how: [["Doing", `Opening ${reg.url}`], ["Saw", "No good answer for 14 days"], ["Cause", st.why ?? "not known"], ["Down since", clock(st.down, tz, t)]]
      });
    }
  }
  async function checkJob(name, job) {
    const t = now();
    if (job.late || t <= job.last + job.every + job.grace) return;
    job.late = t;
    const project = job.app ?? "Watchtower";
    await watch.announce({
      project,
      severity: "problem",
      status: "\u{1F534} NOT RUNNING, check it now",
      label: `JOB MISSED: ${name}`,
      means: `${name} has not run since ${clock(job.last, tz, t)}. It should run every ${formatDuration(job.every)}.`,
      todo: "Open the scheduler for it and look at its last run. Anything that depends on it, such as reminders, is not going out.",
      everyone: `Everyone who depends on ${name}`,
      place: { app: project, feature: name },
      how: [["Doing", `Waiting for ${name} to check in`], ["Saw", "Nothing: it did not report in on time"], ["Cause", `Expected by ${clock(job.last + job.every + job.grace, tz, t)} (every ${formatDuration(job.every)} plus ${formatDuration(job.grace)} grace)`], ["Last run", clock(job.last, tz, t)], ["How many", "missed once so far"]]
    });
  }
  async function checkedIn(name, every, grace, app) {
    const t = now();
    const before = state.jobs[name];
    if (!before && Object.keys(state.jobs).length >= 200) return;
    const job = { last: t, every: parseDuration(every, before?.every ?? 864e5), grace: parseDuration(grace, before?.grace ?? 6e5), app: clean(app) || before?.app };
    state.jobs[name] = job;
    if (before?.late) {
      await watch.announce({
        project: job.app ?? "Watchtower",
        severity: "note",
        status: "\u{1F7E2} RUNNING AGAIN",
        label: `JOB BACK: ${name}`,
        means: `${name} ran again at ${clock(t, tz, t)}, after missing since ${clock(before.last, tz, t)}.`,
        todo: "Nothing to fix. Whatever it was meant to send in that time was late or missed.",
        everyone: `Everyone who depends on ${name}`,
        place: { app: job.app, feature: name },
        how: [["Doing", `Waiting for ${name} to check in`], ["Saw", "It checked in"], ["Cause", `It was silent for ${formatDuration(t - before.last)}`], ["Last run before", clock(before.last, tz, t)]]
      });
    }
  }
  async function digest(force = false) {
    const t = now();
    const part = (o, loc = "en-GB") => new Intl.DateTimeFormat(loc, { timeZone: tz, ...o }).format(t);
    const day = part({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA");
    if (!force && (state.digestDay === day || Number(part({ hour: "2-digit", hour12: false })) % 24 < (options.digestHour ?? 8))) return;
    const firstRun = !state.digestDay;
    state.digestDay = day;
    const quietApps = await morning(t);
    if (!force && !firstRun && weekdayOf(t) === "Mon" && state.weekDay !== day) {
      state.weekDay = day;
      await weekly(t);
    }
    const apps = allApps();
    const names = apps.map((a) => a.name);
    const down = names.filter((n) => state.apps[n]?.down);
    const late = Object.entries(state.jobs).filter(([, j]) => j.late).map(([n]) => n);
    const bad = [...watch.providerStates].filter(([, v]) => v !== "ok");
    await watch.sendDigest([
      names.length ? down.length ? `\u2757 Apps down: ${down.join(", ")}` : `Apps checked: ${names.length}, all up (${names.join(", ")})` : "Apps checked: none set up",
      Object.keys(state.jobs).length ? late.length ? `\u2757 Jobs not running: ${late.join(", ")}` : `Jobs: ${Object.keys(state.jobs).length}, all on time` : "Jobs: none expected",
      quietApps.length ? `Quiet yesterday: ${quietApps.join(", ")}` : "",
      watch.providerStates.size ? bad.length ? `\u2757 Providers needing attention: ${bad.map(([k, v]) => `${k.split("|").slice(1).join(" ")} (${v})`).join(", ")}` : `Providers: ${watch.providerStates.size} checks, all ok` : "Providers: none reported"
    ]);
  }
  async function tick() {
    try {
      await load();
      await drainInbox();
      if (watch.queue.length) await watch.flush();
      await Promise.all(allApps().map((a) => checkApp(a).catch(() => void 0)));
      await forgetGone();
      for (const [name, job] of Object.entries(state.jobs)) await checkJob(name, job).catch(() => void 0);
      await digest();
      prune();
    } finally {
      await save();
    }
  }
  async function handle(request) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/" || /\/health$/.test(url.pathname)) return new Response("Watchtower monitor is running.", { status: 200 });
      const secret = key();
      const cron = process.env.CRON_SECRET;
      const sentKey = request.headers.get("x-watchtower-key") ?? "";
      const keyed = !!secret && safeEqual(sentKey, secret);
      if (request.method === "GET" && /\/tick$/.test(url.pathname)) {
        const cronOk = !!cron && safeEqual(request.headers.get("authorization") ?? "", `Bearer ${cron}`);
        if (!keyed && !cronOk) return new Response(null, { status: 401 });
        await tick();
        return new Response("Checked.", { status: 200 });
      }
      if (request.method === "POST" && /\/telegram$/.test(url.pathname)) {
        if (!secret || !safeEqual(request.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) return new Response(null, { status: 401 });
        const text = await request.text();
        if (text.length > 2e4) return new Response(null, { status: 413 });
        await tapped(JSON.parse(text));
        return new Response(null, { status: 200 });
      }
      if (!secret) return new Response("Set WATCHTOWER_MONITOR_KEY on the monitor first.", { status: 503 });
      if (!keyed) return new Response(null, { status: 401 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const job = url.pathname.match(/\/checkin\/([^/]+)$/);
      if (job) {
        const name = clean(decodeURIComponent(job[1] ?? ""));
        if (!name) return new Response(null, { status: 400 });
        await load();
        await checkedIn(name, url.searchParams.get("every"), url.searchParams.get("grace"), url.searchParams.get("app"));
        await save();
        return new Response(null, { status: 204 });
      }
      if (/\/register$/.test(url.pathname)) {
        const text = await request.text();
        if (text.length > 1e3) return new Response(null, { status: 413 });
        const b = JSON.parse(text);
        const name = clean(b.app);
        const address = clean(b.url, 300);
        const notify = clean(b.notify, 300);
        if (!name || !/^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(address)) return new Response(null, { status: 400 });
        await load();
        const known = state.registered[name]?.url === address || (options.apps ?? []).some((a) => a.name === name);
        if (!known && Object.keys(state.registered).length >= 200) return new Response(null, { status: 429 });
        state.registered[name] = { url: address, at: now(), .../^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(notify) ? { notify } : {} };
        const first = !known && !(options.ignore ?? []).includes(name) && (options.store?.shared ? await options.store.shared.claim(`new-app:${name}`, 14 * 864e5) : !announced.has(name));
        announced.add(name);
        if (first) {
          await watch.announce({
            project: name,
            severity: "note",
            status: "\u{1F7E2} NEW APP, now watched",
            label: "NEW APP WATCHED",
            means: `${name} told Watchtower it exists, so it is now checked every ${formatDuration(checkEveryMs)}.`,
            todo: `Nothing to do. Make sure ${address} answers (the health route).`,
            everyone: `Everyone using ${name}`,
            place: { page: address, feature: "Health check, every 5 minutes" },
            how: [["Doing", "Registering itself when its server started"], ["Saw", "A new app"], ["Cause", "It uses Watchtower and has the monitor's address"], ["How many", "once, the first time"]]
          });
        }
        await save();
        return new Response(null, { status: 204 });
      }
      if (/\/event$/.test(url.pathname)) {
        const text = await request.text();
        if (text.length > 2e4) return new Response(null, { status: 413 });
        const item = JSON.parse(text);
        if (item?.type === "alert") {
          await load();
          await drainInbox();
          ingest(item);
          const answer = answerAlert(item);
          await save();
          return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (options.store?.inbox) await options.store.inbox.add(item);
        else {
          await load();
          ingest(item);
          await save();
        }
        return new Response(null, { status: 204 });
      }
      if (/\/topic$/.test(url.pathname)) {
        const b = JSON.parse(await request.text());
        const name = clean(b.app);
        if (!name) return new Response(null, { status: 400 });
        await load();
        if (b.bad !== void 0 && (state.topics[name] === Number(b.bad) || Number(await options.store?.shared?.get(topicKey(name))) === Number(b.bad))) {
          delete state.topics[name];
          await options.store?.shared?.set(topicKey(name), void 0);
        }
        const thread = await topicFor(name);
        await save();
        return new Response(JSON.stringify({ thread: thread ?? null }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (/\/followup$/.test(url.pathname)) {
        const b = JSON.parse(await request.text());
        if (!clean(b.app) || !Array.isArray(b.ids)) return new Response(null, { status: 400 });
        await load();
        await drainInbox();
        ingest({ type: "done", app: clean(b.app), ids: b.ids.slice(0, 200), at: now() });
        await save();
        return new Response(null, { status: 204 });
      }
      if (/\/setup-telegram$/.test(url.pathname)) {
        const answer = await tg("setWebhook", { url: `${url.origin}${url.pathname.replace(/\/setup-telegram$/, "")}/telegram`, secret_token: secret, allowed_updates: ["callback_query", "message"] });
        return new Response(answer?.ok ? "Telegram will now send button taps here." : "Telegram refused. Is TELEGRAM_BOT_TOKEN set on the monitor?", { status: answer?.ok ? 200 : 502 });
      }
      if (/\/provider$/.test(url.pathname)) {
        const text = await request.text();
        if (text.length > 4e3) return new Response(null, { status: 413 });
        const b = JSON.parse(text);
        if (b.state !== "ok" && b.state !== "warning" && b.state !== "problem") return new Response(null, { status: 400 });
        await load();
        await watch.reportProvider(clean(b.provider), clean(b.check), b.state, clean(b.detail, 300), { app: clean(b.app) || "unknown app" });
        await save();
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    } catch {
      return new Response(null, { status: 400 });
    }
  }
  function start(port = Number(process.env.PORT) || 8787) {
    const server = createServer(async (req, res) => {
      try {
        const chunks = [];
        for await (const c of req) {
          chunks.push(c);
          if (chunks.length > 8) break;
        }
        const answer = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, { method: req.method, headers: req.headers, body: req.method === "GET" || req.method === "HEAD" ? void 0 : Buffer.concat(chunks) }));
        res.writeHead(answer.status, { "content-type": "text/plain" });
        res.end(await answer.text());
      } catch {
        res.writeHead(400).end();
      }
    }).listen(port);
    const every = setInterval(() => void tick(), checkEveryMs);
    void tick();
    return { stop: () => {
      clearInterval(every);
      server.close();
    } };
  }
  return { tick, handle, digest, start, state: () => state, watch };
}
function vercelMonitor(options) {
  const monitor = createMonitor(options);
  const route = (request) => monitor.handle(request);
  return { GET: route, POST: route, monitor };
}
export {
  createMonitor,
  vercelMonitor
};
