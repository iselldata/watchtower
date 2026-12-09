# Changelog

## 0.8.1

A shorter morning digest and weekly summary.

- **Morning digest:** a bold one-line summary ("4 problems, 3 people hit, 3 still need a call"), the worst problem, and the first three people to call
  with their numbers. Everything else (what broke, what waited, the full follow-up list) is folded under **Details**.
- **Weekly summary:** a one-line summary and the worst problem on top; the top five problems are folded.

## 0.8.0

Topics need no setup. Fixes 0.7.0, which sent an app that used to work to General.

- **The topic list lives in Telegram.** A pinned message in the group's General topic, written by the bot, one line per app (`Passa: 9`). An app
  reads it the first time it speaks (and keeps it in memory), posts in its topic, and makes the topic once if the app is not there. Two servers
  making the same app's topic at the same moment end with the lowest id and the extra topic deleted.
- **The name comes from the app's code**, not settings and never the web address: `createWatchtower({ app: siteConfig.name })`, else
  `WATCHTOWER_APP`, else the `name` in `package.json`. A name that looks like an address is refused (not registered, no topic).
- **Older settings are honoured, never broken.** `topicId`, `WATCHTOWER_TOPIC_ID` and `TELEGRAM_TOPIC_ID` still work and are added to the list.
  Only when Telegram itself fails does an alert go to General, and it says why in the message. A chat without topics is unchanged.
- **The monitor moves what it remembered into the list**, once (old versions kept `topics` in its state; web addresses are skipped). It also
  answers `GET /api/watchtower/topics` (with the key) with the list. The monitor's own messages stay in General.
- **Commands:** `watchtower-topic list`, `watchtower-topic add <App> <id>`, `watchtower-topic delete <id> ...` (asks first, never General or a topic in
  the list). `create` is gone: nothing needs setting up.
- Removed from 0.7.0: the "has no Telegram topic yet" notice.

### For apps

Each app passes its name when it starts Watchtower, from its own site name, and nothing else:

```ts
createWatchtower({ app: siteConfig.name }); // or the metadata applicationName
```

No `WATCHTOWER_APP` or `WATCHTOWER_TOPIC_ID` is needed (both still work if set). **Update and deploy the monitor first**, then the apps, so an app
that already had a topic keeps it.

## 0.7.0 (replaced by 0.8.0)

Made topics a setting (`WATCHTOWER_APP`, `WATCHTOWER_TOPIC_ID`) and sent an app with no topic id to General. Do not use: 0.8.0 needs no settings.

## 0.6.2

Shorter alerts, and buttons that fit a phone.

- **Short top, details folded.** An alert shows the person to contact (name, a number to tap, a WhatsApp link, "prefers: ..." when the app says how they like to be reached),
  what it means and what to do. Who in full, Where, How, the cause and the trace sit in an expandable **Details** block. Up to three people on top, then "and N more".
  The monitor's own alerts (down, jobs, providers) are laid out the same way. Nothing was removed, only folded.
- **Two buttons to a row**, with shorter labels (Admin, Mute 1h), so none is cut off on a phone. The Send, Change the text and Cancel buttons under a fixed message have a row each.

## 0.6.1

Fixes duplicate topics and repeated "NEW APP" messages.

When an app started on many servers at once (the first minutes after a deploy), each server asked the monitor for the app's topic at the same moment,
so one topic was made per server, and the "new app watched" message was sent once per server. Now only one server may make a topic or announce an app:
`MonitorStore.shared` (`claim`, `get`, `set`) is the atomic claim they share, and the others wait for the first one's topic. The monitor project's
MongoDB store has it. **A store without `shared` can still race when several servers run**; give it one wherever more than one server can run.
Topics that were already duplicated have to be deleted by hand in Telegram (delete all but any one: a deleted topic is noticed on the next alert,
which goes to the main chat and then to a fresh topic made once).

## 0.6.0

Following up with customers.

### For apps

Update the package. Alerts that name people now have buttons and carry a hidden id; nothing else changes.

- **To be able to tell people it is fixed:** add `app/api/watchtower/notify/route.ts`: `export const POST = notifyHandler(async ({ who, text, channel }) => { ... });` (from `@demonbloodx2/watchtower/next`),
  sending with the app's own WhatsApp or SMS. Add `tell: "with your order messages"` to alerts (or to `explain` entries) to name the problem in plain words.
