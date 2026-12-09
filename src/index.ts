// Watchtower: where a problem is written down so it can be found in the host's logs, and sent to a Telegram chat when one is set up.
// One line of JSON each, starting with a word to search for: [error] something broke, [rejected] a request was refused as invalid,
// [browser] a page crashed on somebody's phone. Nothing a customer typed goes in: only where it happened, the field that was
// refused and the message. No dependencies, and nothing here needs Node, so it also runs on the edge.

import { createRegistry, looksLikeAddress, type Registry, type Tg } from "./registry.js";

export type Kind = "error" | "rejected" | "browser" | "slow";

export interface WatchtowerOptions {
  // Default: the TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID environment variables. Without both, nothing is sent and the logs still get everything.
  token?: string;
  chatId?: string;
  // The app's name, the first word of every alert and the name of its Telegram topic (for example "Passa"). Pass the app's own site name, such as
  // siteConfig.name or the metadata applicationName. If none is given, WATCHTOWER_APP, then the "name" in the app's package.json. It is never taken
  // from the deployment's address, host or VERCEL_URL: those change with every deploy, and so would the name.
  app?: string;
  // The same problem is sent once, then counted, and mentioned again after this long. Default five minutes.
  quietMs?: number;
  // The most messages that go out in a minute from one server. Default 12.
  perMinute?: number;
  // Says who was affected and where, so the owner knows who to reach out to. Called when a problem is reported, inside the request that
  // caused it, so it can read the signed in person and the shop from the request. Each entry is a label and a value, shown in the
  // message in the order given ({ Shop: "Ama's Gadgets", Person: "Ama Mensah", Email: "ama@example.com" }). The first entry is the one the
  // problem is counted by when it repeats, so a person is named once and the others are listed as "also". It is given a second and a half,
  // and when it fails or is slow the message goes out without it. A who given with one alert (extra.who) wins over this for that alert.
  who?: () => WatchWho | undefined | Promise<WatchWho | undefined>;
  // Plain-words explanations of this app's own problems, looked at before the common ones in KNOWN.
  explain?: Explanation[];
  // Pages and API routes slower than this are reported as a note (reportSlow, timed). Default 5000 (five seconds).
  slowMs?: number;
  // The same slow route is mentioned once, then counted, and mentioned again after this long. Default 30 minutes.
  slowQuietMs?: number;
  // When Telegram cannot be reached the alert is kept and tried again after each of these waits (ms). Default 30s, 1m, 2m, 5m, 10m.
  retryMs?: number[];
  // Where times in messages are shown ("14:00"). Default "UTC".
  timeZone?: string;
  // The address and secret of the outside monitor (watchtower-monitor), for checkIn and provider reports. Default: the
  // WATCHTOWER_MONITOR_URL and WATCHTOWER_MONITOR_KEY environment variables. Without them those two do nothing outside this process.
  monitorUrl?: string;
  monitorKey?: string;
  // The app's health address, which register() tells the monitor. Default: WATCHTOWER_HEALTH_URL, else https://<the app's production address>/api/health.
  healthUrl?: string;
  // How much each alert matters (Phase 3). Called when an alert is worked out; whatever it returns wins over the guess, and loses to an
  // explicit extra.severity and to the severity of an Explanation. Return nothing to leave it to the guess.
  severity?: (info: { kind: Kind; where: string; message: string; status: WatchStatus }) => Severity | undefined;
  // Between these hours (in timeZone, default Africa/Accra) only urgent alerts are sent at once; the rest are kept for the morning digest.
  // Default 22 to 7. `false` turns it off. This needs the monitor (monitorUrl and monitorKey), which keeps what waits; without one nothing
  // can be kept safely, so alerts are sent at once, as before.
  quietHours?: { from: number; to: number } | false;
  // Topics need no setup: the first time an app speaks, Watchtower looks its name up in a list it keeps in Telegram itself (a pinned message in the
  // group's General topic) and posts in that topic, making the topic once if the app is not there. `topicId` (or WATCHTOWER_TOPIC_ID, or the older
  // TELEGRAM_TOPIC_ID) is optional: an app that already has a topic keeps it, and it is added to the list. WATCHTOWER_TOPIC_ID=none turns topics off.
  topicId?: number;
  // How long to wait, in milliseconds, before checking that nobody else made the same app's topic at the same moment. Default 600.
  topicSettleMs?: number;
  // For the monitor itself: the topic an app already uses (the apps tell it when they register). A number is kept and added to the list, null
  // means no topic at all (the monitor's own messages), undefined means look it up in the list. Apps do not set this.
  topicFor?: (project: string) => number | null | undefined | Promise<number | null | undefined>;
  recorder?: (event: WatchEvent) => void | AlertAnswer | Promise<void | AlertAnswer>;
  // Where the monitor sends "it is fixed" messages for this app (see notifyHandler). Default: WATCHTOWER_NOTIFY_URL, else
  // https://<the app's production address>/api/watchtower/notify.
  notifyUrl?: string;
  // For tests: the clock (ms) used for quiet hours.
  now?: () => number;
  // For tests: stands in for fetch when talking to Telegram.
  fetch?: typeof fetch;
}

// How much an alert matters, and so how loudly it is sent:
//   urgent:  people cannot sign in, pay or get their messages, or the site is down. Sent at once, day and night.
//   problem: something broke for some people. Sent at once by day, kept for the morning digest at night.
//   note:    a customer's mistake, a slow page, something that passed by itself. Kept for the morning digest at night.
export type Severity = "urgent" | "problem" | "note";

// What an app tells the monitor each time something happens, so the digests can say what broke, how many were hit and who still needs a call.
export type WatchEvent =
  | { type: "event"; app: string; key: string; title: string; tell?: string; severity: Severity; kind: string; held: boolean; at: number; people: { id: string; who: WatchWho }[] }
  | { type: "alert"; app: string; id: string; key: string; ids: string[]; people: WatchWho[]; at: number }
  | { type: "done"; app: string; ids: string[]; at: number };

// What the monitor answers when an alert is about to be sent: whether somebody muted this problem, and how many problems in the last
// 30 days each listed person has had (this one included), so the alert can say "third problem in 30 days".
export interface AlertAnswer {
  muted?: boolean;
  repeats?: Record<string, number>;
}

// A person an alert is about: short labelled text values, for example { Name, Role, Shop, Phone, WhatsApp, Email, Account, Open }.
// In Telegram, Phone is a tap-to-call link, WhatsApp and Open are links and Email is a mailto link; everything else is plain text.
// Each value is cut to 200 characters. Account (else Phone) is what tells one person from another when a failure repeats.
export type WatchWho = Record<string, string | undefined>;
export type Who = WatchWho;

// What reportError accepts as its third argument. Anything else in it is written to the logs and never sent to Telegram.
export type WatchExtra = Record<string, unknown> & {
  // The person this alert is about. Wins over setWho for this alert.
  who?: WatchWho;
  // Several people hit by one failure, shown as a list (up to 10, then "and N more").
  affected?: WatchWho[];
  // How much this alert matters: "urgent", "problem" or "note". Without it Watchtower guesses from the error (see Severity).
  severity?: Severity;
  // How to name the problem to the customer if you later tell them it is fixed: "with your order messages" gives "the problem with your order
  // messages is fixed". Short words of your own, never anything a customer typed.
  tell?: string;
  // Sets the Where block exactly. Whatever is left out is filled in from the report's `where`, the request and the stack.
  where?: WatchPlace | string;
};

// Where it happened: the app, the page or screen, the feature or route, and the file and function in our code. Each is cut to 200 characters.
export interface WatchPlace {
  App?: string;
  Page?: string;
  Feature?: string;
  Code?: string;
}

// What an alert says on its first line, so the owner knows at a glance whether to pick up the phone:
//   stuck:   they could not do what they came to do, so reach out now (🔴)
//   trouble: they hit a problem but can carry on, such as after a refresh; a short check-in helps (🟡)
//   blip:    it passed by itself, such as a database hiccup; no call needed (🔵)
//   info:    nothing for the person to do, such as a form turned away; for the record (🟢)
// A trouble, blip or info that keeps happening (five times, or three people) is shown as "spreading" (🟠): fix the app first, then reach everyone listed.
export type WatchStatus = "stuck" | "trouble" | "blip" | "info";

// A provider check: fine, needs attention soon, or hurting customers now.
export type ProviderState = "ok" | "warning" | "problem";

// A problem put in plain words: what it means for the person it happened to, and what to do about it. A message that matches one of these
// leads with those two lines, and the technical part follows underneath for whoever fixes it.
export interface Explanation {
  match: RegExp;
  means: string;
  // What it means for the person. Default "stuck". See WatchStatus.
  status?: WatchStatus;
  // How much it matters. Default: worked out from the status, and raised to urgent for sign in, payments and messages.
  severity?: Severity;
  // How to name this problem to the customer in "it is fixed" messages, for example "with your order messages".
  tell?: string;
  todo?: string;
}

