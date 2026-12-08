#!/usr/bin/env node
// The outside check. Run it somewhere that stays on (a small server, Railway, Fly, Render).
//   WATCHTOWER_APPS="shop=https://shop.example.com/api/health,passa=https://passa.example.com/api/health" \
//   WATCHTOWER_MONITOR_KEY=<a long secret> TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=... npx watchtower-monitor
// or give it a JSON file: npx watchtower-monitor watchtower.json   ({ "apps": [{ "name", "url" }], "jobs": { "send-reminders": { "every": "1h" } },
// "statePath": "state.json", "timeZone": "UTC", "digestHour": 8 }). With --once it checks one time and exits, for a scheduler.
import { readFileSync } from "node:fs";
import { createMonitor } from "../dist/monitor.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const config = file ? JSON.parse(readFileSync(file, "utf8")) : {};
const fromEnv = (process.env.WATCHTOWER_APPS ?? "").split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
  const i = p.indexOf("=");
  return { name: p.slice(0, i), url: p.slice(i + 1) };
});
const jobs = { ...Object.fromEntries((process.env.WATCHTOWER_JOBS ?? "").split(",").map((p) => p.trim()).filter(Boolean).map((p) => p.split("="))
  .map(([name, every]) => [name, { every }])), ...(config.jobs ?? {}) };
const monitor = createMonitor({
  ...config,
  apps: config.apps ?? fromEnv,
  jobs,
  statePath: config.statePath ?? process.env.WATCHTOWER_STATE ?? "watchtower-state.json",
  timeZone: config.timeZone ?? process.env.WATCHTOWER_TIMEZONE ?? "UTC",
});
if (args.includes("--once")) {
  await monitor.tick();
  process.exit(0);
}
monitor.start(config.port);
console.log(`[monitor] watching ${(config.apps ?? fromEnv).length} app(s); check-ins on port ${config.port ?? process.env.PORT ?? 8787}`);
