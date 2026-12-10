/**
 * `iy_issue_create_many` (10 "Many issues in one call"): what the route
 * answers for each item, and the call's result, which the route builds when
 * no item needs a commit and the bridge builds after its commits.
 */

export const CREATE_MANY = "iy_issue_create_many";

/**
 * The `_meta` key of the route's batches to sign. The bridge also sends it,
 * set to true, on the call: the route refuses a call without it, from a
 * bridge that wouldn't sign them.
 */
export const SIGN_MANY = "issueyard/sign-many";

/** The most a request may hold; the route reads no more. */
export const MAX_REQUEST_BYTES = 1024 * 1024;

export const TOO_LARGE_MESSAGE =
  "The request is larger than 1 MiB. Split it into smaller calls.";

/** A `413`: the route's limit, or a proxy's lower one. */
export const SERVER_TOO_LARGE_MESSAGE =
  "The request is too large for the server. Split it into smaller calls.";

export type ErrorBody = {
  code: string;
  message: string;
  details: Record<string, unknown>;
};

/** An item the route settled, or the bridge after its commit. */
export type Settled =
  | { index: number; result: Record<string, unknown> }
  | { index: number; error: ErrorBody };

/** An entry of `_meta["issueyard/sign-many"].results`. */
export type ManyEntry<Item = unknown> =
  | Settled
  | {
      index: number;
      prepare: { prepareId: string; expiresAt: string; items: Item[] };
    };

type Operation = {
  operation: string;
  documentId: string;
  code?: string;
  message?: string;
};

const operations = (value: unknown): Operation[] =>
  Array.isArray(value) ? (value as Operation[]) : [];

/**
 * `{results, applied, failed}` in item order, or, when every item failed,
 * the error of the first failure with both lists in `details`.
 */
export function manyResult(
  entries: readonly Settled[],
): { value: Record<string, unknown> } | { error: ErrorBody } {
  const results: Record<string, unknown>[] = [];
  const applied: Record<string, unknown>[] = [];
  const failed: Record<string, unknown>[] = [];
  const sorted = [...entries].sort((left, right) => left.index - right.index);
  for (const entry of sorted) {
    const { index } = entry;
    if ("error" in entry) {
      results.push({ index, error: entry.error });
      const ops = operations(entry.error.details.failed);
      if (ops.length > 0)
        failed.push(...ops.map((operation) => ({ index, ...operation })));
      else
        failed.push({
          index,
          code: entry.error.code,
          message: entry.error.message,
        });
      continue;
    }
    const { issue, existing, published, publishReason } = entry.result;
    results.push({
      index,
      issue,
      existing,
      published,
      ...(publishReason ? { publishReason } : {}),
    });
    applied.push(
      ...operations(entry.result.applied).map((op) => ({ index, ...op })),
    );
    failed.push(
      ...operations(entry.result.failed).map((op) => ({ index, ...op })),
    );
  }
  const errors = sorted.flatMap((entry) =>
    "error" in entry ? [entry.error] : [],
  );
  if (errors.length > 0 && errors.length === sorted.length)
    return {
      error: {
        code: errors[0].code,
        message: errors[0].message,
        details: { failed, results },
      },
    };
  return { value: { results, applied, failed } };
}

/**
 * The items of a result `manyResult` built, so the bridge can renumber
 * them and add the items it failed itself.
 */
export function settledOf(value: Record<string, unknown>): Settled[] {
  const source = (
    Array.isArray(value.results)
      ? value
      : ((value.details as Record<string, unknown> | undefined) ?? {})
  ) as { results?: unknown; applied?: unknown; failed?: unknown };
  const byIndex = (list: unknown, index: number) =>
    operations(list)
      .filter(
        (entry) =>
          (entry as { index?: number }).index === index && entry.operation,
      )
      .map(
        ({ index: _index, ...rest }: Operation & { index?: number }) => rest,
      );
  const results = Array.isArray(source.results)
    ? (source.results as (Record<string, unknown> & { index: number })[])
    : [];
  return results.map(({ index, error, ...result }) =>
    error
      ? { index, error: error as ErrorBody }
      : {
          index,
          result: {
            ...result,
            applied: byIndex(source.applied, index),
            failed: byIndex(source.failed, index),
          },
        },
  );
}