// The common ones, so an alert reads as a sentence and not as a stack of code. An app adds its own through the `explain` option, which is looked at first.
export const KNOWN: Explanation[] = [
  {
    match: /removeChild|insertBefore|not a child of this node/i,
    status: "trouble",
    means: "The page stopped because the phone's own translator, or an add-on, rewrote the words on it.",
    todo: "Ask them to switch off Translate (or open the page in another browser) and try again.",
  },
  {
    match: /ChunkLoadError|Loading chunk .* failed|dynamically imported module/i,
    status: "trouble",
    means: "Their phone was holding an old copy of the app from before an update and could not load a part of the new one.",
    todo: "Ask them to refresh the page. Nothing is broken on our side.",
  },
  {
    match: /hydrat/i,
    status: "trouble",
    means: "The page looked different when it reached their phone from how we sent it, often because of a translator or an add-on.",
    todo: "Ask them to refresh, or to switch off Translate, and try again.",
  },
  {
    match: /FormData|Unexpected end of form|body.*(aborted|cut off)|premature close/i,
    status: "trouble",
    means: "Something they were sending was cut off on the way, usually a weak connection.",
    todo: "Ask them to try again, on better signal or Wi-Fi.",
  },
  {
    match: /MongoServerSelection|MongoNetwork|MongoTimeout|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i,
    status: "blip",
    means: "The database did not answer for a moment.",
    todo: "It usually passes by itself. If it keeps coming, look at the database.",
  },
  {
    match: /Cannot read propert|is not a function|is not defined|undefined is not an object/i,
    means: "A mistake in our own code: a screen asked for something that was not there. It is not their fault.",
    todo: "Tell them we are on it, and send this whole message to whoever builds the app.",
  },
];

export interface Issue {
  path: (string | number)[];
  message: string;
}

export const cut = (text: unknown, max: number) => String(text ?? "").slice(0, max);
const MAX_VALUE = 200;
const MAX_LABEL = 40;
const MAX_FIELDS = 12;
const MAX_LISTED = 10;
const MAX_MESSAGE = 3800;

// What Telegram is told is HTML, so anything a person or a failure can put in a value is escaped before it is placed in the message.
export const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (text: string) => esc(text).replace(/"/g, "&quot;");
const link = (href: string, text: string) => `<a href="${attr(href)}">${esc(text)}</a>`;
const plainOf = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// Anything that is not short text is dropped, so a who can only ever carry labelled words.
function cleanWho(raw: unknown): WatchWho | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: WatchWho = {};
  let count = 0;
  try {
    for (const [key, v] of Object.entries(raw)) {
      if (count >= MAX_FIELDS) break;
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") continue;
      const label = key.slice(0, MAX_LABEL).trim();
      const value = String(v).slice(0, MAX_VALUE).trim();
      if (!label || !value || label === "__proto__") continue;
      out[label] = value;
      count += 1;
    }
  } catch {
    // A who that cannot be read is no who.
  }
  return count ? out : undefined;
}

const PLACE_KEYS = ["App", "Page", "Feature", "Code"] as const;
function cleanPlace(raw: unknown): WatchPlace | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: WatchPlace = {};
  try {
    for (const [key, v] of Object.entries(raw)) {
      const name = PLACE_KEYS.find((k) => k.toLowerCase() === key.toLowerCase());
      if (!name || (typeof v !== "string" && typeof v !== "number")) continue;
      const value = String(v).slice(0, MAX_VALUE).trim();
      if (value) out[name] = value;
    }
  } catch {
    // A place that cannot be read is no place.
  }
  return Object.keys(out).length ? out : undefined;
}

// The first line of the stack that is in our own code, as "function in file:line". Frames from node_modules and from Node itself are skipped.
function codeOf(stack: unknown): string | undefined {
  const cwd = typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "";
  for (const raw of String(stack ?? "").split("\n").slice(1)) {
    if (/node_modules|node:|\(native\)|<anonymous>$/.test(raw)) continue;
    const m = raw.match(/^\s*at\s+(?:(.*?)\s+\()?(.*?):(\d+):\d+\)?\s*$/) ?? raw.match(/^\s*(.*?)@(.*?):(\d+):\d+\s*$/);
    if (!m) continue;
    const where = (m[2] ?? "").replace(/^file:\/\//, "").replace(cwd && cwd !== "/" ? `${cwd}/` : "\0", "");
    const fn = (m[1] || "").trim();
    return cut(`${fn ? `${fn} in ` : ""}${where}:${m[3]}`, MAX_VALUE);
  }
  return undefined;
}

const pick = (who: WatchWho, label: string) => Object.entries(who).find(([k]) => k.toLowerCase() === label)?.[1];

// One person is told from another by Account, else Phone. A who with neither has no identity and is only listed by its first two values.
function idOf(who: WatchWho): string | undefined {
  const account = pick(who, "account");
  if (account) return `a:${account.toLowerCase()}`;
  const phone = pick(who, "phone");
  if (phone) return `p:${phone.replace(/\D/g, "") || phone.toLowerCase()}`;
  return undefined;
}

// A value that is a way to reach the person becomes a tappable link, when it looks right; otherwise it is plain text.
export function reach(label: string, value: string): string | undefined {
  const name = label.toLowerCase();
  const digits = value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  const web = /^https?:\/\/[^\s<>"]+$/i.test(value);
  if (name === "phone" && /\d{5,}/.test(digits)) return link(`tel:${digits}`, value);
  if (name === "whatsapp") {
    if (web) return link(value, value);
    if (/\d{5,}/.test(digits)) return link(`https://wa.me/${digits.replace("+", "")}`, value);
  }
  if (name === "open" && web) return link(value, value);
  if (name === "email" && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(value)) return link(`mailto:${value}`, value);
  return undefined;
}

export const whoLines = (who: WatchWho) => Object.entries(who).filter(([, v]) => !!v).map(([k, v]) => `${esc(k)}: ${reach(k, v as string) ?? esc(v as string)}`);

export const LEVEL: Record<WatchStatus, string> = {
  stuck: "🔴 STUCK, reach out now",
  trouble: "🟡 HAD TROUBLE, check in with them",
  blip: "🔵 BLIP, passed, no call needed",
  info: "🟢 FOR INFO, nothing to do",
};

// "30s", "5m", "1h", "2d", or a number of milliseconds.
export function parseDuration(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  const m = String(value ?? "").trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
  if (!m) return fallback;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[(m[2] ?? "ms").toLowerCase() as "ms"];
  return Math.round(Number(m[1]) * unit) || fallback;
}

// "12 minutes", "1 hour 5 minutes", "2 days 3 hours".
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "less than a minute";
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}` : plural(hours, "hour");
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${plural(days, "day")} ${plural(hours % 24, "hour")}` : plural(days, "day");
}

