// The one door to Connect's reactor writes (15 "Upgrades and version skew").
// Screens take `useDispatch`, `useReactorClient`, `getFullReactorClient` and
// `addDocument` from here, never from the reactor package, so a Connect below
// the server's `minimumClientVersion` sends nothing: the call is refused with
// `ClientTooOldError` and the "Update required" banner stays up.
// `tests/ui/update-required.test.tsx` fails when a screen imports them directly.
import {
  addDocument as addDocumentCore,
  getFullReactorClient as getFullReactorClientCore,
  useDispatch as useDispatchCore,
  useReactorClient as useReactorClientCore,
} from "@powerhousedao/reactor-browser";
import { useCallback } from "react";
import { ClientTooOldError, updateRequiredFor } from "./client-gate.js";

/** Throws `ClientTooOldError` while the server's minimum is above this build. */
export function assertWritable(): void {
  const minimum = updateRequiredFor();
  if (minimum !== undefined) throw new ClientTooOldError(minimum);
}

const gates = new WeakMap<object, object>();

/** Wraps every function reachable from `target` so it checks the gate first. */
function gated<T extends object>(target: T): T {
  const known = gates.get(target);
  if (known) return known as T;
  const proxy = new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key, object);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          assertWritable();
          return (value as (...a: unknown[]) => unknown).apply(object, args);
        };
      }
      return typeof value === "object" && value !== null ? gated(value) : value;
    },
  });
  gates.set(target, proxy);
  return proxy;
}

type Client = NonNullable<ReturnType<typeof useReactorClientCore>>;
type FullClient = NonNullable<ReturnType<typeof getFullReactorClientCore>>;

const clients = new WeakMap<object, object>();

/** `client` with every `write` call gated; reads pass through untouched. */
function gateWrites<T extends object>(client: T): T {
  const known = clients.get(client);
  if (known) return known as T;
  const proxy = new Proxy(client, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key, object);
      if (key === "write" && typeof value === "object" && value !== null) {
        return gated(value);
      }
      return typeof value === "function"
        ? (value as (...a: unknown[]) => unknown).bind(object)
        : value;
    },
  });
  clients.set(client, proxy);
  return proxy;
}

export function useReactorClient(): Client | undefined {
  const client = useReactorClientCore();
  return client && gateWrites(client);
}

export function getFullReactorClient(): FullClient | undefined {
  const client = getFullReactorClientCore();
  return client && gateWrites(client);
}

/** Like `addDocument`, rejecting with `ClientTooOldError` below the minimum. */
export const addDocument: typeof addDocumentCore = async (...args) => {
  assertWritable();
  return addDocumentCore(...args);
};

/** Like the reactor's `useDispatch`, but a refused dispatch reports through `onErrors`. */
export const useDispatch: typeof useDispatchCore = <TDocument, TAction>(
  document: TDocument | undefined,
) => {
  const [live, dispatch] = useDispatchCore<TDocument, TAction>(document);
  const guarded = useCallback<typeof dispatch>(
    (actions, onErrors, onSuccess) => {
      const minimum = updateRequiredFor();
      if (minimum !== undefined) {
        onErrors?.([new ClientTooOldError(minimum)]);
        return;
      }
      dispatch(actions, onErrors, onSuccess);
    },
    [dispatch],
  );
  return [live, guarded] as const;
};
