import { desktopShell, useAttachments } from "@powerhousedao/reactor-browser";
import {
  Eye,
  ExternalLink,
  FileCode,
  GripHorizontal,
  Maximize2,
  Minimize2,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/button.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  FRAME_SANDBOX,
  HTML_PREVIEW_MAX,
  THUMBNAIL_VIEWPORT,
  framedPage,
} from "./html-preview.js";

type Client = NonNullable<ReturnType<typeof useAttachments>>;
type Ref = `attachment://v${number}:${string}`;

/** Downloads of a just-dispatched ref fail until it is readable, as in `useAttachmentPreview`. */
const RETRIES = 3;
const RETRY_DELAY_MS = 3000;
/** The thumbnail, the viewer and an embed of one file share one download. */
const CACHE_SIZE = 8;

type Entry = { promise: Promise<string>; text?: string };
const cache = new Map<string, Entry>();

async function download(client: Client, documentId: string, ref: string) {
  for (let attempt = 0; ; attempt++) {
    let blob: Blob;
    try {
      ({ blob } = await client.downloadBlob(
        { documentId, ref: ref as Ref },
        { mimeType: "text/html" },
      ));
    } catch (error) {
      if (attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    // The declared size let the download start; the bytes decide what shows.
    if (blob.size > HTML_PREVIEW_MAX) throw new Error("Page over the cap");
    return blob.text();
  }
}

/** The attachment's HTML as text, from the cache or a download through the attachment client. */
export function loadHtml(
  client: Client,
  documentId: string,
  ref: string,
): Promise<string> {
  const held = cache.get(ref);
  if (held) {
    cache.delete(ref);
    cache.set(ref, held);
    return held.promise;
  }
  const entry: Entry = {
    promise: download(client, documentId, ref).then(
      (text) => {
        entry.text = text;
        return text;
      },
      (error: unknown) => {
        if (cache.get(ref) === entry) cache.delete(ref);
        throw error;
      },
    ),
  };
  cache.set(ref, entry);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return entry.promise;
}

/** Forgets every cached page; for tests. */
export const clearHtmlCache = () => cache.clear();

export type HtmlText =
  | { status: "idle" | "loading" | "unavailable"; text?: undefined }
  | { status: "ready"; text: string };

/**
 * The HTML of `ref`, or why there is none. A null `ref` loads nothing, so a
 * frame not yet scrolled into view downloads nothing.
 */
export function useHtmlText(documentId: string, ref: string | null): HtmlText {
  const client = useAttachments();
  const [result, setResult] = useState<{ ref: string; text?: string }>();
  useEffect(() => {
    if (!ref || !client) return;
    let live = true;
    loadHtml(client, documentId, ref).then(
      (text) => live && setResult({ ref, text }),
      () => live && setResult({ ref }),
    );
    return () => {
      live = false;
    };
  }, [client, documentId, ref]);
  if (!ref) return { status: "idle" };
  const cached = cache.get(ref)?.text;
  if (cached !== undefined) return { status: "ready", text: cached };
  if (!client) return { status: "unavailable" };
  if (result?.ref !== ref) return { status: "loading" };
  return result.text === undefined
    ? { status: "unavailable" }
    : { status: "ready", text: result.text };
}

/**
 * Opens the page in a new window. The window opens inside the click, so a
 * popup blocker allows it, and gets the page once its bytes arrive. It is
 * same-origin with Connect, so only our wrapper goes in it; the page runs in
 * the wrapper's sandboxed frame. Desktop has no such window (its webview
 * ignores `window.open`), so callers hide the button there.
 */
export function openHtmlWindow(
  name: string,
  html: Promise<string> | undefined,
) {
  const opened = window.open("", "_blank");
  if (!opened) return;
  opened.opener = null;
  opened.document.title = name;
  const fill = (markup: string) => {
    if (opened.closed) return;
    opened.document.open();
    opened.document.write(markup);
    opened.document.close();
    opened.document.title = name;
  };
  (html ?? Promise.reject(new Error("No attachment client"))).then(
    (text) => fill(framedPage(text)),
    () => {
      opened.document.body.textContent = t("issue.attachment.unavailable");
    },
  );
}

/** Whether "Open in new window" is offered: on the web, not in the desktop app. */
export const canOpenWindow = () => !desktopShell();

/** "Open in new window" for one HTML attachment. */
export function OpenWindowButton(props: {
  documentId: string;
  attachment: { ref: string; name: string };
  className?: string;
}) {
  const client = useAttachments();
  if (!canOpenWindow()) return null;
  return (
    <Button
      size="icon"
      variant="ghost"
      className={cn("size-6", props.className)}
      aria-label={t("issue.attachment.openWindow", {
        name: props.attachment.name,
      })}
      title={t("issue.attachment.openWindowTitle")}
      onClick={() =>
        openHtmlWindow(
          props.attachment.name,
          client && loadHtml(client, props.documentId, props.attachment.ref),
        )
      }
    >
      <ExternalLink aria-hidden />
    </Button>
  );
}

/**
 * The sandboxed frame (14 §8): our wrapper document in `srcdoc`, scripts
 * allowed, no same-origin, no `src`, no referrer.
 */
export function HtmlFrame(props: {
  html: string;
  name: string;
  className?: string;
  style?: CSSProperties;
  /** A thumbnail: out of the tab order and hidden from assistive tech. */
  inert?: boolean;
}) {
  const srcDoc = useMemo(() => framedPage(props.html), [props.html]);
  return (
    <iframe
      sandbox={FRAME_SANDBOX}
      srcDoc={srcDoc}
      referrerPolicy="no-referrer"
      title={t("issue.attachment.frame", { name: props.name })}
      data-html-frame={props.name}
      className={cn("block border-0 bg-white", props.className)}
      style={props.style}
      {...(props.inert ? { tabIndex: -1, "aria-hidden": true } : {})}
    />
  );
}

/** An element's size, kept current while it is laid out. */
function useSize(node: Element | null) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setSize((was) =>
        was.width === rect.width && was.height === rect.height
          ? was
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return size;
}

/**
 * Whether `node` is near the viewport. Frames mount only then, so a long
 * list or plan doesn't run every page at once. With `once` it stays true.
 * Without IntersectionObserver (tests) everything counts as in view.
 */
function useInView(node: Element | null, once: boolean) {
  const [inView, setInView] = useState(
    typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) setInView(false);
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, once]);
  return inView;
}

