import type { IndexApi } from "../../lib/index-api.js";

/**
 * The shape of a fake's method for `IndexApi[M]`: it takes the same input and
 * returns the value itself. `FakeIndexApi` records the call and wraps the
 * result in a promise, so a fake holds only the rules of its feature.
 */
export type FakeMethod<M extends Exclude<keyof IndexApi, "watchChanges">> = (
  input: Parameters<IndexApi[M]>[0],
) => Awaited<ReturnType<IndexApi[M]>>;