// "14:00" for today, "8 Dec 14:00" for another day.
export function clock(ms: number, timeZone = "UTC", now = Date.now()): string {
  try {
    const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o });
    const time = f({ hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);
    const day = f({ year: "numeric", month: "numeric", day: "numeric" });
    return day.format(ms) === day.format(now) ? time : `${f({ day: "numeric", month: "short" }).format(ms)} ${time}`;
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

export const SEVERITY_LABEL: Record<Severity, string> = { urgent: "🚨 URGENT", problem: "⚠️ PROBLEM", note: "📝 NOTE" };

// Sign in, payments and messages are what people cannot do without, so a real failure there is urgent. The words are looked for in the
// route and the page first; in the message itself only the unmistakable ones, so "error message" never counts.
const CRITICAL_PLACE = /sign.?in|sign.?up|log.?in|auth|session|otp|password|verify|checkout|payment|\bpay\b|charge|paystack|stripe|flutterwave|momo|webhook|sms|whatsapp|\bmail|message|inbox|notif|reminder/i;
const CRITICAL_TEXT = /paystack|stripe|flutterwave|payment|\botp\b|sign.?in|log.?in|sms|whatsapp/i;

// The guess, when nobody set it: a customer's mistake, a slow page and something that passed by itself are notes; a real failure that
// stopped someone is a problem, or urgent when it was sign in, a payment or a message.
function guessSeverity(kind: Kind, status: WatchStatus, where: string, page: string, message: string): Severity {
  if (kind === "slow" || kind === "rejected" || status === "blip" || status === "info") return "note";
  return CRITICAL_PLACE.test(`${where} ${page}`) || CRITICAL_TEXT.test(message) ? "urgent" : "problem";
}

const ORDINAL: Record<number, string> = { 2: "Second", 3: "Third", 4: "Fourth", 5: "Fifth", 6: "Sixth", 7: "Seventh", 8: "Eighth", 9: "Ninth", 10: "Tenth" };

// The buttons under an alert that names people (Telegram allows web links in buttons, not phone links, so Call sends the numbers as a message).
function keyboardFor(id: string, people: WatchWho[], severity: Severity): unknown {
  if (!people.length) return undefined;
  const wa = (w: WatchWho) => {
    const v = pick(w, "whatsapp");
    if (v && /^https?:\/\/[^\s<>"]+$/i.test(v)) return v;
    const d = (v ?? pick(w, "phone") ?? "").replace(/\D/g, "");
    return d.length >= 7 ? `https://wa.me/${d}` : undefined;
  };
  const open = (w: WatchWho) => {
    const v = pick(w, "open");
    return v && /^https:\/\/[^\s<>"]+$/i.test(v) ? v : undefined;
  };
  // Two to a row, so every label fits on a phone.
  const all: unknown[] = [];
  if (people.some((w) => /\d{5,}/.test(pick(w, "phone") ?? pick(w, "whatsapp") ?? ""))) all.push({ text: "📞 Call", callback_data: `ca:${id}` });
  const was = people.map(wa).filter((x): x is string => !!x);
  if (was.length) all.push(people.length === 1 ? { text: "💬 WhatsApp", url: was[0] } : { text: "💬 WhatsApp", callback_data: `wa:${id}` });
  const opens = people.map(open).filter((x): x is string => !!x);
  if (opens.length) all.push(people.length === 1 ? { text: "🔗 Admin", url: opens[0] } : { text: "🔗 Admin", callback_data: `op:${id}` });
  if (severity !== "note") all.push({ text: "📱 Contacted", callback_data: `st:c:${id}` }, { text: "✅ Handled", callback_data: `st:h:${id}` }, { text: "🛠 Fixed", callback_data: `fx:${id}` });
  all.push({ text: "🔕 Mute 1h", callback_data: `mu:${id}` });
  const rows: unknown[][] = [];
  for (let i = 0; i < all.length; i += 2) rows.push(all.slice(i, i + 2));
  return { inline_keyboard: rows };
}

const SEVERITIES: Severity[] = ["urgent", "problem", "note"];
const asSeverity = (v: unknown): Severity | undefined => (SEVERITIES.includes(v as Severity) ? (v as Severity) : undefined);

function hourIn(ms: number, timeZone: string): number {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false }).format(ms)) % 24;
  } catch {
    return new Date(ms).getUTCHours();
  }
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s`;
const row = (label: string, value: string) => `${label}: ${esc(value)}`;

// The Who block, then the people listed under it, kept to a size that leaves room for the rest of the message. Whoever does not fit is
// counted ("and N more"), never dropped silently.
function peopleRows(o: { who?: WatchWho; everyone?: string; affected?: WatchWho[]; pending?: WatchWho[]; more?: number }): string[] {
  let listRoom = 1500;
  const block = (list: WatchWho[], more: number, title: string): string[] => {
    const shown: string[] = [];
    for (const w of list.slice(0, MAX_LISTED)) {
      const lines: string[] = [];
      for (const l of whoLines(w)) {
        if (l.length + 1 > listRoom) break;
        lines.push(l);
        listRoom -= l.length + 1;
      }
      if (!lines.length) break;
      shown.push(lines.join("\n"));
      listRoom -= 1;
    }
    const total = list.length + more;
    const left = total - shown.length;
    return total ? [`${title} (${total}):`, ...(shown.length ? [shown.join("\n\n")] : []), left > 0 ? `and ${left} more` : ""] : [];
  };
  const whoRows: string[] = [];
  if (o.who) {
    let whoRoom = 1200;
    const lines: string[] = [];
    for (const l of whoLines(o.who)) {
      if (lines.length && whoRoom < l.length) break;
      lines.push(l);
      whoRoom -= l.length + 1;
    }
    whoRows.push("Who:", ...lines);
  }
  return [...(whoRows.length ? whoRows : ["Who:", o.everyone ? esc(o.everyone) : "Not known"]), ...block(o.affected ?? [], 0, "Affected"), ...block(o.pending ?? [], o.more ?? 0, "Also affected")];
}

// The first thing on an alert: who to get in touch with, on one line each, with the number to tap. Everything else folds away under it.
const waLink = (v: string): string | undefined => {
  if (/^https?:\/\/[^\s<>"]+$/i.test(v)) return link(v, "WhatsApp");
  const d = v.replace(/\D/g, "");
  return d.length >= 7 ? link(`https://wa.me/${d}`, "WhatsApp") : undefined;
};
function contactLine(w: WatchWho): string {
  const name = pick(w, "name") ?? Object.entries(w).find(([k, v]) => !!v && k.toLowerCase() !== "repeat")?.[1] ?? "someone";
  const phone = pick(w, "phone");
  const wa = pick(w, "whatsapp");
  const parts = [esc(name)];
  if (phone) parts.push(reach("phone", phone) ?? esc(phone));
  if (wa) parts.push(waLink(wa) ?? esc(wa));
  // How they asked to be reached ("texts on 024...", "do not call") is the one thing to read before you ring, so it stays on top.
  const prefers = pick(w, "how they like to be reached");
  if (prefers) parts.push(`prefers: ${esc(cut(prefers, 60))}`);
  return `👤 ${parts.join(" · ")}`;
}
function peopleLines(o: { who?: WatchWho; extra?: WatchWho[]; more?: number; everyone?: string }): string[] {
  const all = [...(o.who ? [o.who] : []), ...(o.extra ?? [])];
  if (!all.length) return [o.everyone ? `👤 ${esc(o.everyone)}` : "👤 Not known"];
  const rows: string[] = [];
  for (const w of all.slice(0, 3)) {
    rows.push(contactLine(w));
    const again = pick(w, "repeat");
    if (again) rows.push(`   ⚠️ ${esc(again)}`);
  }
  const left = Math.max(0, all.length - 3) + (o.more ?? 0);
  if (left) rows.push(`and ${left} more (📞 Call or Details show everyone)`);
  return rows;
}

// A short top, the rest folded under "Details" (Telegram shows an expandable block; a client that cannot shows it all).
export function folded(top: string[], details: string[], stack?: unknown): string {
  const head = top.filter(Boolean).join("\n");
  return `${head}\n<blockquote expandable>${fit(["Details:", ...details], stack, Math.max(600, MAX_MESSAGE - head.length - 60))}</blockquote>`;
}

function placeRows(o: { app: string; page?: string; others?: string[]; feature?: string; code?: string }): string[] {
  const others = o.others ?? [];
  return [
    "Where:",
    row("App", o.app),
    `Page: ${o.page ? esc(o.page) : "not known"}`,
    others.length ? `Also seen on: ${esc(others.slice(0, MAX_LISTED).join(", "))}${others.length > MAX_LISTED ? ` and ${others.length - MAX_LISTED} more` : ""}` : "",
    `Feature: ${o.feature ? esc(o.feature) : "not known"}`,
    `Code: ${o.code ? esc(o.code) : "not known"}`,
  ];
}

// One message is at most 3800 characters: the technical part gives way first, then the last lines.
export function fit(rows: string[], stack?: unknown, max = MAX_MESSAGE): string {
  const head = rows.filter(Boolean);
  while (head.join("\n").length > max && head.length > 3) head.pop();
  let tail = "";
  if (stack) {
    const space = max - head.join("\n").length - 2;
    for (let n = 900; n >= 40; n = Math.floor(n * 0.8)) {
      const text = esc(cut(stack, n));
      if (text.length <= space) {
        tail = `\n\n${text}`;
        break;
      }
    }
  }
  return head.join("\n") + tail;
}

const env = (name: string): string | undefined => (typeof process !== "undefined" ? process.env?.[name] : undefined);

// One registry (and one memory of topics) per bot and group in this process, however many times Watchtower is started in it.
const sendDefault = (...args: Parameters<typeof fetch>) => fetch(...args);
const registries = new WeakMap<object, Map<string, Registry>>();
let packageName: string | null | undefined;
// The "name" in the app's package.json, made readable ("my-shop" becomes "My Shop"). Only where Node can read it; never an address.
function nameFromPackage(): string | undefined {
  if (packageName === undefined) {
    packageName = null;
    try {
      const fs = (globalThis as { process?: { getBuiltinModule?: (id: string) => { readFileSync(p: string, e: string): string } | undefined; cwd?: () => string } }).process;
      const mod = fs?.getBuiltinModule?.("node:fs");
      const raw = (JSON.parse(mod?.readFileSync(`${fs?.cwd?.() ?? "."}/package.json`, "utf8") ?? "{}") as { name?: unknown }).name;
      const base = typeof raw === "string" ? (raw.split("/").pop() ?? "") : "";
      const pretty = base.replace(/[-_]+/g, " ").trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());
      if (pretty && !looksLikeAddress(pretty)) packageName = pretty;
    } catch {
      packageName = null;
    }
  }
  return packageName ?? undefined;
}

