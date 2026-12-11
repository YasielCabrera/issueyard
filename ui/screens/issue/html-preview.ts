/**
 * The documents an HTML attachment previews in (14 §8). An attachment's HTML
 * runs only in a sandboxed `srcdoc` frame with `allow-scripts` and nothing
 * else, inside a second frame of ours whose CSP forbids navigating it, with
 * WebRTC and link hints removed, so a page can neither read Connect nor tell
 * another host that someone opened it.
 */

/** The previewed page: inline scripts, styles and `data:`/`blob:` media, no network. */
export const FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/**
 * The wrapper around it. `frame-src 'none'` stops the page from navigating
 * its own frame (`location = …`, `<meta http-equiv=refresh>`), which would
 * reach the network where Connect itself sets no `frame-src`.
 */
export const WRAPPER_CSP =
  "default-src 'none'; frame-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** The frame's only sandbox token: never same-origin, popups, navigation, forms, modals or downloads. */
export const FRAME_SANDBOX = "allow-scripts";

/** HTML over this size isn't downloaded for a preview; it stays a file to download. */
export const HTML_PREVIEW_MAX = 10 * 1024 * 1024;

/** The width a thumbnail lays the page out at before scaling it down. */
export const THUMBNAIL_VIEWPORT = 1280;

/** Escapes text for a double-quoted attribute value. */
export const escapeAttribute = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/**
 * Runs before any byte of the attachment and removes WebRTC, which no CSP
 * governs: a page could otherwise send STUN/TURN packets to any host. Nested
 * frames are cross-origin to the page and workers are refused, so it can't
 * fetch fresh constructors.
 */
export const NO_WEBRTC =
  "for(const k of Object.getOwnPropertyNames(window))if(/RTC/.test(k))delete window[k];";

/** The attachment's HTML behind a CSP meta and the WebRTC removal, both before any of its bytes. */
export const previewDocument = (html: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>${NO_WEBRTC}</script></head><body>${html}`;

/** Link hints WebKit acts on despite `default-src 'none'` (preconnect opens a TCP connection). */
const HINTS = new Set([
  "preconnect",
  "dns-prefetch",
  "prefetch",
  "preload",
  "modulepreload",
  "prerender",
]);

/** The page without its `<link>` resource hints, parsed inert in Connect. */
export function withoutHints(html: string) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const links = [...parsed.querySelectorAll("link[rel]")].filter((link) =>
    (link.getAttribute("rel") ?? "")
      .toLowerCase()
      .split(/\s+/)
      .some((rel) => HINTS.has(rel)),
  );
  if (links.length === 0) return html;
  for (const link of links) link.remove();
  return parsed.documentElement.outerHTML;
}

/** What a frame or window holds for an attachment's HTML. */
export const framedPage = (html: string) =>
  wrapperDocument(previewDocument(withoutHints(html)));

/** Our wrapper document, holding `inner` in a sandboxed `srcdoc` frame. */
export const wrapperDocument = (inner: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${WRAPPER_CSP}"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe sandbox="${FRAME_SANDBOX}" srcdoc="${escapeAttribute(inner)}"></iframe></body></html>`;

/**
 * `text/html` by type, or `.html`/`.htm` by name: the agent bridge declares
 * extensions it doesn't know as `application/octet-stream`.
 */
export const isHtml = (attachment: { mimeType: string; name: string }) =>
  attachment.mimeType.split(";")[0].trim().toLowerCase() === "text/html" ||
  /\.html?$/i.test(attachment.name);

/** An HTML attachment small enough to preview; an unknown size counts as small enough. */
export const isPreviewableHtml = (attachment: {
  mimeType: string;
  name: string;
  sizeBytes?: number;
}) => isHtml(attachment) && (attachment.sizeBytes ?? 0) <= HTML_PREVIEW_MAX;
