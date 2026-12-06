/**
 * The schedule of 08 "Schedule": one loop per Switchboard process, behind
 * a lock row, on the clock seam. Each bound repository has its own next
 * run: 60 s while its workspace is in use, 5 min when idle, 1 to 30 min
 * after an error, at once on **Sync now** and when the Switchboard starts.
 * A repository with a webhook delivery in the last 24 h polls every 10 min
 * (08 "Webhooks"). Only one run per repository is in flight.
 */
import { randomUUID } from "node:crypto";
import type { Clock } from "../shared/index.js";
import {
  ACTIVE_WINDOW_MS,
  ERROR_BACKOFF_MS,
  LOCK_TTL_MS,
  POLL_ACTIVE_MS,
  POLL_IDLE_MS,
  POLL_WEBHOOK_MS,
  WEBHOOK_DEBOUNCE_MS,
  WEBHOOK_HEALTHY_MS,
} from "./config.js";
import type { Engine, RunOutcome } from "./engine.js";
import { logGitHub } from "./log.js";
import type { Binding, SyncTables } from "./tables.js";

/** How often the loop looks for due repositories. */
export const TICK_MS = 5_000;
const LOCK = "github-sync-poll";

export class Scheduler {
  private readonly inFlight = new Map<string, Promise<RunOutcome>>();
  private readonly pending = new Set<Promise<unknown>>();
  private readonly again = new Map<string, { deep: boolean }>();
  private readonly active = new Map<string, number>();
  private readonly soon = new Map<string, () => void>();
  private readonly holder = randomUUID();
  private cancel: (() => void) | undefined;
  private ticking: Promise<void> | undefined;

  private readonly engine: Engine;

  private readonly tables: SyncTables;

  private readonly clock: Clock;

  /** Outbound work that runs on each tick: pushes, comments, publishing, pull requests. */
  private readonly work: (() => Promise<void>)[] = [];

  constructor(engine: Engine, tables: SyncTables, clock: Clock) {
    this.engine = engine;
    this.tables = tables;
    this.clock = clock;
  }

  /** Adds work that each tick runs after it starts the due repositories. */
  onTick(work: () => Promise<void>): void {
    this.work.push(work);
  }

  /** A Connect client synced or queried, or an MCP request arrived (08 "Schedule"). */
  noteActivity(workspaceId: string): void {
    this.active.set(workspaceId, this.clock.nowMs());
  }

  isActive(workspaceId: string): boolean {
    const at = this.active.get(workspaceId);
    return at != null && this.clock.nowMs() - at < ACTIVE_WINDOW_MS;
  }

  /** Starts the loop: a first tick at once, then every few seconds. */
  start(): () => void {
    let stopped = false;
    const loop = () => {
      if (stopped) return;
      this.ticking = this.tick()
        .catch((error: unknown) => {
          // The host closed the store on shutdown without disconnecting the
          // processors: the loop ends with it.
          if (/destroyed|acquire a connection/i.test(String(error)))
            stopped = true;
          else logGitHub("tick_failed", { error: String(error) }, "error");
        })
        .finally(() => {
          this.ticking = undefined;
          if (!stopped) this.cancel = this.clock.after(TICK_MS, loop);
        });
    };
    this.cancel = this.clock.after(0, loop);
    return () => {
      stopped = true;
      this.cancel?.();
      for (const cancel of this.soon.values()) cancel();
      this.soon.clear();
    };
  }

  /** Runs every due repository that isn't running. */
  async tick(): Promise<void> {
    if (!(await this.holdLock())) return;
    const now = this.clock.nowMs();
    for (const binding of await this.tables.bindings()) {
      if (this.inFlight.has(binding.repositoryId)) continue;
      const { nextRunAt } = await this.tables.cursor(binding.repositoryId);
      if (nextRunAt && nextRunAt.getTime() > now) continue;
      void this.start1(binding, false);
    }
    for (const work of this.work) {
      const running = work().catch((error: unknown) =>
        logGitHub("work_failed", { error: String(error) }, "error"),
      );
      this.pending.add(running);
      void running.finally(() => this.pending.delete(running));
    }
  }

