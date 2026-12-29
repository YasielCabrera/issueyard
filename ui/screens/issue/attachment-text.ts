import { useAttachments } from "../../lib/workspace-attachments.js";
import { useEffect, useState } from "react";
import { decodeText } from "./text-preview.js";

type Client = NonNullable<ReturnType<typeof useAttachments>>;
type Ref = `attachment://v${number}:${string}`;

/** Downloads of a just-dispatched ref fail until it is readable, as in `useAttachmentPreview`. */
const RETRIES = 3;
const RETRY_DELAY_MS = 3000;
/** The thumbnail, the viewer and an embed of one file share one download. */
const CACHE_SIZE = 8;

type Entry = { promise: Promise<string>; text?: string };
const cache = new Map<string, Entry>();

async function download(
  client: Client,
  documentId: string,
  ref: string,
  maxBytes: number,
) {
  for (let attempt = 0; ; attempt++) {
    let blob: Blob;
    try {
      ({ blob } = await client.downloadBlob({ documentId, ref: ref as Ref }));
    } catch (error) {
      if (attempt >= RETRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      continue;
    }
    // The declared size let the download start; the bytes decide what shows.
    if (blob.size > maxBytes) throw new Error("Attachment over the cap");
    return decodeText(await blob.arrayBuffer());
  }
}

/** The attachment's text, from the cache or a download through the attachment client. */
export function loadAttachmentText(
  client: Client,
  documentId: string,
  ref: string,
  maxBytes: number,
): Promise<string> {
  const held = cache.get(ref);
  if (held) {
    cache.delete(ref);
    cache.set(ref, held);
    return held.promise;
  }
  const entry: Entry = {
    promise: download(client, documentId, ref, maxBytes).then(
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

/** Forgets every cached attachment; for tests. */
export const clearAttachmentTextCache = () => cache.clear();

export type AttachmentText =
  | { status: "idle" | "loading" | "unavailable"; text?: undefined }
  | { status: "ready"; text: string };

/**
 * The text of `ref`, or why there is none. A null `ref` loads nothing, so a
 * preview not yet scrolled into view downloads nothing.
 */
export function useAttachmentText(
  documentId: string,
  ref: string | null,
  maxBytes: number,
): AttachmentText {
  const client = useAttachments();
  const [result, setResult] = useState<{ ref: string; text?: string }>();
  useEffect(() => {
    if (!ref || !client) return;
    let live = true;
    loadAttachmentText(client, documentId, ref, maxBytes).then(
      (text) => live && setResult({ ref, text }),
      () => live && setResult({ ref }),
    );
    return () => {
      live = false;
    };
  }, [client, documentId, ref, maxBytes]);
  if (!ref) return { status: "idle" };
  const cached = cache.get(ref)?.text;
  if (cached !== undefined) return { status: "ready", text: cached };
  if (!client) return { status: "unavailable" };
  if (result?.ref !== ref) return { status: "loading" };
  return result.text === undefined
    ? { status: "unavailable" }
    : { status: "ready", text: result.text };
}
