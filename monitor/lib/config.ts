// The apps and jobs to watch come from environment variables, so changing them never needs a code change.
//   WATCHTOWER_APPS="shop=https://shop.example.com/api/health,passa=https://passa.example.com/api/health"
//   WATCHTOWER_JOBS="send-reminders=1h@shop,backup=1d@passa"
export function appsFromEnv(value = process.env.WATCHTOWER_APPS) {
  return (value ?? "").split(",").map((part) => part.trim()).filter(Boolean).flatMap((part) => {
    const at = part.indexOf("=");
    const name = part.slice(0, at).trim();
    const url = part.slice(at + 1).trim();
    return at > 0 && /^https?:\/\//.test(url) ? [{ name, url }] : [];
  });
}

export function jobsFromEnv(value = process.env.WATCHTOWER_JOBS) {
  const jobs: Record<string, { every: string; app?: string }> = {};
  for (const part of (value ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at < 1) continue;
    const [every, app] = part.slice(at + 1).split("@");
    if (every) jobs[part.slice(0, at).trim()] = { every: every.trim(), app: app?.trim() || undefined };
  }
  return jobs;
}
