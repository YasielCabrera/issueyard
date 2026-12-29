import { useEffect, useRef, useState } from "react";
import { newId } from "./dispatch.js";
import { useStoredDraft } from "./draft.js";

type Draft = { body: string; internal: boolean; id: string };
const draft = (body: string, internal: boolean): Draft => ({
  body,
  internal,
  id: newId(),
});

/** A browser can quit after Reactor stores a comment but before the receipt
 * reaches the composer. Keep its ID with the exact text being posted. A
 * manual retry reuses that ID, and the reducer ignores an existing ID.
 * Desktop keeps its existing plain-text draft format for older releases. */
export function useCommentDraft(
  key: string,
  comments: readonly { id: string }[],
  plainText = false,
) {
  const [value, save, temporary] = useStoredDraft<Draft | undefined>(
    key,
    undefined,
    {
      read(raw) {
        if (plainText) return draft(raw, false);
        const stored: unknown = JSON.parse(raw);
        if (typeof stored === "string") return draft(stored, false);
        if (
          !stored ||
          typeof stored !== "object" ||
          !("id" in stored) ||
          typeof stored.id !== "string" ||
          !("body" in stored) ||
          typeof stored.body !== "string" ||
          !("internal" in stored) ||
          typeof stored.internal !== "boolean"
        )
          throw new Error("Invalid comment draft");
        return { id: stored.id, body: stored.body, internal: stored.internal };
      },
      write: (next) => (plainText ? (next?.body ?? "") : JSON.stringify(next)),
    },
  );
  const [internal, setVisibility] = useState(value?.internal ?? false);
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const posted = !!value && comments.some((c) => c.id === value.id);
  useEffect(() => {
    if (posted) save(undefined);
  }, [posted, save]);

  const body = posted ? "" : (value?.body ?? "");
  return {
    body,
    internal,
    temporary,
    sending,
    setBody: (text: string) => {
      save(text ? draft(text, internal) : undefined);
    },
    setInternal: (next: boolean) => {
      setVisibility(next);
      if (body) save(draft(body, next));
    },
    async send(post: (input: Draft) => Promise<boolean>) {
      if (pending.current || !value || !body.trim()) return;
      pending.current = true;
      setSending(true);
      try {
        if (await post(value)) save(undefined);
      } finally {
        pending.current = false;
        setSending(false);
      }
    },
  };
}
