// @ts-check
// Q35 fallback (13, 02 "Attachments"): a desktop Switchboard that replicates a
// workspace stores no attachment bytes for it. Its `/attachments` routes
// forward to the owner Switchboard, as the caller, so a file attached on one
// device opens on every other. The owners are the `replica:<driveId>` remotes
// of the sync manager, which `attachReplica` adds and the start task adds
// again. A Switchboard with no such remote runs the routes itself.
//
// The reservation and the upload carry no document, so they go to the one
// owner this Switchboard replicates from; with several owners the reservation
// is refused (409) rather than stored on the wrong one. A download names its
// document and asks each owner in turn, then the local store, which still
// serves bytes attached before the workspace was replicated.

/**
 * @typedef {import("node:http").IncomingMessage & { params?: Record<string, string> }} Req
 * @typedef {import("node:http").ServerResponse} Res
 * @typedef {(req: Req, res: Res, body?: unknown) => void | Promise<void>} NodeHandler
 * @typedef {() => string[]} Owners The origins of the owner Switchboards, none on a Switchboard that replicates nothing.
 */

const REMOTE_PREFIX = "replica:";
const DROPPED = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

/**
 * The owners a sync manager's replica remotes point at.
 * @param {{ list(): { meta: { name: string, channelConfig: { parameters?: unknown } } }[] }} syncManager
 * @returns {string[]}
 */
export function replicaOwners(syncManager) {
  const origins = new Set();
  for (const remote of syncManager.list()) {
    if (!remote.meta.name.startsWith(REMOTE_PREFIX)) continue;
    const url = /** @type {{ url?: unknown } | undefined} */ (
      remote.meta.channelConfig.parameters
    )?.url;
    if (typeof url !== "string") continue;
    try {
      origins.add(new URL(url).origin);
    } catch {
      continue;
    }
  }
  return [...origins];
}

/** @param {Res} res @param {number} status @param {object} body */
function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/** @param {Req} req */
function forwardedHeaders(req) {
  /** @type {Record<string, string>} */
  const headers = {};
  for (const name of ["authorization", "content-type", "accept"]) {
    const value = req.headers[name];
    if (typeof value === "string") headers[name] = value;
  }
  return headers;
}

/** @param {Req} req */
const pathWithQuery = (req) => (req.url ?? "").replace(/^https?:\/\/[^/]+/, "");

/**
 * Writes the owner's answer: its status, headers and bytes.
 * @param {Res} res
 * @param {Response} answer
 */
async function relay(res, answer) {
  res.statusCode = answer.status;
  answer.headers.forEach((value, name) => {
    if (!DROPPED.has(name)) res.setHeader(name, value);
  });
  res.end(Buffer.from(await answer.arrayBuffer()));
}

/**
 * Asks the owner; a connection that fails is answered 502, so the client
 * can tell an unreachable owner from a refusal.
 * @param {Res} res
 * @param {string} url
 * @param {RequestInit} init
 */
async function ask(res, url, init) {
  try {
    return await fetch(url, init);
  } catch {
    sendJson(res, 502, { error: "owner_unreachable" });
    return undefined;
  }
}

/** @param {Req} req */
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/**
 * Wraps the attachment handlers so a replicating Switchboard forwards them.
 * @param {string} method
 * @param {string} path
 * @param {NodeHandler} handler
 * @param {Owners} owners
 * @param {Map<string, string>} reservations Reservation id to the owner that issued it.
 * @returns {NodeHandler}
 */
export function proxied(method, path, handler, owners, reservations) {
  const verb = method.toUpperCase();
  const reservationRoute = path.startsWith("/attachments/reservations");
  const byReservation =
    reservationRoute && path === "/attachments/reservations/:reservationId";
  const download =
    (verb === "GET" || verb === "HEAD") &&
    path.startsWith("/attachments/:hash");

  return async (req, res, body) => {
    const known = owners();
    if (known.length === 0) return handler(req, res, body);

    if (byReservation) {
      const id = req.params?.reservationId ?? "";
      const owner = reservations.get(id);
      if (!owner) return handler(req, res, body);
      const answer = await ask(res, `${owner}${pathWithQuery(req)}`, {
        method: verb,
        headers: forwardedHeaders(req),
        ...(verb === "PUT" ? { body: await readBody(req) } : {}),
      });
      if (!answer) return;
      if (verb === "DELETE" && answer.ok) reservations.delete(id);
      return relay(res, answer);
    }

    if (verb === "POST" && reservationRoute) {
      const [owner] = known;
      if (known.length > 1 || !owner) {
        sendJson(res, 409, { error: "ambiguous_owner" });
        return;
      }
      const answer = await ask(res, `${owner}${pathWithQuery(req)}`, {
        method: "POST",
        headers: forwardedHeaders(req),
        body: JSON.stringify(body ?? {}),
      });
      if (!answer) return;
      if (answer.status === 201) {
        const reserved = /** @type {{ reservationId?: unknown }} */ (
          await answer.clone().json()
        );
        if (typeof reserved.reservationId === "string")
          reservations.set(reserved.reservationId, owner);
      }
      return relay(res, answer);
    }

    if (download) {
      for (const owner of known) {
        const answer = await fetch(`${owner}${pathWithQuery(req)}`, {
          method: verb,
          headers: forwardedHeaders(req),
        }).catch(() => undefined);
        if (answer && answer.status !== 404) return relay(res, answer);
        await answer?.body?.cancel();
      }
    }
    return handler(req, res, body);
  };
}
