/**
 * The seed's timeline: every id and time a seeded run writes, drawn from
 * the seed. A run installs one in its process; the seeded subgraph and
 * processors of tests/harness/seed/ read it there, since the Switchboard
 * loads its own instance of every module (tests/harness/switchboard/).
 */
import type { Action, PHDocument } from "document-model";
import { createHash } from "node:crypto";
import { pinHeader, SEED_EPOCH_MS } from "../../../scripts/seed/datasets.js";
import { createRng, type Rng } from "../../../scripts/seed/rng.js";
import type { IdSource } from "../../../subgraphs/ticket-landia/admin.js";

const KEY = Symbol.for("ticket-landia/seed-timeline");

/**
 * Steps between two stamps. Processors stamp their actions a millisecond or
 * so after the operation that caused them, which stays inside one step.
 */
export const STEP_MS = 1000;

/** A UUIDv7 for a time, filled from 20 hex digits. */
export function uuid7(ms: number, hex: string): string {
  const time = ms.toString(16).padStart(12, "0");
  const variant = ((parseInt(hex[3], 16) & 3) | 8).toString(16);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${hex.slice(0, 3)}-${variant}${hex.slice(4, 7)}-${hex.slice(7, 19)}`;
}

/** 20 hex digits of sha256 over `text`. */
export function digest(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 20);
}

export class SeedTimeline implements IdSource {
  readonly seed: number;
  /** The URL the seeded Switchboard writes as its own, instead of its random port. */
  readonly url: string;
  readonly stampsCreation = true;
  private readonly rng: Rng;
  private ms = SEED_EPOCH_MS;
  private documents = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.url = `http://seed-${seed}.invalid`;
    this.rng = createRng(seed);
  }

  /** The next time on the timeline. */
  tick(): Date {
    this.ms += STEP_MS;
    return new Date(this.ms);
  }

  private hex(): string {
    return Array.from({ length: 20 }, () => this.rng.int(16).toString(16)).join(
      "",
    );
  }

  id(): string {
    const hex = this.hex() + this.hex();
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  }

  header(document: PHDocument): PHDocument {
    this.documents += 1;
    return pinHeader(
      document,
      this.tick().toISOString(),
      `seed-${this.seed}-${this.documents}`,
    );
  }

  action<A extends Action>(action: A): A {
    const at = this.tick();
    return {
      ...action,
      id: uuid7(at.getTime(), this.hex()),
      timestampUtcMs: at.toISOString(),
    };
  }
}

type Holder = { [KEY]?: SeedTimeline };

/** Makes `timeline` the one this process's seeded subgraph and processors use. */
export function installTimeline(timeline: SeedTimeline | undefined): void {
  (globalThis as Holder)[KEY] = timeline;
}

export function installedTimeline(): SeedTimeline | undefined {
  return (globalThis as Holder)[KEY];
}
