// @ts-check
import { STATUS_CODES } from "node:http";

/**
 * Wraps the server's `emit`, so it runs before every listener: a request or
 * upgrade that `bodyFor` answers a JSON body for is refused with `status`.
 * @param {import("node:http").Server} server
 * @param {401 | 403} status
 * @param {(req: import("node:http").IncomingMessage) => string | undefined} bodyFor
 */
export function refuseRequests(server, status, bodyFor) {
  const emit = server.emit.bind(server);
  /** @type {(event: string, ...args: unknown[]) => boolean} */
  const guarded = (event, ...args) => {
    if (event === "request" || event === "upgrade") {
      const req = /** @type {import("node:http").IncomingMessage} */ (args[0]);
      const body = bodyFor(req);
      if (body !== undefined) {
        if (event === "request") {
          const res = /** @type {import("node:http").ServerResponse} */ (
            args[1]
          );
          res.writeHead(status, { "content-type": "application/json" });
          res.end(body);
        } else {
          const socket = /** @type {import("node:stream").Duplex} */ (args[1]);
          socket.end(
            `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`,
          );
        }
        return true;
      }
    }
    return emit(event, ...args);
  };
  server.emit = /** @type {typeof server.emit} */ (guarded);
}
