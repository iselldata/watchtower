# watchtower

Tells you when your app breaks.

Every error, crash and refused request is written to the logs as one line you can search, and sent to a Telegram chat as a short
message you can copy and paste. The same problem is sent once and then counted, so one bug on a busy shop is a few messages and
not a flood. Nothing a customer typed is ever included: only where it happened, which field was refused and the message.

No dependencies. React is an optional peer, only for the crash screens.

- **`[error]`** something unexpected broke on the server
- **`[rejected]`** a request was refused because it was invalid (the field and the message, never the value)
- **`[browser]`** a page crashed on somebody's phone or computer

Without the two Telegram keys nothing is sent and the logs still get everything, so it is safe to install first and switch on after.

---

## Install

```bash
npm i @demonbloodx2/watchtower
```

## Set up Telegram (two minutes, once for all your apps)

1. In Telegram, message **@BotFather**, send `/newbot`, choose a name and a username ending in `bot`. It gives you a **token**.
2. Open your new bot, tap **Start**, send it any message.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser. The number after `"chat":{"id":` is your **chat ID**. For a
   group it is negative, like `-4012345678`; keep the minus sign.
4. In your host (Vercel, Railway, anywhere) add two environment variables to each app:

```
TELEGRAM_BOT_TOKEN=<the token>
TELEGRAM_CHAT_ID=<the chat id>
```

One bot serves every app: each message names the app it came from. Keep the token private; anyone who has it can post as your bot.

## Next.js (App Router)

Three one-line files.

`instrumentation.ts` (at the root, next to `app/`): every unexpected server error is reported with its route.

```ts
export { onRequestError } from "@demonbloodx2/watchtower/next";
```

`app/api/report-error/route.ts`: where a crashed page sends its note, and where you can test the connection.

```ts
export { POST, GET } from "@demonbloodx2/watchtower/next";
```

`app/error.tsx` and `app/global-error.tsx`: a plain-words crash screen that sends the note.

```tsx
"use client";
import { ErrorPage } from "@demonbloodx2/watchtower/react";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPage error={error} reset={reset} />;
}
```

```tsx
"use client";
import { GlobalErrorPage } from "@demonbloodx2/watchtower/react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <GlobalErrorPage error={error} reset={reset} />;
}
```

Two more lines catch what the hooks above cannot:

`instrumentation.ts`, inside `register()`: many routes catch their own errors, log them with `console.error` and answer 500, which
Next counts as handled. `watchConsole()` makes any `Error` that is logged that way reach Telegram too.

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { watchConsole } = await import("@demonbloodx2/watchtower");
    watchConsole();
  }
}
```

`app/layout.tsx`, inside `<body>`: errors on the page that no error screen sees, such as a button handler that throws. It skips
browser extensions and lost connections, sends each message once, and at most five a page.

```tsx
import { WatchtowerListener } from "@demonbloodx2/watchtower/react";
// ...
<WatchtowerListener />
```

Deploy, then open `https://your-app/api/report-error?test=<your chat id>`. One message arrives in Telegram. A wrong chat id gets a
404, so a stranger cannot set it off.

If you use a custom middleware that asks people to sign in, let `/api/report-error` through.

### Make the crash screen your own

```tsx
<ErrorPage
  error={error}
  reset={reset}
  title="Oh no."
  message="We have a note of it."
  accent="#10231B"
  accentText="#ffffff"
/>
```

## Say who it happened to

So you know who to reach out to, to ask them to try again or to say sorry, each message can name the shop and the person who was signed in.
Give watchtower a function that says so, once, when the server starts (`instrumentation.ts`, inside `register()`):

```ts
const { watchConsole, setWho } = await import("@demonbloodx2/watchtower");
watchConsole();
setWho(async () => ({
  Shop: "Ama's Gadgets, ama.example.com",
  "Signed in": "Ama Mensah, ama@example.com, +233241234567",
}));
```

Each entry becomes a line in the message. The function runs inside the request that failed, so it can read the session and the shop from that
request. It has a second and a half; when it fails or is slow the message goes out without it. When the same problem repeats it is still sent
once, and the next message lists the others it also happened to, so nobody is missed. Only put in what you already hold about the person,
never what they typed.

