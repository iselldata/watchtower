// The outside check. It runs in one always-on place (a small server, or any host that keeps a process alive), not inside the apps it watches,
// so it still works when an app is down. It does four things:
//   1. opens each app's health address every five minutes, and alerts when it fails twice in a row, and again when it is back, with how long
//      it was down;
//   2. takes check-ins from scheduled jobs, and alerts when a job misses its time plus a grace period;
//   3. takes provider reports from the apps (SMS or payment balance, sender ID, key expiry) and alerts once per change of state;
//   4. sends the daily "Watchtower is alive" line.
// Its state is written after every change, so a restart forgets nothing: to a file by default, or to a `store` you give it (a database), which is
// what lets it run on Vercel, where nothing stays on between requests. There a Vercel Cron job calls the /tick route every five minutes
// (vercelMonitor), and everything else is the same.
import { createServer } from "node:http";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { clock, createWatchtower, esc, folded, formatDuration, parseDuration, reach, type ProviderState, type Severity, type WatchEvent, type WatchWho, type WatchtowerOptions } from "./index";

export interface MonitorApp {
  name: string;
  // The app's health address, for example https://shop.example.com/api/health
  url: string;
}

export interface MonitorJob {
  // How often it should run, and how long after that before it is called missing. "30s", "5m", "1h", "1d" or milliseconds.
  every: string | number;
  grace?: string | number;
  // The app it belongs to, named in the alert.
  app?: string;
}

// Where the state lives when it is not a file. Both may be async. `load` answers what `save` was last given (or nothing, the first time).
export interface MonitorStore {
  load(): unknown | Promise<unknown>;
  save(state: unknown): void | Promise<void>;
  // Where what the apps report is put first, one entry at a time, so two reports at once never overwrite each other. The next check reads
  // them all (take must hand each entry to one caller only). Without it, a report is applied to the whole state and saved at once.
  inbox?: { add(item: unknown): void | Promise<void>; take(): unknown[] | Promise<unknown[]> };
  // Things that must happen once even when several servers start at the same moment (announcing a new app).
  // `claim` is atomic: it answers true to exactly one caller until `ttlMs` has passed. `get` and `set` keep one small value for a key.
  // Without it two servers can each announce the same new app, so give it one wherever more than one server can run.
  shared?: { claim(key: string, ttlMs: number): boolean | Promise<boolean>; get(key: string): string | undefined | Promise<string | undefined>; set(key: string, value: string | undefined): void | Promise<void> };
}

export interface MonitorOptions extends WatchtowerOptions {
  // Apps to watch whatever happens. Optional: apps that use Watchtower register themselves (see register), so a new app needs no edit here.
  apps?: MonitorApp[];
  // Names of apps never to watch, for one that registers but should not be checked.
  ignore?: string[];
  // Jobs to expect before they have ever checked in, so a job that never started is noticed too.
  jobs?: Record<string, MonitorJob>;
  // Failed checks in a row before an app is called down. Default 2.
  failures?: number;
  // Default five minutes.
  checkEveryMs?: number;
  // The secret apps send with a check-in or a provider report. Default: the WATCHTOWER_MONITOR_KEY environment variable. Without one the
  // monitor refuses them, so a stranger cannot post as a job.
  key?: string;
  // Where the state is kept between restarts (a JSON file).
  statePath?: string;
  // Or a database, for a host where nothing stays on between requests. Read before and written after every check and every check-in.
  store?: MonitorStore;
  // The hour (in timeZone) after which the daily line is sent. Default 8.
  digestHour?: number;
  // Each app's Telegram topic id, for an app that does not register (apps that do tell the monitor their own WATCHTOWER_TOPIC_ID).
  topics?: Record<string, number>;
  // Telegram user ids allowed to press the bot's buttons and use /followups, on top of the chat check. Default: WATCHTOWER_ALLOWED_USERS, else
  // anybody in the configured chat. Nobody outside that chat is ever answered.
  allowedUsers?: (string | number)[];
  // For tests.
  now?: () => number;
}

type AppState = { fails: number; firstFail?: number; down?: number; lastOk?: number; why?: string; missing?: number };
type JobState = { last: number; every: number; grace: number; app?: string; late?: number };
// What the digests are made from: each day, for each app, one count per kind of problem; the people hit and whether they were followed up;
// and which people each alert with a button named.
type Bucket = { t: string; s: Severity; n: number; h: number; ids: string[] };
// A follow-up: one person hit by one problem, from the first alert until 90 days after it was closed. Never anything a customer typed.
type Status = "new" | "contacted" | "helped" | "told";
type Item = { id: string; app: string; pid: string; pk: string; who: WatchWho; title: string; tell?: string; first: number; last: number; count: number; status: Status; closedAt?: number; fixed?: boolean };
// A message to tell people a problem is fixed, waiting for Samuella to approve it.
type Draft = { id: string; app: string; title: string; items: string[]; skipped: number; text: string; state: "draft" | "sending" | "sent" | "cancelled"; prompt?: number; at: number };
type State = {
  apps: Record<string, AppState>;
  jobs: Record<string, JobState>;
  providers: Record<string, ProviderState>;
  digestDay?: string;
  weekDay?: string;
  registered: Record<string, { url: string; at: number; notify?: string; topic?: number }>;
  topicsAdopted?: boolean;
  adoptedNames?: string[];
  queue: { html: string; first: number; failures: number; thread?: number; project?: string; markup?: unknown }[];
  days: Record<string, Record<string, Record<string, Bucket>>>;
  followups: Record<string, Item>;
  seenp: Record<string, Record<string, string[]>>;
  mutes: Record<string, Record<string, number>>;
  drafts: Record<string, Draft>;
  alerts: Record<string, { app: string; pk: string; ids: string[]; people: WatchWho[]; at: number }>;
};
const RANK: Record<Severity, number> = { urgent: 0, problem: 1, note: 2 };
const ICON: Record<Severity, string> = { urgent: "🚨", problem: "⚠️", note: "📝" };
const DAY = 86_400_000;

const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
const clean = (v: unknown, max = 80) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