export function createWatchtower(options: WatchtowerOptions = {}) {
  const token = () => options.token ?? env("TELEGRAM_BOT_TOKEN");
  const chat = () => options.chatId ?? env("TELEGRAM_CHAT_ID");
  const quietMs = options.quietMs ?? 5 * 60_000;
  const perMinute = options.perMinute ?? 12;
  const send = options.fetch ?? sendDefault;
  const named = () => options.app ?? env("WATCHTOWER_APP") ?? nameFromPackage();
  const app = () => named() ?? "Unnamed app";

  // Each server keeps its own count, which is enough to stop one bug on a busy shop being a flood. For each problem it also keeps who it
  // happened to: the people already named in a message (shown), and those not named yet because their repeat was held back (pending).
  type Seen = { sentAt: number; held: number; shown: Set<string>; pending: Map<string, WatchWho>; more: number; legacy: string[]; pages: string[]; max: number };
  type Person = { who: WatchWho; id?: string; text: string };
  const seen = new Map<string, Seen>();
  let whoFn = options.who;
  let windowStart = 0;
  let sentInWindow = 0;

  // Who it happened to, in one short text, for a person with no account or phone to be told apart by.
  const textOf = (who: WatchWho) => Object.values(who).filter((v): v is string => !!v).slice(0, 2).join(", ");

  function room(): boolean {
    const now = Date.now();
    if (now - windowStart > 60_000) {
      windowStart = now;
      sentInWindow = 0;
    }
    if (sentInWindow >= perMinute) return false;
    sentInWindow += 1;
    return true;
  }

  type Turn = { send: boolean; again: boolean; held: number; pending: WatchWho[]; more: number; legacy: string[]; pages: string[]; max: number };
  const none: Turn = { send: false, again: false, held: 0, pending: [], more: 0, legacy: [], pages: [], max: 0 };

  // Held back: counted, and anyone not yet named is kept so the next message can name them.
  function hold(entry: Seen, persons: Person[], page?: string, ms = 0) {
    entry.held += 1;
    stats.counted += 1;
    entry.max = Math.max(entry.max, ms);
    if (page && !entry.pages.includes(page) && entry.pages.length < 100) entry.pages.push(page);
    for (const p of persons) {
      if (p.id) {
        if (entry.shown.has(p.id) || entry.pending.has(p.id)) continue;
        if (entry.pending.size < 200) entry.pending.set(p.id, p.who);
        else entry.more += 1;
      } else if (p.text && !entry.legacy.includes(p.text) && entry.legacy.length < 6) entry.legacy.push(p.text);
    }
  }

  function allowed(key: string, persons: Person[], page?: string, o: { ms?: number; immediate?: boolean; quiet?: number } = {}): Turn {
    const now = Date.now();
    const ms = o.ms ?? 0;
    const before = seen.get(key);
    const ids = new Set(persons.flatMap((p) => (p.id ? [p.id] : [])));
    const take = (entry: Seen, again: boolean): Turn => {
      const turn: Turn = { send: true, again, held: entry.held, pending: [...entry.pending].filter(([id]) => !ids.has(id)).map(([, who]) => who), more: entry.more, legacy: entry.legacy, pages: [...new Set([...(page ? [page] : []), ...entry.pages])], max: Math.max(entry.max, ms) };
      return turn;
    };
    if (before && now - before.sentAt < (o.quiet ?? quietMs)) {
      // The same failure again. Somebody not named yet is never counted away: they are sent at once, as a repeat from a new person.
      const fresh = o.immediate !== false && persons.some((p) => p.id && !before.shown.has(p.id));
      if (fresh && room()) {
        const turn = take(before, true);
        before.held = 0;
        before.pending = new Map();
        before.more = 0;
        before.legacy = [];
        before.pages = page ? [page] : [];
        before.max = ms;
        for (const id of ids) before.shown.add(id);
        return turn;
      }
      hold(before, persons, page, ms);
      return none;
    }
    if (!room()) {
      if (before) hold(before, persons, page, ms);
      return none;
    }
    const turn = take(before ?? { sentAt: 0, held: 0, shown: new Set(), pending: new Map(), more: 0, legacy: [], pages: [], max: 0 }, false);
    seen.set(key, { sentAt: now, held: 0, shown: ids, pending: new Map(), more: 0, legacy: [], pages: page ? [page] : [], max: ms });
    // The list of what has been seen does not grow without end.
    if (seen.size > 200) {
      for (const k of seen.keys()) {
        seen.delete(k);
        if (seen.size <= 100) break;
      }
    }
    return turn;
  }

  async function resolveWho(): Promise<WatchWho | undefined> {
    if (!whoFn) return undefined;
    try {
      return cleanWho(await Promise.race([Promise.resolve(whoFn()), new Promise<undefined>((done) => setTimeout(() => done(undefined), 1500))]));
    } catch {
      return undefined;
    }
  }

  // What has happened since the last digest, so the daily line proves Watchtower works and shows what it could not deliver.
  const stats = { sent: 0, counted: 0, late: 0, failed: 0, slow: 0, providers: 0, held: 0, since: Date.now() };
  const tz = () => options.timeZone ?? "UTC";
  const clockNow = () => options.now?.() ?? Date.now();
  const retryMs = options.retryMs ?? [30_000, 60_000, 120_000, 300_000, 600_000];
  type Queued = { html: string; first: number; failures: number; thread?: number; project?: string; markup?: unknown };
  const queue: Queued[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const monitorBase = () => (options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL"))?.replace(/\/$/, "");
  const monitorKey = () => options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "";

  // ---- Phase 3: how much an alert matters, when it may wake the owner, and which topic it goes to --------------------------------------

  // Quiet hours: between `from` and `to` (default 22:00 and 07:00 Accra time) only urgent alerts go out at once.
  function quietNow(): boolean {
    const q = options.quietHours;
    if (q === false) return false;
    const { from, to } = q ?? { from: 22, to: 7 };
    const h = hourIn(clockNow(), options.timeZone ?? "Africa/Accra");
    return from <= to ? h >= from && h < to : h >= from || h < to;
  }

  // What waits for the morning is kept by the monitor, so it can only wait where there is one.
  const canKeep = () => !!options.recorder || !!(monitorBase() && monitorKey());

  // Tells the monitor what happened so the digests can count it. Never throws, never waits for the answer.
  let recMinute = 0;
  let recCount = 0;
  function record(event: WatchEvent) {
    try {
      if (options.recorder) {
        keepAlive(Promise.resolve(options.recorder(event)).catch(() => undefined));
        return;
      }
      const base = monitorBase();
      if (!base || !monitorKey()) return;
      const t = Date.now();
      if (t - recMinute > 60_000) {
        recMinute = t;
        recCount = 0;
      }
      if (++recCount > 120) return; // a flood is counted by the repeats, not by 120 calls a minute
      keepAlive(send(`${base}/event`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify(event), signal: AbortSignal.timeout(4000) }).catch(() => undefined));
    } catch {
      // Recording must never be the reason a request fails.
    }
  }

  // Asks the monitor something and waits a moment for the answer: whether this alert is muted, and how often these people have had trouble.
  // Without an answer the alert is simply sent.
  async function ask(event: WatchEvent): Promise<AlertAnswer | undefined> {
    try {
      if (options.recorder) {
        const got = await Promise.race([Promise.resolve(options.recorder(event)), new Promise<undefined>((done) => setTimeout(() => done(undefined), 2500))]);
        return got && typeof got === "object" ? (got as AlertAnswer) : undefined;
      }
      const base = monitorBase();
      if (!base || !monitorKey()) return undefined;
      const res = await send(`${base}/event`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify(event), signal: AbortSignal.timeout(2500) });
      if (!res || res.ok === false) return undefined;
      const body = (await res.json()) as AlertAnswer;
      return body && typeof body === "object" ? body : undefined;
    } catch {
      return undefined;
    }
  }

  // Topics need no setup. An older setting for this app's topic (topicId, WATCHTOWER_TOPIC_ID, TELEGRAM_TOPIC_ID) is still honoured and is added
  // to the list; otherwise the app is looked up in the list Watchtower keeps in Telegram (src/registry.ts), and its topic is made once if it is
  // not there yet. A group without topics, or Telegram failing, means General, and in the second case the message says why.
  const fixedTopic = (): number | undefined => {
    const v = options.topicId ?? Number(env("WATCHTOWER_TOPIC_ID") ?? env("TELEGRAM_TOPIC_ID"));
    return Number.isInteger(v) && v > 1 ? v : undefined;
  };
  const noTopicsHere = () => /^(none|off|0)$/i.test(env("WATCHTOWER_TOPIC_ID") ?? "");
  const registry = (): Registry | undefined => {
    const t = token();
    const c = chat();
    if (!t || !c || !/^-100/.test(String(c))) return undefined;
    let byChat = registries.get(send);
    if (!byChat) registries.set(send, (byChat = new Map()));
    const k = `${t}|${c}`;
    let r = byChat.get(k);
    if (!r) {
      const tg: Tg = async (method, body) => {
        const res = await send(`https://api.telegram.org/bot${t}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
        try {
          return (await res.json()) as Awaited<ReturnType<Tg>>;
        } catch {
          return { ok: false, description: `Telegram answered ${res.status} with nothing readable` };
        }
      };
      byChat.set(k, (r = createRegistry(tg, c, { settleMs: options.topicSettleMs })));
    }
    return r;
  };
  async function topicOf(project: string): Promise<{ thread?: number; why?: string }> {
    try {
      const reg = registry();
      if (noTopicsHere()) return {};
      if (!reg) return project === app() && fixedTopic() ? { thread: fixedTopic() } : {};
      let known: number | undefined;
      if (options.topicFor) {
        const v = await options.topicFor(project);
        if (v === null) return {};
        known = v;
      } else if (project === app()) known = fixedTopic();
      // The monitor still watches apps that once registered under their web address: they stay in General, quietly, until they register by name.
      if (options.topicFor && looksLikeAddress(project)) return {};
      if (project === "Unnamed app" || looksLikeAddress(project)) return { why: "this app has no name of its own (pass its site name to Watchtower), so it has no topic" };
      const r = await reg.ensure(project, { known });
      return { thread: r.id, why: r.why };
    } catch {
      return { why: "could not look up the topic" };
    }
  }

  // A topic that was deleted: the alert still goes to General, the list is read again next time, and it is said in the logs.
  function topicBad(project: string | undefined, id: number) {
    try {
      if (project) registry()?.forget(project);
      console.warn(`[watchtower] the Telegram topic ${id} for ${project ?? "this app"} does not exist any more: alerts go to General for now`);
    } catch {
      // Not worth a second problem.
    }
  }

  // One try at Telegram. The message is HTML so a phone number can be tapped; if Telegram refuses it, the same words go again as plain
  // text, which still reaches the owner (Telegram makes phone numbers in plain text tappable too). `retry` says whether trying again can help.
  // With a topic it is sent there; if the topic has been deleted it goes to the main chat instead, and the topic is forgotten.
  async function deliver(html: string, o: { thread?: number; project?: string; markup?: unknown } = {}): Promise<{ ok: boolean; retry: boolean; why: string }> {
    const t = token();
    const c = chat();
    const attempt = async (text: string, parse: boolean, thread?: number, markup: unknown = o.markup) => {
      try {
        const res = await send(`https://api.telegram.org/bot${t}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: c, text, ...(parse ? { parse_mode: "HTML" } : {}), ...(thread ? { message_thread_id: thread } : {}), ...(markup ? { reply_markup: markup } : {}), disable_web_page_preview: true }),
          signal: AbortSignal.timeout(4000),
        });
        if (!(res && res.ok === false)) return { ok: true, retry: false, why: "", threw: false, status: 200 };
        return { ok: false, retry: res.status >= 500 || res.status === 429, why: `Telegram answered ${res.status}`, threw: false, status: res.status };
      } catch (e) {
        return { ok: false, retry: true, why: `could not reach Telegram (${cut((e as Error)?.name ?? e, 60)})`, threw: true, status: 0 };
      }
    };
    const first = await attempt(html, true, o.thread);
    if (first.ok || first.threw) return first;
    const second = await attempt(plainOf(html).slice(0, 4000), false, o.thread);
    if (second.ok || second.threw || second.status !== 400) return second;
    // Still refused: a button Telegram does not like must never cost the alert, so it goes without; and a topic that is gone, to the main chat.
    const third = o.markup ? await attempt(plainOf(html).slice(0, 4000), false, o.thread, undefined) : second;
    if (third.ok || third.threw || !o.thread || third.status !== 400) return third;
    topicBad(o.project, o.thread);
    return attempt(plainOf(html).slice(0, 4000), false, undefined, undefined);
  }

  // An alert that could not be delivered is never lost quietly: it is written to the logs (search for [undelivered]) with its whole text,
  // kept, and tried again after each wait in retryMs. Where the host freezes the server between requests the timer may not fire, so the
  // next message that does get through also sends whatever is waiting.
  function lose(html: string, r: { retry: boolean; why: string }, first: number, failures: number, o: { thread?: number; project?: string; markup?: unknown } = {}) {
    const willRetry = r.retry && failures <= retryMs.length;
    try {
      console.error(`[undelivered] ${JSON.stringify({ why: r.why, attempt: failures, willRetry, firstTried: new Date(first).toISOString(), alert: plainOf(html).slice(0, 1500) })}`);
    } catch {
      // A log that cannot be written is not worth a crash.
    }
    if (!willRetry) {
      stats.failed += 1;
      return;
    }
    if (queue.length >= 50) {
      queue.shift();
      stats.failed += 1;
    }
    queue.push({ html, first, failures, ...o });
    schedule();
  }

  function schedule() {
    if (timer || !queue.length) return;
    timer = setTimeout(() => {
      timer = undefined;
      void drain();
    }, retryMs[Math.min((queue[0]?.failures ?? 1) - 1, retryMs.length - 1)] ?? 30_000);
    (timer as { unref?: () => void }).unref?.();
  }

  async function drain() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    for (const q of queue.splice(0, queue.length)) {
      const cut1 = q.html.indexOf("\n");
      const note = `Delayed: first tried at ${clock(q.first, tz())}`;
      const where = { thread: q.thread, project: q.project, markup: q.markup };
      const r = await deliver(cut1 < 0 ? `${q.html}\n${note}` : `${q.html.slice(0, cut1)}\n${note}${q.html.slice(cut1)}`, where);
      if (r.ok) {
        stats.sent += 1;
        stats.late += 1;
      } else lose(q.html, r, q.first, q.failures + 1, where);
    }
  }

  // Sent after the answer has gone, where the host lets work carry on past it, so nobody waits on Telegram.
  // `project` says whose topic it goes to (default this app's); `markup` is a button under the message.
  async function post(html: string, o: { project?: string; markup?: unknown } = {}) {
    if (!token() || !chat()) return;
    const first = Date.now();
    const project = o.project ?? app();
    const found = await Promise.race([topicOf(project), new Promise<{ thread?: number; why?: string }>((done) => setTimeout(() => done({ why: "Telegram was too slow to look up the topic" }), 8000))]);
    const thread = found.thread;
    // Only when Telegram itself fails does an alert go to General instead of its topic, and it says why.
    if (found.why) {
      const line = `ℹ️ Sent here, not in the ${esc(project)} topic: ${esc(found.why)}.`;
      const cut1 = html.indexOf("\n");
      html = cut1 < 0 ? `${html}\n${line}` : `${html.slice(0, cut1)}\n${line}${html.slice(cut1)}`;
    }
    const where = { thread, project, markup: o.markup };
    const r = await deliver(html, where);
    if (r.ok) {
      stats.sent += 1;
      if (queue.length) await drain();
    } else lose(html, r, first, 1, where);
  }

  function keepAlive(work: Promise<unknown>) {
    // Vercel's way of saying "do not freeze this function yet". Anywhere else there is nothing to ask and the send simply carries on.
    const context = (globalThis as { [k: symbol]: { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined } | undefined })[Symbol.for("@vercel/request-context")];
    context?.get?.()?.waitUntil?.(work);
  }

  // `fields` is only what this module itself knows about the problem; the caller's own extra fields never reach here.
  // A person's identity for the follow-up list: Account or Phone, else the text that names them.
  const personId = (p: Person) => p.id ?? (p.text ? `t:${p.text.toLowerCase().slice(0, 80)}` : undefined);
  const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  const tracked = () => !!options.recorder || canKeep();

  // A person's identity from what the app gave: Account, else Phone, else the first words that name them.
  const whoId = (w: WatchWho) => idOf(w) ?? (textOf(w) ? `t:${textOf(w).toLowerCase().slice(0, 80)}` : undefined);

  function tell(kind: Kind, fields: Record<string, unknown>, people: { who?: WatchWho; affected?: WatchWho[]; place?: WatchPlace; severity?: Severity; tell?: string } = {}) {
    if (!token() || !chat()) return;
    // Started at once, inside the request that caused the problem, so who() can still read that request.
    const work = (async () => {
      try {
        const who = people.who ?? (await resolveWho());
        const affected = people.affected ?? [];
        const persons: Person[] = [];
        for (const w of [who, ...affected]) {
          if (!w) continue;
          const id = idOf(w);
          if (id && persons.some((p) => p.id === id)) continue;
          persons.push({ who: w, id, text: textOf(w) });
        }
        // A crash is the same problem wherever it surfaced (the route that failed, the log line that mentioned it), so it is counted by its
        // message; a refused request is told apart by the route and the fields.
        const key = (kind === "rejected" ? `${kind}|${cut(fields.where, 80)}|${JSON.stringify(fields.issues ?? "")}` : kind === "slow" ? `slow|${cut(fields.where, 120)}` : `${kind}|${cut(fields.message, 120)}`).slice(0, 300);
        // Where it happened: what the caller set exactly, else worked out from the report and the request.
        const where = cut(fields.where, 200);
        const set = people.place ?? {};
        const found = (kind === "browser" || where.startsWith("/")) && where ? where : cut(fields.page, 200);
        const page = set.Page ?? (found || undefined);
        // What it means and what to do come first, in plain words, then who to reach, then the technical part.
        const known = [...(options.explain ?? []), ...KNOWN].find((e) => e.match.test(`${fields.message ?? ""} ${fields.stack ?? ""}`));
        const base: WatchStatus = kind === "rejected" ? "info" : known?.status ?? "stuck";
        // How much it matters: set with the alert, else by the explanation, else by the app's own rule, else guessed.
        const severity = asSeverity(people.severity) ?? asSeverity(known?.severity)
          ?? asSeverity(options.severity?.({ kind, where: cut(fields.where, 200), message: cut(fields.message, 400), status: base }))
          ?? guessSeverity(kind, base, cut(fields.where, 200), cut(fields.page, 200), cut(fields.message, 400));
        // What the monitor keeps about the problem is never the error's own words (they can carry what somebody typed): the explanation, or the kind and the route.
        const title = kind === "slow" ? `Slow: ${where}` : kind === "rejected" ? `A form was turned away: ${where}` : `${cut(known?.means ?? `${cut(fields.name, 40) || (kind === "browser" ? "Page crash" : "Error")} in ${where || found || "the app"}`, 140)}`;
        const customerWords = cut(people.tell ?? known?.tell, 80) || undefined;
        // Every time it happens it is written down with the monitor, so the digests can count it, sent or not.
        const quiet = severity !== "urgent" && quietNow() && canKeep();
        record({ type: "event", app: app(), key, title: cut(title, 160), tell: customerWords, severity, kind, held: quiet, at: clockNow(), people: persons.flatMap((p) => { const id = personId(p); return id ? [{ id, who: p.who }] : []; }).slice(0, 20) });
        // At night only urgent ones are sent at once. The rest wait, counted, for the morning digest.
        if (quiet) {
          stats.held += 1;
          return;
        }
        const turn = allowed(key, persons, page, kind === "slow" ? { ms: Number(fields.ms), immediate: false, quiet: options.slowQuietMs ?? 30 * 60_000 } : {});
        if (!turn.send) return;
        const label = `${SEVERITY_LABEL[severity]} · ${kind === "error" ? "ERROR on the server" : kind === "browser" ? "CRASH on a phone or browser" : kind === "slow" ? "SLOW page or route" : "REFUSED a request"}`;
        const vercelEnv = env("VERCEL_ENV");
        const sha = env("VERCEL_GIT_COMMIT_SHA");
        const plain = kind === "slow"
          ? ["What it means: It worked, but slowly. People wait, and some give up and leave.", "What to do: Look at that page or route (a slow database search is the usual reason). Not urgent unless it keeps happening."]
          : kind === "rejected"
          ? ["What it means: A request was turned away because a box was empty or not filled in the way we need.", "What to do: Nothing yet. If the same one keeps coming, that form is probably unclear and should be made simpler."]
          : known
          ? [`What it means: ${known.means}`, known.todo ? `What to do: ${known.todo}` : ""]
          : ["What it means: Not one we know yet.", "What to do: Send this whole message to whoever builds the app."];

        const peopleTotal = persons.length + turn.pending.length + turn.more;
        const times = 1 + turn.held;
        const keepsGoing = turn.held >= 5 || peopleTotal >= 3;
        const status = base !== "stuck" && keepsGoing ? "🟠 SPREADING, fix it, then reach everyone listed" : kind === "slow" ? "🟡 SLOW, a note" : LEVEL[base];
        const others = turn.pages.filter((x) => x !== page);
        const code = set.Code ?? codeOf(fields.stack);
        const doing = kind === "browser" ? `Using the page ${page ?? "(not known)"}` : kind === "rejected" ? `Sending a form to ${where}` : kind === "slow" ? `Waiting for ${set.Feature ?? where}` : `Running ${set.Feature ?? where}`;
        const saw = kind === "browser" ? "The page stopped or showed the error screen" : kind === "rejected" ? "The form was turned away" : kind === "slow" ? "It loaded, but slowly" : "The action did not go through";
        const cause = kind === "slow"
          ? `Took ${seconds(Number(fields.ms))} (limit ${seconds(Number(fields.limitMs))})${turn.max > Number(fields.ms) ? `, slowest so far ${seconds(turn.max)}` : ""}`
          : fields.message ? cut(fields.message, 400) : "";
        const howRows = [
          "How:",
          row("Doing", doing),
          row("Saw", saw),
          cause ? row("Cause", cause) : "",
          Array.isArray(fields.issues) ? row("Fields", (fields.issues as { field: string; message: string }[]).map((i) => `${i.field}: ${i.message}`).join("; ")) : "",
          fields.digest ? row("Digest", String(fields.digest)) : "",
          fields.userAgent ? row("Device", String(fields.userAgent)) : "",
          `How many: ${times === 1 ? "once" : `${times} times since the last message`}${peopleTotal > 1 ? `, ${peopleTotal} people` : peopleTotal === 1 ? ", 1 person" : ""}`,
        ];
        const heldLine = turn.held > 0
          ? `Also happened ${turn.held} more time${turn.held === 1 ? "" : "s"} since the last message${turn.legacy.length ? `, to: ${esc(turn.legacy.join(" | "))}` : ""}.`
          : "";
        // Asked of the monitor just before sending: is this problem muted, and has this person had trouble before? It also gives the alert its
        // id, which the buttons under it carry.
        const listedWho = [...persons.map((p) => p.who), ...turn.pending];
        let repeats: Record<string, number> = {};
        let buttonId: string | undefined;
        if (tracked()) {
          buttonId = newId();
          const answer = await ask({ type: "alert", app: app(), id: buttonId, key, ids: listedWho.flatMap((w) => { const id = whoId(w); return id ? [id] : []; }).slice(0, 200), people: listedWho.slice(0, 20), at: clockNow() });
          if (answer?.muted) {
            stats.counted += 1;
            return;
          }
          repeats = answer?.repeats ?? {};
        }
        // Somebody who has had trouble before is said so, so they get extra care.
        const mark = (w: WatchWho): WatchWho => {
          const n = repeats[whoId(w) ?? ""];
          return n && n >= 2 ? { ...w, Repeat: `${ORDINAL[n] ?? `${n}th`} problem in 30 days, needs extra care` } : w;
        };
        // On top, what you need to act: the person to contact, what it means and what to do. Where, How and the code fold away under Details.
        await post(folded([
          `<b>${esc(app())}</b> · ${status}`,
          label,
          turn.again ? "Same problem again, to someone new." : "",
          ...peopleLines({ who: who ? mark(who) : undefined, extra: [...affected.map(mark), ...turn.pending.map(mark)], more: turn.more }),
          ...plain.map(esc),
        ], [
          ...peopleRows({ who: who ? mark(who) : undefined, affected: affected.map(mark), pending: turn.pending.map(mark), more: turn.more }),
          ...placeRows({ app: set.App ?? `${app()}${vercelEnv ? ` (${vercelEnv})` : ""}${sha ? ` ${sha.slice(0, 7)}` : ""}`, page, others, feature: set.Feature ?? (where || undefined), code }),
          ...howRows,
          heldLine,
        ], fields.stack), { markup: buttonId && listedWho.length ? keyboardFor(buttonId, listedWho, severity) : undefined });
      } catch {
        // Reporting must never throw.
      }
    })();
    keepAlive(work);
    void work;
  }

  function line(kind: Kind, fields: Record<string, unknown>, people?: { who?: WatchWho; affected?: WatchWho[]; place?: WatchPlace; severity?: Severity; tell?: string }, told: Record<string, unknown> = fields) {
    let out: string;
    try {
      out = `[${kind}] ${JSON.stringify(fields)}`;
    } catch {
      out = `[${kind}] ${JSON.stringify({ ...told, note: "some extra details could not be written" })}`;
    }
    try {
      if (kind === "rejected" || kind === "slow") console.warn(out);
      else console.error(out);
    } catch {
      // A log that cannot be written is not worth a crash.
    }
    tell(kind, told, people);
  }

  // Something unexpected threw. `where` says which route or page. `extra` is written to the logs, except `who` (the person it happened to)
  // and `affected` (a list of people), which are also shown in Telegram so the owner can reach out. Nothing else in `extra` is sent.
  function reportError(where: string, error: unknown, extra: WatchExtra = {}) {
    try {
      const e = error instanceof Error ? error : new Error(cut(error, 300));
      const { who, affected, severity, tell, where: placeRaw, ...rest } = (extra && typeof extra === "object" ? extra : {}) as WatchExtra;
      const mine = cleanWho(who);
      const place = cleanPlace(placeRaw);
      if (placeRaw !== undefined && !place && typeof placeRaw === "string") (rest as Record<string, unknown>).where = placeRaw;
      const others = Array.isArray(affected) ? affected.slice(0, 200).map(cleanWho).filter((w): w is WatchWho => !!w) : [];
      const base = { where, name: e.name, message: cut(e.message, 400), digest: (error as { digest?: string } | null)?.digest, stack: cut(e.stack, 1200) };
      line("error", { ...base, ...rest, ...(mine ? { who: mine } : {}), ...(others.length ? { affected: others } : {}), ...(place ? { place } : {}) }, { who: mine, affected: others, place, severity: asSeverity(severity), tell: typeof tell === "string" ? tell : undefined }, base);
    } catch {
      // Reporting must never throw.
    }
  }

  // A request was refused because what it carried did not pass. Only the field names and messages are written, never the values.
  // Takes the issues of a zod error as they are.
  function reportRejected(where: string, issues: Issue[]) {
    line("rejected", { where, issues: issues.slice(0, 5).map((i) => ({ field: i.path.join(".") || "(body)", message: cut(i.message, 160) })) });
  }

  // A page crashed in somebody's browser and told us so. The body is untrusted, so each part is trimmed to a short text.
  function reportBrowserError(body: unknown, userAgent: string | null) {
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    line("browser", { where: cut(b.where, 200), message: cut(b.message, 400), digest: cut(b.digest, 60) || undefined, stack: cut(b.stack, 1200), userAgent: cut(userAgent, 160) });
  }

  // For an app's /api/report-error route (POST). A small body only; always answers 204 so a crash page never waits on it.
  async function handleBrowserErrorReport(request: Request): Promise<Response> {
    try {
      const text = await request.text();
      if (text.length > 4000) return new Response(null, { status: 204 });
      reportBrowserError(JSON.parse(text), request.headers.get("user-agent"));
    } catch {
      // Not worth a second error about the first.
    }
    return new Response(null, { status: 204 });
  }

  // For the same route's GET: proves the Telegram keys work by sending one message. It needs the chat id in the address
  // (?test=<chat id>), so it is not something a stranger can set off.
  async function handleErrorReportTest(request: Request): Promise<Response> {
    const c = chat();
    const given = new URL(request.url).searchParams.get("test");
    if (!token() || !c) return new Response("Telegram is not set up here: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are missing.", { status: 200 });
    if (given !== c) return new Response(null, { status: 404 });
    await post(`Test message from ${esc(app())}. If you can read this, errors will reach you here.`);
    return new Response("Sent. Look in Telegram.", { status: 200 });
  }

  // Next's onRequestError hook: export it from instrumentation.ts and every unexpected server error is reported with its route.
  function onRequestError(error: unknown, request: { path: string; method: string }, context: { routerKind?: string; routePath?: string; routeType?: string }) {
    try {
      reportError(`${request.method} ${context.routePath ?? request.path}`, error, { routeType: context.routeType, routerKind: context.routerKind, where: { Page: request.path } });
    } catch {
      // Reporting must never throw.
    }
  }

  // Many routes catch their own errors, log them with console.error and answer 500, which Next counts as handled, so onRequestError never
  // sees them. This listens to console.error instead: whenever an Error is logged, it is reported as well as logged. Call it once when the
  // server starts (instrumentation.ts register). Our own lines, which start with [error], [rejected], [browser] or [telegram], are skipped.
  let watching = false;
  function watchConsole() {
    if (watching) return;
    watching = true;
    keepAlive(register());
    const original = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      original(...args);
      try {
        if (typeof args[0] === "string" && /^\[(error|rejected|browser|slow|telegram|undelivered|health|checkin)\]/.test(args[0])) return;
        const error = args.find((a) => a instanceof Error);
        if (!error) return;
        const label = typeof args[0] === "string" ? args[0].replace(/[\s:]+$/, "") : "logged error";
        reportError(label, error, { logged: true });
      } catch {
        // Reporting must never break the logging it listens to.
      }
    };
  }

  // For an app to say, once when it starts, how to find out who a problem happened to (see the `who` option).
  function setWho(fn: WatchtowerOptions["who"]) {
    whoFn = fn;
  }

  // ---- Phase 2: seeing everything, not only thrown errors -------------------------------------------------------------------------

  // An alert that is not an error: the same three blocks (Who, Where, How) and a status first, written by the caller. Used by the outside
  // monitor and the provider reports. `project` names the app it is about, when that is not this one.
  function announce(o: { project?: string; severity?: Severity; status: string; label: string; means: string; todo?: string; who?: WatchWho; everyone?: string; place?: { app?: string; page?: string; feature?: string; code?: string }; how: [string, string][] }): Promise<void> {
    const project = o.project ?? app();
    const severity = o.severity ?? "problem";
    const work = (async () => {
      try {
        // Written down for the digests: what is wrong always, and what waited for the morning, whatever it was.
        const quiet = severity !== "urgent" && quietNow() && canKeep();
        if (severity !== "note" || quiet) record({ type: "event", app: project, key: `announce|${o.label}`.slice(0, 300), title: cut(o.label, 160), severity, kind: "announce", held: quiet, at: clockNow(), people: [] });
        if (quiet) {
          stats.held += 1;
          return;
        }
        await post(folded([
          `<b>${esc(project)}</b> · ${o.status}`,
          `${SEVERITY_LABEL[severity]} · ${o.label}`,
          ...peopleLines({ who: o.who, everyone: o.everyone }),
          `What it means: ${esc(o.means)}`,
          o.todo ? `What to do: ${esc(o.todo)}` : "",
        ], [
          ...peopleRows({ who: o.who, everyone: o.everyone }),
          ...placeRows({ app: o.place?.app ?? project, page: o.place?.page, feature: o.place?.feature, code: o.place?.code }),
          "How:",
          ...o.how.map(([k, v]) => row(k, v)),
        ]), { project });
      } catch {
        // Reporting must never throw.
      }
    })();
    keepAlive(work);
    return work;
  }

  // The daily line that proves Watchtower works: what it sent, counted instead of sent, delivered late and could not deliver since the last
  // one, with any rows the caller adds (the monitor adds which apps are up). Call it once a day from a scheduled job.
  async function sendDigest(rows: string[] = []): Promise<void> {
    try {
      const span = formatDuration(Date.now() - stats.since);
      const snapshot = { ...stats };
      stats.sent = stats.counted = stats.late = stats.failed = stats.slow = stats.providers = stats.held = 0;
      stats.since = Date.now();
      await post(fit([
        `<b>${esc(app())}</b> · 🟢 ALIVE`,
        "Watchtower is alive",
        `What it means: Watchtower is running and reached Telegram. This is the daily proof. Since the last one (${esc(span)} ago):`,
        row("Alerts sent", String(snapshot.sent)),
        row("Repeats counted instead of sent", String(snapshot.counted)),
        row("Slow notes", String(snapshot.slow)),
        row("Provider changes", String(snapshot.providers)),
        row("Kept for the morning digest (quiet hours)", String(snapshot.held)),
        row("Delivered late, after a retry", String(snapshot.late)),
        snapshot.failed ? `❗ Could not be delivered: ${snapshot.failed} (see the logs, search [undelivered])` : row("Could not be delivered", "0"),
        ...rows.map(esc),
      ]));
    } catch {
      // Reporting must never throw.
    }
  }

  // Raw text into an app's own topic, for the digests the monitor writes. `project` is the app whose topic it is.
  const say = (html: string, o: { project?: string } = {}) => post(fit(html.split("\n")), o);

  // An app's own admin screen can say it reached someone ("Called"), so the follow-up is no longer listed as open. `who` is the same
  // person, with the same Account or Phone, that the alert named.
  async function followedUp(who: WatchWho | WatchWho[]): Promise<boolean> {
    try {
      const base = monitorBase();
      if (!base || !monitorKey()) return false;
      const ids = (Array.isArray(who) ? who : [who]).flatMap((w) => { const c = cleanWho(w); const id = c ? idOf(c) ?? (textOf(c) ? `t:${textOf(c).toLowerCase().slice(0, 80)}` : undefined) : undefined; return id ? [id] : []; });
      if (!ids.length) return false;
      const res = await send(`${base}/followup`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify({ app: app(), ids }), signal: AbortSignal.timeout(4000) });
      return !(res && res.ok === false);
    } catch {
      return false;
    }
  }

  // Slow is broken too. A page or API route that took longer than the limit (slowMs, default five seconds) is reported as a note, grouped by
  // route: the first is sent, the rest are counted with the people they happened to, and the next note says how many and how slow.
  function reportSlow(route: string, ms: number, extra: { who?: WatchWho; affected?: WatchWho[]; page?: string; limitMs?: number; where?: WatchPlace; severity?: Severity } = {}) {
    try {
      const limit = extra?.limitMs ?? options.slowMs ?? 5000;
      if (!(ms > limit)) return;
      const mine = cleanWho(extra?.who);
      const others = Array.isArray(extra?.affected) ? extra.affected.slice(0, 200).map(cleanWho).filter((w): w is WatchWho => !!w) : [];
      const place = cleanPlace(extra?.where);
      const fields = { where: cut(route, 200), ms: Math.round(ms), limitMs: limit, page: cut(extra?.page, 200) || undefined };
      stats.slow += 1;
      line("slow", { ...fields, ...(mine ? { who: mine } : {}), ...(others.length ? { affected: others } : {}) }, { who: mine, affected: others, place, severity: asSeverity(extra?.severity) }, fields);
    } catch {
      // Reporting must never throw.
    }
  }

  // Runs `fn`, and reports the route as slow if it took longer than the limit. What `fn` returns or throws is passed on untouched.
  async function timed<T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<typeof reportSlow>[2]): Promise<T> {
    const start = Date.now();
    try {
      return await fn();
    } finally {
      reportSlow(route, Date.now() - start, extra);
    }
  }

  // Wraps a route handler: export const GET = timedHandler("GET /api/orders", async (request) => { ... });
  function timedHandler<A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<typeof reportSlow>[2]) {
    return (...args: A): Promise<R> => timed(route, () => handler(...args), extra);
  }

  // An app's /api/health: answers fast (each check has two seconds, and they run together) and says whether the database and anything else
  // it depends on answered. 200 when all did, 503 when one did not. The outside monitor opens this address every five minutes.
  //   export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });
  function healthCheck(checks: Record<string, () => unknown> = {}, o: { timeoutMs?: number } = {}) {
    return async (_request?: Request): Promise<Response> => {
      const start = Date.now();
      const result: Record<string, "ok" | "failed" | "timeout"> = {};
      await Promise.all(Object.entries(checks).map(async ([name, check]) => {
        try {
          let clear: ReturnType<typeof setTimeout> | undefined;
          try {
            result[name] = await Promise.race([
              Promise.resolve().then(check).then((v) => (v === false ? "failed" : "ok") as "ok" | "failed"),
              new Promise<"timeout">((done) => { clear = setTimeout(() => done("timeout"), o.timeoutMs ?? 2000); }),
            ]);
          } finally {
            clearTimeout(clear);
          }
        } catch (e) {
          result[name] = "failed";
          console.warn(`[health] ${name} failed: ${cut((e as Error)?.message, 200)}`);
        }
      }));
      const ok = Object.values(result).every((v) => v === "ok");
      return new Response(JSON.stringify({ ok, checks: result, ms: Date.now() - start }), { status: ok ? 200 : 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    };
  }

  // A scheduled job says it ran. The outside monitor expects it again within `every` plus `grace` (default ten minutes) and alerts when it
  // does not come: "send-reminders has not run since 14:00". Without a monitor address (WATCHTOWER_MONITOR_URL) this does nothing.
  async function checkIn(job: string, o: { every?: string | number; grace?: string | number } = {}): Promise<boolean> {
    const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
    if (!base) return false;
    const work = (async () => {
      try {
        const url = new URL(`${base.replace(/\/$/, "")}/checkin/${encodeURIComponent(job)}`);
        if (o.every != null) url.searchParams.set("every", String(o.every));
        if (o.grace != null) url.searchParams.set("grace", String(o.grace));
        url.searchParams.set("app", app());
        const res = await send(url.toString(), { method: "POST", headers: { "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" }, signal: AbortSignal.timeout(4000) });
        if (res && res.ok === false) {
          console.warn(`[checkin] the monitor answered ${res.status} for ${cut(job, 60)}`);
          return false;
        }
        return true;
      } catch {
        console.warn(`[checkin] could not reach the monitor for ${cut(job, 60)}`);
        return false;
      }
    })();
    keepAlive(work);
    return work;
  }

  // The app tells the monitor it exists, so nobody has to keep a list of apps. It sends the app's name and health address once each time the server
  // starts (watchConsole does this for you), only from production, and only when WATCHTOWER_MONITOR_URL is set. A new app is watched from then on.
  let registered = false;
  let warnedUnnamed = false;
  async function register(o: { url?: string } = {}): Promise<boolean> {
    try {
      const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
      const name = app();
      const vercelEnv = env("VERCEL_ENV");
      if (base && !named() && !warnedUnnamed) {
        warnedUnnamed = true;
        console.warn("[watchtower] this app has no name, so it is not registered with the monitor. Pass the site name: createWatchtower({ app: siteConfig.name }).");
      }
      if (base && named() && looksLikeAddress(name) && !warnedUnnamed) {
        warnedUnnamed = true;
        console.warn("[watchtower] the app's name looks like a web address, so it is not registered. Pass the app's own name: createWatchtower({ app: siteConfig.name }).");
      }
      if (!base || !named() || looksLikeAddress(name) || (registered && !o.url) || (vercelEnv && vercelEnv !== "production")) return false;
      const host = env("VERCEL_PROJECT_PRODUCTION_URL");
      const url = o.url ?? options.healthUrl ?? env("WATCHTOWER_HEALTH_URL") ?? (host ? `https://${host}/api/health` : undefined);
      if (!url) return false;
      registered = true;
      const res = await send(`${base.replace(/\/$/, "")}/register`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" },
        body: JSON.stringify({ app: name, url, topic: fixedTopic(), notify: options.notifyUrl ?? env("WATCHTOWER_NOTIFY_URL") ?? (host ? `https://${host}/api/watchtower/notify` : undefined) }),
        signal: AbortSignal.timeout(4000),
      });
      return !(res && res.ok === false);
    } catch {
      registered = false;
      return false;
    }
  }

  // "Tell everyone it is fixed": the monitor sends the app a short text for each affected person, once Samuella has approved it in Telegram,
  // and the app sends it with its own WhatsApp or SMS. Put this in app/api/watchtower/notify/route.ts:
  //   export const POST = notifyHandler(async ({ who, text, channel }) => { await sendWhatsApp(who.WhatsApp ?? who.Phone, text); });
  // `channel` is "whatsapp" when the person has a WhatsApp number, else "sms". Throw to say it could not be sent. Only the monitor, with the
  // shared key, can call it, and it sends nothing it was not given.
  function notifyHandler(sender: (job: { who: WatchWho; text: string; channel: "whatsapp" | "sms"; app: string }) => void | Promise<void>) {
    return async (request: Request): Promise<Response> => {
      try {
        const given = request.headers.get("x-watchtower-key") ?? "";
        const secret = monitorKey();
        if (!secret || given.length !== secret.length || [...given].reduce((d, c, i) => d | (c.charCodeAt(0) ^ secret.charCodeAt(i)), 0) !== 0) return new Response(null, { status: 401 });
        const text = await request.text();
        if (text.length > 60_000) return new Response(null, { status: 413 });
        const body = JSON.parse(text) as { jobs?: { id?: string; who?: unknown; text?: unknown; channel?: unknown }[] };
        const results: { id: string; ok: boolean; why?: string }[] = [];
        for (const job of (body.jobs ?? []).slice(0, 50)) {
          const id = cut(job.id, 40);
          const who = cleanWho(job.who);
          const words = cut(job.text, 400).trim();
          if (!who || !words) {
            results.push({ id, ok: false, why: "nothing to send" });
            continue;
          }
          try {
            await sender({ who, text: words, channel: job.channel === "sms" ? "sms" : "whatsapp", app: app() });
            results.push({ id, ok: true });
          } catch (e) {
            results.push({ id, ok: false, why: cut((e as Error)?.message ?? e, 120) });
          }
        }
        return new Response(JSON.stringify({ results }), { status: 200, headers: { "content-type": "application/json" } });
      } catch {
        return new Response(null, { status: 400 });
      }
    };
  }

  // Provider health: what hurts customers before an error shows it. Each check has a state, "ok", "warning" or "problem", and an alert goes
  // out once when the state changes (ok to warning, warning to problem, back to ok), never on every look. The first look that finds
  // everything ok says nothing. With a monitor address the state is kept there, so it survives servers that start fresh on every request.
  const providerStates = new Map<string, ProviderState>();
  async function reportProvider(provider: string, check: string, state: ProviderState, detail = "", o: { app?: string } = {}): Promise<boolean> {
    try {
      const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
      if (base && !o.app) {
        const res = await send(`${base.replace(/\/$/, "")}/provider`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" },
          body: JSON.stringify({ app: app(), provider: cut(provider, 80), check: cut(check, 80), state, detail: cut(detail, 300) }),
          signal: AbortSignal.timeout(4000),
        });
        return !(res && res.ok === false);
      }
      const project = o.app ?? app();
      const key = `${project}|${provider}|${check}`;
      const before = providerStates.get(key);
      providerStates.set(key, state);
      if (before === state || (!before && state === "ok")) return false;
      stats.providers += 1;
      const text = cut(detail, 300);
      const view = {
        problem: { status: "🔴 PROVIDER PROBLEM, act now", means: `${provider} (${check}) has a problem that hurts customers: ${text}`, todo: "Fix it today: top up, ask the provider, or renew the key. Customers are affected until you do.", saw: "Customers' messages or payments may fail" },
        warning: { status: "🟡 PROVIDER WARNING, act soon", means: `${provider} (${check}) needs attention before it hurts customers: ${text}`, todo: "Sort it out soon. Nothing is broken yet.", saw: "Nothing yet, caught before any error" },
        ok: { status: "🟢 PROVIDER OK AGAIN", means: `${provider} (${check}) is fine again: ${text}`, todo: "Nothing to do.", saw: "It works again" },
      }[state];
      await announce({
        project,
        severity: state === "problem" ? "urgent" : state === "warning" ? "problem" : "note",
        status: view.status,
        label: `PROVIDER HEALTH: ${provider}`,
        means: view.means,
        todo: view.todo,
        everyone: `Everyone using ${project}`,
        place: { feature: `${provider}, ${check}` },
        how: [["Doing", `Checking ${provider} (${check}) ahead of customers`], ["Saw", view.saw], ["Cause", text || "not given"], ["Changed", `${before ?? "first look"} to ${state}`], ["How many", "once, on this change"]],
      });
      return true;
    } catch {
      return false;
    }
  }

  // A balance (SMS credit, payment float) below the amount you set. At or below zero is a problem, below the amount a warning.
  const providerBalance = (provider: string, balance: number, o: { min: number; unit?: string; check?: string; app?: string }) => {
    const unit = o.unit ? `${o.unit} ` : "";
    const state: ProviderState = balance <= 0 ? "problem" : balance < o.min ? "warning" : "ok";
    return reportProvider(provider, o.check ?? "balance", state, `Balance is ${unit}${balance}, ${state === "ok" ? "above" : "below"} the ${unit}${o.min} minimum.`, o);
  };

  // A sender ID (or any approval) that is not approved yet.
  const providerSender = (provider: string, approved: boolean, o: { sender?: string; check?: string; app?: string } = {}) =>
    reportProvider(provider, o.check ?? "sender ID", approved ? "ok" : "problem", approved ? `Sender ID${o.sender ? ` "${o.sender}"` : ""} is approved.` : `Sender ID${o.sender ? ` "${o.sender}"` : ""} is not approved, so messages may not be delivered.`, o);

  // An API key that is about to expire: a warning inside warnDays (default 14), a problem once it has.
  const providerKeyExpiry = (provider: string, expires: Date | string | number, o: { warnDays?: number; check?: string; app?: string } = {}) => {
    const at = new Date(expires).getTime();
    if (!Number.isFinite(at)) return Promise.resolve(false);
    const days = Math.ceil((at - Date.now()) / 86_400_000);
    const state: ProviderState = days <= 0 ? "problem" : days <= (o.warnDays ?? 14) ? "warning" : "ok";
    return reportProvider(provider, o.check ?? "API key", state, days <= 0 ? `The key expired on ${new Date(at).toISOString().slice(0, 10)}.` : `The key expires in ${days} day${days === 1 ? "" : "s"}, on ${new Date(at).toISOString().slice(0, 10)}.`, o);
  };

  // The topic list kept in Telegram: what is in it, and adding topics an app had before the list existed (the monitor does this once).
  const topics = {
    list: async () => registry()?.list() ?? ({ ok: false, why: "no Telegram group with topics is set up" } as const),
    adopt: async (known: Record<string, number>) => registry()?.adopt(known) ?? { added: [] as string[], why: "no Telegram group with topics is set up" },
  };
  return { topics, reportError, reportRejected, reportBrowserError, handleBrowserErrorReport, handleErrorReportTest, onRequestError, watchConsole, setWho, reportSlow, timed, timedHandler, healthCheck, checkIn, reportProvider, providerBalance, providerSender, providerKeyExpiry, sendDigest, announce, say, followedUp, notifyHandler, flush: drain, providerStates, queue, register };
}

// The one most apps need, reading its keys from the environment.
const watchtower = createWatchtower();
export const { reportError, reportRejected, reportBrowserError, handleBrowserErrorReport, handleErrorReportTest, onRequestError, watchConsole, setWho, reportSlow, timed, timedHandler, healthCheck, checkIn, reportProvider, providerBalance, providerSender, providerKeyExpiry, sendDigest, register, followedUp, notifyHandler } = watchtower;
