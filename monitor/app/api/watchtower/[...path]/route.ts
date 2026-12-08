import { vercelMonitor } from "@demonbloodx2/watchtower/monitor";
import { appsFromEnv, jobsFromEnv } from "@/lib/config";
import { store } from "@/lib/store";

// GET  /api/watchtower/tick            the check, run by the Vercel cron every five minutes
// POST /api/watchtower/checkin/<job>   a scheduled job saying it ran (the apps call this)
// POST /api/watchtower/provider        a provider state from an app (balance, sender ID, key expiry)
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const { GET, POST } = vercelMonitor({
  app: "Watchtower",
  apps: appsFromEnv(), // optional: apps that use Watchtower register themselves
  ignore: (process.env.WATCHTOWER_IGNORE ?? "").split(",").map((n) => n.trim()).filter(Boolean),
  jobs: jobsFromEnv(),
  store,
  timeZone: process.env.WATCHTOWER_TIMEZONE || "UTC",
  digestHour: Number(process.env.WATCHTOWER_DIGEST_HOUR) || 8,
});