- Put what to reach a person by in `who`: `Phone`, `WhatsApp` (a number or a link), `Open` (an https link to their page in the admin), `Name`. Never anything a customer typed.
- New: `notifyHandler`, `followedUp(who)` (also marks open follow-ups helped), `extra.tell`, `Explanation.tell`, option `notifyUrl`.

### For the monitor

Redeploy it, then run `POST <monitor>/api/watchtower/setup-telegram` again (it now listens for messages too, for `/followups`).
Optional: `WATCHTOWER_ALLOWED_USERS` to limit the bot to certain Telegram users.

### Also in this version

- **Buttons** on every alert that names people: Call, WhatsApp, Open in admin, Contacted, Handled, Fixed, Mute 1 hour. A refused button never costs the alert.
- **Follow-ups** with statuses (new, contacted, helped, told), `/followups`, and the same list in the morning digest. Replaces the 0.5.0 "Followed up" button.
- **"It is fixed" message** to everyone a problem hit, from the app, approved by Samuella first, every time, with an editable text.
- **Repeat people:** "Third problem in 30 days, needs extra care" in the alert.
- **Mute 1 hour** per problem, checked just before an alert is sent.
- **Privacy:** only the configured chat can use the bot; follow-ups are deleted 90 days after they are closed; the monitor no longer keeps an error's own words (only its explanation, or kind and route).

## 0.5.0

Fewer, better alerts.

### For apps

Update the package. Nothing existing breaks; an alert's label line now starts with its severity ("⚠️ PROBLEM · ERROR on the server").

- **Nothing to do** to get severity: it is guessed (sign in, payments and messages are urgent). To set it: `reportError(where, error, { severity })`,
  `reportSlow(route, ms, { severity })`, an `Explanation.severity`, or the `severity` option (a function).
- **Quiet hours** (22:00 to 07:00, Accra) hold everything but urgent alerts for the morning. They only work with `WATCHTOWER_MONITOR_URL` and
  `WATCHTOWER_MONITOR_KEY` (the same shared variables as before). Without them nothing is held. `quietHours: { from, to }` or `false`.
- **Topics:** make the Telegram group a group with topics, make the bot an admin that may manage topics, and use the group's id as
  `TELEGRAM_CHAT_ID`. Each app gets its own topic; set `app: "Passa"` for a friendlier first word. `topicId` / `TELEGRAM_TOPIC_ID` pin one by hand.
- **Follow-ups:** an alert that names people has a "Followed up" button. In an admin screen, `followedUp({ Account, Phone })` does the same.
- Nothing to do for the digest and the weekly summary: the monitor sends them.
- New exports: `Severity`, `WatchEvent`, `followedUp`, `SEVERITY_LABEL`. New options: `severity`, `quietHours`, `topicId`.

### For the monitor

Deploy it again after updating, then, once: `POST <monitor>/api/watchtower/setup-telegram` with `x-watchtower-key` (so the buttons work).
Its MongoDB store should have an inbox so two apps reporting at the same moment never overwrite each other (the monitor project has one).
`MonitorStore.inbox` is optional; without it each report is applied to the whole state and saved at once.

### Also in this version

- **Severity** (`urgent`, `problem`, `note`) on every alert, the monitor's own included.
- **Quiet hours**, with what waited counted in the digest ("2 at night") and in the daily line ("Kept for the morning digest").
- **One topic per app**, made on first use; a deleted topic or a group without topics falls back to the main chat.
- **Morning digest** per app at 08:00, in its topic: what broke, how many people, what waited, follow-ups still open. Quiet apps are only named.
- **Weekly summary** on Monday: top five problems per app, people affected, followed up, still open.
- **Follow-up tracking:** button under alerts, `followedUp()`, `POST /followup`, `POST /telegram`, `POST /setup-telegram`, `POST /event`, `POST /topic` on the monitor.
- The very first digest of a new monitor skips the Monday summary: there is no week to summarise yet.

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
- **The monitor is its own small project** (Next, on Vercel): the route, the cron, MongoDB for the state, and the apps and jobs set by environment variables.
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
