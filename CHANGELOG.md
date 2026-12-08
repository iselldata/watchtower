# Changelog

## 0.4.0

### For apps

Update the package. Nothing existing changes. To use the new things:

- **Add `app/api/health/route.ts`:** `export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });` (from `@demonbloodx2/watchtower/next`).
  It answers fast and checks the database. Let it through any sign-in middleware.
- **Run the outside monitor once** (`npx watchtower-monitor`, see the README) and list each app's health address. It opens each every five
  minutes, alerts when one fails twice in a row, and again when it is back, with how long it was down.
- **Scheduled jobs call `checkIn("send-reminders", { every: "1h" })`** after their work. If a job misses its time plus grace the monitor says
  "send-reminders has not run since 14:00". Needs `WATCHTOWER_MONITOR_URL` and `WATCHTOWER_MONITOR_KEY` in the app.
- **Provider checks:** `providerBalance`, `providerSender`, `providerKeyExpiry` (and `reportProvider` for anything else), run from a scheduled job.
  One alert per change of state, never every time.
- **Slow routes:** wrap a handler in `timedHandler("GET /api/orders", handler)`, or call `reportSlow(route, ms, { who, page })`. Over `slowMs`
  (default 5 seconds) it is a note, grouped by route, with the people affected.
- **Delivery:** nothing to do. A failed send to Telegram is now kept, logged as `[undelivered]` and retried. Look for the daily
  "Watchtower is alive" message; if a day passes without it, Watchtower itself needs looking at.

### Also in this version

- **Apps register themselves; there is no list to keep.** `watchConsole()` (or `register()`) tells the monitor the app's name and health address when
  its server starts in production. Set `WATCHTOWER_MONITOR_URL` and `WATCHTOWER_MONITOR_KEY` once as shared Vercel team variables and every app,
  new ones included, is watched from its first deploy. Previews and local development never register. A registered app with no `/api/health`
  yet is told once as a to-do ("NO HEALTH ROUTE"), not as an outage; one deleted for good is forgotten after two weeks down. The monitor's
  `WATCHTOWER_APPS` is now optional, and `WATCHTOWER_IGNORE` names apps never to watch. New: `register`, option `healthUrl`.
- **A ready-made monitor project, `monitor/`** (Next, deploys to Vercel with Root Directory `monitor`): the route, the cron in `vercel.json`, MongoDB for the
  state, and the apps and jobs set by environment variables. Nothing to write.
- **The monitor runs on Vercel too.** `vercelMonitor(options)` gives two route handlers; a Vercel Cron job calls `.../tick` every five minutes,
  and the state is kept in a `store` you give it (for example MongoDB) instead of a file. Each call reads the state first and writes it after.
  Alerts that could not be delivered are kept in the stored state and sent by the next run. In the apps, set `WATCHTOWER_MONITOR_URL` to the
  monitor's `/api/watchtower`. A five-minute cron needs Vercel Pro.

- **Down alerts** (`@demonbloodx2/watchtower/monitor`, `watchtower-monitor`): health checks every five minutes, two failures in a row, a "back"
  alert with how long it was down. State is kept in a file across restarts.
- **Heartbeats:** `checkIn(job, { every, grace })` in the apps; the monitor alerts once when a job is late and again when it runs. Jobs can also
  be listed in the monitor so one that never started is noticed.
- **Provider health:** state-change alerts only; with a monitor the state survives servers that start fresh on every request.
- **Slow notes:** `reportSlow`, `timed`, `timedHandler`, options `slowMs` and `slowQuietMs`. Repeats are counted, never sent one by one.
- **Delivery:** a failed send is kept (up to 50), written to the logs with its text, and retried after 30s, 1m, 2m, 5m and 10m (`retryMs`). A delayed
  alert starts with "Delayed: first tried at ...". The daily "Watchtower is alive" line (`sendDigest`, and the monitor sends it every morning)
  counts what was sent, counted instead, delivered late and not delivered.
- Every new alert has the same Who, Where and How blocks and a status on the first line. New exports: `healthCheck`, `checkIn`, `reportProvider`,
  `providerBalance`, `providerSender`, `providerKeyExpiry`, `reportSlow`, `timed`, `timedHandler`, `sendDigest`, `createMonitor`.

## 0.3.0

### For apps

Nothing to change in an app to get these; update the package. To use them:

- **Every alert has the same three blocks, in this order: Who, Where, How.** Who is the person and how to reach them. Where is the app, the
  page or screen, the feature or route, and the file and function in our code. How is what they were doing, what they saw, the real
  cause in the server's or provider's own words, and how many people or times. A block with nothing known says "not known".
- **Where is filled in for you** from the report's `where`, the request (page and route, which `onRequestError` and the browser report
  already carry) and the stack. To set it exactly, pass `extra.where` as an object: `{ App, Page, Feature, Code }`. What is left out is
  still filled in. The `WatchPlace` type is exported.
- **Each different page is shown when repeats are grouped** ("Also seen on").
- **The first line says which project it is and a status**: stuck (reach out now), had trouble (check in), blip (no call needed), for info
  (nothing to do), or spreading (a small problem now hitting many). It used to start with "ERROR on the server"; that is now the second line.
  An app's own `explain` entries can set `status`. Anything unexplained is "stuck".
- **`extra.who` and `extra.affected`** (see below): the person, or the people, the problem happened to.

### Also in this version

- **A person per alert.** `reportError(where, error, { who })` takes `who`: an object of short labelled text values, for example
  `{ Name, Role, Shop, Phone, WhatsApp, Email, Account, Open }`. It is the alert's Who block and wins over `setWho` for that alert.
  The type is exported as `WatchWho` (and `WatchExtra` for the whole `extra`).
- **Tappable contact details in Telegram.** Messages are now sent as HTML. In the Who block `Phone` is a tap-to-call link, `WhatsApp` and
  `Open` are links, `Email` is a mailto link. Everything else is escaped, so a name can never break the message. If Telegram ever refuses
  a message, the same words are sent again as plain text.
- **Repeats do not hide people.** Repeats of the same failure are still grouped, but the different people affected are kept (by `Account`,
  else `Phone`). A repeat from a new person is sent at once; people held back are listed with their contact lines in the next message,
  up to 10, then "and N more".
- **Several people in one alert.** `extra.affected` takes a list of who objects, shown under "Affected" (up to 10, then "and N more").
- **Safety.** Each value is cut to 200 characters and a who holds at most 12 fields. No other field of `extra` is ever sent to Telegram
  (it stays in the logs). Reporting never throws, even for a circular or unreadable `extra`.
- Existing behaviour is unchanged: `setWho`, counting, the per-minute limit, `watchConsole`, the crash screens. Visible changes to a message:
  the Who lines start with a "Who:" heading, `Email` in a who is a link, "Where:" is now a block (the route is its Feature line), and
  "Message:" is now "Cause:".

## 0.2.0

- Errors that a route catches and only logs reach Telegram too (`watchConsole`); uncaught page errors are reported by `WatchtowerListener`.
- Each alert can name the shop and the person it happened to (`setWho`), and a repeat lists the others it also happened to.
- An alert leads with what it means and what to do in plain words, for the common problems, with the technical part underneath.
- Built files are kept in the repo so an app can install straight from GitHub.

## 0.1.0

- Errors, crashes and refused requests written to the logs and sent to Telegram, with repeats counted.