### Say who it happened to, for one alert (`who`)

`setWho` answers the same question for every alert. When the place that catches the error already knows the person, say so there with
`extra.who`. It is shown as the alert's **Who** block and wins over `setWho` for that alert:

```ts
import { reportError, type WatchWho } from "@demonbloodx2/watchtower";

const who: WatchWho = {
  Name: "Ama Mensah",
  Role: "Owner",
  Shop: "Ama's Gadgets",
  Phone: "+233 24 123 4567",
  WhatsApp: "+233241234567",
  Email: "ama@example.com",
  Account: "acc_8f3a",
  Open: "https://admin.example.com/shops/ama",
};

try {
  await saveProduct();
} catch (error) {
  reportError("POST /api/products", error, { who });
}
```

In Telegram, `Phone` is a tap-to-call link, `WhatsApp` and `Open` are links, `Email` is a mailto link. Everything else is plain text, and
every value is escaped, so a name can never break the message. Each value is cut to 200 characters, and a who holds at most 12 fields.

Only `who` and `affected` from `extra` are ever shown in Telegram. Any other field of `extra` goes to the logs and nowhere else.
Reporting never throws, whatever it is given.

### When it happens to several people (`affected`)

```ts
reportError("POST /api/import", error, {
  affected: [
    { Name: "Ama Mensah", Phone: "+233241234567", Account: "acc_8f3a" },
    { Name: "Kofi Boateng", Phone: "+233201234567", Account: "acc_21bc" },
  ],
});
```

They are listed under **Affected**, each with their contact lines, up to 10, then "and N more".

### Repeats never hide people

The same failure is still sent once and counted. But the people it happened to are kept, told apart by `Account`, or by `Phone` when
there is no account:

- a repeat from **someone not yet named** is sent straight away, as "Same problem again, to someone new", with their contact lines;
- a repeat from someone already named is only counted;
- anyone held back (for example by the per-minute limit) is listed, with contact lines, in the next message: up to 10, then "and N more".

A person with neither `Account` nor `Phone` cannot be told apart, so a repeat from them is counted as before, and the next message lists them
by their first two values.

## See everything, not only thrown errors

Four more ways something goes wrong that no error ever shows, and one promise about Watchtower itself.

### 1. Down alerts, from outside

An app that is down cannot tell you it is down, so a small program outside the apps opens each app's health address every five minutes.
It alerts when the address fails **twice in a row**, and again when it is back, with how long it was down.

In each app, `app/api/health/route.ts` answers fast (each check gets two seconds, and they run together) and checks the database:

```ts
import { healthCheck } from "@demonbloodx2/watchtower/next";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });
```

It answers `200 {"ok":true,"checks":{"database":"ok"}}`, or `503` naming the check that failed or timed out. Let `/api/health` through any
middleware that asks people to sign in.

**You never keep a list of apps.** An app that uses Watchtower tells the monitor it exists, with its name and health address, each time its server
starts in production (`watchConsole()` does it; `register()` does it by hand). So a new app is watched from its first deploy. Set
`WATCHTOWER_MONITOR_URL` and `WATCHTOWER_MONITOR_KEY` once as shared environment variables for your whole Vercel team, and every app, old and
new, picks them up. Only production registers: previews and local development never do. The one thing a new app needs is its health route
above; until it has one, the monitor says so once ("NO HEALTH ROUTE") instead of calling it down. An app deleted for good is said to be down
for two weeks, then forgotten. The `WATCHTOWER_APPS` list below is optional, for an app that does not use the package.

Run the monitor once, anywhere that stays on (a small server, Railway, Fly, Render):

```bash
WATCHTOWER_APPS="shop=https://shop.example.com/api/health,passa=https://passa.example.com/api/health" \
WATCHTOWER_MONITOR_KEY=<a long secret> TELEGRAM_BOT_TOKEN=<token> TELEGRAM_CHAT_ID=<chat id> \
npx watchtower-monitor
```

Or give it a file, `npx watchtower-monitor watchtower.json`:

```json
{
  "apps": [{ "name": "shop.example.com", "url": "https://shop.example.com/api/health" }],
  "jobs": { "send-reminders": { "every": "1h", "grace": "10m", "app": "shop.example.com" } },
  "statePath": "watchtower-state.json",
  "timeZone": "UTC",
  "digestHour": 8
}
```

Its state is written to `statePath` after every change, so a restart forgets nothing. `--once` checks one time and exits, for a scheduler.
Add `WATCHTOWER_MONITOR_URL` (where the monitor listens, port 8787 or `PORT`) and the same `WATCHTOWER_MONITOR_KEY` to each app for the next two.

#### On Vercel, with no always-on server

**Run it as its own small Vercel project** (nothing else in your apps changes). What it contains:

The monitor can run on Vercel too, in its own small project. Nothing stays on between requests there, so the state lives in a database
you give it (`store`), and a Vercel Cron job runs the check. `app/api/watchtower/[...path]/route.ts`:

```ts
import { vercelMonitor } from "@demonbloodx2/watchtower/monitor";
import { db } from "@/lib/db";   // your MongoDB

const state = db.collection("watchtower");
const store = {
  load: async () => (await state.findOne({ _id: "state" }))?.state,
  save: async (s: unknown) => { await state.updateOne({ _id: "state" }, { $set: { state: s } }, { upsert: true }); },
};

export const { GET, POST } = vercelMonitor({
  apps: [{ name: "shop.example.com", url: "https://shop.example.com/api/health" }],
  jobs: { "send-reminders": { every: "1h", app: "shop.example.com" } },
  store,
});
export const maxDuration = 60;
```

`vercel.json`:

```json
{ "crons": [{ "path": "/api/watchtower/tick", "schedule": "*/5 * * * *" }] }
```

Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `WATCHTOWER_MONITOR_KEY` on that project; Vercel gives the cron its own `CRON_SECRET`, which
the route checks. In each app set `WATCHTOWER_MONITOR_URL=https://<the monitor project>/api/watchtower` and the same
`WATCHTOWER_MONITOR_KEY`. Every call is a fresh server that reads the state first and writes it after, so a down count, a late job, a
provider state and an alert Telegram would not take all carry over to the next run. Two things to know: Vercel's free Hobby plan only runs a cron
once a day, so a five-minute check needs Pro; and the daily "Watchtower is alive" line is sent by whichever run comes first after `digestHour`.

### 2. Jobs that silently stop

A scheduled job says it ran, every time it runs:

```ts
import { checkIn } from "@demonbloodx2/watchtower";

export async function GET() {
  await sendReminders();
  await checkIn("send-reminders", { every: "1h", grace: "10m" });   // grace defaults to 10 minutes
  return Response.json({ ok: true });
}
```

If it has not checked in within `every` plus `grace`, the monitor alerts: "send-reminders has not run since 14:00", once, and says so again when
it runs. Listing the job in the monitor's file (above) also catches a job that never started. Call `checkIn` after the work, so a job
that crashes half way is also noticed.

### 3. Provider health

What hurts customers before an error shows it. An alert goes out **once when the state changes** (ok, warning, problem), never on every look:

```ts
import { providerBalance, providerSender, providerKeyExpiry } from "@demonbloodx2/watchtower";

await providerBalance("Hubtel SMS", balance, { min: 50, unit: "GHS" });      // below 50 is a warning, 0 or less a problem
await providerSender("Hubtel SMS", senderIdApproved, { sender: "Agoo" });    // not approved is a problem
await providerKeyExpiry("Paystack", keyExpiresAt, { warnDays: 14 });        // inside 14 days is a warning, expired a problem
// anything else: reportProvider("Paystack", "webhook", "problem", "Webhooks are failing")
```

Run them from a scheduled job. With `WATCHTOWER_MONITOR_URL` set the state is kept in the monitor, so it is not repeated by servers that
start fresh on every request. The first look that finds everything fine says nothing.

### 4. Slow is broken too

A page or API route slower than the limit (`slowMs`, default 5 seconds) is reported as a note, grouped by route: the first is sent, the
rest are counted with the people they happened to, and the next note (after `slowQuietMs`, default 30 minutes) says how many, how slow
at worst, and who.