/**
 * A live thumbnail: the page laid out 1280px wide and scaled down to the
 * box, inert, mounted only while near the viewport.
 */
export function HtmlThumbnail(props: {
  documentId: string;
  attachment: { ref: string; name: string };
  className?: string;
}) {
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const inView = useInView(node, false);
  const size = useSize(node);
  const { status, text } = useHtmlText(
    props.documentId,
    inView ? props.attachment.ref : null,
  );
  const width = size.width || 176;
  const height = size.height || 110;
  const scale = width / THUMBNAIL_VIEWPORT;
  return (
    <span
      ref={setNode}
      inert
      className={cn(
        "relative block overflow-hidden rounded-sm bg-white",
        props.className,
      )}
    >
      {inView && text !== undefined ? (
        <HtmlFrame
          html={text}
          name={props.attachment.name}
          inert
          className="pointer-events-none absolute top-0 left-0 origin-top-left"
          style={{
            width: THUMBNAIL_VIEWPORT,
            height: height / scale,
            transform: `scale(${scale})`,
          }}
        />
      ) : (
        <span className="flex h-full items-center justify-center bg-muted text-[11px] text-muted-foreground">
          {status === "unavailable"
            ? t("issue.attachment.unavailable")
            : t("issue.attachment.loading")}
        </span>
      )}
    </span>
  );
}

