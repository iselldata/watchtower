import {
  clock,
  createWatchtower,
  esc,
  formatDuration,
  parseDuration,
  whoLines
} from "./chunk-OQM6RAEJ.js";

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
    }
  });
  const empty = () => ({ apps: {}, jobs: {}, providers: {}, registered: {}, queue: [], days: {}, people: {}, alerts: {}, topics: {} });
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
  function ingest(raw) {
    try {
      const e = raw;
      const app = clean(e.app);
      if (!app || !e || typeof e !== "object") return;
      const at = Number.isFinite(Number(e.at)) ? Number(e.at) : now();
      if (e.type === "event") {
        const ev = e;
        if (!["urgent", "problem", "note"].includes(ev.severity)) return;
        const byApp = (state.days[app] ??= {})[dayOf(at)] ??= {};
        const key2 = clean(ev.key, 300);
        const bucket = byApp[key2] ??= Object.keys(byApp).length >= 100 ? byApp["(other)"] ??= { t: "Other problems", s: ev.severity, n: 0, h: 0, ids: [] } : { t: clean(ev.title, 160), s: ev.severity, n: 0, h: 0, ids: [] };
        bucket.n += 1;
        if (ev.held) bucket.h += 1;
        if (RANK[ev.severity] < RANK[bucket.s]) bucket.s = ev.severity;
        const people = state.people[app] ??= {};
        for (const p of Array.isArray(ev.people) ? ev.people.slice(0, 20) : []) {
          const id = clean(p?.id, 90);
          if (!id) continue;
          if (!bucket.ids.includes(id) && bucket.ids.length < 100) bucket.ids.push(id);
          if (ev.severity === "note") continue;
          const who = Object.fromEntries(Object.entries(p.who ?? {}).slice(0, 12).map(([k, v]) => [clean(k, 40), clean(v, 200)]));
          const known = people[id];
          if (known) {
            known.who = who;
            if (known.done && at > known.done) {
              known.done = void 0;
              known.at = at;
              known.title = bucket.t;
            }
          } else if (Object.keys(people).length < 500) people[id] = { who, at, title: bucket.t };
        }
      } else if (e.type === "alert") {
        const a = e;
        const id = clean(a.id, 16);
        if (id && Array.isArray(a.ids)) state.alerts[id] = { app, ids: a.ids.slice(0, 200).map((x) => clean(x, 90)), at };
      } else if (e.type === "done") {
        const d = e;
        for (const id of Array.isArray(d.ids) ? d.ids : []) {
          const person = state.people[app]?.[clean(id, 90)];
          if (person && !person.done) person.done = at;
        }
      }
    } catch {
    }
  }
  function prune() {
    const t = now();
    const keep = new Set(Array.from({ length: 16 }, (_, i) => dayOf(t - i * DAY)));
    for (const [app, days] of Object.entries(state.days)) {
      for (const d of Object.keys(days)) if (!keep.has(d)) delete days[d];
      if (!Object.keys(days).length) delete state.days[app];
    }
    for (const [app, people] of Object.entries(state.people)) {
      for (const [id, p] of Object.entries(people)) if (t - p.at > 30 * DAY || p.done && t - p.done > 14 * DAY) delete people[id];
      if (!Object.keys(people).length) delete state.people[app];
    }
    const alerts = Object.entries(state.alerts);
    for (const [id, a] of alerts) if (t - a.at > 14 * DAY) delete state.alerts[id];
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
  async function topicFor(name) {
    if (!name || name === "Watchtower" || !token() || !chat()) return void 0;
    const have = state.topics?.[name];
    if (have) return have;
    if (state.topicsOff && now() < state.topicsOff) return void 0;
    const made = await tg("createForumTopic", { chat_id: chat(), name: name.slice(0, 128) });
    const id = Number(made?.result?.message_thread_id);
    if (made?.ok && Number.isInteger(id)) {
      (state.topics ??= {})[name] = id;
      state.topicsOff = void 0;
      return id;
    }
    state.topicsOff = now() + 36e5;
    console.warn(`[monitor] could not make a topic for ${name}: is the chat a group with topics, and may the bot manage them?`);
    return void 0;
  }
  async function tapped(update) {
    const cb = update?.callback_query;
    if (!cb?.id) return;
    const match = String(cb.data ?? "").match(/^fu:([a-z0-9]{4,16})$/);
    if (!match || String(cb.message?.chat?.id) !== String(chat())) {
      await tg("answerCallbackQuery", { callback_query_id: cb.id });
      return;
    }
    await load();
    await drainInbox();
    const found = state.alerts[match[1] ?? ""];
    if (!found) {
      await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "That alert is too old to mark." });
      return;
    }
    ingest({ type: "done", app: found.app, ids: found.ids, at: now() });
    await save();
    await tg("answerCallbackQuery", { callback_query_id: cb.id, text: `Marked: ${found.ids.length} ${found.ids.length === 1 ? "person" : "people"} followed up.` });
    if (cb.message?.message_id) await tg("editMessageReplyMarkup", { chat_id: chat(), message_id: cb.message.message_id, reply_markup: { inline_keyboard: [[{ text: "\u2705 Followed up", callback_data: "done" }]] } });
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
  const open = (app) => Object.entries(state.people[app] ?? {}).filter(([, p]) => !p.done).sort((a, b) => b[1].at - a[1].at);
  async function morning(t) {
    const today = dayOf(t);
    const yesterday = dayOf(t - DAY);
    const quiet = [];
    for (const app of [.../* @__PURE__ */ new Set([...Object.keys(state.days), ...Object.keys(state.people)])].sort()) {
      const sum = summed(app, [yesterday, today]);
      const waiting = open(app);
      if (!sum.total && !waiting.length) continue;
      const list = sum.kinds.slice(0, 8).map((k) => `${ICON[k.s]} ${esc(k.t)}: ${times(k.n)}${k.people.size ? `, ${peopleWord(k.people.size)}` : ""}${k.h ? ` (${k.h} at night)` : ""}`);
      const rows = [
        `<b>${esc(app)}</b> \xB7 \u{1F305} MORNING DIGEST`,
        `What broke yesterday (${nice(yesterday)}) and overnight`,
        ...sum.total ? ["What broke:", ...list, sum.kinds.length > 8 ? `and ${sum.kinds.length - 8} more kinds` : "", `Alerts that waited for this digest: ${sum.held}`, `People hit: ${sum.hit.size}`] : ["Nothing broke."],
        waiting.length ? `Follow-ups still open (${waiting.length}):` : "Follow-ups still open: none",
        ...waiting.slice(0, 8).map(([, p]) => `${whoLines(p.who).join("\n")}
${esc(p.title)}
`),
        waiting.length > 8 ? `and ${waiting.length - 8} more` : "",
        waiting.length ? "Tap Followed up under an alert, or call followedUp() in the app, to close one." : ""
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
      const people = state.people[app] ?? {};
      const hit = [...sum.hit].filter((id) => people[id]);
      const followed = hit.filter((id) => people[id]?.done).length;
      const still = hit.length - followed;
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
        if (!name || !/^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(address)) return new Response(null, { status: 400 });
        await load();
        const known = state.registered[name]?.url === address || (options.apps ?? []).some((a) => a.name === name);
        if (!known && Object.keys(state.registered).length >= 200) return new Response(null, { status: 429 });
        state.registered[name] = { url: address, at: now() };
        if (!known && !(options.ignore ?? []).includes(name)) {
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
        if (b.bad !== void 0 && state.topics[name] === Number(b.bad)) delete state.topics[name];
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
        const answer = await tg("setWebhook", { url: `${url.origin}${url.pathname.replace(/\/setup-telegram$/, "")}/telegram`, secret_token: secret, allowed_updates: ["callback_query"] });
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
