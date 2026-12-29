import { useDocumentCache } from "@powerhousedao/reactor-browser";
import { useEffect, useRef } from "react";
import type { FileNode } from "./drive-listing.js";
import { getFullReactorClient, useReactorClient } from "./reactor.js";
import { keepsLocalCopy } from "./window-reactor.js";

const PAUSES_MS = [1000, 4000];

type Read = (id: string) => Promise<{ state: unknown }>;

/**
 * Reads each changed document again after a pause, and refreshes the shown one
 * when it differs. When two changes to a document are close together, a
 * Switchboard can announce the first with the revisions of both and the state
 * of one. Connect's router then takes the second announcement for a repeat and
 * drops it, which would leave the last change off the screen.
 */
export function watchLateChanges(options: {
  subscribe: (
    onChange: (event: {
      type: string;
      documents: { header: { id: string } }[];
    }) => void,
  ) => () => void;
  isShown: (id: string) => boolean;
  shown: Read;
  stored: Read;
  refresh: (id: string) => Promise<unknown>;
  pauses?: readonly number[];
}): () => void {
  const { isShown, shown, stored, refresh, pauses = PAUSES_MS } = options;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  async function compare(id: string) {
    const [here, there] = await Promise.all([shown(id), stored(id)]);
    if (JSON.stringify(here.state) !== JSON.stringify(there.state))
      await refresh(id);
  }
  function wait(id: string, attempt: number) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (attempt >= pauses.length) return;
    timers.set(
      id,
      setTimeout(() => {
        wait(id, attempt + 1);
        // A failed read keeps what is shown; the next change tries again.
        compare(id).catch(() => undefined);
      }, pauses[attempt]),
    );
  }

  const unsubscribe = options.subscribe((event) => {
    if (event.type !== "updated") return;
    for (const { header } of event.documents)
      if (isShown(header.id)) wait(header.id, 0);
  });
  return () => {
    unsubscribe();
    for (const timer of timers.values()) clearTimeout(timer);
  };
}

/** Only a window without a reactor of its own reads through a Switchboard. */
export function useLateChanges(files: readonly FileNode[] | undefined): void {
  const browserClient = useReactorClient();
  const cache = useDocumentCache();
  // A new issue changes the list just before its number arrives, so a new
  // list must not drop the reads that wait.
  const ids = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    ids.current = new Set(files?.map((file) => file.id));
  }, [files]);
  useEffect(() => {
    const client = browserClient && getFullReactorClient();
    if (!client || !cache || keepsLocalCopy()) return;
    return watchLateChanges({
      subscribe: (onChange) => client.subscribe({}, onChange),
      isShown: (id) => ids.current.has(id),
      shown: (id) => cache.get(id),
      stored: (id) => client.get(id),
      refresh: (id) => cache.get(id, true),
    });
  }, [browserClient, cache]);
}
