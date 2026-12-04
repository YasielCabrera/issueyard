// @ts-check
// Refuses the bearer token of a revoked agent key on every path but the MCP
// route (spec 10 "Expiry and revocation", 04 criterion 7). REVOKE_AGENT
// doesn't touch Renown, which keeps answering for the delegation, so the
// Switchboard would admit the key again once `invalidateCredential` dropped
// its cache. The agent gateway fills the set this reads; the MCP route
// answers a revoked key itself, with `denied: revoked`. Like origin-check,
// it wraps the HTTP server's `emit`, so it runs before every listener.

const KEY = Symbol.for("ticket-landia.revoked-agent-keys");

/** The MCP route of any package scope, which refuses revoked keys itself. */
const MCP = /^\/api\/[^?]+\/mcp(\?|$)/;

/** @returns {Set<string>} */
function revokedKeys() {
  const holder = /** @type {Record<symbol, Set<string> | undefined>} */ (
    /** @type {unknown} */ (globalThis)
  );
  holder[KEY] ??= new Set();
  return /** @type {Set<string>} */ (holder[KEY]);
}

/**
 * The app key a Renown bearer token was issued by: its `sub`, else `iss`.
 * The signature isn't checked here; the Switchboard checks it, and a forged
 * token gains nothing by naming a revoked key.
 * @param {string | undefined} authorization
 */
export function bearerKey(authorization) {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  const payload = token?.split(".")[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const key = claims.sub ?? claims.iss;
    return typeof key === "string" ? key : undefined;
  } catch {
    return undefined;
  }
}

/** @param {Pick<import("node:http").IncomingMessage, "url" | "headers">} req */
export function revokedCaller(req) {
  if (MCP.test(req.url ?? "/")) return false;
  const key = bearerKey(req.headers.authorization);
  return key !== undefined && revokedKeys().has(key);
}

const BODY = JSON.stringify({
  errors: [
    {
      message:
        "This agent was revoked. A member can pair it again in Settings → Agents.",
      extensions: { code: "UNAUTHENTICATED" },
    },
  ],
});

/** @param {import("node:http").Server} server */
export function refuseRevokedAgents(server) {
  const emit = server.emit.bind(server);
  /** @type {(event: string, ...args: unknown[]) => boolean} */
  const guarded = (event, ...args) => {
    if (event === "request" || event === "upgrade") {
      const req = /** @type {import("node:http").IncomingMessage} */ (args[0]);
      if (revokedCaller(req)) {
        if (event === "request") {
          const res = /** @type {import("node:http").ServerResponse} */ (
            args[1]
          );
          res.writeHead(401, { "content-type": "application/json" });
          res.end(BODY);
        } else {
          const socket = /** @type {import("node:stream").Duplex} */ (args[1]);
          socket.end(
            "HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n",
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
 * The context fields this plugin reads.
 * @typedef {object} RevocationContext
 * @property {{ httpServer: import("node:http").Server }} api
 * @property {{ info(line: string): void }} logger
 */

/** @type {import("@powerhousedao/host-core").HostPlugin<{ onHttpMounting: (ctx: RevocationContext) => void }>} */
export default {
  name: "ticket-landia-agent-revocation",
  appliesTo: "switchboard",
  hooks: {
    onHttpMounting: (ctx) => {
      refuseRevokedAgents(ctx.api.httpServer);
      ctx.logger.info("Bearer tokens of revoked agent keys are refused");
    },
  },
};