```ts
import { timedHandler, reportSlow } from "@demonbloodx2/watchtower/next";

export const GET = timedHandler("GET /api/orders", async (request) => { /* ... */ });   // measures it for you
// or by hand: reportSlow("GET /api/orders", milliseconds, { who, page: "/shop/orders" });
```

### 5. Watchtower says when it cannot deliver

If Telegram cannot be reached (or answers with a server error), the alert is **kept**, written to the logs with its whole text (search for
`[undelivered]`), and tried again after 30 seconds, 1, 2, 5 and 10 minutes (`retryMs`). When it gets through it starts with "Delayed: first tried
at 14:02". Where a host freezes the server between requests, the next message that does get through also sends whatever is waiting. One
Telegram refuses outright (a wrong token) is logged and not retried.

Once a day the monitor sends **"Watchtower is alive"**: the alerts sent, the repeats it counted instead, slow notes, provider changes, what was
delivered late and what could not be delivered at all, which apps are up, which jobs are on time and which providers need attention. No
line that day means something is wrong with Watchtower itself. Apps without the monitor can call `sendDigest()` from a daily job.

## Fewer, better alerts

Phase 3 is about what reaches your phone, and when. It needs the monitor (the same one that watches your apps), because something has to
remember what happened while you slept.

### 1. Severity: urgent, problem, note

Every alert says how much it matters, on the line under the project and status:

| | means | sent |
|---|---|---|
| 🚨 **URGENT** | people cannot sign in, pay or get their messages, or the site is down | at once, day and night |
| ⚠️ **PROBLEM** | something broke for some people | at once by day, kept for the morning at night |
| 📝 **NOTE** | a customer's mistake, a slow page, something that passed by itself | kept for the morning at night |

Set it yourself, or leave it and Watchtower guesses:

```ts
reportError("POST /api/orders", error, { severity: "urgent" });          // for one alert
reportSlow("GET /api/feed", ms, { severity: "problem" });                // slow is a note unless you say so
createWatchtower({ severity: ({ where }) => (where.includes("/payroll") ? "urgent" : undefined) }); // one rule for the app
{ match: /Shop closed/, means: "The shop is shut.", severity: "urgent" } // on an explanation (option `explain`)
```

The order is: the alert's own `severity`, then the explanation's, then your `severity` function, then the guess. The guess: a refused request,
a slow page and a blip that passed by itself are notes; a failure in a route or page about sign in, payment, checkout, verification codes,
SMS, WhatsApp, e-mail or messages is urgent; any other real failure is a problem. The monitor's own alerts are set too: an app **down** and a
provider **problem** are urgent; a missed job, a provider **warning** and an app with **no health route** are problems; "back up", "running
again", "new app watched" and "provider ok again" are notes.

### 2. Quiet hours

Between 22:00 and 07:00 (Accra time) only urgent alerts go out at once. Everything else is written down with the monitor and waits for the
morning digest. Change the hours with `quietHours: { from: 23, to: 6 }` (in `timeZone`, default `Africa/Accra`), or turn it off with
`quietHours: false`. **This needs `WATCHTOWER_MONITOR_URL` and `WATCHTOWER_MONITOR_KEY`**: where there is no monitor there is nowhere safe to keep
what waits (a Vercel server forgets everything between requests), so such an app sends everything at once, as before. Nothing is ever dropped.

### 3. One topic per app, with no setup

Make the Telegram chat a **group with topics** (group settings, Topics on), make the bot an admin with the right to **manage topics** and
**pin messages**, and point `TELEGRAM_CHAT_ID` at the group. That is all. The first time an app speaks, Watchtower finds or makes its topic:

- **The app passes its name** from its own site name, nothing else: `createWatchtower({ app: siteConfig.name })` (or the metadata
  `applicationName`). Without it, `WATCHTOWER_APP`, then the `name` in the app's `package.json` ("my-shop" becomes "My Shop"). It is never taken
  from the deployment's address, host or `VERCEL_URL`, and a name that looks like a web address is refused.
