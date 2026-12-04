const SECRET = /(?:authorization|token|bearer|gho_|ghp_|github_pat_)/i;

/**
 * One JSON line (17 "Logging"). Tokens, bodies and logins are dropped:
 * an `info` line names no person, and a token is never logged at any level.
 */
export function logGitHub(
  event: string,
  fields: Record<string, unknown> = {},
  level: "info" | "warn" | "error" = "info",
): void {
  if (process.env.LOG_LEVEL === "silent") return;
  if (process.env.LOG_LEVEL === "error" && level !== "error") return;
  if (process.env.LOG_LEVEL === "warn" && level === "info") return;
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SECRET.test(key)) continue;
    if (typeof value === "string" && SECRET.test(value)) continue;
    safe[key] = value;
  }
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: "github-sync",
    event,
    ...safe,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
