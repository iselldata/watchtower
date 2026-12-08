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
import { clock, createWatchtower, formatDuration, parseDuration, type ProviderState, type WatchtowerOptions } from "./index";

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
  // For tests.
  now?: () => number;
}

type AppState = { fails: number; firstFail?: number; down?: number; lastOk?: number; why?: string; missing?: number };
type JobState = { last: number; every: number; grace: number; app?: string; late?: number };
type State = { apps: Record<string, AppState>; jobs: Record<string, JobState>; providers: Record<string, ProviderState>; digestDay?: string; registered: Record<string, { url: string; at: number }>; queue: { html: string; first: number; failures: number }[] };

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
  const watch = createWatchtower({ app: "Watchtower", ...options });

  const empty = (): State => ({ apps: {}, jobs: {}, providers: {}, registered: {}, queue: [] });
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
    state.digestDay = day;
    const apps = allApps();
    const names = apps.map((a) => a.name);
    const down = names.filter((n) => state.apps[n]?.down);
    const late = Object.entries(state.jobs).filter(([, j]) => j.late).map(([n]) => n);
    const bad = [...watch.providerStates].filter(([, v]) => v !== "ok");
    await watch.sendDigest([
      names.length ? (down.length ? `❗ Apps down: ${down.join(", ")}` : `Apps checked: ${names.length}, all up (${names.join(", ")})`) : "Apps checked: none set up",
      Object.keys(state.jobs).length ? (late.length ? `❗ Jobs not running: ${late.join(", ")}` : `Jobs: ${Object.keys(state.jobs).length}, all on time`) : "Jobs: none expected",
      watch.providerStates.size ? (bad.length ? `❗ Providers needing attention: ${bad.map(([k, v]) => `${k.split("|").slice(1).join(" ")} (${v})`).join(", ")}` : `Providers: ${watch.providerStates.size} checks, all ok`) : "Providers: none reported",
    ]);
  }

  async function tick() {
    try {
      await load();
      if (watch.queue.length) await watch.flush();
      await Promise.all(allApps().map((a) => checkApp(a).catch(() => undefined)));
      await forgetGone();
      for (const [name, job] of Object.entries(state.jobs)) await checkJob(name, job).catch(() => undefined);
      await digest();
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
        if (!name || !/^https:\/\/([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(address)) return new Response(null, { status: 400 });
        await load();
        const known = state.registered[name]?.url === address || (options.apps ?? []).some((a) => a.name === name);
        if (!known && Object.keys(state.registered).length >= 200) return new Response(null, { status: 429 });
        state.registered[name] = { url: address, at: now() };
        if (!known && !(options.ignore ?? []).includes(name)) {
          await watch.announce({
            project: name,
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
