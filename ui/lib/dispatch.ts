// Dispatching to a document and learning whether it applied (docs, "Show
// rejected actions"): a promise over the dispatch callbacks.
import { ClientTooOldError, updateRequiredFor } from "./client-gate.js";
import { systemClock, type Clock } from "./clock.js";

export type Dispatch<A> = (
  actions: A | A[],
  onErrors?: (errors: Error[]) => void,
  onSuccess?: (document: unknown, outcome: { rejected: Error[] }) => void,
) => void;

/**
 * Resolves when every action applied; rejects with the first rejection.
 * Rejects with `ClientTooOldError`, without dispatching, below the server's
 * minimum client version.
 */
export function dispatchAsync<A>(dispatch: Dispatch<A>, actions: A | A[]) {
  return new Promise<void>((resolve, reject) => {
    const minimum = updateRequiredFor();
    if (minimum !== undefined) {
      reject(new ClientTooOldError(minimum));
      return;
    }
    let failed = false;
    dispatch(
      actions,
      (errors) => {
        failed = true;
        reject(errors[0] ?? new Error("rejected"));
      },
      (_document, { rejected }) => {
        if (failed) return;
        if (rejected.length > 0) reject(rejected[0]);
        else resolve();
      },
    );
  });
}

/** The `at` every operation input carries (05 "Operation inputs and errors"). */
export const at = (clock: Clock = systemClock) => clock.now().toISOString();

/** A new object id for an operation input; reducers never make ids. */
export const newId = () => crypto.randomUUID();
