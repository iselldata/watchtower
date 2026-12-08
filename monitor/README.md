# Watchtower monitor

The outside check for Watchtower. It is its own small Vercel project, separate from the apps it watches, so it still works when one of
them is down. Every five minutes a Vercel Cron job runs the check:

- opens each app's `/api/health` and alerts when it fails twice in a row, and again when it is back, with how long it was down;
- alerts when a scheduled job misses its time plus grace ("send-reminders has not run since 14:00");
- remembers provider states the apps report (SMS or payment balance, sender ID, key expiry) and alerts once per change;
- sends the daily "Watchtower is alive" line.

Alerts that Telegram would not take are kept in the stored state and sent by the next run.

## Set it up

1. Create a Vercel project from this folder (**Root Directory: `monitor`**).
2. Add the environment variables from `.env.example`:
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`: the same bot and chat as the apps.
   - `WATCHTOWER_MONITOR_KEY`: a long random secret.
   - `WATCHTOWER_JOBS` (optional): jobs to expect before they ever check in, `name=every@app`.
   - `MONGODB_URI` (and `MONGODB_DB`): where the state is kept. Without it the state is a temp file, which is only good for trying it on a computer.
3. Deploy. `vercel.json` already has the cron (`*/5 * * * *`). A five-minute cron needs Vercel Pro; on Hobby it runs once a day.
4. Set `WATCHTOWER_MONITOR_URL=https://<this project>/api/watchtower` and the same `WATCHTOWER_MONITOR_KEY` **once, as shared environment
   variables for your whole Vercel team**, and link them to your projects. Every app that uses Watchtower registers itself when its server
   starts in production, so there is no list to edit when you create a new app. The only thing a new app needs is its health route:
   `export const GET = healthCheck({ database: () => db.command({ ping: 1 }) });` (until it has one, you get a one-time "NO HEALTH ROUTE" note).

`WATCHTOWER_APPS` still exists, but only for an app that does not use the package. `WATCHTOWER_IGNORE` names apps never to watch.

The Watchtower package is installed from GitHub, so version 0.4.0 or later of the package must be pushed there first.

## Check it by hand

```bash
curl -H "authorization: Bearer $CRON_SECRET" https://<this project>/api/watchtower/tick     # one check now
curl -X POST -H "x-watchtower-key: $WATCHTOWER_MONITOR_KEY" "https://<this project>/api/watchtower/checkin/send-reminders?every=1h"
```

Both answer 401 without the secret.
