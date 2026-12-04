/**
 * The write and search buckets of 10 "Rate limits" and 14 criterion 18.
 * Search shares one budget per address with `searchTickets`. A `tl_search`
 * page of 10 or more costs one share, and a smaller page costs `limit/25`,
 * so 60 calls at limit 10 or 20 fill a minute and 300 calls at limit 5 do too.
 */

type Hit = { at: number; cost: number };

const buckets = new Map<string, Hit[]>();

const WINDOW_MS = 60_000;
const SHARE = 1000;
const SEARCH_BUDGET = 60 * SHARE;
const WRITE_BUDGET = 60;

export function resetRates(): void {
  buckets.clear();
}

export function searchCost(limit: number): number {
  return limit >= 10 ? SHARE : Math.round((limit / 25) * SHARE);
}

function take(
  key: string,
  cost: number,
  budget: number,
  now: number,
): { ok: true } | { ok: false; retryAfter: number } {
  const recent = (buckets.get(key) ?? []).filter(
    (hit) => now - hit.at < WINDOW_MS,
  );
  const used = recent.reduce((sum, hit) => sum + hit.cost, 0);
  if (used + cost > budget) {
    buckets.set(key, recent);
    const oldest = recent[0]?.at ?? now;
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000)),
    };
  }
  recent.push({ at: now, cost });
  buckets.set(key, recent);
  return { ok: true };
}

/** One search share, or a fraction for a small `tl_search` page. */
export function consumeSearch(
  address: string,
  shares = 1,
  now = Date.now(),
): { ok: true } | { ok: false; retryAfter: number } {
  const cost = Math.max(1, Math.round(shares * SHARE));
  return take(`search:${address.toLowerCase()}`, cost, SEARCH_BUDGET, now);
}

/** A write tool call. `tl_commit` is not a write for this bucket. */
export function consumeWrite(
  sessionKey: string,
  now = Date.now(),
): { ok: true } | { ok: false; retryAfter: number } {
  return take(`writes:${sessionKey}`, 1, WRITE_BUDGET, now);
}
