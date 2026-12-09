import {
  createRegistry,
  looksLikeAddress
} from "./chunk-JWV2TXF7.js";

// src/index.ts
var KNOWN = [
  {
    match: /removeChild|insertBefore|not a child of this node/i,
    status: "trouble",
    means: "The page stopped because the phone's own translator, or an add-on, rewrote the words on it.",
    todo: "Ask them to switch off Translate (or open the page in another browser) and try again."
  },
  {
    match: /ChunkLoadError|Loading chunk .* failed|dynamically imported module/i,
    status: "trouble",
    means: "Their phone was holding an old copy of the app from before an update and could not load a part of the new one.",
    todo: "Ask them to refresh the page. Nothing is broken on our side."
  },
  {
    match: /hydrat/i,
    status: "trouble",
    means: "The page looked different when it reached their phone from how we sent it, often because of a translator or an add-on.",
    todo: "Ask them to refresh, or to switch off Translate, and try again."
  },
  {
    match: /FormData|Unexpected end of form|body.*(aborted|cut off)|premature close/i,
    status: "trouble",
    means: "Something they were sending was cut off on the way, usually a weak connection.",
    todo: "Ask them to try again, on better signal or Wi-Fi."
  },
  {
    match: /MongoServerSelection|MongoNetwork|MongoTimeout|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i,
    status: "blip",
    means: "The database did not answer for a moment.",
    todo: "It usually passes by itself. If it keeps coming, look at the database."
  },
  {
    match: /Cannot read propert|is not a function|is not defined|undefined is not an object/i,
    means: "A mistake in our own code: a screen asked for something that was not there. It is not their fault.",
    todo: "Tell them we are on it, and send this whole message to whoever builds the app."
  }
];
var cut = (text, max) => String(text ?? "").slice(0, max);
var MAX_VALUE = 200;
var MAX_LABEL = 40;
var MAX_FIELDS = 12;
var MAX_LISTED = 10;
var MAX_MESSAGE = 3800;
var esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
var attr = (text) => esc(text).replace(/"/g, "&quot;");
var link = (href, text) => `<a href="${attr(href)}">${esc(text)}</a>`;
var plainOf = (html) => html.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
function cleanWho(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const out = {};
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
  }
  return count ? out : void 0;
}
var PLACE_KEYS = ["App", "Page", "Feature", "Code"];
function cleanPlace(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const out = {};
  try {
    for (const [key, v] of Object.entries(raw)) {
      const name = PLACE_KEYS.find((k) => k.toLowerCase() === key.toLowerCase());
      if (!name || typeof v !== "string" && typeof v !== "number") continue;
      const value = String(v).slice(0, MAX_VALUE).trim();
      if (value) out[name] = value;
    }
  } catch {
  }
  return Object.keys(out).length ? out : void 0;
}
function codeOf(stack) {
  const cwd = typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "";
  for (const raw of String(stack ?? "").split("\n").slice(1)) {
    if (/node_modules|node:|\(native\)|<anonymous>$/.test(raw)) continue;
    const m = raw.match(/^\s*at\s+(?:(.*?)\s+\()?(.*?):(\d+):\d+\)?\s*$/) ?? raw.match(/^\s*(.*?)@(.*?):(\d+):\d+\s*$/);
    if (!m) continue;
    const where = (m[2] ?? "").replace(/^file:\/\//, "").replace(cwd && cwd !== "/" ? `${cwd}/` : "\0", "");
    const fn = (m[1] || "").trim();
    return cut(`${fn ? `${fn} in ` : ""}${where}:${m[3]}`, MAX_VALUE);
  }
  return void 0;
}
var pick = (who, label) => Object.entries(who).find(([k]) => k.toLowerCase() === label)?.[1];
function idOf(who) {
  const account = pick(who, "account");
  if (account) return `a:${account.toLowerCase()}`;
  const phone = pick(who, "phone");
  if (phone) return `p:${phone.replace(/\D/g, "") || phone.toLowerCase()}`;
  return void 0;
}
function reach(label, value) {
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
  return void 0;
}
var whoLines = (who) => Object.entries(who).filter(([, v]) => !!v).map(([k, v]) => `${esc(k)}: ${reach(k, v) ?? esc(v)}`);
var LEVEL = {
  stuck: "\u{1F534} STUCK, reach out now",
  trouble: "\u{1F7E1} HAD TROUBLE, check in with them",
  blip: "\u{1F535} BLIP, passed, no call needed",
  info: "\u{1F7E2} FOR INFO, nothing to do"
};
function parseDuration(value, fallback) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  const m = String(value ?? "").trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i);
  if (!m) return fallback;
  const unit = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[(m[2] ?? "ms").toLowerCase()];
  return Math.round(Number(m[1]) * unit) || fallback;
}
function formatDuration(ms) {
  const minutes = Math.max(0, Math.round(ms / 6e4));
  if (minutes < 1) return "less than a minute";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}` : plural(hours, "hour");
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${plural(days, "day")} ${plural(hours % 24, "hour")}` : plural(days, "day");
}
function clock(ms, timeZone = "UTC", now = Date.now()) {
  try {
    const f = (o) => new Intl.DateTimeFormat("en-GB", { timeZone, ...o });
    const time = f({ hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);
    const day = f({ year: "numeric", month: "numeric", day: "numeric" });
    return day.format(ms) === day.format(now) ? time : `${f({ day: "numeric", month: "short" }).format(ms)} ${time}`;
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}
var SEVERITY_LABEL = { urgent: "\u{1F6A8} URGENT", problem: "\u26A0\uFE0F PROBLEM", note: "\u{1F4DD} NOTE" };
var CRITICAL_PLACE = /sign.?in|sign.?up|log.?in|auth|session|otp|password|verify|checkout|payment|\bpay\b|charge|paystack|stripe|flutterwave|momo|webhook|sms|whatsapp|\bmail|message|inbox|notif|reminder/i;
var CRITICAL_TEXT = /paystack|stripe|flutterwave|payment|\botp\b|sign.?in|log.?in|sms|whatsapp/i;
function guessSeverity(kind, status, where, page, message) {
  if (kind === "slow" || kind === "rejected" || status === "blip" || status === "info") return "note";
  return CRITICAL_PLACE.test(`${where} ${page}`) || CRITICAL_TEXT.test(message) ? "urgent" : "problem";
}
var ORDINAL = { 2: "Second", 3: "Third", 4: "Fourth", 5: "Fifth", 6: "Sixth", 7: "Seventh", 8: "Eighth", 9: "Ninth", 10: "Tenth" };
function keyboardFor(id, people, severity) {
  if (!people.length) return void 0;
  const wa = (w) => {
    const v = pick(w, "whatsapp");
    if (v && /^https?:\/\/[^\s<>"]+$/i.test(v)) return v;
    const d = (v ?? pick(w, "phone") ?? "").replace(/\D/g, "");
    return d.length >= 7 ? `https://wa.me/${d}` : void 0;
  };
  const open = (w) => {
    const v = pick(w, "open");
    return v && /^https:\/\/[^\s<>"]+$/i.test(v) ? v : void 0;
  };
  const all = [];
  if (people.some((w) => /\d{5,}/.test(pick(w, "phone") ?? pick(w, "whatsapp") ?? ""))) all.push({ text: "\u{1F4DE} Call", callback_data: `ca:${id}` });
  const was = people.map(wa).filter((x) => !!x);
  if (was.length) all.push(people.length === 1 ? { text: "\u{1F4AC} WhatsApp", url: was[0] } : { text: "\u{1F4AC} WhatsApp", callback_data: `wa:${id}` });
  const opens = people.map(open).filter((x) => !!x);
  if (opens.length) all.push(people.length === 1 ? { text: "\u{1F517} Admin", url: opens[0] } : { text: "\u{1F517} Admin", callback_data: `op:${id}` });
  if (severity !== "note") all.push({ text: "\u{1F4F1} Contacted", callback_data: `st:c:${id}` }, { text: "\u2705 Handled", callback_data: `st:h:${id}` }, { text: "\u{1F6E0} Fixed", callback_data: `fx:${id}` });
  all.push({ text: "\u{1F515} Mute 1h", callback_data: `mu:${id}` });
  const rows = [];
  for (let i = 0; i < all.length; i += 2) rows.push(all.slice(i, i + 2));
  return { inline_keyboard: rows };
}
var SEVERITIES = ["urgent", "problem", "note"];
var asSeverity = (v) => SEVERITIES.includes(v) ? v : void 0;
function hourIn(ms, timeZone) {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false }).format(ms)) % 24;
  } catch {
    return new Date(ms).getUTCHours();
  }
}
var seconds = (ms) => `${(ms / 1e3).toFixed(ms >= 1e4 ? 0 : 1)} s`;
var row = (label, value) => `${label}: ${esc(value)}`;
function peopleRows(o) {
  let listRoom = 1500;
  const block = (list, more, title) => {
    const shown = [];
    for (const w of list.slice(0, MAX_LISTED)) {
      const lines = [];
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
    return total ? [`${title} (${total}):`, ...shown.length ? [shown.join("\n\n")] : [], left > 0 ? `and ${left} more` : ""] : [];
  };
  const whoRows = [];
  if (o.who) {
    let whoRoom = 1200;
    const lines = [];
    for (const l of whoLines(o.who)) {
      if (lines.length && whoRoom < l.length) break;
      lines.push(l);
      whoRoom -= l.length + 1;
    }
    whoRows.push("Who:", ...lines);
  }
  return [...whoRows.length ? whoRows : ["Who:", o.everyone ? esc(o.everyone) : "Not known"], ...block(o.affected ?? [], 0, "Affected"), ...block(o.pending ?? [], o.more ?? 0, "Also affected")];
}
var waLink = (v) => {
  if (/^https?:\/\/[^\s<>"]+$/i.test(v)) return link(v, "WhatsApp");
  const d = v.replace(/\D/g, "");
  return d.length >= 7 ? link(`https://wa.me/${d}`, "WhatsApp") : void 0;
};
function contactLine(w) {
  const name = pick(w, "name") ?? Object.entries(w).find(([k, v]) => !!v && k.toLowerCase() !== "repeat")?.[1] ?? "someone";
  const phone = pick(w, "phone");
  const wa = pick(w, "whatsapp");
  const parts = [esc(name)];
  if (phone) parts.push(reach("phone", phone) ?? esc(phone));
  if (wa) parts.push(waLink(wa) ?? esc(wa));
  const prefers = pick(w, "how they like to be reached");
  if (prefers) parts.push(`prefers: ${esc(cut(prefers, 60))}`);
  return `\u{1F464} ${parts.join(" \xB7 ")}`;
}
function peopleLines(o) {
  const all = [...o.who ? [o.who] : [], ...o.extra ?? []];
  if (!all.length) return [o.everyone ? `\u{1F464} ${esc(o.everyone)}` : "\u{1F464} Not known"];
  const rows = [];
  for (const w of all.slice(0, 3)) {
    rows.push(contactLine(w));
    const again = pick(w, "repeat");
    if (again) rows.push(`   \u26A0\uFE0F ${esc(again)}`);
  }
  const left = Math.max(0, all.length - 3) + (o.more ?? 0);
  if (left) rows.push(`and ${left} more (\u{1F4DE} Call or Details show everyone)`);
  return rows;
}
function folded(top, details, stack) {
  const head = top.filter(Boolean).join("\n");
  return `${head}
<blockquote expandable>${fit(["Details:", ...details], stack, Math.max(600, MAX_MESSAGE - head.length - 60))}</blockquote>`;
}
function placeRows(o) {
  const others = o.others ?? [];
  return [
    "Where:",
    row("App", o.app),
    `Page: ${o.page ? esc(o.page) : "not known"}`,
    others.length ? `Also seen on: ${esc(others.slice(0, MAX_LISTED).join(", "))}${others.length > MAX_LISTED ? ` and ${others.length - MAX_LISTED} more` : ""}` : "",
    `Feature: ${o.feature ? esc(o.feature) : "not known"}`,
    `Code: ${o.code ? esc(o.code) : "not known"}`
  ];
}
function fit(rows, stack, max = MAX_MESSAGE) {
  const head = rows.filter(Boolean);
  while (head.join("\n").length > max && head.length > 3) head.pop();
  let tail = "";
  if (stack) {
    const space = max - head.join("\n").length - 2;
    for (let n = 900; n >= 40; n = Math.floor(n * 0.8)) {
      const text = esc(cut(stack, n));
      if (text.length <= space) {
        tail = `

${text}`;
        break;
      }
    }
  }
  return head.join("\n") + tail;
}
var env = (name) => typeof process !== "undefined" ? process.env?.[name] : void 0;
var sendDefault = (...args) => fetch(...args);
var registries = /* @__PURE__ */ new WeakMap();
var packageName;
function nameFromPackage() {
  if (packageName === void 0) {
    packageName = null;
    try {
      const fs = globalThis.process;
      const mod = fs?.getBuiltinModule?.("node:fs");
      const raw = JSON.parse(mod?.readFileSync(`${fs?.cwd?.() ?? "."}/package.json`, "utf8") ?? "{}").name;
      const base = typeof raw === "string" ? raw.split("/").pop() ?? "" : "";
      const pretty = base.replace(/[-_]+/g, " ").trim().replace(/\b[a-z]/g, (c) => c.toUpperCase());
      if (pretty && !looksLikeAddress(pretty)) packageName = pretty;
    } catch {
      packageName = null;
    }
  }
  return packageName ?? void 0;
}
function createWatchtower(options = {}) {
  const token = () => options.token ?? env("TELEGRAM_BOT_TOKEN");
  const chat = () => options.chatId ?? env("TELEGRAM_CHAT_ID");
  const quietMs = options.quietMs ?? 5 * 6e4;
  const perMinute = options.perMinute ?? 12;
  const send = options.fetch ?? sendDefault;
  const named = () => options.app ?? env("WATCHTOWER_APP") ?? nameFromPackage();
  const app = () => named() ?? "Unnamed app";
  const seen = /* @__PURE__ */ new Map();
  let whoFn = options.who;
  let windowStart = 0;
  let sentInWindow = 0;
  const textOf = (who) => Object.values(who).filter((v) => !!v).slice(0, 2).join(", ");
  function room() {
    const now = Date.now();
    if (now - windowStart > 6e4) {
      windowStart = now;
      sentInWindow = 0;
    }
    if (sentInWindow >= perMinute) return false;
    sentInWindow += 1;
    return true;
  }
  const none = { send: false, again: false, held: 0, pending: [], more: 0, legacy: [], pages: [], max: 0 };
  function hold(entry, persons, page, ms = 0) {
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
  function allowed(key, persons, page, o = {}) {
    const now = Date.now();
    const ms = o.ms ?? 0;
    const before = seen.get(key);
    const ids = new Set(persons.flatMap((p) => p.id ? [p.id] : []));
    const take = (entry, again) => {
      const turn2 = { send: true, again, held: entry.held, pending: [...entry.pending].filter(([id]) => !ids.has(id)).map(([, who]) => who), more: entry.more, legacy: entry.legacy, pages: [.../* @__PURE__ */ new Set([...page ? [page] : [], ...entry.pages])], max: Math.max(entry.max, ms) };
      return turn2;
    };
    if (before && now - before.sentAt < (o.quiet ?? quietMs)) {
      const fresh = o.immediate !== false && persons.some((p) => p.id && !before.shown.has(p.id));
      if (fresh && room()) {
        const turn2 = take(before, true);
        before.held = 0;
        before.pending = /* @__PURE__ */ new Map();
        before.more = 0;
        before.legacy = [];
        before.pages = page ? [page] : [];
        before.max = ms;
        for (const id of ids) before.shown.add(id);
        return turn2;
      }
      hold(before, persons, page, ms);
      return none;
    }
    if (!room()) {
      if (before) hold(before, persons, page, ms);
      return none;
    }
    const turn = take(before ?? { sentAt: 0, held: 0, shown: /* @__PURE__ */ new Set(), pending: /* @__PURE__ */ new Map(), more: 0, legacy: [], pages: [], max: 0 }, false);
    seen.set(key, { sentAt: now, held: 0, shown: ids, pending: /* @__PURE__ */ new Map(), more: 0, legacy: [], pages: page ? [page] : [], max: ms });
    if (seen.size > 200) {
      for (const k of seen.keys()) {
        seen.delete(k);
        if (seen.size <= 100) break;
      }
    }
    return turn;
  }
  async function resolveWho() {
    if (!whoFn) return void 0;
    try {
      return cleanWho(await Promise.race([Promise.resolve(whoFn()), new Promise((done) => setTimeout(() => done(void 0), 1500))]));
    } catch {
      return void 0;
    }
  }
  const stats = { sent: 0, counted: 0, late: 0, failed: 0, slow: 0, providers: 0, held: 0, since: Date.now() };
  const tz = () => options.timeZone ?? "UTC";
  const clockNow = () => options.now?.() ?? Date.now();
  const retryMs = options.retryMs ?? [3e4, 6e4, 12e4, 3e5, 6e5];
  const queue = [];
  let timer;
  const monitorBase = () => (options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL"))?.replace(/\/$/, "");
  const monitorKey = () => options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "";
  function quietNow() {
    const q = options.quietHours;
    if (q === false) return false;
    const { from, to } = q ?? { from: 22, to: 7 };
    const h = hourIn(clockNow(), options.timeZone ?? "Africa/Accra");
    return from <= to ? h >= from && h < to : h >= from || h < to;
  }
  const canKeep = () => !!options.recorder || !!(monitorBase() && monitorKey());
  let recMinute = 0;
  let recCount = 0;
  function record(event) {
    try {
      if (options.recorder) {
        keepAlive(Promise.resolve(options.recorder(event)).catch(() => void 0));
        return;
      }
      const base = monitorBase();
      if (!base || !monitorKey()) return;
      const t = Date.now();
      if (t - recMinute > 6e4) {
        recMinute = t;
        recCount = 0;
      }
      if (++recCount > 120) return;
      keepAlive(send(`${base}/event`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify(event), signal: AbortSignal.timeout(4e3) }).catch(() => void 0));
    } catch {
    }
  }
  async function ask(event) {
    try {
      if (options.recorder) {
        const got = await Promise.race([Promise.resolve(options.recorder(event)), new Promise((done) => setTimeout(() => done(void 0), 2500))]);
        return got && typeof got === "object" ? got : void 0;
      }
      const base = monitorBase();
      if (!base || !monitorKey()) return void 0;
      const res = await send(`${base}/event`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify(event), signal: AbortSignal.timeout(2500) });
      if (!res || res.ok === false) return void 0;
      const body = await res.json();
      return body && typeof body === "object" ? body : void 0;
    } catch {
      return void 0;
    }
  }
  const fixedTopic = () => {
    const v = options.topicId ?? Number(env("WATCHTOWER_TOPIC_ID") ?? env("TELEGRAM_TOPIC_ID"));
    return Number.isInteger(v) && v > 1 ? v : void 0;
  };
  const noTopicsHere = () => /^(none|off|0)$/i.test(env("WATCHTOWER_TOPIC_ID") ?? "");
  const registry = () => {
    const t = token();
    const c = chat();
    if (!t || !c || !/^-100/.test(String(c))) return void 0;
    let byChat = registries.get(send);
    if (!byChat) registries.set(send, byChat = /* @__PURE__ */ new Map());
    const k = `${t}|${c}`;
    let r = byChat.get(k);
    if (!r) {
      const tg = async (method, body) => {
        const res = await send(`https://api.telegram.org/bot${t}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(4e3) });
        try {
          return await res.json();
        } catch {
          return { ok: false, description: `Telegram answered ${res.status} with nothing readable` };
        }
      };
      byChat.set(k, r = createRegistry(tg, c, { settleMs: options.topicSettleMs }));
    }
    return r;
  };
  async function topicOf(project) {
    try {
      const reg = registry();
      if (noTopicsHere()) return {};
      if (!reg) return project === app() && fixedTopic() ? { thread: fixedTopic() } : {};
      let known;
      if (options.topicFor) {
        const v = await options.topicFor(project);
        if (v === null) return {};
        known = v;
      } else if (project === app()) known = fixedTopic();
      if (options.topicFor && looksLikeAddress(project)) return {};
      if (project === "Unnamed app" || looksLikeAddress(project)) return { why: "this app has no name of its own (pass its site name to Watchtower), so it has no topic" };
      const r = await reg.ensure(project, { known });
      return { thread: r.id, why: r.why };
    } catch {
      return { why: "could not look up the topic" };
    }
  }
  function topicBad(project, id) {
    try {
      if (project) registry()?.forget(project);
      console.warn(`[watchtower] the Telegram topic ${id} for ${project ?? "this app"} does not exist any more: alerts go to General for now`);
    } catch {
    }
  }
  async function deliver(html, o = {}) {
    const t = token();
    const c = chat();
    const attempt = async (text, parse, thread, markup = o.markup) => {
      try {
        const res = await send(`https://api.telegram.org/bot${t}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: c, text, ...parse ? { parse_mode: "HTML" } : {}, ...thread ? { message_thread_id: thread } : {}, ...markup ? { reply_markup: markup } : {}, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(4e3)
        });
        if (!(res && res.ok === false)) return { ok: true, retry: false, why: "", threw: false, status: 200 };
        return { ok: false, retry: res.status >= 500 || res.status === 429, why: `Telegram answered ${res.status}`, threw: false, status: res.status };
      } catch (e) {
        return { ok: false, retry: true, why: `could not reach Telegram (${cut(e?.name ?? e, 60)})`, threw: true, status: 0 };
      }
    };
    const first = await attempt(html, true, o.thread);
    if (first.ok || first.threw) return first;
    const second = await attempt(plainOf(html).slice(0, 4e3), false, o.thread);
    if (second.ok || second.threw || second.status !== 400) return second;
    const third = o.markup ? await attempt(plainOf(html).slice(0, 4e3), false, o.thread, void 0) : second;
    if (third.ok || third.threw || !o.thread || third.status !== 400) return third;
    topicBad(o.project, o.thread);
    return attempt(plainOf(html).slice(0, 4e3), false, void 0, void 0);
  }
  function lose(html, r, first, failures, o = {}) {
    const willRetry = r.retry && failures <= retryMs.length;
    try {
      console.error(`[undelivered] ${JSON.stringify({ why: r.why, attempt: failures, willRetry, firstTried: new Date(first).toISOString(), alert: plainOf(html).slice(0, 1500) })}`);
    } catch {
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
      timer = void 0;
      void drain();
    }, retryMs[Math.min((queue[0]?.failures ?? 1) - 1, retryMs.length - 1)] ?? 3e4);
    timer.unref?.();
  }
  async function drain() {
    if (timer) clearTimeout(timer);
    timer = void 0;
    for (const q of queue.splice(0, queue.length)) {
      const cut1 = q.html.indexOf("\n");
      const note = `Delayed: first tried at ${clock(q.first, tz())}`;
      const where = { thread: q.thread, project: q.project, markup: q.markup };
      const r = await deliver(cut1 < 0 ? `${q.html}
${note}` : `${q.html.slice(0, cut1)}
${note}${q.html.slice(cut1)}`, where);
      if (r.ok) {
        stats.sent += 1;
        stats.late += 1;
      } else lose(q.html, r, q.first, q.failures + 1, where);
    }
  }
  async function post(html, o = {}) {
    if (!token() || !chat()) return;
    const first = Date.now();
    const project = o.project ?? app();
    const found = await Promise.race([topicOf(project), new Promise((done) => setTimeout(() => done({ why: "Telegram was too slow to look up the topic" }), 8e3))]);
    const thread = found.thread;
    if (found.why) {
      const line2 = `\u2139\uFE0F Sent here, not in the ${esc(project)} topic: ${esc(found.why)}.`;
      const cut1 = html.indexOf("\n");
      html = cut1 < 0 ? `${html}
${line2}` : `${html.slice(0, cut1)}
${line2}${html.slice(cut1)}`;
    }
    const where = { thread, project, markup: o.markup };
    const r = await deliver(html, where);
    if (r.ok) {
      stats.sent += 1;
      if (queue.length) await drain();
    } else lose(html, r, first, 1, where);
  }
  function keepAlive(work) {
    const context = globalThis[/* @__PURE__ */ Symbol.for("@vercel/request-context")];
    context?.get?.()?.waitUntil?.(work);
  }
  const personId = (p) => p.id ?? (p.text ? `t:${p.text.toLowerCase().slice(0, 80)}` : void 0);
  const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  const tracked = () => !!options.recorder || canKeep();
  const whoId = (w) => idOf(w) ?? (textOf(w) ? `t:${textOf(w).toLowerCase().slice(0, 80)}` : void 0);
  function tell(kind, fields, people = {}) {
    if (!token() || !chat()) return;
    const work = (async () => {
      try {
        const who = people.who ?? await resolveWho();
        const affected = people.affected ?? [];
        const persons = [];
        for (const w of [who, ...affected]) {
          if (!w) continue;
          const id = idOf(w);
          if (id && persons.some((p) => p.id === id)) continue;
          persons.push({ who: w, id, text: textOf(w) });
        }
        const key = (kind === "rejected" ? `${kind}|${cut(fields.where, 80)}|${JSON.stringify(fields.issues ?? "")}` : kind === "slow" ? `slow|${cut(fields.where, 120)}` : `${kind}|${cut(fields.message, 120)}`).slice(0, 300);
        const where = cut(fields.where, 200);
        const set = people.place ?? {};
        const found = (kind === "browser" || where.startsWith("/")) && where ? where : cut(fields.page, 200);
        const page = set.Page ?? (found || void 0);
        const known = [...options.explain ?? [], ...KNOWN].find((e) => e.match.test(`${fields.message ?? ""} ${fields.stack ?? ""}`));
        const base = kind === "rejected" ? "info" : known?.status ?? "stuck";
        const severity = asSeverity(people.severity) ?? asSeverity(known?.severity) ?? asSeverity(options.severity?.({ kind, where: cut(fields.where, 200), message: cut(fields.message, 400), status: base })) ?? guessSeverity(kind, base, cut(fields.where, 200), cut(fields.page, 200), cut(fields.message, 400));
        const title = kind === "slow" ? `Slow: ${where}` : kind === "rejected" ? `A form was turned away: ${where}` : `${cut(known?.means ?? `${cut(fields.name, 40) || (kind === "browser" ? "Page crash" : "Error")} in ${where || found || "the app"}`, 140)}`;
        const customerWords = cut(people.tell ?? known?.tell, 80) || void 0;
        const quiet = severity !== "urgent" && quietNow() && canKeep();
        record({ type: "event", app: app(), key, title: cut(title, 160), tell: customerWords, severity, kind, held: quiet, at: clockNow(), people: persons.flatMap((p) => {
          const id = personId(p);
          return id ? [{ id, who: p.who }] : [];
        }).slice(0, 20) });
        if (quiet) {
          stats.held += 1;
          return;
        }
        const turn = allowed(key, persons, page, kind === "slow" ? { ms: Number(fields.ms), immediate: false, quiet: options.slowQuietMs ?? 30 * 6e4 } : {});
        if (!turn.send) return;
        const label = `${SEVERITY_LABEL[severity]} \xB7 ${kind === "error" ? "ERROR on the server" : kind === "browser" ? "CRASH on a phone or browser" : kind === "slow" ? "SLOW page or route" : "REFUSED a request"}`;
        const vercelEnv = env("VERCEL_ENV");
        const sha = env("VERCEL_GIT_COMMIT_SHA");
        const plain = kind === "slow" ? ["What it means: It worked, but slowly. People wait, and some give up and leave.", "What to do: Look at that page or route (a slow database search is the usual reason). Not urgent unless it keeps happening."] : kind === "rejected" ? ["What it means: A request was turned away because a box was empty or not filled in the way we need.", "What to do: Nothing yet. If the same one keeps coming, that form is probably unclear and should be made simpler."] : known ? [`What it means: ${known.means}`, known.todo ? `What to do: ${known.todo}` : ""] : ["What it means: Not one we know yet.", "What to do: Send this whole message to whoever builds the app."];
        const peopleTotal = persons.length + turn.pending.length + turn.more;
        const times = 1 + turn.held;
        const keepsGoing = turn.held >= 5 || peopleTotal >= 3;
        const status = base !== "stuck" && keepsGoing ? "\u{1F7E0} SPREADING, fix it, then reach everyone listed" : kind === "slow" ? "\u{1F7E1} SLOW, a note" : LEVEL[base];
        const others = turn.pages.filter((x) => x !== page);
        const code = set.Code ?? codeOf(fields.stack);
        const doing = kind === "browser" ? `Using the page ${page ?? "(not known)"}` : kind === "rejected" ? `Sending a form to ${where}` : kind === "slow" ? `Waiting for ${set.Feature ?? where}` : `Running ${set.Feature ?? where}`;
        const saw = kind === "browser" ? "The page stopped or showed the error screen" : kind === "rejected" ? "The form was turned away" : kind === "slow" ? "It loaded, but slowly" : "The action did not go through";
        const cause = kind === "slow" ? `Took ${seconds(Number(fields.ms))} (limit ${seconds(Number(fields.limitMs))})${turn.max > Number(fields.ms) ? `, slowest so far ${seconds(turn.max)}` : ""}` : fields.message ? cut(fields.message, 400) : "";
        const howRows = [
          "How:",
          row("Doing", doing),
          row("Saw", saw),
          cause ? row("Cause", cause) : "",
          Array.isArray(fields.issues) ? row("Fields", fields.issues.map((i) => `${i.field}: ${i.message}`).join("; ")) : "",
          fields.digest ? row("Digest", String(fields.digest)) : "",
          fields.userAgent ? row("Device", String(fields.userAgent)) : "",
          `How many: ${times === 1 ? "once" : `${times} times since the last message`}${peopleTotal > 1 ? `, ${peopleTotal} people` : peopleTotal === 1 ? ", 1 person" : ""}`
        ];
        const heldLine = turn.held > 0 ? `Also happened ${turn.held} more time${turn.held === 1 ? "" : "s"} since the last message${turn.legacy.length ? `, to: ${esc(turn.legacy.join(" | "))}` : ""}.` : "";
        const listedWho = [...persons.map((p) => p.who), ...turn.pending];
        let repeats = {};
        let buttonId;
        if (tracked()) {
          buttonId = newId();
          const answer = await ask({ type: "alert", app: app(), id: buttonId, key, ids: listedWho.flatMap((w) => {
            const id = whoId(w);
            return id ? [id] : [];
          }).slice(0, 200), people: listedWho.slice(0, 20), at: clockNow() });
          if (answer?.muted) {
            stats.counted += 1;
            return;
          }
          repeats = answer?.repeats ?? {};
        }
        const mark = (w) => {
          const n = repeats[whoId(w) ?? ""];
          return n && n >= 2 ? { ...w, Repeat: `${ORDINAL[n] ?? `${n}th`} problem in 30 days, needs extra care` } : w;
        };
        await post(folded([
          `<b>${esc(app())}</b> \xB7 ${status}`,
          label,
          turn.again ? "Same problem again, to someone new." : "",
          ...peopleLines({ who: who ? mark(who) : void 0, extra: [...affected.map(mark), ...turn.pending.map(mark)], more: turn.more }),
          ...plain.map(esc)
        ], [
          ...peopleRows({ who: who ? mark(who) : void 0, affected: affected.map(mark), pending: turn.pending.map(mark), more: turn.more }),
          ...placeRows({ app: set.App ?? `${app()}${vercelEnv ? ` (${vercelEnv})` : ""}${sha ? ` ${sha.slice(0, 7)}` : ""}`, page, others, feature: set.Feature ?? (where || void 0), code }),
          ...howRows,
          heldLine
        ], fields.stack), { markup: buttonId && listedWho.length ? keyboardFor(buttonId, listedWho, severity) : void 0 });
      } catch {
      }
    })();
    keepAlive(work);
    void work;
  }
  function line(kind, fields, people, told = fields) {
    let out;
    try {
      out = `[${kind}] ${JSON.stringify(fields)}`;
    } catch {
      out = `[${kind}] ${JSON.stringify({ ...told, note: "some extra details could not be written" })}`;
    }
    try {
      if (kind === "rejected" || kind === "slow") console.warn(out);
      else console.error(out);
    } catch {
    }
    tell(kind, told, people);
  }
  function reportError2(where, error, extra = {}) {
    try {
      const e = error instanceof Error ? error : new Error(cut(error, 300));
      const { who, affected, severity, tell: tell2, where: placeRaw, ...rest } = extra && typeof extra === "object" ? extra : {};
      const mine = cleanWho(who);
      const place = cleanPlace(placeRaw);
      if (placeRaw !== void 0 && !place && typeof placeRaw === "string") rest.where = placeRaw;
      const others = Array.isArray(affected) ? affected.slice(0, 200).map(cleanWho).filter((w) => !!w) : [];
      const base = { where, name: e.name, message: cut(e.message, 400), digest: error?.digest, stack: cut(e.stack, 1200) };
      line("error", { ...base, ...rest, ...mine ? { who: mine } : {}, ...others.length ? { affected: others } : {}, ...place ? { place } : {} }, { who: mine, affected: others, place, severity: asSeverity(severity), tell: typeof tell2 === "string" ? tell2 : void 0 }, base);
    } catch {
    }
  }
  function reportRejected2(where, issues) {
    line("rejected", { where, issues: issues.slice(0, 5).map((i) => ({ field: i.path.join(".") || "(body)", message: cut(i.message, 160) })) });
  }
  function reportBrowserError2(body, userAgent) {
    const b = body && typeof body === "object" ? body : {};
    line("browser", { where: cut(b.where, 200), message: cut(b.message, 400), digest: cut(b.digest, 60) || void 0, stack: cut(b.stack, 1200), userAgent: cut(userAgent, 160) });
  }
  async function handleBrowserErrorReport2(request) {
    try {
      const text = await request.text();
      if (text.length > 4e3) return new Response(null, { status: 204 });
      reportBrowserError2(JSON.parse(text), request.headers.get("user-agent"));
    } catch {
    }
    return new Response(null, { status: 204 });
  }
  async function handleErrorReportTest2(request) {
    const c = chat();
    const given = new URL(request.url).searchParams.get("test");
    if (!token() || !c) return new Response("Telegram is not set up here: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are missing.", { status: 200 });
    if (given !== c) return new Response(null, { status: 404 });
    await post(`Test message from ${esc(app())}. If you can read this, errors will reach you here.`);
    return new Response("Sent. Look in Telegram.", { status: 200 });
  }
  function onRequestError2(error, request, context) {
    try {
      reportError2(`${request.method} ${context.routePath ?? request.path}`, error, { routeType: context.routeType, routerKind: context.routerKind, where: { Page: request.path } });
    } catch {
    }
  }
  let watching = false;
  function watchConsole2() {
    if (watching) return;
    watching = true;
    keepAlive(register2());
    const original = console.error.bind(console);
    console.error = (...args) => {
      original(...args);
      try {
        if (typeof args[0] === "string" && /^\[(error|rejected|browser|slow|telegram|undelivered|health|checkin)\]/.test(args[0])) return;
        const error = args.find((a) => a instanceof Error);
        if (!error) return;
        const label = typeof args[0] === "string" ? args[0].replace(/[\s:]+$/, "") : "logged error";
        reportError2(label, error, { logged: true });
      } catch {
      }
    };
  }
  function setWho2(fn) {
    whoFn = fn;
  }
  function announce(o) {
    const project = o.project ?? app();
    const severity = o.severity ?? "problem";
    const work = (async () => {
      try {
        const quiet = severity !== "urgent" && quietNow() && canKeep();
        if (severity !== "note" || quiet) record({ type: "event", app: project, key: `announce|${o.label}`.slice(0, 300), title: cut(o.label, 160), severity, kind: "announce", held: quiet, at: clockNow(), people: [] });
        if (quiet) {
          stats.held += 1;
          return;
        }
        await post(folded([
          `<b>${esc(project)}</b> \xB7 ${o.status}`,
          `${SEVERITY_LABEL[severity]} \xB7 ${o.label}`,
          ...peopleLines({ who: o.who, everyone: o.everyone }),
          `What it means: ${esc(o.means)}`,
          o.todo ? `What to do: ${esc(o.todo)}` : ""
        ], [
          ...peopleRows({ who: o.who, everyone: o.everyone }),
          ...placeRows({ app: o.place?.app ?? project, page: o.place?.page, feature: o.place?.feature, code: o.place?.code }),
          "How:",
          ...o.how.map(([k, v]) => row(k, v))
        ]), { project });
      } catch {
      }
    })();
    keepAlive(work);
    return work;
  }
  async function sendDigest2(rows = []) {
    try {
      const span = formatDuration(Date.now() - stats.since);
      const snapshot = { ...stats };
      stats.sent = stats.counted = stats.late = stats.failed = stats.slow = stats.providers = stats.held = 0;
      stats.since = Date.now();
      await post(fit([
        `<b>${esc(app())}</b> \xB7 \u{1F7E2} ALIVE`,
        "Watchtower is alive",
        `What it means: Watchtower is running and reached Telegram. This is the daily proof. Since the last one (${esc(span)} ago):`,
        row("Alerts sent", String(snapshot.sent)),
        row("Repeats counted instead of sent", String(snapshot.counted)),
        row("Slow notes", String(snapshot.slow)),
        row("Provider changes", String(snapshot.providers)),
        row("Kept for the morning digest (quiet hours)", String(snapshot.held)),
        row("Delivered late, after a retry", String(snapshot.late)),
        snapshot.failed ? `\u2757 Could not be delivered: ${snapshot.failed} (see the logs, search [undelivered])` : row("Could not be delivered", "0"),
        ...rows.map(esc)
      ]));
    } catch {
    }
  }
  const say = (html, o = {}) => post(fit(html.split("\n")), o);
  async function followedUp2(who) {
    try {
      const base = monitorBase();
      if (!base || !monitorKey()) return false;
      const ids = (Array.isArray(who) ? who : [who]).flatMap((w) => {
        const c = cleanWho(w);
        const id = c ? idOf(c) ?? (textOf(c) ? `t:${textOf(c).toLowerCase().slice(0, 80)}` : void 0) : void 0;
        return id ? [id] : [];
      });
      if (!ids.length) return false;
      const res = await send(`${base}/followup`, { method: "POST", headers: { "content-type": "application/json", "x-watchtower-key": monitorKey() }, body: JSON.stringify({ app: app(), ids }), signal: AbortSignal.timeout(4e3) });
      return !(res && res.ok === false);
    } catch {
      return false;
    }
  }
  function reportSlow2(route, ms, extra = {}) {
    try {
      const limit = extra?.limitMs ?? options.slowMs ?? 5e3;
      if (!(ms > limit)) return;
      const mine = cleanWho(extra?.who);
      const others = Array.isArray(extra?.affected) ? extra.affected.slice(0, 200).map(cleanWho).filter((w) => !!w) : [];
      const place = cleanPlace(extra?.where);
      const fields = { where: cut(route, 200), ms: Math.round(ms), limitMs: limit, page: cut(extra?.page, 200) || void 0 };
      stats.slow += 1;
      line("slow", { ...fields, ...mine ? { who: mine } : {}, ...others.length ? { affected: others } : {} }, { who: mine, affected: others, place, severity: asSeverity(extra?.severity) }, fields);
    } catch {
    }
  }
  async function timed2(route, fn, extra) {
    const start = Date.now();
    try {
      return await fn();
    } finally {
      reportSlow2(route, Date.now() - start, extra);
    }
  }
  function timedHandler2(route, handler, extra) {
    return (...args) => timed2(route, () => handler(...args), extra);
  }
  function healthCheck2(checks = {}, o = {}) {
    return async (_request) => {
      const start = Date.now();
      const result = {};
      await Promise.all(Object.entries(checks).map(async ([name, check]) => {
        try {
          let clear;
          try {
            result[name] = await Promise.race([
              Promise.resolve().then(check).then((v) => v === false ? "failed" : "ok"),
              new Promise((done) => {
                clear = setTimeout(() => done("timeout"), o.timeoutMs ?? 2e3);
              })
            ]);
          } finally {
            clearTimeout(clear);
          }
        } catch (e) {
          result[name] = "failed";
          console.warn(`[health] ${name} failed: ${cut(e?.message, 200)}`);
        }
      }));
      const ok = Object.values(result).every((v) => v === "ok");
      return new Response(JSON.stringify({ ok, checks: result, ms: Date.now() - start }), { status: ok ? 200 : 503, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    };
  }
  async function checkIn2(job, o = {}) {
    const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
    if (!base) return false;
    const work = (async () => {
      try {
        const url = new URL(`${base.replace(/\/$/, "")}/checkin/${encodeURIComponent(job)}`);
        if (o.every != null) url.searchParams.set("every", String(o.every));
        if (o.grace != null) url.searchParams.set("grace", String(o.grace));
        url.searchParams.set("app", app());
        const res = await send(url.toString(), { method: "POST", headers: { "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" }, signal: AbortSignal.timeout(4e3) });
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
  let registered = false;
  let warnedUnnamed = false;
  async function register2(o = {}) {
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
      if (!base || !named() || looksLikeAddress(name) || registered && !o.url || vercelEnv && vercelEnv !== "production") return false;
      const host = env("VERCEL_PROJECT_PRODUCTION_URL");
      const url = o.url ?? options.healthUrl ?? env("WATCHTOWER_HEALTH_URL") ?? (host ? `https://${host}/api/health` : void 0);
      if (!url) return false;
      registered = true;
      const res = await send(`${base.replace(/\/$/, "")}/register`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" },
        body: JSON.stringify({ app: name, url, topic: fixedTopic(), notify: options.notifyUrl ?? env("WATCHTOWER_NOTIFY_URL") ?? (host ? `https://${host}/api/watchtower/notify` : void 0) }),
        signal: AbortSignal.timeout(4e3)
      });
      return !(res && res.ok === false);
    } catch {
      registered = false;
      return false;
    }
  }
  function notifyHandler2(sender) {
    return async (request) => {
      try {
        const given = request.headers.get("x-watchtower-key") ?? "";
        const secret = monitorKey();
        if (!secret || given.length !== secret.length || [...given].reduce((d, c, i) => d | c.charCodeAt(0) ^ secret.charCodeAt(i), 0) !== 0) return new Response(null, { status: 401 });
        const text = await request.text();
        if (text.length > 6e4) return new Response(null, { status: 413 });
        const body = JSON.parse(text);
        const results = [];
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
            results.push({ id, ok: false, why: cut(e?.message ?? e, 120) });
          }
        }
        return new Response(JSON.stringify({ results }), { status: 200, headers: { "content-type": "application/json" } });
      } catch {
        return new Response(null, { status: 400 });
      }
    };
  }
  const providerStates = /* @__PURE__ */ new Map();
  async function reportProvider2(provider, check, state, detail = "", o = {}) {
    try {
      const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
      if (base && !o.app) {
        const res = await send(`${base.replace(/\/$/, "")}/provider`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" },
          body: JSON.stringify({ app: app(), provider: cut(provider, 80), check: cut(check, 80), state, detail: cut(detail, 300) }),
          signal: AbortSignal.timeout(4e3)
        });
        return !(res && res.ok === false);
      }
      const project = o.app ?? app();
      const key = `${project}|${provider}|${check}`;
      const before = providerStates.get(key);
      providerStates.set(key, state);
      if (before === state || !before && state === "ok") return false;
      stats.providers += 1;
      const text = cut(detail, 300);
      const view = {
        problem: { status: "\u{1F534} PROVIDER PROBLEM, act now", means: `${provider} (${check}) has a problem that hurts customers: ${text}`, todo: "Fix it today: top up, ask the provider, or renew the key. Customers are affected until you do.", saw: "Customers' messages or payments may fail" },
        warning: { status: "\u{1F7E1} PROVIDER WARNING, act soon", means: `${provider} (${check}) needs attention before it hurts customers: ${text}`, todo: "Sort it out soon. Nothing is broken yet.", saw: "Nothing yet, caught before any error" },
        ok: { status: "\u{1F7E2} PROVIDER OK AGAIN", means: `${provider} (${check}) is fine again: ${text}`, todo: "Nothing to do.", saw: "It works again" }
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
        how: [["Doing", `Checking ${provider} (${check}) ahead of customers`], ["Saw", view.saw], ["Cause", text || "not given"], ["Changed", `${before ?? "first look"} to ${state}`], ["How many", "once, on this change"]]
      });
      return true;
    } catch {
      return false;
    }
  }
  const providerBalance2 = (provider, balance, o) => {
    const unit = o.unit ? `${o.unit} ` : "";
    const state = balance <= 0 ? "problem" : balance < o.min ? "warning" : "ok";
    return reportProvider2(provider, o.check ?? "balance", state, `Balance is ${unit}${balance}, ${state === "ok" ? "above" : "below"} the ${unit}${o.min} minimum.`, o);
  };
  const providerSender2 = (provider, approved, o = {}) => reportProvider2(provider, o.check ?? "sender ID", approved ? "ok" : "problem", approved ? `Sender ID${o.sender ? ` "${o.sender}"` : ""} is approved.` : `Sender ID${o.sender ? ` "${o.sender}"` : ""} is not approved, so messages may not be delivered.`, o);
  const providerKeyExpiry2 = (provider, expires, o = {}) => {
    const at = new Date(expires).getTime();
    if (!Number.isFinite(at)) return Promise.resolve(false);
    const days = Math.ceil((at - Date.now()) / 864e5);
    const state = days <= 0 ? "problem" : days <= (o.warnDays ?? 14) ? "warning" : "ok";
    return reportProvider2(provider, o.check ?? "API key", state, days <= 0 ? `The key expired on ${new Date(at).toISOString().slice(0, 10)}.` : `The key expires in ${days} day${days === 1 ? "" : "s"}, on ${new Date(at).toISOString().slice(0, 10)}.`, o);
  };
  const topics = {
    list: async () => registry()?.list() ?? { ok: false, why: "no Telegram group with topics is set up" },
    adopt: async (known) => registry()?.adopt(known) ?? { added: [], why: "no Telegram group with topics is set up" }
  };
  return { topics, reportError: reportError2, reportRejected: reportRejected2, reportBrowserError: reportBrowserError2, handleBrowserErrorReport: handleBrowserErrorReport2, handleErrorReportTest: handleErrorReportTest2, onRequestError: onRequestError2, watchConsole: watchConsole2, setWho: setWho2, reportSlow: reportSlow2, timed: timed2, timedHandler: timedHandler2, healthCheck: healthCheck2, checkIn: checkIn2, reportProvider: reportProvider2, providerBalance: providerBalance2, providerSender: providerSender2, providerKeyExpiry: providerKeyExpiry2, sendDigest: sendDigest2, announce, say, followedUp: followedUp2, notifyHandler: notifyHandler2, flush: drain, providerStates, queue, register: register2 };
}
var watchtower = createWatchtower();
var { reportError, reportRejected, reportBrowserError, handleBrowserErrorReport, handleErrorReportTest, onRequestError, watchConsole, setWho, reportSlow, timed, timedHandler, healthCheck, checkIn, reportProvider, providerBalance, providerSender, providerKeyExpiry, sendDigest, register, followedUp, notifyHandler } = watchtower;

export {
  KNOWN,
  cut,
  esc,
  reach,
  whoLines,
  LEVEL,
  parseDuration,
  formatDuration,
  clock,
  SEVERITY_LABEL,
  folded,
  fit,
  createWatchtower,
  reportError,
  reportRejected,
  reportBrowserError,
  handleBrowserErrorReport,
  handleErrorReportTest,
  onRequestError,
  watchConsole,
  setWho,
  reportSlow,
  timed,
  timedHandler,
  healthCheck,
  checkIn,
  reportProvider,
  providerBalance,
  providerSender,
  providerKeyExpiry,
  sendDigest,
  register,
  followedUp,
  notifyHandler
};
