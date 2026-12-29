// @ts-check
// Q35 fallback (13, 02 "Attachments"): a desktop Switchboard that replicates a
// workspace stores no attachment bytes for it. Its `/attachments` routes
// forward to the owner Switchboard, as the caller, so a file attached on one
// device opens on every other. The owners are the `replica:<driveId>` remotes
// of the sync manager, which `attachReplica` adds and the start task adds
// again. A Switchboard with no such remote runs the routes itself.
//
// A desktop supplies the selected drive, or an empty value for its own
// store. Legacy clients can still use a single owner. Never try a caller's
// credentials against a list of unrelated owners.

/**
 * @typedef {import("node:http").IncomingMessage & { params?: Record<string, string> }} Req
 * @typedef {import("node:http").ServerResponse} Res
 * @typedef {(req: Req, res: Res, body?: unknown) => void | Promise<void>} NodeHandler
 * @typedef {(driveId?:string) => string[]} Owners The origins of the owner Switchboards, none on a Switchboard that replicates nothing.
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
 * @param {string} [driveId]
 * @returns {string[]}
 */
export function replicaOwners(syncManager, driveId) {
  const control = Reflect.get(
    syncManager,
    Symbol.for("issueyard.replica-transport"),
  );
  const origins = new Set();
  for (const remote of syncManager.list()) {
    if (!remote.meta.name.startsWith(REMOTE_PREFIX)) continue;
    if (driveId && remote.meta.name !== REMOTE_PREFIX + driveId) continue;
    if (control && !control.active(remote.meta.name)) continue;
    const url = /** @type {{ url?: unknown } | undefined} */ (
      remote.meta.channelConfig.parameters
    )?.url;
    if (typeof url !== "string") continue;
    try {
      const target = new URL(url);
      if (
        !target.username &&
        !target.password &&
        (target.protocol === "https:" ||
          (target.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname)))
      )
        origins.add(target.origin);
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
    return await fetch(url, {
      ...init,
      redirect: "error",
      credentials: "omit",
    });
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
    const request = new URL(req.url ?? "/", "http://localhost");
    const selection = request.searchParams.getAll("issueyardDrive");
    if (selection.length > 1)
      return sendJson(res, 400, { error: "invalid_drive" });
    const [driveId] = selection;
    if (driveId === "") return handler(req, res, body);
    const known = owners(driveId);
    if (!known.length) {
      if (driveId) return sendJson(res, 409, { error: "replica_disconnected" });
      return handler(req, res, body);
    }
    request.searchParams.delete("issueyardDrive");
    const route = request.pathname + request.search;
    const key = (driveId ?? "") + ":" + (req.params?.reservationId ?? "");

    if (byReservation) {
      const owner = reservations.get(key);
      if (!owner && !driveId) return handler(req, res, body);
      if (!owner || !known.includes(owner))
        return sendJson(res, 409, { error: "reservation_owner_changed" });
      const answer = await ask(res, `${owner}${route}`, {
        method: verb,
        headers: forwardedHeaders(req),
        ...(verb === "PUT" ? { body: await readBody(req) } : {}),
      });
      if (!answer) return;
      if ((verb === "DELETE" || verb === "PUT") && answer.ok)
        reservations.delete(key);
      return relay(res, answer);
    }

    if (verb === "POST" && reservationRoute) {
      const [owner] = known;
      if (known.length > 1 || !owner) {
        sendJson(res, 409, { error: "ambiguous_owner" });
        return;
      }
      const answer = await ask(res, `${owner}${route}`, {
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
          reservations.set(
            (driveId ?? "") + ":" + reserved.reservationId,
            owner,
          );
      }
      return relay(res, answer);
    }

    if (download) {
      const [owner] = known;
      if (known.length > 1 || !owner)
        return sendJson(res, 409, { error: "ambiguous_owner" });
      {
        const answer = await fetch(`${owner}${route}`, {
          method: verb,
          redirect: "error",
          credentials: "omit",
          headers: forwardedHeaders(req),
        }).catch(() => undefined);
        if (answer && answer.status !== 404) return relay(res, answer);
        await answer?.body?.cancel();
        // The local store may hold the only copy: a move to another server
        // doesn't copy attachment bytes. Its route checks the caller itself.
      }
    }
    return handler(req, res, body);
  };
}
