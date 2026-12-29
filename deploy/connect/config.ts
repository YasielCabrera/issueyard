// What the Connect image's entrypoint adds to the built site (15 "The hosted
// images"): the merge of PH_CONNECT_CONFIG_JSON into the built config, and
// home.json. Pure, so the image's tests and the server share one copy.

type Json = Record<string, unknown>;
export type Env = Record<string, string | undefined>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The rule of the Connect image Powerhouse publishes: a concrete value wins
 * over the built copy, `false`, `""`, `[]` and `0` included; a `null` leaf or
 * a missing key keeps the built value; objects merge key by key.
 */
export function mergeConfig(built: unknown, override: unknown): unknown {
  if (override === null || override === undefined) return built;
  if (!isObject(built) || !isObject(override)) return override;
  const merged: Json = { ...built };
  for (const [key, value] of Object.entries(override)) {
    merged[key] = key in built ? mergeConfig(built[key], value) : value;
  }
  return merged;
}

/** Parses PH_CONNECT_CONFIG_JSON; throws a message for the operator. */
export function parseOverride(text: string | undefined): Json {
  if (text === undefined || text === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `PH_CONNECT_CONFIG_JSON is not valid JSON: ${(error as Error).message}`,
    );
  }
  if (!isObject(parsed)) {
    throw new Error("PH_CONNECT_CONFIG_JSON must be a JSON object");
  }
  return parsed;
}

export type ConnectConfig = {
  connect?: { app?: Json; renown?: { url?: string } } & Json;
} & Json;

export function mergedConfig(builtText: string, env: Env): ConnectConfig {
  const built = JSON.parse(builtText) as ConnectConfig;
  const merged = mergeConfig(
    built,
    parseOverride(env.PH_CONNECT_CONFIG_JSON),
  ) as ConnectConfig;
  // The base path is built into the asset URLs, so no override moves it.
  if (isObject(merged.connect?.app)) {
    merged.connect.app.basePath = built.connect?.app?.basePath;
  }
  return merged;
}

/** `home.json`: the Switchboard this Connect belongs to, or null with none set. */
export function homeJson(
  env: Env,
): { homeUrl: string; appKey?: string } | null {
  const url = env.ISSUEYARD_HOME_URL;
  if (url === undefined || url === "") return null;
  const home = new URL(url);
  if (
    home.username ||
    home.password ||
    (home.protocol !== "https:" &&
      !(
        home.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(home.hostname)
      ))
  )
    throw new Error("ISSUEYARD_HOME_URL must be an HTTPS or loopback origin.");
  const appKey = env.ISSUEYARD_HOME_APP_KEY?.trim();
  return { homeUrl: home.origin, ...(appKey ? { appKey } : {}) };
}

function origins(url: string): string[] {
  try {
    const { protocol, host } = new URL(url);
    const web = protocol === "https:" ? "wss:" : "ws:";
    return [`${protocol}//${host}`, `${web}//${host}`];
  } catch {
    return [];
  }
}

/** The headers of 14 §8 for the hosted Connect. */
export function securityHeaders(
  config: ConnectConfig,
  env: Env,
): Record<string, string> {
  const connect = [
    "'self'",
    ...origins(env.ISSUEYARD_HOME_URL ?? ""),
    ...origins(config.connect?.renown?.url ?? ""),
    ...(env.ISSUEYARD_CSP_CONNECT_SRC ?? "").split(/\s+/).filter(Boolean),
  ];
  return {
    // script-src carries the two keywords the desktop build's own <meta> CSP
    // already needs (14 §8): Connect's bundle and its workers load without them.
    "content-security-policy": [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' https: data: blob:",
      `connect-src ${[...new Set(connect)].join(" ")}`,
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
  };
}
