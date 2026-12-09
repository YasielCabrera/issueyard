/** Pure plan helpers the page, the ticket section and the tests share (07). */
import type { Operation } from "../ticket/activity.js";

/** `IY-42/P1`, or the provisional `IY-42/P·a1b2` until the number arrives. */
export function planRef(
  ticketKey: string,
  number: number | null | undefined,
  planId: string,
) {
  return `${ticketKey}/${planSegment(number, planId, "P")}`;
}

/** The route segment of a plan: `1`, or `·a1b2` while it has no number. */
export function planPathSegment(
  number: number | null | undefined,
  planId: string,
) {
  return planSegment(number, planId, "");
}

function planSegment(
  number: number | null | undefined,
  planId: string,
  prefix: string,
) {
  return number != null
    ? `${prefix}${number}`
    : `${prefix}·${planId.slice(0, 4)}`;
}

type Edit = { find: string; replace: string };

/** The reducer's find/replace (07 "Find/replace edits"); null when an edit doesn't match once. */
export function applyPlanEdits(
  body: string,
  edits: readonly Edit[],
): string | null {
  let text = body;
  for (const edit of edits) {
    let count = 0;
    let at = -1;
    for (let index = text.indexOf(edit.find); index >= 0;) {
      count += 1;
      at = index;
      index = text.indexOf(edit.find, index + 1);
    }
    if (count !== 1) return null;
    text = text.slice(0, at) + edit.replace + text.slice(at + edit.find.length);
  }
  return text;
}

type Content = { title: string; body: string };

/**
 * The title and body at each content revision, replayed from the plan's own
 * operations: what a lost `edits` operation was based on (07 "Nothing is
 * lost").
 */
export function contentAt(
  operations: readonly Operation[],
  revision: number,
): Content | undefined {
  let current: Content | undefined;
  let at = 0;
  for (const operation of operations) {
    if (operation.error) continue;
    const input = (operation.action.input ?? {}) as Record<string, unknown>;
    const type = operation.action.type;
    if (type !== "INIT_PLAN" && type !== "UPDATE_PLAN") continue;
    const base = current ?? { title: "", body: "" };
    const next: Content = {
      title: typeof input.title === "string" ? input.title.trim() : base.title,
      body:
        typeof input.body === "string"
          ? input.body
          : Array.isArray(input.edits)
            ? (applyPlanEdits(base.body, input.edits as Edit[]) ?? base.body)
            : base.body,
    };
    if (
      type === "INIT_PLAN" ||
      next.title !== base.title ||
      next.body !== base.body
    ) {
      at += 1;
      current = next;
      if (at === revision) return current;
    }
  }
  return undefined;
}

/** The title and body an `UPDATE_PLAN` input would have produced. */
export function failedContent(
  input: Record<string, unknown>,
  current: Content,
  operations: readonly Operation[],
): Content {
  const title =
    typeof input.title === "string" ? input.title.trim() : current.title;
  if (typeof input.body === "string") return { title, body: input.body };
  if (!Array.isArray(input.edits)) return { title, body: current.body };
  const base = contentAt(operations, Number(input.expectedRevision));
  return {
    title,
    body:
      (base && applyPlanEdits(base.body, input.edits as Edit[])) ??
      current.body,
  };
}

export type DiffLine = { kind: "same" | "removed" | "added"; text: string };

/** A line diff from `before` to `after` (longest common subsequence). */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const lengths = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      lengths[i][j] =
        a[i] === b[j]
          ? lengths[i + 1][j + 1] + 1
          : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (
      j < b.length &&
      (i >= a.length || lengths[i][j + 1] >= lengths[i + 1][j])
    ) {
      lines.push({ kind: "added", text: b[j] });
      j += 1;
    } else {
      lines.push({ kind: "removed", text: a[i] });
      i += 1;
    }
  }
  return lines;
}
