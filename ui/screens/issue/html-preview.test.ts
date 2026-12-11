// @vitest-environment happy-dom
// The documents an HTML attachment previews in (14 §8).
import { beforeAll, describe, expect, it } from "vitest";
import {
  FRAME_CSP,
  WRAPPER_CSP,
  escapeAttribute,
  isHtml,
  isPreviewableHtml,
  HTML_PREVIEW_MAX,
  NO_WEBRTC,
  previewDocument,
  withoutHints,
  wrapperDocument,
} from "./html-preview.js";

// happy-dom would load a parsed iframe and run its scripts; these tests read markup only.
beforeAll(() => {
  const { settings } = (
    window as unknown as {
      happyDOM: {
        settings: {
          disableIframePageLoading: boolean;
          disableJavaScriptEvaluation: boolean;
        };
      };
    }
  ).happyDOM;
  settings.disableIframePageLoading = true;
  settings.disableJavaScriptEvaluation = true;
});

const HOSTILE = [
  `"></iframe><script>parent.x=1</script>`,
  `&quot;"><img src=x onerror="top.y=1">`,
  `</body></html><iframe srcdoc="x"></iframe>`,
  `<meta http-equiv="refresh" content="0;url=https://beacon.invalid/">&amp;&lt;`,
].join("\n");

const parse = (markup: string) =>
  new DOMParser().parseFromString(markup, "text/html");

describe("the preview documents", () => {
  // AC 14-26
  it("puts the CSP meta before any byte of the attachment", () => {
    const inner = previewDocument(HOSTILE);
    const meta = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`;
    expect(inner.indexOf(meta)).toBeGreaterThan(0);
    expect(inner.indexOf(meta)).toBeLessThan(inner.indexOf(HOSTILE));
    expect(inner.endsWith(HOSTILE)).toBe(true);
    const policy = parse(previewDocument("<p>page</p>")).head.querySelector(
      'meta[http-equiv="Content-Security-Policy"]',
    );
    expect(policy?.getAttribute("content")).toBe(FRAME_CSP);
  });

  // AC 14-26
  it("removes WebRTC before any byte of the attachment", () => {
    const inner = previewDocument(HOSTILE);
    const meta = inner.indexOf('http-equiv="Content-Security-Policy"');
    const removal = inner.indexOf(`<script>${NO_WEBRTC}</script>`);
    expect(removal).toBeGreaterThan(meta);
    expect(removal).toBeLessThan(inner.indexOf(HOSTILE));
  });

  // AC 14-26
  it("drops the link hints WebKit would act on, and keeps the rest of the page", () => {
    const page = [
      `<link rel="preconnect" href="https://beacon.invalid">`,
      `<link rel="Stylesheet DNS-Prefetch" href="https://beacon.invalid">`,
      `<link rel="prefetch preload" href="https://beacon.invalid/x">`,
      `<link rel="stylesheet" href="data:text/css,p{}">`,
      `<p>kept</p><script>window.ran = 1</script>`,
    ].join("");
    const cleaned = parse(withoutHints(page));
    expect(
      [...cleaned.querySelectorAll("link")].map((l) => l.getAttribute("rel")),
    ).toEqual(["stylesheet"]);
    expect(cleaned.querySelector("p")?.textContent).toBe("kept");
    expect(cleaned.querySelector("script")?.textContent).toBe("window.ran = 1");
    expect(withoutHints("<p>no hints</p>")).toBe("<p>no hints</p>");
  });

  // AC 14-26
  it("keeps hostile HTML inside the srcdoc attribute of one sandboxed frame", () => {
    const inner = previewDocument(HOSTILE);
    const wrapper = parse(wrapperDocument(inner));
    const frames = wrapper.querySelectorAll("iframe");
    expect(frames).toHaveLength(1);
    const frame = frames[0];
    expect(frame.getAttribute("srcdoc")).toBe(inner);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.hasAttribute("src")).toBe(false);
    expect(
      wrapper.querySelectorAll("script, img, meta[http-equiv=refresh]"),
    ).toHaveLength(0);
    expect(
      wrapper.head
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content"),
    ).toBe(WRAPPER_CSP);
  });

  it("escapes the ampersand before the quote", () => {
    expect(escapeAttribute(`a&quot;"b`)).toBe("a&amp;quot;&quot;b");
  });

  it("forbids the wrapper's own navigation and both documents' network", () => {
    expect(WRAPPER_CSP).toContain("frame-src 'none'");
    for (const policy of [FRAME_CSP, WRAPPER_CSP]) {
      expect(policy.startsWith("default-src 'none';")).toBe(true);
      expect(policy).toContain("form-action 'none'");
      expect(policy).not.toMatch(/https?:|\*/);
    }
  });
});

describe("which attachments are pages", () => {
  it("knows a page by its type, parameters and case aside, or by its name", () => {
    const page = (mimeType: string, name: string) => isHtml({ mimeType, name });
    expect(page("text/html", "report")).toBe(true);
    expect(page("Text/HTML; charset=utf-8", "report")).toBe(true);
    expect(page("application/octet-stream", "report.html")).toBe(true);
    expect(page("application/octet-stream", "REPORT.HTM")).toBe(true);
    expect(page("text/plain", "report.html.txt")).toBe(false);
    expect(page("image/png", "shot.png")).toBe(false);
  });

  it("previews a page up to 10 MiB", () => {
    const sized = (sizeBytes: number) =>
      isPreviewableHtml({ mimeType: "text/html", name: "r.html", sizeBytes });
    expect(HTML_PREVIEW_MAX).toBe(10 * 1024 * 1024);
    expect(sized(HTML_PREVIEW_MAX)).toBe(true);
    expect(sized(HTML_PREVIEW_MAX + 1)).toBe(false);
  });
});
