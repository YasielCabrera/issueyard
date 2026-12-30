// @ts-check
// The Origin check of spec 14 §2: a request to the index subgraph, to an
// issueyard route, or a WebSocket upgrade for subscriptions, that
// carries an `Origin` outside the accepted list is refused with 403. A
// request without `Origin` comes from a program, not a page, and only its
// token is checked. Switchboard answers every origin with
// `Access-Control-Allow-Origin: *` and offers no allowlist (Q28), so the
// check sits on the HTTP server itself: it wraps `emit`, which covers every
// `request` and `upgrade` listener whatever order they were added in.

/** Paths the check covers: the index subgraph and its stream, and our routes. */
export const GUARDED = [
  /^\/graphql\/issueyard(\/|$|\?)/,
  /^\/api\/issueyard\//,
  /^\/graphql\/subscriptions(\/|$|\?)/,
];

/**
 * The phone app's own pages, on iOS and Android. A website can't have either
 * origin, and every request still needs its token.
 */
export const PHONE_ORIGINS = ["tauri://localhost", "https://tauri.localhost"];

/**
 * The origins a page may call this Switchboard from, or null when the
 * shape names none (vetra and dev, which are never shipped).
 * @param {Record<string, string | undefined>} env
 * @returns {string[] | null}
 */
export function acceptedOrigins(env) {
  if (env.ISSUEYARD_DESKTOP === "1")
    return env.ISSUEYARD_CONNECT_PORT
      ? [`http://127.0.0.1:${env.ISSUEYARD_CONNECT_PORT}`, ...PHONE_ORIGINS]
      : [];
  const list = (env.ISSUEYARD_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return list.length > 0 ? [...list, ...PHONE_ORIGINS] : null;
}

/**
 * @param {{ url?: string | undefined, headers: Record<string, string | string[] | undefined> }} req
 * @param {Record<string, string | undefined>} env
 */
export function originRefused(req, env) {
  const origin = req.headers.origin;
  if (typeof origin !== "string") return false;
  const path = req.url ?? "/";
  if (!GUARDED.some((pattern) => pattern.test(path))) return false;
  const accepted = acceptedOrigins(env);
  return accepted !== null && !accepted.includes(origin);
}

const MESSAGE = "This origin may not call this Switchboard.";

/** The refusal in the shape each path answers errors in: routes or GraphQL. */
/** @param {string} path */
export function refusalBody(path) {
  return path.startsWith("/api/")
    ? JSON.stringify({
        error: { code: "ORIGIN_NOT_ALLOWED", message: MESSAGE },
      })
    : JSON.stringify({
        errors: [
          { message: MESSAGE, extensions: { code: "ORIGIN_NOT_ALLOWED" } },
        ],
      });
}

/**
 * @param {import("node:http").Server} server
 * @param {Record<string, string | undefined>} [env] read at each request
 */
export function guardOrigins(server, env = process.env) {
  const emit = server.emit.bind(server);
  /** @param {string} event @param {any[]} args */
  const guarded = (event, ...args) => {
    if (event === "request" || event === "upgrade") {
      const req = /** @type {import("node:http").IncomingMessage} */ (args[0]);
      if (originRefused(req, env)) {
        if (event === "request") {
          const res = /** @type {import("node:http").ServerResponse} */ (
            args[1]
          );
          res.writeHead(403, { "content-type": "application/json" });
          res.end(refusalBody(req.url ?? "/"));
        } else {
          const socket = /** @type {import("node:stream").Duplex} */ (args[1]);
          socket.end(
            "HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n",
          );
        }
        return true;
      }
    }
    return emit(event, ...args);
  };
  server.emit = /** @type {typeof server.emit} */ (guarded);
}

/**
 * @typedef {object} OriginCheckContext
 * @property {{ httpServer: import("node:http").Server }} api
 * @property {{ info: (message: string) => void }} logger
 */

/** @type {import("@powerhousedao/host-core").HostPlugin<{ onHttpMounting: (ctx: OriginCheckContext) => void }>} */
export default {
  name: "issueyard-origin-check",
  appliesTo: "switchboard",
  hooks: {
    onHttpMounting: (ctx) => {
      guardOrigins(ctx.api.httpServer);
      ctx.logger.info(
        "Requests to the index subgraph and issueyard routes from a page outside the accepted origins are refused",
      );
    },
  },
};
