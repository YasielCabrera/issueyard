/**
 * Records exchanges with real GitHub for the double to replay (16 "Shared
 * harnesses"). It wraps a `fetch`, so it sits under the same client the
 * product uses, with the `GH_CLI` token source. Before anything is kept it
 * drops the request's headers, the rate-limit headers (the replay sets its
 * own), and every value that looks like a token. `saveRecording` refuses to
 * write a recording in which a token pattern survived.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  bodyHashOf,
  requestKey,
  type RecordedExchange,
  type Recording,
} from "./index.js";

const SECRET =
  /\b(gh[oprsu]_[A-Za-z0-9_]{6,}|github_pat_[A-Za-z0-9_]{6,})\b|Bearer\s+\S+/g;
const SECRET_KEYS = /^(access_token|refresh_token|token|authorization)$/i;
const KEPT_HEADERS = ["etag", "link", "location", "content-type"];

export function newRecording(startedAt = new Date()): Recording {
  return { startedAt: startedAt.toISOString(), exchanges: [] };
}

/** A fetch that forwards to `target` and appends each exchange, scrubbed, to `recording`. */
export function recordingFetch(
  target: typeof fetch,
  recording: Recording,
): typeof fetch {
  return async (input, init = {}) => {
    const response = await target(input, init);
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    if (url.host !== "api.github.com") return response;
    const text = await response.clone().text();
    const headers: Record<string, string> = {};
    for (const name of KEPT_HEADERS) {
      const value = response.headers.get(name);
      if (value) headers[name] = scrubText(value);
    }
    const exchange: RecordedExchange = {
      method: (init.method ?? "GET").toUpperCase(),
      key: requestKey(url.pathname, Object.fromEntries(url.searchParams)),
      bodyHash: bodyHashOf(typeof init.body === "string" ? init.body : null),
      status: response.status,
      headers,
      body: text ? scrub(JSON.parse(text)) : undefined,
    };
    recording.exchanges.push(exchange);
    return response;
  };
}

export function scrub(value: unknown): unknown {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_KEYS.test(key) ? "[REDACTED]" : scrub(item),
      ]),
    );
  return value;
}

function scrubText(text: string): string {
  return text.replace(SECRET, "[REDACTED]");
}

/** Every token-like string in `text`; a saved recording must have none. */
export function secretsIn(text: string): string[] {
  return [...text.matchAll(SECRET)].map((match) => match[0].slice(0, 6));
}

export function saveRecording(path: string, recording: Recording): void {
  const text = `${JSON.stringify(recording, null, 2)}\n`;
  const found = secretsIn(text);
  if (found.length)
    throw new Error(
      `Refusing to save ${path}: it holds ${found.length} token-like values`,
    );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function loadRecording(path: string): Recording {
  return JSON.parse(readFileSync(path, "utf8")) as Recording;
}