export const EMBED_MIN = 160;
export const EMBED_MAX = 1200;
const EMBED_STEP = 40;
const EMBED_TALL = 640;

/**
 * An HTML attachment embedded in Markdown (05 "Attachments"): a bar with the
 * name, make taller, view full size and open in new window, the live page at
 * 16:10, and a handle that resizes it for this view only.
 */
export function HtmlEmbed(props: {
  documentId: string;
  attachment: { ref: string; name: string };
  compact?: boolean;
  onView: () => void;
  /** Shown instead of the frame when the bytes can't be had. */
  unavailable: ReactNode;
}) {
  const { attachment } = props;
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const inView = useInView(node, true);
  const [boxNode, setBoxNode] = useState<HTMLSpanElement | null>(null);
  const size = useSize(boxNode);
  const [tall, setTall] = useState(false);
  const [height, setHeight] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const { status, text } = useHtmlText(
    props.documentId,
    inView ? attachment.ref : null,
  );
  if (status === "unavailable") return props.unavailable;

  const maxWidth = props.compact ? 560 : 720;
  const fallback = tall ? EMBED_TALL : (maxWidth * 10) / 16;
  const current = () => height ?? (size.height || fallback);
  const resize = (to: number) =>
    setHeight(Math.round(Math.min(EMBED_MAX, Math.max(EMBED_MIN, to))));
  const keys = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    resize(current() + (event.key === "ArrowDown" ? EMBED_STEP : -EMBED_STEP));
  };
  const drag = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const startY = event.clientY;
    const from = current();
    // preventDefault keeps the handle from taking focus; the arrow keys refine a drag.
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    const move = (moved: globalThis.PointerEvent) =>
      resize(from + moved.clientY - startY);
    // Fires after pointerup, pointercancel, or any other loss of capture.
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
      setDragging(false);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };
  const shown = height ?? (tall ? EMBED_TALL : undefined);
  return (
    <span
      ref={setNode}
      role="figure"
      aria-label={attachment.name}
      data-html-embed={attachment.name}
      className="my-2 block w-full overflow-hidden rounded-md border bg-card text-card-foreground"
      style={{ maxWidth }}
    >
      <span className="flex h-[34px] items-center gap-1.5 border-b ps-2.5 pe-1 text-xs">
        <FileCode
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate" title={attachment.name}>
          {attachment.name}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="size-6"
          aria-pressed={tall}
          aria-label={t(
            tall ? "issue.attachment.shorter" : "issue.attachment.taller",
          )}
          title={t(
            tall ? "issue.attachment.shorter" : "issue.attachment.taller",
          )}
          onClick={() => {
            setTall(!tall);
            setHeight(undefined);
          }}
        >
          {tall ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-6"
          aria-label={t("issue.attachment.view", { name: attachment.name })}
          title={t("issue.attachment.viewFull")}
          onClick={props.onView}
        >
          <Eye aria-hidden />
        </Button>
        <OpenWindowButton
          documentId={props.documentId}
          attachment={attachment}
        />
      </span>
      <span
        ref={setBoxNode}
        className="relative block bg-white"
        style={shown ? { height: shown } : { aspectRatio: "16 / 10" }}
      >
        {text !== undefined ? (
          <HtmlFrame
            html={text}
            name={attachment.name}
            className={cn(
              "absolute inset-0 size-full",
              dragging && "pointer-events-none",
            )}
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-muted text-xs text-muted-foreground">
            {t("issue.attachment.loading")}
          </span>
        )}
      </span>
      <span
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("issue.attachment.resize", { name: attachment.name })}
        aria-valuemin={EMBED_MIN}
        aria-valuemax={EMBED_MAX}
        aria-valuenow={Math.round(current())}
        tabIndex={0}
        onKeyDown={keys}
        onPointerDown={drag}
        className="flex h-3 cursor-ns-resize touch-none items-center justify-center border-t text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <GripHorizontal aria-hidden className="size-3" />
      </span>
    </span>
  );
}
