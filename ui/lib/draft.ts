import { useEffect, useRef, useState } from "react";

export function draftSlot(key: string, storage: Storage) {
  let previous = storage.getItem(key);
  return {
    read<T>(fallback: T, decode?: (raw: string) => T) {
      if (previous === null) return fallback;
      return decode ? decode(previous) : (JSON.parse(previous) as T);
    },
    change(next: string | null) {
      const current = storage.getItem(key);
      // Never clear text that another open editor has just replaced.
      if (current !== previous && current !== next) return false;
      if (next === null) storage.removeItem(key);
      else storage.setItem(key, next);
      previous = next;
      return true;
    },
  };
}

// Callers key each form by account, drive and document. An old async save
// may clear its own text only while that exact version is still current.
export function useStoredDraft<T>(
  key: string,
  empty: T,
  codec?: {
    read: (raw: string) => T;
    write: (value: T) => string;
  },
) {
  const [{ slot, initial }] = useState(() => {
    try {
      const slot = draftSlot(key, localStorage);
      return { slot, initial: slot.read(empty, codec?.read) };
    } catch {
      // Preserve an unreadable draft even if the user starts typing.
      return { slot: undefined, initial: empty };
    }
  });
  const [value, setValue] = useState<T>(() => initial);
  const [unsaved, setUnsaved] = useState(false);
  const latest = useRef(value);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  const update = (next: T) => {
    if (next === empty && latest.current !== value) return;
    latest.current = next;
    setValue(next);
    try {
      const encode = codec?.write ?? JSON.stringify;
      const stored = slot?.change(next === empty ? null : encode(next));
      setUnsaved(!stored && next !== empty);
    } catch {
      setUnsaved(next !== empty);
    }
  };
  return [value, update, unsaved] as const;
}