- **The list lives in Telegram.** The bot keeps one pinned message in the group's General topic, one line per app (`Passa: 9`). An app reads it the
  first time it speaks and remembers the answer in memory. If its name is there it posts in that topic. If not, it makes the topic once, adds it to
  the list, then posts. Names are matched without caring about capitals.
- **Two servers at the same moment:** both may make the app's topic; each looks at the list again, the lowest topic id stays, and the extra topic
  the bot just made is deleted. Everything the monitor says about an app (down, back, jobs, providers, digests) goes to the same topic.
- **An older setting is still honoured.** `topicId`, `WATCHTOWER_TOPIC_ID` or `TELEGRAM_TOPIC_ID` keeps working, and the topic is added to the list.
  `WATCHTOWER_TOPIC_ID=none` turns topics off for an app.
- **Telegram failing** (it cannot read the list, or will not make the topic): the alert goes to General, with a line saying why. A chat that is not
  a group with topics gets everything in the chat, silently. Do not delete or unpin the list message; if you do, the list is made again and each
  app's topic is made again, so keep it.

Look at the list, add an old topic to it, or clean up topics you name:

```bash
npx watchtower-topic list
npx watchtower-topic add Passa 9
npx watchtower-topic delete 12 13 14
```

`delete` asks first, and never touches General or any topic in the list. Telegram's bot API cannot list a group's topics, so you give it the
ids (the last number in a topic's link, `t.me/c/<group>/<id>`). The monitor also answers `GET /api/watchtower/topics` with the list, for the
key holder.

**Moving an older monitor to the list:** the first time the monitor runs after this update it writes the topics it remembered (by app name; web
addresses are left out) into the list. **Update and deploy the monitor first**, then the apps, so an app that already had a topic finds it.

### 4. The morning digest, 08:00

Once a day, after 08:00 (`WATCHTOWER_DIGEST_HOUR`), each app that had something gets a message in **its own topic**: what broke yesterday and
overnight (worst first, how many times, how many people, how many of those waited for the night), how many people were hit, and the
**follow-ups still open**, each with the person's details and tappable phone and WhatsApp links. Apps that had a quiet day get no message, only a name in
"Quiet yesterday". The line **"Watchtower is alive"** follows in the main chat.

See **Following up with customers** below for the buttons, the follow-up list and the "it is fixed" message.

### 5. The weekly summary, Monday

On Monday morning, after the digest, each app gets its week in its topic: the **top five problems** (worst first), **people affected**,
**how many were followed up** and **how many are still open**; and the main chat gets one line per app. It covers the seven days before that Monday.

What the monitor keeps for this is counts and the short who-details already shown in alerts, in its own database, for two weeks (people for a
month). The apps send each event with `x-watchtower-key`; at most 120 a minute per server.

## Following up with customers

Phase 4 turns "who do I call?" into a list you work through. It needs the monitor, and Telegram has to be set up as in *Fewer, better alerts*
(a group with topics, then once: `POST <monitor>/api/watchtower/setup-telegram`; run it again after updating, because it now also listens for messages).

### 1. Buttons on every alert that names people

```
[📞 Call]      [💬 WhatsApp]
[🔗 Admin]     [📱 Contacted]
[✅ Handled]   [🛠 Fixed]
[🔕 Mute 1h]
```

Two to a row, so every label fits on a phone.

- **Call:** Telegram does not allow phone links in buttons, so Call sends the number(s) back as a message you tap. With one person, **WhatsApp** and
  **Admin** (the person's `Open` link) open straight away (`wa.me`, and the person's `Open` link); with several they send everyone's links in one message.
- **Contacted** and **Handled** move the status of everyone the alert named. **Fixed** is the whole problem (see 3).
- **Mute 1h** stops that problem being sent for an hour (the next alert about it is dropped). It is still counted for the digest.
- A note that names people gets only the contact buttons and Mute. An alert that names nobody has no buttons.
- If Telegram ever refuses a button, the alert is sent without it, so a bad link never costs you the alert.

### 2. Follow-ups

Every person named by an urgent alert or a problem becomes a **follow-up**: app, person (name, phone, WhatsApp, e-mail, the link to open),
the problem, when it happened, how many times, a status and, optionally, a note. One person with one problem is one follow-up, however often it repeats.

| status | means |
|---|---|
| 🆕 **new** | nobody has been in touch |
| 📞 **contacted** | you called or wrote |
| ✅ **helped** | sorted out, closed |
| 📨 **told** | they were told it is fixed (see 3), closed |

Somebody who is hit by the same problem again after they were closed is a new follow-up. In the group, **`/followups`** lists the open ones: inside an app's
topic it shows that app, in the main chat every app with open ones. Each has **Contacted** and **Handled** buttons that move it on and update the list in place.
The morning digest lists the open ones too.

### 3. Tell everyone it is fixed

Tap **🛠 Fixed** under an alert. Everyone that problem hit is marked, and you are shown one message to approve:

```
Passa · 🛠 FIXED, tell them?
Marked fixed: Error in POST /api/orders/messages
2 people can be messaged; 1 person has no number and is skipped.
The message each one gets (nothing is sent until you tap Send):
“Hi Ama, the problem with your order messages is fixed. Sorry for the trouble.”
It goes from Passa, by WhatsApp where they have it, else SMS.
[✅ Send to 2 people]
[✏️ Change the text]
[Cancel]
```

**You approve the text every time**: nothing is sent until you tap Send, and "Change the text" lets you reply with your own (use `{name}` for their first name; 5 to 300 characters).
The words after "the problem" come from the alert: `reportError(where, error, { tell: "with your order messages" })`, or `tell` on an `explain` entry; without them it says
"the problem you ran into". Keep it to your own short words, never anything a customer typed.

Watchtower does not hold your WhatsApp or SMS account, so the **app does the sending**. Add one route to the app, `app/api/watchtower/notify/route.ts`:

```ts
import { notifyHandler } from "@demonbloodx2/watchtower/next";
export const POST = notifyHandler(async ({ who, text, channel }) => {
  // channel is "whatsapp" when the person has a WhatsApp number, else "sms". Throw if it could not be sent.
  await sendWhatsAppOrSms(who.WhatsApp ?? who.Phone, text, channel);
});
```

Only the monitor, with the shared key, can call it, and it sends exactly the text it is given. A person is marked **told** only when the app says it was sent; the ones it could not
reach are named, and the same message stays waiting so you can tap Send again. An app with no route yet is told so ("cannot send messages yet").
The monitor learns the route's address when the app registers (default `https://<the app>/api/watchtower/notify`; `notifyUrl` or `WATCHTOWER_NOTIFY_URL` to change it).

From an admin screen you can also close a follow-up yourself: `followedUp(who)` marks everything open for that person as helped.

### 4. People who keep having trouble

When the same person has a problem again within 30 days, the alert says so inside their Who block: `Repeat: Third problem in 30 days, needs extra care`.
A problem counts once per person per day, however often it repeats. The count is per app.

### 5. Privacy

- **Only your chat can use the bot.** Taps and messages from any other chat get no answer, and Telegram's own calls must carry the shared secret. To limit it further to certain people inside the group, set
  `WATCHTOWER_ALLOWED_USERS` (Telegram user ids, comma separated) or the monitor option `allowedUsers`.
- **Follow-ups are deleted 90 days after they are closed.** Open ones stay until somebody helps them. The 30-day memory behind "third problem" is kept 35 days.
- **No message bodies, nothing a customer typed.** What is kept about a person is exactly what your app put in `who` (name, phone, account, links), so do not put typed text in it.
  What is kept about a problem is its explanation, or its kind and route ("Error in POST /api/orders"), never the error's own words, which can contain what somebody typed.
  The approved text is thrown away once it has been sent, and the text sent to each person is never stored.

## Refused requests

Pass a zod error's issues straight in:

```ts
import { reportRejected } from "@demonbloodx2/watchtower";

const parsed = Schema.safeParse(body);
if (!parsed.success) {
  reportRejected("POST /api/orders", parsed.error.errors);
  return Response.json({ error: "Invalid input" }, { status: 400 });
}
```

Anything with `{ path, message }` works; it does not need zod.

## Anything else

```ts
import { reportError } from "@demonbloodx2/watchtower";

try {
  await chargeTheCard();
} catch (error) {
  reportError("charge the card", error);
  // and carry on, or rethrow
}
```

## Other apps (Express, workers, scripts)

The core needs nothing from Next:

```ts
import { createWatchtower } from "@demonbloodx2/watchtower";

const { reportError } = createWatchtower({ app: "my-api", quietMs: 10 * 60_000, perMinute: 6 });
process.on("uncaughtException", (e) => reportError("uncaught", e));
```

| Option | Default | |
|---|---|---|
| `token`, `chatId` | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Without both, nothing is sent |
| `app` | the host's deployment address, else `local` | Named in every message |
| `quietMs` | 5 minutes | The same problem is sent once, then counted, and mentioned again after this |
| `perMinute` | 12 | The most messages one server sends in a minute |
| `slowMs`, `slowQuietMs` | 5 seconds, 30 minutes | A route slower than this is a note; the same route is mentioned again after the quiet time |
| `retryMs` | 30s, 1m, 2m, 5m, 10m | When Telegram cannot be reached, the waits before each try again |
| `timeZone` | `UTC` | Where times in messages are shown |
| `monitorUrl`, `monitorKey` | `WATCHTOWER_MONITOR_URL`, `WATCHTOWER_MONITOR_KEY` | The outside monitor, for `checkIn` and provider reports |

On Vercel the message is sent after the response has gone, so nobody waits on Telegram. Elsewhere it is sent in the background. If
Telegram is down, the error is still in your logs.

## What a message looks like

Every alert has the same shape, so you always know where to look. The first line is the **project** and a **status**, then what it means,
then three blocks in this order: **Who** (the person and how to reach them), **Where** (the app, the page, the feature or route, and the
file and function in our code) and **How** (what they were doing, what they saw, the real cause in the server's or provider's own words,
and how many people or times).
The line under the first says how much it matters (🚨 urgent, ⚠️ problem or 📝 note, see Fewer, better alerts).

A short top, then everything else folded away. On top, what you need to act: who to contact (name, a number to tap, a WhatsApp link, and how they like to be
reached if the app says), what it means and what to do. **Details** is a block you tap open (Telegram's expandable quote; a client that cannot fold shows it all).

```
Passa · 🔴 STUCK, reach out now
🚨 URGENT · ERROR on the server
👤 Ama Mensah · +233241234567 · WhatsApp
   ⚠️ Third problem in 30 days, needs extra care
👤 Kofi Boateng · +233201112222
What it means: A mistake in our own code: a screen asked for something that was not there. It is not their fault.
What to do: Tell them we are on it, and send this whole message to whoever builds the app.
▾ Details:
  Who:      Name, Phone, WhatsApp, Account, Open ... and everyone affected
  Where:    App, Page, Also seen on, Feature, Code
  How:      Doing, Saw, Cause, Device, How many
  (the technical trace)
```

With more than three people the top shows three and "and N more": 📞 Call and Details show everyone.

### The status

| Status | Means | Do |
|---|---|---|
| 🔴 STUCK | They could not do what they came to do | Reach out now |
| 🟡 HAD TROUBLE | A problem they can get past, for example by refreshing | A short check-in helps |
| 🔵 BLIP | It passed by itself, for example a database hiccup | No call needed |
| 🟢 FOR INFO | Nothing for the person to do, for example a form turned away | For the record |
| 🟠 SPREADING | One of the last three that keeps happening (five times, or three people) | Fix the app, then reach everyone listed |

Anything not explained yet is 🔴 STUCK, so a new problem is never taken lightly. Give your own explanations a status:
`explain: [{ match: /Paystack/, means: "Paystack did not answer.", status: "trouble" }]`.

### Where, filled in for you, or set exactly

Where is worked out from the report's `where`, the request (the page and the route) and the first line of the stack that is in your own
code. To set it exactly, pass an object; what you leave out is still filled in:

```ts
reportError("POST /api/pay", error, {
  who,
  where: { App: "Shop", Page: "Checkout", Feature: "Pay with MoMo", Code: "chargeCard in lib/pay.ts" },
});
```

When repeats of one failure are grouped, the message shows each different page where it happened ("Also seen on").

## Licence

MIT
