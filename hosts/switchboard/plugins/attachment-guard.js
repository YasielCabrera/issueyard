// @ts-check
// The serving and size rules of spec 14 §8 and 05 "Attachments" on top of
// Switchboard's `attachments` plugin, which serves the type and file name the
// uploader declared and sets no body cap. It must be listed before that
// plugin: it wraps `mountNodeRoute` so the `/attachments` routes the plugin
// mounts next run through it.
//
// - Upload: a reservation that declares more than its type's limit and a body
//   over the cap are refused with 413 before any byte is stored.
// - Download: the server sniffs the first bytes. Raster images, video and PDF
//   are served inline as the sniffed type; everything else, SVG included, as
//   `application/octet-stream` with `Content-Disposition: attachment`. Every
//   answer carries `X-Content-Type-Options: nosniff` and a sandbox CSP, so no
//   served file runs as script.
// - Replica: a Switchboard that replicates a workspace forwards the routes to
//   its owner (attachment-proxy.js), inside these checks.

import { proxied, replicaOwners } from "./attachment-proxy.js";

const MiB = 1024 * 1024;

/** 05 "Attachments": images 10 MiB each, other files 50 MiB each. */
export const IMAGE_LIMIT = 10 * MiB;
export const FILE_LIMIT = 50 * MiB;
/** The upload route's body cap: the largest file any type may have. */
export const BODY_CAP = FILE_LIMIT;

export const DOWNLOAD_CSP = "default-src 'none'; sandbox";

/** @param {string} mimeType */
export const limitFor = (mimeType) =>
  mimeType.toLowerCase().startsWith("image/") ? IMAGE_LIMIT : FILE_LIMIT;

/** @param {Uint8Array} bytes @param {string} text @param {number} [at] */
const startsWith = (bytes, text, at = 0) => {
  for (let i = 0; i < text.length; i++)
    if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
};

/**
 * The type the bytes are, among the types 14 §8 serves inline, or null.
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
export function sniff(bytes) {
  const b = bytes;
  if (b[0] === 0x89 && startsWith(b, "PNG", 1)) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (startsWith(b, "GIF87a") || startsWith(b, "GIF89a")) return "image/gif";
  if (startsWith(b, "RIFF") && startsWith(b, "WEBP", 8)) return "image/webp";
  if (startsWith(b, "BM") && b.length >= 14) return "image/bmp";
  if (startsWith(b, "%PDF-")) return "application/pdf";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return "video/webm";
  if (startsWith(b, "OggS")) return "video/ogg";
  if (startsWith(b, "ftyp", 4)) {
    const brand = String.fromCharCode(...b.subarray(8, 12));
    if (brand === "avif" || brand === "avis") return "image/avif";
    if (brand === "qt  ") return "video/quicktime";
    return "video/mp4";
  }
  return null;
}

/**
 * The headers a download goes out with, from the sniffed type and the
 * plugin's own `Content-Disposition`, whose file name it already escaped.
 * @param {string | null} sniffed
 * @param {string | undefined} disposition
 */