export function createMonitor(options: MonitorOptions = {}) {
  const now = options.now ?? (() => Date.now());
  const tz = options.timeZone ?? "UTC";
  // The apps set here, and the ones that have told the monitor they exist.
  const allApps = (): MonitorApp[] => {
    const named = new Set((options.apps ?? []).map((a) => a.name));
    const skip = new Set(options.ignore ?? []);
    return [...(options.apps ?? []), ...Object.entries(state.registered ?? {}).filter(([n]) => !named.has(n) && !skip.has(n)).map(([name, r]) => ({ name, url: r.url }))];
  };
  const failures = options.failures ?? 2;
  const checkEveryMs = options.checkEveryMs ?? 5 * 60_000;
  const key = () => options.key ?? process.env.WATCHTOWER_MONITOR_KEY ?? "";
  const call = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const token = () => options.token ?? process.env.TELEGRAM_BOT_TOKEN;
  const chat = () => options.chatId ?? process.env.TELEGRAM_CHAT_ID;
  const watch = createWatchtower({
    app: "Watchtower",
    ...options,
    // The monitor writes what it says itself (down, jobs, providers) straight into its own state, and finds each app's topic itself.
    recorder: (e) => ingest(e),
    topicFor: (name) => topicFor(name),
  });

  const empty = (): State => ({ apps: {}, jobs: {}, providers: {}, registered: {}, queue: [], days: {}, followups: {}, seenp: {}, mutes: {}, drafts: {}, alerts: {} });
  let state = empty();

  // Jobs named in the options are expected from the start, so one that never checks in is noticed too.
  const seed = () => {
    for (const [name, job] of Object.entries(options.jobs ?? {})) {
      state.jobs[name] ??= { last: now(), every: parseDuration(job.every, 3_600_000), grace: parseDuration(job.grace, 600_000), app: job.app };
    }
  };

  // Takes in a saved state: provider states go back where the alerts look for them, and alerts that could not be delivered are queued again.
  function adopt(raw: unknown) {
    state = { ...empty(), ...(raw && typeof raw === "object" ? (raw as Partial<State>) : {}) };
    watch.providerStates.clear();
    for (const [k, v] of Object.entries(state.providers ?? {})) watch.providerStates.set(k, v);
    watch.queue.length = 0;
    watch.queue.push(...(Array.isArray(state.queue) ? state.queue : []));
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

  // With a store, every check and every check-in starts by reading it, because the last one ran on another server.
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

  // ---- Phase 3 and 4: what was reported, the follow-ups, the bot, and the digests made from them ----------------------------------
  const dayOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const weekdayOf = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short" }).format(ms);
  const nice = (day: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(Date.parse(`${day}T12:00:00Z`));
  const hash = (text: string) => {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0).toString(36);
  };
  const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  const pickOf = (who: WatchWho, label: string) => Object.entries(who).find(([k]) => k.toLowerCase() === label)?.[1];
  const nameOf = (who: WatchWho) => pickOf(who, "name") ?? Object.values(who).find((v): v is string => !!v) ?? "someone";
  const firstName = (who: WatchWho) => (pickOf(who, "name") ?? "").trim().split(/\s+/)[0] || "there";
  const isOpen = (i: Item) => i.status === "new" || i.status === "contacted";
  const ICONS: Record<Status, string> = { new: "🆕", contacted: "📞", helped: "✅", told: "📨" };
  const WORDS: Record<Status, string> = { new: "new", contacted: "contacted", helped: "helped", told: "told it is fixed" };
  const findItem = (app: string, pid: string, pk: string) => Object.values(state.followups).find((i) => i.app === app && i.pid === pid && i.pk === pk);
  const cleanWho = (raw: unknown): WatchWho => Object.fromEntries(Object.entries((raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>).slice(0, 12).map(([k, v]) => [clean(k, 40), clean(v, 200)])) as WatchWho;

  // Who has had trouble, and with what, in the last 30 days: one entry per person per problem per day, so a bug that repeats all day counts once.
  function remember(app: string, pid: string, day: string, pk: string) {
    const list = ((state.seenp[app] ??= {})[pid] ??= []);
    const entry = `${day}:${pk}`;
    if (!list.includes(entry)) list.push(entry);
    if (list.length > 60) list.shift();
  }
  const recent = (app: string, pid: string) => {
    const since = dayOf(now() - 30 * DAY);
    return (state.seenp[app]?.[pid] ?? []).filter((e) => e.slice(0, 10) >= since).length;
  };

  // Takes in one report from an app (or from this monitor). Anything that is not shaped right is ignored.
  function ingest(raw: unknown) {
    try {
      const e = raw as Partial<WatchEvent> & { type?: string };
      const app = clean((e as { app?: unknown }).app);
      if (!app || !e || typeof e !== "object") return;
      const at = Number.isFinite(Number((e as { at?: unknown }).at)) ? Number((e as { at: number }).at) : now();
      if (e.type === "event") {
        const ev = e as Extract<WatchEvent, { type: "event" }>;
        if (!["urgent", "problem", "note"].includes(ev.severity)) return;
        const day = dayOf(at);
        const byApp = ((state.days[app] ??= {})[day] ??= {});
        // The problem's key can contain the error's own words, so only its fingerprint is kept.
        const pk = hash(clean(ev.key, 300));
        const key = pk;
        const bucket = (byApp[key] ??= Object.keys(byApp).length >= 100 ? (byApp["(other)"] ??= { t: "Other problems", s: ev.severity, n: 0, h: 0, ids: [] }) : { t: clean(ev.title, 160), s: ev.severity, n: 0, h: 0, ids: [] });
        bucket.n += 1;
        if (ev.held) bucket.h += 1;
        if (RANK[ev.severity] < RANK[bucket.s]) bucket.s = ev.severity;
        for (const p of Array.isArray(ev.people) ? ev.people.slice(0, 20) : []) {
          const id = clean(p?.id, 90);
          if (!id) continue;
          if (!bucket.ids.includes(id) && bucket.ids.length < 100) bucket.ids.push(id);
          remember(app, id, day, pk);
          // Only a real problem makes a follow-up. Somebody hit again after they were helped is a new one.
          if (ev.severity === "note") continue;
          const who = cleanWho(p.who);
          const found = findItem(app, id, pk);
          if (found) {
            found.who = who;
            found.last = Math.max(found.last, at);
            found.count += 1;
            if (found.closedAt && at > found.closedAt) {
              found.status = "new";
              found.closedAt = undefined;
              found.fixed = false;
            }
          } else if (Object.keys(state.followups).length < 1000) {
            const id2 = newId();
            state.followups[id2] = { id: id2, app, pid: id, pk, who, title: bucket.t, tell: clean(ev.tell, 80) || undefined, first: at, last: at, count: 1, status: "new" };
          }
        }
      } else if (e.type === "alert") {
        const a = e as Extract<WatchEvent, { type: "alert" }>;
        const id = clean(a.id, 16);
        if (!id || !Array.isArray(a.ids)) return;
        const pk = hash(clean(a.key, 300));
        const ids = a.ids.slice(0, 200).map((x) => clean(x, 90));
        state.alerts[id] = { app, pk, ids, people: (Array.isArray(a.people) ? a.people : []).slice(0, 20).map(cleanWho), at };
        for (const pid of ids) remember(app, pid, dayOf(at), pk);
      } else if (e.type === "done") {
        const d = e as Extract<WatchEvent, { type: "done" }>;
        for (const pid of Array.isArray(d.ids) ? d.ids : []) for (const i of Object.values(state.followups)) if (i.app === app && i.pid === clean(pid, 90) && isOpen(i)) close(i, "helped", at);
      }
    } catch {
      // A report that cannot be read is not worth a crash.
    }
  }

  function close(i: Item, status: "helped" | "told", at = now()) {
    i.status = status;
    i.closedAt = at;
  }

  // What the monitor answers an app just before it sends an alert.
  const answerAlert = (raw: unknown): { muted: boolean; repeats: Record<string, number> } => {
    const a = state.alerts[clean((raw as { id?: unknown })?.id, 16)];
    if (!a) return { muted: false, repeats: {} };
    return { muted: (state.mutes[a.app]?.[a.pk] ?? 0) > now(), repeats: Object.fromEntries(a.ids.map((id) => [id, recent(a.app, id)])) };
  };

  // Keeps the state from growing without end: two weeks of days, a month of history, and follow-ups only until 90 days after they were closed.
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

  // Reports that apps put in the inbox since the last time.
  async function drainInbox() {
    if (!options.store?.inbox) return;
    try {
      for (const item of await options.store.inbox.take()) ingest(item);
    } catch {
      console.warn("[monitor] could not read the inbox");
    }
  }

  const tg = async (method: string, body: Record<string, unknown>): Promise<{ ok?: boolean; result?: Record<string, unknown> } | undefined> => {
    try {
      const res = await call(`https://api.telegram.org/bot${token()}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
      return (await res.json().catch(() => undefined)) as { ok?: boolean; result?: Record<string, unknown> } | undefined;
    } catch {
      return undefined;
    }
  };

  const announced = new Set<string>();

  // Where each app's topic is. A topic an app already uses (it says so when it registers, or `topics` in the options) is kept. Otherwise the list
  // in Telegram has it, and makes it once if the app is new. The monitor's own messages have no topic.
  const topicFor = (name: string): number | null | undefined => {
    if (name === "Watchtower") return null;
    const id = state.registered[name]?.topic ?? options.topics?.[name];
    return Number.isInteger(id) && (id as number) > 1 ? id : undefined;
  };

  // Once: topics the monitor remembered from before the list existed (old versions kept `topics` in its state) are written into the list, so an
  // app that already had a topic keeps it. Names that are web addresses are not.
  async function adoptOldTopics() {
    if (state.topicsAdopted) return;
    const old: Record<string, number> = { ...((state as { topics?: Record<string, number> }).topics ?? {}), ...(options.topics ?? {}) };
    for (const [name, r] of Object.entries(state.registered)) if (r.topic) old[name] = r.topic;
    const r = await watch.topics.adopt(old);
    if (r.why) return;
    state.topicsAdopted = true;
    delete (state as { topics?: unknown }).topics;
    if (r.added.length) state.adoptedNames = r.added;
  }

  // Which app a topic belongs to, for /followups sent inside it.
  async function appOfTopic(thread: number | undefined): Promise<string | undefined> {
    if (!thread) return undefined;
    const direct = Object.keys(state.registered).find((n) => topicFor(n) === thread) ?? Object.keys(options.topics ?? {}).find((n) => topicFor(n) === thread);
    if (direct) return direct;
    const list = await watch.topics.list();
    const name = list.ok ? list.entries.find((e) => e.id === thread)?.name : undefined;
    return name ? (Object.keys(state.registered).find((n) => n.toLowerCase() === name.toLowerCase()) ?? name) : undefined;
  }

  // ---- the bot: buttons under alerts, /followups, and the "it is fixed" message --------------------------------------------------

  // Only Samuella's chat (and, if WATCHTOWER_ALLOWED_USERS names people, only those people in it) can use the bot. Anyone else gets no answer at all.
  const allowedUsers = () => (options.allowedUsers ?? (process.env.WATCHTOWER_ALLOWED_USERS ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);
  const mine = (chatId: unknown, userId: unknown) => !!chat() && String(chatId) === String(chat()) && (!allowedUsers().length || allowedUsers().includes(String(userId)));
  const ago = (ms: number) => formatDuration(now() - ms);

  const linkOf = (label: string, value?: string) => (value ? reach(label, value) ?? esc(value) : undefined);

  // One follow-up as a short block for a list: who, how to reach them, what it was about, how long ago, and whether it keeps happening.
  function itemLines(i: Item, n?: number): string {
    const phone = pickOf(i.who, "phone");
    const wa = pickOf(i.who, "whatsapp") ?? phone;
    const repeat = recent(i.app, i.pid);
    return [
      `${n ? `${n}. ` : ""}${ICONS[i.status]} ${esc(nameOf(i.who))}${phone ? ` · ${linkOf("phone", phone)}` : ""}${wa && wa !== phone ? ` · ${linkOf("whatsapp", wa)}` : ""}`,
      `${esc(i.title)} · ${ago(i.last)} ago${repeat >= 2 ? ` · problem number ${repeat} in 30 days` : ""}`,
    ].join("\n");
  }

  const openItems = (app?: string) => Object.values(state.followups).filter((i) => isOpen(i) && (!app || i.app === app)).sort((a, b) => b.last - a.last);

  function listFor(app: string): { text: string; markup?: unknown } {
    const items = openItems(app);
    if (!items.length) return { text: `<b>${esc(app)}</b> · 📋 OPEN FOLLOW-UPS\nNone. Everyone is looked after.` };
    const shown = items.slice(0, 8);
    return {
      text: [`<b>${esc(app)}</b> · 📋 OPEN FOLLOW-UPS (${items.length})`, ...shown.map((i, n) => itemLines(i, n + 1)), items.length > shown.length ? `and ${items.length - shown.length} more` : "", "Tap a number to move it on."].filter(Boolean).join("\n\n").replace("\n\n\n", "\n\n"),
      markup: { inline_keyboard: shown.map((i, n) => [{ text: `📱 ${n + 1} Contacted`, callback_data: `fc:${i.id}` }, { text: `✅ ${n + 1} Handled`, callback_data: `fh:${i.id}` }]) },
    };
  }

  // What would be sent to people, for Samuella to read and approve before anything leaves.
  function proposal(d: Draft): { text: string; markup: unknown } {
    const items = d.items.map((id) => state.followups[id]).filter((i): i is Item => !!i && i.status !== "told");
    const sample = items[0];
    return {
      text: [
        `<b>${esc(d.app)}</b> · 🛠 FIXED, tell them?`,
        `Marked fixed: ${esc(d.title)}`,
        `${peopleWord(items.length)} can be messaged${d.skipped ? `; ${peopleWord(d.skipped)} ${d.skipped === 1 ? "has" : "have"} no number and ${d.skipped === 1 ? "is" : "are"} skipped` : ""}.`,
        "The message each one gets (nothing is sent until you tap Send):",
        sample ? `“${esc(d.text.replace(/\{name\}/g, firstName(sample.who)))}”` : esc(d.text),
        `It goes from ${esc(d.app)}, by WhatsApp where they have it, else SMS.`,
      ].join("\n"),
      markup: { inline_keyboard: [[{ text: `✅ Send to ${peopleWord(items.length)}`, callback_data: `sd:${d.id}` }], [{ text: "✏️ Change the text", callback_data: `ed:${d.id}` }], [{ text: "Cancel", callback_data: `cx:${d.id}` }]] },
    };
  }

  async function tapped(update: unknown) {
    const u = update as { callback_query?: Record<string, any>; message?: Record<string, any> };
    if (u?.message) return said(u.message);
    const cb = u?.callback_query;
    if (!cb?.id) return;
    const toast = (text?: string) => tg("answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) });
    if (!mine(cb.message?.chat?.id, cb.from?.id)) {
      await toast();
      return;
    }
    const thread = cb.message?.message_thread_id as number | undefined;
    const reply = (text: string, markup?: unknown) => tg("sendMessage", { chat_id: chat(), ...(thread ? { message_thread_id: thread } : {}), text, parse_mode: "HTML", disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}) });
    const data = String(cb.data ?? "");
    await load();
    await drainInbox();
    let m: RegExpMatchArray | null;

    // The buttons under an alert: they act on the people that alert named.
    if ((m = data.match(/^(ca|wa|op|mu|fx):([a-z0-9]{4,16})$/)) || (m = data.match(/^(st):([ch]):([a-z0-9]{4,16})$/))) {
      const kind = m[1] as string;
      const a = state.alerts[(kind === "st" ? m[3] : m[2]) as string];
      if (!a) return void (await toast("That alert is too old for its buttons."));
      if (kind === "ca" || kind === "wa" || kind === "op") {
        const label = kind === "ca" ? "phone" : kind === "wa" ? "whatsapp" : "open";
        const lines = a.people.flatMap((w) => {
          const v = kind === "ca" ? pickOf(w, "phone") ?? pickOf(w, "whatsapp") : kind === "wa" ? pickOf(w, "whatsapp") ?? pickOf(w, "phone") : pickOf(w, "open");
          return v ? [`${esc(nameOf(w))}: ${linkOf(label, v)}`] : [];
        });
        await toast(lines.length ? undefined : "Nothing to show for these people.");
        if (lines.length) await reply([`${kind === "ca" ? "📞 Call" : kind === "wa" ? "💬 WhatsApp" : "🔗 Open in admin"} (tap):`, ...lines].join("\n"));
        return;
      }
      if (kind === "mu") {
        (state.mutes[a.app] ??= {})[a.pk] = now() + 3_600_000;
        await save();
        await toast("Muted for 1 hour. Everything is still counted for the digest.");
        return;
      }
      if (kind === "st") {
        const to: Status = m[2] === "c" ? "contacted" : "helped";
        let n = 0;
        for (const pid of a.ids) {
          const i = findItem(a.app, pid, a.pk);
          if (!i || !isOpen(i) || (to === "contacted" && i.status !== "new")) continue;
          if (to === "helped") close(i, "helped");
          else i.status = "contacted";
          n += 1;
        }
        await save();
        await toast(n ? `Marked ${WORDS[to]}: ${peopleWord(n)}.` : "Nothing to change.");
        return;
      }
      // fx: the problem is fixed. Everyone it hit is marked, and Samuella is offered one message to all of them, to approve first.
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
        await reply(`<b>${esc(a.app)}</b> · 🛠 FIXED\nMarked fixed: ${esc(first.title)}\n${peopleWord(items.length)} affected, but nobody has a phone number, so there is nobody to message.`);
        return;
      }
      const d: Draft = { id: newId(), app: a.app, title: first.title, items: withNumber.map((i) => i.id), skipped: items.length - withNumber.length, text: `Hi {name}, the problem ${first.tell ?? "you ran into"} is fixed. Sorry for the trouble.`, state: "draft", at: now() };
      state.drafts[d.id] = d;
      await save();
      await toast("Marked fixed. Read the message below, then send it.");
      const p = proposal(d);
      await reply(p.text, p.markup);
      return;
    }

    // The buttons under a proposed message.
    if ((m = data.match(/^(sd|ed|cx):([a-z0-9]{4,16})$/))) {
      const d = state.drafts[m[2] as string];
      if (!d || d.state !== "draft") return void (await toast(d?.state === "sent" ? "Already sent." : "That one is closed."));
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
        d.prompt = Number(asked?.result?.message_id) || undefined;
        await save();
        await toast("Reply to the message that just came.");
        return;
      }
      await toast("Sending…");
      await send(d, thread, cb.message?.message_id as number | undefined);
      return;
    }

    // The buttons in /followups.
    if ((m = data.match(/^f([ch]):([a-z0-9]{4,16})$/))) {
      const i = state.followups[m[2] as string];
      if (!i) return void (await toast("That one is gone."));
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

  // A message in the chat: /followups, or a reply that gives the new text for a message waiting to be approved.
  async function said(message: Record<string, any>) {
    if (!mine(message.chat?.id, message.from?.id)) return;
    const text = String(message.text ?? "").trim();
    const thread = message.message_thread_id as number | undefined;
    const reply = (html: string, markup?: unknown, to = thread) => tg("sendMessage", { chat_id: chat(), ...(to ? { message_thread_id: to } : {}), text: html, parse_mode: "HTML", disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}) });
    await load();
    await drainInbox();
    if (/^\/followups(@\w+)?(\s|$)/i.test(text)) {
      const here = await appOfTopic(thread);
      const apps = here ? [here] : [...new Set(openItems().map((i) => i.app))].sort();
      if (!apps.length) await reply("📋 No open follow-ups. Everyone is looked after.");
      for (const app of apps) {
        const view = listFor(app);
        await reply(view.text, view.markup);
      }
      return;
    }
    const to = Number(message.reply_to_message?.message_id);
    const d = Number.isInteger(to) ? Object.values(state.drafts).find((x) => x.prompt === to && x.state === "draft") : undefined;
    if (d) {
      if (text.length < 5 || text.length > 300) {
        await reply("The text should be between 5 and 300 characters. Reply to the message again with a new one.");
        return;
      }
      d.text = text;
      d.prompt = undefined;
      await save();
      const p = proposal(d);
      await reply(p.text, p.markup);
    }
  }

  // Sends the approved text. The app does the sending (it has the WhatsApp or SMS account); the monitor gives it each person and the words.
  async function send(d: Draft, thread?: number, messageId?: number) {
    const say = (html: string) => tg("sendMessage", { chat_id: chat(), ...(thread ? { message_thread_id: thread } : {}), text: html, parse_mode: "HTML", disable_web_page_preview: true });
    d.state = "sending";
    const reg = state.registered[d.app];
    let url = reg?.notify;
    try {
      url ??= reg?.url ? `${new URL(reg.url).origin}/api/watchtower/notify` : undefined;
    } catch {
      url = undefined;
    }
    const jobs = d.items.flatMap((id) => {
      const i = state.followups[id];
      if (!i || i.status === "told") return [];
      return [{ id, who: i.who, channel: pickOf(i.who, "whatsapp") ? "whatsapp" : "sms", text: d.text.replace(/\{name\}/g, firstName(i.who)) }];
    });
    if (!url || !jobs.length) {
      d.state = "draft";
      await save();
      await say(`<b>${esc(d.app)}</b> · ❗ NOT SENT\n${url ? "Everyone on the list has already been told." : `${esc(d.app)} has not registered with the monitor, so there is nowhere to send this from.`}`);
      return;
    }
    let results: { id: string; ok: boolean; why?: string }[] = [];
    let why = "";
    try {
      const res = await call(url, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": key() }, body: JSON.stringify({ jobs }), signal: AbortSignal.timeout(25_000) });
      if (res.status === 404) why = `${d.app} cannot send messages yet: add app/api/watchtower/notify/route.ts (see the README, "Tell everyone it is fixed")`;
      else if (!res.ok) why = `${d.app} answered ${res.status}`;
      else results = ((await res.json()) as { results?: typeof results }).results ?? [];
    } catch (e) {
      why = `could not reach ${d.app} (${clean((e as Error)?.name, 40)})`;
    }
    const sent = results.filter((r) => r.ok);
    for (const r of sent) {
      const i = state.followups[r.id];
      if (i) close(i, "told");
    }
    const failed = jobs.filter((j) => !sent.some((r) => r.id === j.id));
    d.items = failed.map((j) => j.id);
    d.state = failed.length ? "draft" : "sent";
    if (!failed.length) d.text = ""; // the words are not kept once they have been sent
    await save();
    if (messageId && !failed.length) await tg("editMessageReplyMarkup", { chat_id: chat(), message_id: messageId, reply_markup: { inline_keyboard: [] } });
    await say([
      `<b>${esc(d.app)}</b> · ${failed.length ? "❗ PART SENT" : "📨 TOLD THEM IT IS FIXED"}`,
      `Sent to ${sent.length} of ${jobs.length}: ${esc(sent.map((r) => firstName(state.followups[r.id]?.who ?? {})).join(", ") || "nobody")}.`,
      ...(failed.length ? [why ? esc(why) : `Could not send to: ${esc(failed.map((j) => `${firstName(j.who)} (${results.find((r) => r.id === j.id)?.why ?? "no answer"})`).join(", "))}.`, "The same message is still waiting: tap Send on it to try again."] : []),
    ].join("\n"));
  }

  // What broke in a set of days for one app: one line per kind of problem, worst first.
  function summed(app: string, days: string[]) {
    const merged = new Map<string, Bucket & { people: Set<string> }>();
    for (const d of days) {
      for (const [k, b] of Object.entries(state.days[app]?.[d] ?? {})) {
        const m = merged.get(k) ?? { ...b, n: 0, h: 0, ids: [], people: new Set<string>() };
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
  const times = (n: number) => (n === 1 ? "once" : `${n} times`);
  const peopleWord = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

  // Follow-ups still waiting: the people a real problem hit and nobody has helped yet, newest first.
  const open = (app: string) => openItems(app);

  // ---- 4. the morning digest, the daily line and the Monday summary ------------------------------------------------------------------
  async function morning(t: number) {
    const today = dayOf(t);
    const yesterday = dayOf(t - DAY);
    const quiet: string[] = [];
    for (const app of [...new Set([...Object.keys(state.days), ...Object.values(state.followups).map((i) => i.app)])].sort()) {
      const sum = summed(app, [yesterday, today]);
      const waiting = open(app);
      if (!sum.total && !waiting.length) continue;
      const list = sum.kinds.slice(0, 8).map((k) => `${ICON[k.s]} ${esc(k.t)}: ${times(k.n)}${k.people.size ? `, ${peopleWord(k.people.size)}` : ""}${k.h ? ` (${k.h} at night)` : ""}`);
      const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      const worst = sum.kinds[0];
      const callFirst = waiting.slice(0, 3).map((i) => {
        const phone = pickOf(i.who, "phone");
        return `${ICONS[i.status]} ${esc(nameOf(i.who))}${phone ? ` · ${linkOf("phone", phone)}` : ""}`;
      });
      const top = [
        `<b>${esc(app)}</b> · 🌅 MORNING DIGEST`,
        sum.total
          ? `<b>${plural(sum.kinds.length, "problem", "problems")}, ${peopleWord(sum.hit.size)} hit, ${waiting.length} still ${waiting.length === 1 ? "needs" : "need"} a call</b>`
          : `<b>Nothing broke, ${waiting.length} still ${waiting.length === 1 ? "needs" : "need"} a call</b>`,
        worst ? `Worst: ${ICON[worst.s]} ${esc(worst.t)} (${times(worst.n)})` : "",
        waiting.length ? "Call first:" : "",
        ...callFirst,
        waiting.length > 3 ? `and ${waiting.length - 3} more (Details, or type /followups here)` : "",
      ];
      const details = [
        ...(sum.total ? ["What broke yesterday (" + nice(yesterday) + ") and overnight:", ...list, sum.kinds.length > 8 ? `and ${sum.kinds.length - 8} more kinds` : "", `Alerts that waited for this digest: ${sum.held}`] : []),
        waiting.length ? `Follow-ups still open (${waiting.length}):` : "",
        ...waiting.slice(0, 8).map((i) => `${itemLines(i)}\n`),
        waiting.length > 8 ? `and ${waiting.length - 8} more` : "",
        waiting.length ? "Move them on with the buttons under their alerts, or type /followups here." : "",
        Object.keys(state.followups).length >= 1000 ? "❗ The follow-up list is full (1000). New people are not added until some are closed." : "",
      ];
      await watch.say(folded(top, details), { project: app });
    }
    for (const app of allApps().map((a) => a.name)) if (!summed(app, [yesterday, today]).total && !open(app).length) quiet.push(app);
    return quiet;
  }

  async function weekly(t: number) {
    const days = Array.from({ length: 7 }, (_, i) => dayOf(t - (i + 1) * DAY));
    const overview: string[] = [];
    for (const app of Object.keys(state.days).sort()) {
      const sum = summed(app, days);
      if (!sum.total) continue;
      const mineItems = Object.values(state.followups).filter((i) => i.app === app);
      const hit = [...sum.hit];
      const still = hit.filter((id) => mineItems.some((i) => i.pid === id && isOpen(i))).length;
      const followed = hit.filter((id) => mineItems.some((i) => i.pid === id) && !mineItems.some((i) => i.pid === id && isOpen(i))).length;
      const rows = folded([
        `<b>${esc(app)}</b> · 📅 WEEKLY SUMMARY`,
        `<b>${sum.total} alert${sum.total === 1 ? "" : "s"}, ${peopleWord(sum.hit.size)} affected, ${followed} followed up, ${still} still open</b>`,
        sum.kinds[0] ? `Worst: ${ICON[sum.kinds[0].s]} ${esc(sum.kinds[0].t)} (${times(sum.kinds[0].n)})` : "",
      ], [`The week to ${nice(days[0] ?? "")}. Top problems:`, ...sum.kinds.slice(0, 5).map((k, i) => `${i + 1}. ${ICON[k.s]} ${esc(k.t)}: ${times(k.n)}${k.people.size ? `, ${peopleWord(k.people.size)}` : ""}`)]);
      overview.push(`${esc(app)}: ${sum.total} alert${sum.total === 1 ? "" : "s"}, ${peopleWord(sum.hit.size)}, ${followed} followed up, ${still} open`);
      await watch.say(rows, { project: app });
    }
    await watch.say([`<b>Watchtower</b> · 📅 WEEKLY SUMMARY`, `The week to ${nice(days[0] ?? "")}`, ...(overview.length ? overview : ["No app had a problem this week."])].join("\n"));
  }

  // ---- 1. down and back ----------------------------------------------------------------------------------------------------------
  async function checkApp(target: MonitorApp) {
    const t = now();
    let ok = false;
    let why = "";
    let status = 0;
    try {
      const res = await call(target.url, { signal: AbortSignal.timeout(10_000), headers: { "user-agent": "watchtower-monitor" }, cache: "no-store" });
      status = res.status;
      const text = await res.text().catch(() => "");
      let failed = "";
      try {
        const body = JSON.parse(text) as { ok?: boolean; checks?: Record<string, string> };
        if (body?.ok === false) failed = Object.entries(body.checks ?? {}).filter(([, v]) => v !== "ok").map(([k, v]) => `${k}: ${v}`).join(", ") || "reported not ok";
      } catch {
        // Not JSON: the status is all there is.
      }
      ok = res.ok && !failed;
      why = ok ? "" : [res.ok ? "" : `HTTP ${res.status}`, failed].filter(Boolean).join(", ");
    } catch (e) {
      why = (e as Error)?.name === "TimeoutError" ? "no answer in 10 seconds" : `could not connect (${clean((e as Error)?.message, 80)})`;
    }
    const st = (state.apps[target.name] ??= { fails: 0 });
    // An app that has never answered and says "not found" has no health route yet: that is for the builder to add, not an outage.
    if (!ok && status === 404 && !st.lastOk && !st.down) {
      if (!st.missing) {
        st.missing = t;
        await watch.announce({
          project: target.name,
          severity: "problem",
          status: "🟡 NO HEALTH ROUTE, add it so it can be watched",
          label: "APP NOT WATCHED YET",
          means: `${target.name} is registered, but ${target.url} answers "not found", so it cannot be checked.`,
          todo: "Add app/api/health/route.ts: export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });",
          everyone: `Everyone using ${target.name}`,
          place: { page: target.url, feature: "Health check, every 5 minutes" },
          how: [["Doing", `Opening ${target.url}`], ["Saw", "HTTP 404"], ["Cause", "The app has no health route yet"], ["How many", "not counted as down"]],
        });
      }
      return;
    }
    if (ok) {
      if (st.down) {
        await watch.announce({
          project: target.name,
          severity: "note",
          status: "🟢 BACK, it works again",
          label: "APP BACK",
          means: `${target.name} answers its health check again.`,
          todo: "Nothing to fix. People who were stuck while it was down may need a message from you.",
          everyone: `Everyone using ${target.name}`,
          place: { page: target.url, feature: "Health check, every 5 minutes" },
          how: [["Doing", `Opening ${target.url}`], ["Saw", "A normal answer"], ["Cause", `It was down for about ${formatDuration(t - (st.firstFail ?? st.down))}`], ["Down since", clock(st.firstFail ?? st.down, tz, t)], ["Back at", clock(t, tz, t)]],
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
        status: "🔴 DOWN, customers cannot use it",
        label: "APP DOWN",
        means: `${target.name} did not answer its health check ${st.fails} times in a row, so customers probably cannot use it.`,
        todo: "Open the app and the host's dashboard now. If the health check names the database, look at the database first.",
        everyone: `Everyone using ${target.name}`,
        place: { page: target.url, feature: "Health check, every 5 minutes" },
        how: [["Doing", `Opening ${target.url} every ${formatDuration(checkEveryMs)}`], ["Saw", why], ["Cause", why], ["Down since", clock(st.firstFail, tz, t)], ["How many", `${st.fails} failed checks in a row`]],
      });
    }
  }

  // An app that registered and was then deleted would be down for ever. After two weeks down it is said so once and no longer watched; if it
  // is still alive it registers again the next time it starts.
  async function forgetGone() {
    const t = now();
    for (const [name, reg] of Object.entries(state.registered)) {
      const st = state.apps[name];
      if (!st?.down || t - st.down < 14 * 86_400_000) continue;
      delete state.registered[name];
      delete state.apps[name];
      await watch.announce({
        project: name,
        severity: "note",
        status: "🔵 STOPPED WATCHING",
        label: "APP FORGOTTEN",
        means: `${name} has been down for 14 days, so Watchtower has stopped checking it.`,
        todo: "If the app was deleted, nothing to do. If it is still meant to run, bring it back; it is watched again when it next starts.",
        everyone: `Everyone using ${name}`,
        place: { page: reg.url, feature: "Health check, every 5 minutes" },
        how: [["Doing", `Opening ${reg.url}`], ["Saw", "No good answer for 14 days"], ["Cause", st.why ?? "not known"], ["Down since", clock(st.down, tz, t)]],
      });
    }
  }

  // ---- 2. jobs that silently stop ------------------------------------------------------------------------------------------------
  async function checkJob(name: string, job: JobState) {
    const t = now();
    if (job.late || t <= job.last + job.every + job.grace) return;
    job.late = t;
    const project = job.app ?? "Watchtower";
    await watch.announce({
      project,
      severity: "problem",
      status: "🔴 NOT RUNNING, check it now",
      label: `JOB MISSED: ${name}`,
      means: `${name} has not run since ${clock(job.last, tz, t)}. It should run every ${formatDuration(job.every)}.`,
      todo: "Open the scheduler for it and look at its last run. Anything that depends on it, such as reminders, is not going out.",
      everyone: `Everyone who depends on ${name}`,
      place: { app: project, feature: name },
      how: [["Doing", `Waiting for ${name} to check in`], ["Saw", "Nothing: it did not report in on time"], ["Cause", `Expected by ${clock(job.last + job.every + job.grace, tz, t)} (every ${formatDuration(job.every)} plus ${formatDuration(job.grace)} grace)`], ["Last run", clock(job.last, tz, t)], ["How many", "missed once so far"]],
    });
  }

  async function checkedIn(name: string, every: unknown, grace: unknown, app: unknown) {
    const t = now();
    const before = state.jobs[name];
    if (!before && Object.keys(state.jobs).length >= 200) return;
    const job: JobState = { last: t, every: parseDuration(every, before?.every ?? 86_400_000), grace: parseDuration(grace, before?.grace ?? 600_000), app: clean(app) || before?.app };
    state.jobs[name] = job;
    if (before?.late) {
      await watch.announce({
        project: job.app ?? "Watchtower",
        severity: "note",
        status: "🟢 RUNNING AGAIN",
        label: `JOB BACK: ${name}`,
        means: `${name} ran again at ${clock(t, tz, t)}, after missing since ${clock(before.last, tz, t)}.`,
        todo: "Nothing to fix. Whatever it was meant to send in that time was late or missed.",
        everyone: `Everyone who depends on ${name}`,
        place: { app: job.app, feature: name },
        how: [["Doing", `Waiting for ${name} to check in`], ["Saw", "It checked in"], ["Cause", `It was silent for ${formatDuration(t - before.last)}`], ["Last run before", clock(before.last, tz, t)]],
      });
    }
  }

  // ---- 4. the daily line ---------------------------------------------------------------------------------------------------------
  async function digest(force = false) {
    const t = now();
    const part = (o: Intl.DateTimeFormatOptions, loc = "en-GB") => new Intl.DateTimeFormat(loc, { timeZone: tz, ...o }).format(t);
    const day = part({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA");
    if (!force && (state.digestDay === day || Number(part({ hour: "2-digit", hour12: false })) % 24 < (options.digestHour ?? 8))) return;
    // The very first time there is nothing yet to summarise, so the Monday summary waits for a week that was watched.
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
      names.length ? (down.length ? `❗ Apps down: ${down.join(", ")}` : `Apps checked: ${names.length}, all up (${names.join(", ")})`) : "Apps checked: none set up",
      Object.keys(state.jobs).length ? (late.length ? `❗ Jobs not running: ${late.join(", ")}` : `Jobs: ${Object.keys(state.jobs).length}, all on time`) : "Jobs: none expected",
      quietApps.length ? `Quiet yesterday: ${quietApps.join(", ")}` : "",
      watch.providerStates.size ? (bad.length ? `❗ Providers needing attention: ${bad.map(([k, v]) => `${k.split("|").slice(1).join(" ")} (${v})`).join(", ")}` : `Providers: ${watch.providerStates.size} checks, all ok`) : "Providers: none reported",
    ]);
  }

  async function tick() {
    try {
      await load();
      await adoptOldTopics();
      await drainInbox();
      if (watch.queue.length) await watch.flush();
      await Promise.all(allApps().map((a) => checkApp(a).catch(() => undefined)));
      await forgetGone();
      for (const [name, job] of Object.entries(state.jobs)) await checkJob(name, job).catch(() => undefined);
      await digest();
      prune();
    } finally {
      await save();
    }
  }

  // ---- the address apps talk to: check-ins and provider reports ---------------------------------------------------------------
  async function handle(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/" || /\/health$/.test(url.pathname)) return new Response("Watchtower monitor is running.", { status: 200 });
      const secret = key();
      const cron = process.env.CRON_SECRET;
      const sentKey = request.headers.get("x-watchtower-key") ?? "";
      const keyed = !!secret && safeEqual(sentKey, secret);
      // The check itself: Vercel Cron calls this every five minutes, sending the CRON_SECRET it has been given as a bearer token.
      if (request.method === "GET" && /\/tick$/.test(url.pathname)) {
        const cronOk = !!cron && safeEqual(request.headers.get("authorization") ?? "", `Bearer ${cron}`);
        if (!keyed && !cronOk) return new Response(null, { status: 401 });
        await tick();
        return new Response("Checked.", { status: 200 });
      }
      // What is in the topic list kept in Telegram (names and topic ids only), for the key holder.
      if (request.method === "GET" && /\/topics$/.test(url.pathname)) {
        if (!keyed) return new Response(null, { status: 401 });
        const list = await watch.topics.list();
        return Response.json(list.ok ? { forum: list.forum, topics: list.entries } : { error: list.why }, { status: list.ok ? 200 : 502 });
      }
      // Telegram's own call when somebody taps a button. It proves itself with the secret given when the webhook was set up.
      if (request.method === "POST" && /\/telegram$/.test(url.pathname)) {
        if (!secret || !safeEqual(request.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) return new Response(null, { status: 401 });
        const text = await request.text();
        if (text.length > 20_000) return new Response(null, { status: 413 });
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
        if (text.length > 1000) return new Response(null, { status: 413 });
        const b = JSON.parse(text) as Record<string, unknown>;
        const name = clean(b.app);
        const address = clean(b.url, 300);
        const notify = clean(b.notify, 300);
        const topic = Number(b.topic);
        if (!name || !/^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(address)) return new Response(null, { status: 400 });
        await load();
        const known = state.registered[name]?.url === address || (options.apps ?? []).some((a) => a.name === name);
        if (!known && Object.keys(state.registered).length >= 200) return new Response(null, { status: 429 });
        state.registered[name] = { url: address, at: now(), ...(/^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(notify) ? { notify } : {}), ...(Number.isInteger(topic) && topic > 1 ? { topic } : {}) };
        // Told once, even when the app starts on many servers at the same moment and each of them registers.
        const first = !known && !(options.ignore ?? []).includes(name) && (options.store?.shared ? await options.store.shared.claim(`new-app:${name}`, 14 * 86_400_000) : !announced.has(name));
        announced.add(name);
        if (first) {
          await watch.announce({
            project: name,
            severity: "note",
            status: "🟢 NEW APP, now watched",
            label: "NEW APP WATCHED",
            means: `${name} told Watchtower it exists, so it is now checked every ${formatDuration(checkEveryMs)}.`,
            todo: `Nothing to do. Make sure ${address} answers (the health route).`,
            everyone: `Everyone using ${name}`,
            place: { page: address, feature: "Health check, every 5 minutes" },
            how: [["Doing", "Registering itself when its server started"], ["Saw", "A new app"], ["Cause", "It uses Watchtower and has the monitor's address"], ["How many", "once, the first time"]],
          });
        }
        await save();
        return new Response(null, { status: 204 });
      }
      // One thing that happened in an app, for the digests. With an inbox it is just put there; otherwise it is applied and saved at once.
      if (/\/event$/.test(url.pathname)) {
        const text = await request.text();
        if (text.length > 20_000) return new Response(null, { status: 413 });
        const item = JSON.parse(text) as { type?: string };
        // An alert about to be sent asks two things (is this muted, has this person had trouble before), so it is applied at once and answered.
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
      // An app says it reached somebody, from its own screens.
      if (/\/followup$/.test(url.pathname)) {
        const b = JSON.parse(await request.text()) as { app?: unknown; ids?: unknown };
        if (!clean(b.app) || !Array.isArray(b.ids)) return new Response(null, { status: 400 });
        await load();
        await drainInbox();
        ingest({ type: "done", app: clean(b.app), ids: b.ids.slice(0, 200), at: now() });
        await save();
        return new Response(null, { status: 204 });
      }
      // Once: tells Telegram to send button taps here. POST with the key; the address is the monitor's own.
      if (/\/setup-telegram$/.test(url.pathname)) {
        const answer = await tg("setWebhook", { url: `${url.origin}${url.pathname.replace(/\/setup-telegram$/, "")}/telegram`, secret_token: secret, allowed_updates: ["callback_query", "message"] });
        return new Response(answer?.ok ? "Telegram will now send button taps here." : "Telegram refused. Is TELEGRAM_BOT_TOKEN set on the monitor?", { status: answer?.ok ? 200 : 502 });
      }
      if (/\/provider$/.test(url.pathname)) {
        const text = await request.text();
        if (text.length > 4000) return new Response(null, { status: 413 });
        const b = JSON.parse(text) as Record<string, unknown>;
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

  // Runs for good: a check every five minutes, and the address for check-ins on `port`.
  function start(port = Number(process.env.PORT) || 8787) {
    const server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const c of req) {
          chunks.push(c as Buffer);
          if (chunks.length > 8) break;
        }
        const answer = await handle(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks) }));
        res.writeHead(answer.status, { "content-type": "text/plain" });
        res.end(await answer.text());
      } catch {
        res.writeHead(400).end();
      }
    }).listen(port);
    const every = setInterval(() => void tick(), checkEveryMs);
    void tick();
    return { stop: () => { clearInterval(every); server.close(); } };
  }

  return { tick, handle, digest, start, state: () => state, watch };
}

// The monitor as two Next route handlers, for Vercel, where nothing stays on between requests. In its own small project, at
// app/api/watchtower/[...path]/route.ts:
//   export const { GET, POST } = vercelMonitor({ apps: [...], jobs: {...}, store });
// and in vercel.json:  { "crons": [{ "path": "/api/watchtower/tick", "schedule": "*/5 * * * *" }] }
// GET .../tick is the check (Vercel Cron sends CRON_SECRET); POST .../checkin/<job> and POST .../provider are what the apps call, with the
// WATCHTOWER_MONITOR_KEY secret. Set WATCHTOWER_MONITOR_URL in each app to https://<the monitor>/api/watchtower.
export function vercelMonitor(options: MonitorOptions) {
  const monitor = createMonitor(options);
  const route = (request: Request) => monitor.handle(request);
  return { GET: route, POST: route, monitor };
}
