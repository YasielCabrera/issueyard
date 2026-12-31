/**
 * The writes and search buckets (10 "Rate limits", 14 §9). Search is one
 * budget per address, shared with `searchIssues` in Connect: 60 shares a
 * minute. A call costs one share; a `iy_search` page smaller than the
 * default of 10 costs `limit / 25`, so 60 pages of 20 fill a minute and
 * 300 pages of 5 fit in one (14 criterion 18).
 */

type Hit = { at: number; cost: number };
type Slot = { ok: true } | { ok: false; retryAfter: number };

const WINDOW_MS = 60_000;
/** Costs are counted in thousandths of a share, so small pages add up exactly. */
const MILLI = 1000;
const SEARCH_SHARES = 60;
const WRITES_PER_MINUTE = 60;

/**
 * On `globalThis`: the index subgraph's `searchIssues` and this route
 * share the search bucket, and a build may give each its own copy of this
 * module.
 */
const KEY = Symbol.for("issueyard.rate-buckets");
const holder = globalThis as { [KEY]?: Map<string, Hit[]> };
const buckets = (holder[KEY] ??= new Map<string, Hit[]>());

export function resetRates(): void {
  buckets.clear();
}

/** The shares one `iy_search` call costs for its page size. */
export function searchCost(limit: number): number {
  return limit >= 10 ? 1 : limit / 25;
}

function take(key: string, cost: number, budget: number, now: number): Slot {
  const recent = (buckets.get(key) ?? []).filter(
    (hit) => now - hit.at < WINDOW_MS,
  );
  const used = recent.reduce((sum, hit) => sum + hit.cost, 0);
  buckets.set(key, recent);
  if (used + cost > budget) {
    // The wait until enough of the oldest hits leave the window.
    let left = used;
    let freedAt = now;
    for (const hit of recent) {
      if (left + cost <= budget) break;
      left -= hit.cost;
      freedAt = hit.at;
    }
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - freedAt)) / 1000)),
    };
  }
  recent.push({ at: now, cost });
  return { ok: true };
}

/** `shares` of the address's search budget. */
export function consumeSearch(
  address: string,
  shares = 1,
  now = Date.now(),
): Slot {
  return take(
    `search:${address.toLowerCase()}`,
    Math.round(shares * MILLI),
    SEARCH_SHARES * MILLI,
    now,
  );
}

/** One `listIssueIds` call: 10 a minute per address (14 §9). */
export function consumeIssueIds(address: string): Slot {
  return take(`listIssueIds:${address}`, 1, 10, Date.now());
}

/**
 * `count` writes of a session, all or none: a write call is one, and
 * `iy_issue_create_many` one per item. `iy_commit` isn't one.
 */
export function consumeWrite(
  sessionKey: string,
  now = Date.now(),
  count = 1,
): Slot {
  return take(`writes:${sessionKey}`, count, WRITES_PER_MINUTE, now);
}
