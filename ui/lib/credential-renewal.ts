// Renewing the Renown credential before it expires (04 "Sign-in"). Connect
// keeps the credential it fetched at sign-in and never fetches it again. A
// renewal asks Renown for the credential it now holds for this app key and,
// when that one lasts longer, signs in with it. Renown issues a new one only
// when the person signs in there with no valid credential left for this key,
// so a renewal that finds nothing newer fails, and the banner says so.
import type { Clock } from "./clock.js";

export const RENEW_LEAD_MS = 24 * 60 * 60 * 1000;
/** How often a due renewal asks Renown again. */
export const RETRY_MS = 60 * 60 * 1000;

export type RenewalStatus =
  /** Nothing due yet, or the last renewal worked. */
  | "current"
  /** Renown answered without a newer credential. */
  | "failed"
  /** The credential ran out. */
  | "expired";

export type LatestCredential =
  | { reachable: false }
  /** `expiresAt` is undefined when Renown holds no credential for the key. */
  | { reachable: true; expiresAt: string | undefined };

export type RenewalDeps = {
  clock: Clock;
  /** The expiry of the credential Connect holds now, or undefined for none. */
  expiresAt: () => string | undefined;
  /** What Renown holds now for this key. */
  fetchLatest: () => Promise<LatestCredential>;
  /** Signs in again with Renown's current credential. */
  adopt: () => Promise<void>;
  onStatus: (status: RenewalStatus) => void;
  leadMs?: number;
};

/** Schedules renewals until the returned cancel runs. */
export function scheduleRenewal(deps: RenewalDeps): () => void {
  const leadMs = deps.leadMs ?? RENEW_LEAD_MS;
  let cancelTimer: (() => void) | undefined;
  const run = { stopped: false };
  // A function, so a check after an await reads the flag afresh.
  const stopped = () => run.stopped;

  // A long delay is split into waits of at most RETRY_MS: setTimeout fires at
  // once for a delay above 2^31 ms, and the credential may change meanwhile.
  const wait = (delayMs: number) => {
    if (stopped()) return;
    cancelTimer = deps.clock.after(Math.min(delayMs, RETRY_MS), () => {
      void check();
    });
  };

  const check = async () => {
    if (stopped()) return;
    const current = deps.expiresAt();
    if (!current) return;
    const expiresMs = Date.parse(current);
    const leftMs = () => expiresMs - deps.clock.nowMs();
    if (leftMs() > leadMs) return wait(leftMs() - leadMs);
    const ranOut = leftMs() <= 0;
    if (ranOut) deps.onStatus("expired");
    // It can run out during the request below, which the next check reports.
    const waitAgain = () => wait(ranOut ? RETRY_MS : Math.max(leftMs(), 0));
    const latest = await deps.fetchLatest();
    if (stopped()) return;
    if (!latest.reachable) return waitAgain();
    const next = latest.expiresAt;
    if (next && Date.parse(next) > Date.parse(current)) {
      const adopted = await deps.adopt().then(
        () => deps.expiresAt() === next,
        () => false,
      );
      if (stopped()) return;
      if (adopted) {
        deps.onStatus("current");
        return void check();
      }
    }
    if (leftMs() > 0) deps.onStatus("failed");
    waitAgain();
  };

  void check();
  return () => {
    run.stopped = true;
    cancelTimer?.();
  };
}
