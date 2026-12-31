/**
 * `iy_issue_create_many` (10 "Many issues in one call"): each item goes
 * through the single create, one batch per issue, in order. An item that
 * fails doesn't stop the others.
 */
import type { ManyEntry } from "../../packages/agent-client/src/many.js";
import { inputError } from "../../packages/agent-client/src/schema.js";
import { invalid } from "./errors.js";
import type { ColumnTops } from "./issue-tools.js";
import { str, type Args, type Ctx, type Perform } from "./tools.js";
import type { SignItem } from "./writes.js";

type Create = (ctx: Ctx, args: Args, tops: ColumnTops) => Promise<Perform>;

export async function issueCreateMany(
  ctx: Ctx,
  args: Args,
  create: Create,
): Promise<Perform> {
  const items = Array.isArray(args.items) ? (args.items as Args[]) : [];
  // The route makes each item's revisionId; the bridge's one is the call's.
  // One session for all items reads the projects it may work in once.
  const itemCtx: Ctx = {
    deps: ctx.deps,
    session: { ...ctx.session, revisionId: undefined },
  };
  const tops: ColumnTops = new Map();
  const refs = new Set<string>();
  const results: ManyEntry<SignItem>[] = [];
  for (const [index, item] of items.entries()) {
    const shape = inputError("iy_issue_create", item);
    if (shape) {
      results.push({
        index,
        error: invalid(shape.details.field, shape.message),
      });
      continue;
    }
    const ref = str(item.externalRef);
    if (ref && refs.has(ref)) {
      results.push({
        index,
        error: invalid(
          "externalRef",
          "An earlier item of this call has the same externalRef. Give each issue its own.",
        ),
      });
      continue;
    }
    if (ref) refs.add(ref);
    let outcome: Perform;
    try {
      outcome = await create(itemCtx, item, tops);
    } catch (error) {
      console.error("issueyard iy_issue_create_many item failed", error);
      outcome = {
        kind: "error",
        error: {
          code: "unavailable",
          message: "The server couldn't finish this item. Try again shortly.",
          details: { retryAfter: 5, reason: "server_error" },
        },
      };
    }
    if (outcome.kind === "sign")
      results.push({
        index,
        prepare: {
          prepareId: outcome.prepareId,
          expiresAt: outcome.expiresAt,
          items: outcome.items,
        },
      });
    else if (outcome.kind === "ok")
      results.push({ index, result: outcome.value });
    else if (outcome.kind === "error")
      results.push({ index, error: outcome.error });
  }
  return { kind: "many", results };
}