export function servingHeaders(sniffed, disposition) {
  const params = (disposition ?? "attachment").replace(/^[^;]*/, "");
  return sniffed
    ? { "Content-Type": sniffed, "Content-Disposition": `inline${params}` }
    : {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment${params}`,
      };
}

/**
 * @typedef {import("node:http").IncomingMessage & { params?: Record<string, string> }} Req
 * @typedef {import("node:http").ServerResponse} Res
 * @typedef {(req: Req, res: Res, body?: unknown) => void | Promise<void>} NodeHandler
 */

/** @param {Res} res @param {number} status @param {object} body */
function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/** @param {NodeHandler} handler @returns {NodeHandler} */
function guardReservation(handler) {
  return (req, res, body) => {
    const declared =
      /** @type {{ sizeBytes?: unknown, mimeType?: unknown }} */ (
        body && typeof body === "object" ? body : {}
      );
    if (
      typeof declared.sizeBytes === "number" &&
      declared.sizeBytes >
        limitFor(typeof declared.mimeType === "string" ? declared.mimeType : "")
    ) {
      sendJson(res, 413, { error: "too_large" });
      return;
    }
    return handler(req, res, body);
  };
}

/**
 * Refuses a body over the cap: at once when `Content-Length` says so, and
 * mid-stream otherwise. The plugin's handler reads the request as a stream,
 * so it gets a counting copy that fails past the cap.
 * @param {NodeHandler} handler
 * @param {number} cap
 * @returns {NodeHandler}
 */
function guardUpload(handler, cap) {
  return async (req, res, body) => {
    const length = Number(req.headers["content-length"] ?? NaN);
    if (length > cap) {
      sendJson(res, 413, { error: "too_large", maxBytes: cap });
      req.resume();
      return;
    }
    const { PassThrough } = await import("node:stream");
    const counted = new PassThrough();
    let seen = 0;
    let refused = false;
    req.on("data", (chunk) => {
      seen += chunk.length;
      if (seen > cap && !refused) {
        refused = true;
        sendJson(res, 413, { error: "too_large", maxBytes: cap });
        // The handler's own error answer must not overwrite the refusal.
        res.setHeader = () => res;
        res.end = () => res;
        req.unpipe(counted);
        counted.destroy(new Error("upload over the body cap"));
      }
    });
    req.pipe(counted);
    const proxy = Object.assign(counted, {
      params: req.params,
      headers: req.headers,
      method: req.method,
      url: req.url,
    });
    return handler(
      /** @type {Req} */ (/** @type {unknown} */ (proxy)),
      res,
      body,
    );
  };
}

/**
 * Rewrites a byte download's type and disposition from its first bytes, and
 * adds `nosniff` and the sandbox CSP to every answer.
 * @param {NodeHandler} handler
 * @param {boolean} head HEAD carries no bytes: it gets the safe default.
 * @returns {NodeHandler}
 */
function guardDownload(handler, head) {
  return (req, res, body) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", DOWNLOAD_CSP);
    const setHeader = res.setHeader.bind(res);
    /** @type {string | undefined} */
    let disposition;
    let decided = false;
    /** @param {Uint8Array | null} bytes */
    const decide = (bytes) => {
      if (decided) return;
      decided = true;
      if (res.statusCode !== 200) return;
      const headers = servingHeaders(bytes ? sniff(bytes) : null, disposition);
      for (const [name, value] of Object.entries(headers))
        setHeader(name, value);
    };
    res.setHeader = (name, value) => {
      const lower = name.toLowerCase();
      if (!decided && lower === "content-disposition") {
        disposition = String(value);
        return res;
      }
      if (!decided && lower === "content-type" && res.statusCode === 200)
        return res;
      return setHeader(name, value);
    };
    const write = res.write.bind(res);
    const end = res.end.bind(res);
    res.write = /** @type {Res["write"]} */ (
      (/** @type {any} */ chunk, /** @type {any[]} */ ...rest) => {
        decide(head ? null : toBytes(chunk));
        return write(chunk, ...rest);
      }
    );
    res.end = /** @type {Res["end"]} */ (
      (/** @type {any[]} */ ...args) => {
        const chunk = typeof args[0] === "function" ? undefined : args[0];
        decide(head || !chunk ? null : toBytes(chunk));
        return end(...args);
      }
    );
    return handler(req, res, body);
  };
}

/** @param {unknown} chunk */
function toBytes(chunk) {
  if (chunk instanceof Uint8Array) return chunk;
  if (typeof chunk === "string") return new TextEncoder().encode(chunk);
  return new Uint8Array();
}

/**
 * Wraps the handlers the attachments plugin mounts after this plugin ran.
 * @param {{ mountNodeRoute: (method: string, path: string, handler: NodeHandler, options?: object) => unknown }} adapter
 * @param {{ cap?: number, owners?: import("./attachment-proxy.js").Owners }} [options] `owners` lists the Switchboards this one replicates from; their routes take over (Q35).
 */
export function guardAttachmentRoutes(adapter, options = {}) {
  const cap = options.cap ?? BODY_CAP;
  const owners = options.owners ?? (() => []);
  /** @type {Map<string, string>} */
  const reservations = new Map();
  const mount = adapter.mountNodeRoute.bind(adapter);
  adapter.mountNodeRoute = (method, path, handler, routeOptions) => {
    const verb = method.toUpperCase();
    let guarded = proxied(method, path, handler, owners, reservations);
    if (verb === "POST" && path === "/attachments/reservations")
      guarded = guardReservation(guarded);
    else if (
      verb === "PUT" &&
      path === "/attachments/reservations/:reservationId"
    )
      guarded = guardUpload(guarded, cap);
    else if (
      path === "/attachments/:hash" &&
      (verb === "GET" || verb === "HEAD")
    )
      guarded = guardDownload(guarded, verb === "HEAD");
    return mount(method, path, guarded, routeOptions);
  };
}

/**
 * @typedef {object} AttachmentGuardContext
 * @property {{ httpAdapter: Parameters<typeof guardAttachmentRoutes>[0], syncManager?: Parameters<typeof replicaOwners>[0] }} api
 * @property {{ info: (message: string) => void }} logger
 */

/** @type {import("@powerhousedao/host-core").HostPlugin<{ onHttpMounting: (ctx: AttachmentGuardContext) => void }>} */
export default {
  name: "issueyard-attachment-guard",
  appliesTo: "switchboard",
  hooks: {
    onHttpMounting: (ctx) => {
      const { syncManager } = ctx.api;
      guardAttachmentRoutes(ctx.api.httpAdapter, {
        ...(syncManager
          ? { owners: (driveId) => replicaOwners(syncManager, driveId) }
          : {}),
      });
      ctx.logger.info(
        `Attachment uploads are capped at ${BODY_CAP} bytes and downloads are served under spec 14 §8`,
      );
    },
  },
};
