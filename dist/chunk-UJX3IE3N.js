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
function fit(rows, stack) {
  const head = rows.filter(Boolean);
  while (head.join("\n").length > MAX_MESSAGE && head.length > 3) head.pop();
  let tail = "";
  if (stack) {
    const space = MAX_MESSAGE - head.join("\n").length - 2;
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
function createWatchtower(options = {}) {
  const token = () => options.token ?? env("TELEGRAM_BOT_TOKEN");
  const chat = () => options.chatId ?? env("TELEGRAM_CHAT_ID");
  const quietMs = options.quietMs ?? 5 * 6e4;
  const perMinute = options.perMinute ?? 12;
  const send = options.fetch ?? ((...args) => fetch(...args));
  const app = () => options.app ?? env("VERCEL_PROJECT_PRODUCTION_URL") ?? env("VERCEL_URL") ?? "local";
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
  const stats = { sent: 0, counted: 0, late: 0, failed: 0, slow: 0, providers: 0, since: Date.now() };
  const tz = () => options.timeZone ?? "UTC";
  const retryMs = options.retryMs ?? [3e4, 6e4, 12e4, 3e5, 6e5];
  const queue = [];
  let timer;
  async function deliver(html) {
    const t = token();
    const c = chat();
    const attempt = async (text, parse) => {
      try {
        const res = await send(`https://api.telegram.org/bot${t}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: c, text, ...parse ? { parse_mode: "HTML" } : {}, disable_web_page_preview: true }),
          signal: AbortSignal.timeout(4e3)
        });
        if (!(res && res.ok === false)) return { ok: true, retry: false, why: "", threw: false };
        return { ok: false, retry: res.status >= 500 || res.status === 429, why: `Telegram answered ${res.status}`, threw: false };
      } catch (e) {
        return { ok: false, retry: true, why: `could not reach Telegram (${cut(e?.name ?? e, 60)})`, threw: true };
      }
    };
    const first = await attempt(html, true);
    if (first.ok || first.threw) return first;
    return attempt(plainOf(html).slice(0, 4e3), false);
  }
  function lose(html, r, first, failures) {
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
    queue.push({ html, first, failures });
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
      const r = await deliver(cut1 < 0 ? `${q.html}
${note}` : `${q.html.slice(0, cut1)}
${note}${q.html.slice(cut1)}`);
      if (r.ok) {
        stats.sent += 1;
        stats.late += 1;
      } else lose(q.html, r, q.first, q.failures + 1);
    }
  }
  async function post(html) {
    if (!token() || !chat()) return;
    const first = Date.now();
    const r = await deliver(html);
    if (r.ok) {
      stats.sent += 1;
      if (queue.length) await drain();
    } else lose(html, r, first, 1);
  }
  function keepAlive(work) {
    const context = globalThis[/* @__PURE__ */ Symbol.for("@vercel/request-context")];
    context?.get?.()?.waitUntil?.(work);
  }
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
        const turn = allowed(key, persons, page, kind === "slow" ? { ms: Number(fields.ms), immediate: false, quiet: options.slowQuietMs ?? 30 * 6e4 } : {});
        if (!turn.send) return;
        const label = kind === "error" ? "ERROR on the server" : kind === "browser" ? "CRASH on a phone or browser" : kind === "slow" ? "SLOW page or route" : "REFUSED a request";
        const vercelEnv = env("VERCEL_ENV");
        const sha = env("VERCEL_GIT_COMMIT_SHA");
        const known = [...options.explain ?? [], ...KNOWN].find((e) => e.match.test(`${fields.message ?? ""} ${fields.stack ?? ""}`));
        const plain = kind === "slow" ? ["What it means: It worked, but slowly. People wait, and some give up and leave.", "What to do: Look at that page or route (a slow database search is the usual reason). Not urgent unless it keeps happening."] : kind === "rejected" ? ["What it means: A request was turned away because a box was empty or not filled in the way we need.", "What to do: Nothing yet. If the same one keeps coming, that form is probably unclear and should be made simpler."] : known ? [`What it means: ${known.means}`, known.todo ? `What to do: ${known.todo}` : ""] : ["What it means: Not one we know yet.", "What to do: Send this whole message to whoever builds the app."];
        const peopleTotal = persons.length + turn.pending.length + turn.more;
        const times = 1 + turn.held;
        const keepsGoing = turn.held >= 5 || peopleTotal >= 3;
        const base = kind === "rejected" ? "info" : known?.status ?? "stuck";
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
        await post(fit([
          `<b>${esc(app())}</b> \xB7 ${status}`,
          label,
          turn.again ? "Same problem again, to someone new." : "",
          ...plain.map(esc),
          ...peopleRows({ who, affected, pending: turn.pending, more: turn.more }),
          ...placeRows({ app: set.App ?? `${app()}${vercelEnv ? ` (${vercelEnv})` : ""}${sha ? ` ${sha.slice(0, 7)}` : ""}`, page, others, feature: set.Feature ?? (where || void 0), code }),
          ...howRows,
          heldLine
        ], fields.stack));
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
      const { who, affected, where: placeRaw, ...rest } = extra && typeof extra === "object" ? extra : {};
      const mine = cleanWho(who);
      const place = cleanPlace(placeRaw);
      if (placeRaw !== void 0 && !place && typeof placeRaw === "string") rest.where = placeRaw;
      const others = Array.isArray(affected) ? affected.slice(0, 200).map(cleanWho).filter((w) => !!w) : [];
      const base = { where, name: e.name, message: cut(e.message, 400), digest: error?.digest, stack: cut(e.stack, 1200) };
      line("error", { ...base, ...rest, ...mine ? { who: mine } : {}, ...others.length ? { affected: others } : {}, ...place ? { place } : {} }, { who: mine, affected: others, place }, base);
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
    const work = (async () => {
      try {
        await post(fit([
          `<b>${esc(project)}</b> \xB7 ${o.status}`,
          o.label,
          `What it means: ${esc(o.means)}`,
          o.todo ? `What to do: ${esc(o.todo)}` : "",
          ...peopleRows({ who: o.who, everyone: o.everyone }),
          ...placeRows({ app: o.place?.app ?? project, page: o.place?.page, feature: o.place?.feature, code: o.place?.code }),
          "How:",
          ...o.how.map(([k, v]) => row(k, v))
        ]));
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
      stats.sent = stats.counted = stats.late = stats.failed = stats.slow = stats.providers = 0;
      stats.since = Date.now();
      await post(fit([
        `<b>${esc(app())}</b> \xB7 \u{1F7E2} ALIVE`,
        "Watchtower is alive",
        `What it means: Watchtower is running and reached Telegram. This is the daily proof. Since the last one (${esc(span)} ago):`,
        row("Alerts sent", String(snapshot.sent)),
        row("Repeats counted instead of sent", String(snapshot.counted)),
        row("Slow notes", String(snapshot.slow)),
        row("Provider changes", String(snapshot.providers)),
        row("Delivered late, after a retry", String(snapshot.late)),
        snapshot.failed ? `\u2757 Could not be delivered: ${snapshot.failed} (see the logs, search [undelivered])` : row("Could not be delivered", "0"),
        ...rows.map(esc)
      ]));
    } catch {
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
      line("slow", { ...fields, ...mine ? { who: mine } : {}, ...others.length ? { affected: others } : {} }, { who: mine, affected: others, place }, fields);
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
  async function register2(o = {}) {
    try {
      const base = options.monitorUrl ?? env("WATCHTOWER_MONITOR_URL");
      const name = app();
      const vercelEnv = env("VERCEL_ENV");
      if (!base || name === "local" || registered && !o.url || vercelEnv && vercelEnv !== "production") return false;
      const host = env("VERCEL_PROJECT_PRODUCTION_URL");
      const url = o.url ?? options.healthUrl ?? env("WATCHTOWER_HEALTH_URL") ?? (host ? `https://${host}/api/health` : void 0);
      if (!url) return false;
      registered = true;
      const res = await send(`${base.replace(/\/$/, "")}/register`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-watchtower-key": options.monitorKey ?? env("WATCHTOWER_MONITOR_KEY") ?? "" },
        body: JSON.stringify({ app: name, url }),
        signal: AbortSignal.timeout(4e3)
      });
      return !(res && res.ok === false);
    } catch {
      registered = false;
      return false;
    }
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
  return { reportError: reportError2, reportRejected: reportRejected2, reportBrowserError: reportBrowserError2, handleBrowserErrorReport: handleBrowserErrorReport2, handleErrorReportTest: handleErrorReportTest2, onRequestError: onRequestError2, watchConsole: watchConsole2, setWho: setWho2, reportSlow: reportSlow2, timed: timed2, timedHandler: timedHandler2, healthCheck: healthCheck2, checkIn: checkIn2, reportProvider: reportProvider2, providerBalance: providerBalance2, providerSender: providerSender2, providerKeyExpiry: providerKeyExpiry2, sendDigest: sendDigest2, announce, flush: drain, providerStates, queue, register: register2 };
}
var watchtower = createWatchtower();
var { reportError, reportRejected, reportBrowserError, handleBrowserErrorReport, handleErrorReportTest, onRequestError, watchConsole, setWho, reportSlow, timed, timedHandler, healthCheck, checkIn, reportProvider, providerBalance, providerSender, providerKeyExpiry, sendDigest, register } = watchtower;

export {
  KNOWN,
  LEVEL,
  parseDuration,
  formatDuration,
  clock,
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
  register
};