  /** **Sync now**: the repository's next run at once, with the vanished check. */
  runNow(repositoryId: string, deep = true): Promise<void> {
    const started = this.startNow(repositoryId, deep);
    this.pending.add(started);
    void started.finally(() => this.pending.delete(started));
    return started;
  }

  /**
   * A webhook delivery: the repository's next run in 2 s. Deliveries that
   * arrive while it waits share that run, so one code path syncs (08
   * "Webhooks").
   */
  syncSoon(repositoryId: string): void {
    if (this.soon.has(repositoryId)) return;
    this.soon.set(
      repositoryId,
      this.clock.after(WEBHOOK_DEBOUNCE_MS, () => {
        this.soon.delete(repositoryId);
        this.runNow(repositoryId, false).catch((error: unknown) =>
          logGitHub("run_failed", { error: String(error) }, "warn"),
        );
      }),
    );
  }

  private async startNow(repositoryId: string, deep: boolean): Promise<void> {
    const binding = await this.tables.binding(repositoryId);
    if (!binding) return;
    if (this.inFlight.has(repositoryId)) {
      this.again.set(repositoryId, { deep });
      return;
    }
    await this.start1(binding, deep);
  }

  /** Resolves when no run is in flight; tests await it after moving the clock. */
  async settle(): Promise<void> {
    for (;;) {
      await this.ticking;
      const running = [...this.inFlight.values(), ...this.pending];
      if (!running.length && !this.ticking) return;
      await Promise.allSettled(running);
    }
  }

  private start1(binding: Binding, deep: boolean): Promise<RunOutcome> {
    const run = this.engine
      .run(binding, { deep })
      .then(async (outcome) => {
        await this.tables.setCursor(binding.repositoryId, {
          nextRunAt: await this.next(binding, outcome),
        });
        return outcome;
      })
      .catch((error: unknown): RunOutcome => {
        logGitHub("run_failed", { error: String(error) }, "error");
        return { kind: "error", message: "GitHub sync failed." };
      })
      .finally(() => {
        this.inFlight.delete(binding.repositoryId);
        const again = this.again.get(binding.repositoryId);
        if (again) {
          this.again.delete(binding.repositoryId);
          void this.runNow(binding.repositoryId, again.deep);
        }
      });
    this.inFlight.set(binding.repositoryId, run);
    return run;
  }

  private async next(binding: Binding, outcome: RunOutcome): Promise<Date> {
    const now = this.clock.nowMs();
    if (outcome.kind === "paused") return outcome.until;
    if (outcome.kind === "error") {
      const run = await this.tables.run(binding.repositoryId);
      const count = Math.max(1, run?.errorCount ?? 1);
      return new Date(
        now + ERROR_BACKOFF_MS[Math.min(count, ERROR_BACKOFF_MS.length) - 1],
      );
    }
    const run = await this.tables.run(binding.repositoryId);
    // An import keeps going at the next tick until its last page.
    if (run?.importState) return new Date(now);
    const delivery = await this.tables.lastDelivery(binding.repositoryId);
    if (delivery && now - delivery.getTime() < WEBHOOK_HEALTHY_MS)
      return new Date(now + POLL_WEBHOOK_MS);
    return new Date(
      now +
        (this.isActive(binding.workspaceId) ? POLL_ACTIVE_MS : POLL_IDLE_MS),
    );
  }

  /** The timer lock row of 02 "Processor instances": one loop per store. */
  private async holdLock(): Promise<boolean> {
    const now = this.clock.now();
    const db = this.tables.db;
    const row = await db
      .selectFrom("processor_locks")
      .selectAll()
      .where("name", "=", LOCK)
      .executeTakeFirst();
    const stale =
      !row || now.getTime() - new Date(row.heartbeat).getTime() > LOCK_TTL_MS;
    if (row && row.holder !== this.holder && !stale) return false;
    await db
      .insertInto("processor_locks")
      .values({ name: LOCK, holder: this.holder, heartbeat: now })
      .onConflict((conflict) =>
        conflict
          .column("name")
          .doUpdateSet({ holder: this.holder, heartbeat: now }),
      )
      .execute();
    return true;
  }
}
