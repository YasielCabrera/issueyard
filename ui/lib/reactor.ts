// The one door to Connect's reactor writes (15 "Upgrades and version skew").
// Screens take every dispatch, client and document-creation entry point from
// here, never from the reactor package, so a Connect below
// the server's `minimumClientVersion` sends nothing: the call is refused with
// `ClientTooOldError` and the "Update required" banner stays up.
// `tests/ui/update-required.test.tsx` lists them and fails when a screen
// imports one directly.
import {
  addDocument as addDocumentCore,
  getFullReactorClient as getFullReactorClientCore,
  useDispatch as useDispatchCore,
  useDocumentById as useDocumentByIdCore,
  useDocumentOfType as useDocumentOfTypeCore,
  useDriveById as useDriveByIdCore,
  useReactorClient as useReactorClientCore,
  useReactorHalves as useReactorHalvesCore,
  useSelectedDocument as useSelectedDocumentCore,
  useSelectedDocumentOfType as useSelectedDocumentOfTypeCore,
  useSelectedDocumentSafe as useSelectedDocumentSafeCore,
  useSelectedDrive as useSelectedDriveCore,
  useSelectedDriveSafe as useSelectedDriveSafeCore,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import { ClientTooOldError, updateRequiredFor } from "./client-gate.js";

/** Throws `ClientTooOldError` while the server's minimum is above this build. */
export function assertWritable(): void {
  const minimum = updateRequiredFor();
  if (minimum !== undefined) throw new ClientTooOldError(minimum);
}

/**
 * What the reactor clients let you call without writing. Everything else,
 * including a method added in a later release, is refused while the server's
 * minimum is above this build: the gate is deny-by-default.
 */
const READS: ReadonlySet<string | symbol> = new Set([
  "get",
  "getMany",
  "find",
  "subscribe",
  "getOperations",
  "getJobStatus",
  "waitForJob",
  "resolveIdOrSlug",
  "getOutgoingRelationships",
  "getIncomingRelationships",
  "getOutgoingRelationshipEdges",
  "getIncomingRelationshipEdges",
  "isServed",
  "isDocumentIdTaken",
  "describe",
  "evaluateActions",
  "getDocumentModelModules",
  "getDocumentModelModule",
  "getDocumentModelModuleForDocument",
  "getCreateSignaturePolicy",
  "getCreateProtocolVersions",
  "newDocument",
  "undoRedoTargets",
  "undoRedoAvailability",
  "getNode",
  "listNodes",
]);

type Client = NonNullable<ReturnType<typeof useReactorClientCore>>;
type FullClient = NonNullable<ReturnType<typeof getFullReactorClientCore>>;

const clients = new WeakMap<object, object>();

/** `client` with every method but the reads in `READS` gated, at any depth. */
function gateWrites<T extends object>(client: T): T {
  const known = clients.get(client);
  if (known) return known as T;
  const proxy = new Proxy(client, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key, object);
      if (typeof value === "function") {
        const method = value as (...a: unknown[]) => unknown;
        if (READS.has(key)) return method.bind(object);
        return (...args: unknown[]) => {
          assertWritable();
          return method.apply(object, args);
        };
      }
      return typeof value === "object" && value !== null
        ? gateWrites(value)
        : value;
    },
  });
  clients.set(client, proxy);
  return proxy;
}

type Dispatch = (
  actions: never,
  onErrors?: (errors: Error[]) => void,
  onSuccess?: never,
) => void;

/** A dispatch that reports a refusal through `onErrors` and sends nothing. */
function guardDispatch<D extends Dispatch>(dispatch: D): D {
  return ((actions, onErrors, onSuccess) => {
    const minimum = updateRequiredFor();
    if (minimum !== undefined) {
      onErrors?.([new ClientTooOldError(minimum)]);
      return;
    }
    dispatch(actions, onErrors, onSuccess);
  }) as D;
}

/** `hook` with the dispatch it returns second guarded the same way. */
function guardedHook<A extends unknown[], R extends readonly unknown[]>(
  hook: (...args: A) => R,
): (...args: A) => R {
  return (...args) => {
    const result = hook(...args);
    const [first, dispatch] = result;
    return useMemo(
      () =>
        typeof dispatch === "function"
          ? ([first, guardDispatch(dispatch as Dispatch)] as unknown as R)
          : result,
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- `result` follows `first` and `dispatch`.
      [first, dispatch],
    );
  };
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
) => guardedHook(useDispatchCore<TDocument, TAction>)(document);

export const useDocumentById = guardedHook(useDocumentByIdCore);
export const useDocumentOfType = guardedHook(useDocumentOfTypeCore);
export const useDriveById = guardedHook(useDriveByIdCore);
export const useSelectedDocument = guardedHook(useSelectedDocumentCore);
export const useSelectedDocumentSafe = guardedHook(useSelectedDocumentSafeCore);
export const useSelectedDocumentOfType = guardedHook(
  useSelectedDocumentOfTypeCore,
);
export const useSelectedDrive = guardedHook(useSelectedDriveCore);
export const useSelectedDriveSafe = guardedHook(useSelectedDriveSafeCore);

/** The reactor's client halves, with `write` gated. */
export const useReactorHalves: typeof useReactorHalvesCore = () => {
  const halves = useReactorHalvesCore();
  return halves && gateWrites(halves);
};
