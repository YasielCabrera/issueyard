/**
 * What the dataset steps after the tracker's tickets (cycles, initiatives,
 * burn-up fixtures) receive: the index subgraph caller, the reactor of an
 * in-process run, and the numbered tickets.
 */
import type { IReactorClient } from "@powerhousedao/reactor";
import type { SeedTimeline } from "../../tests/harness/seed/index.js";
import type { Rng } from "./rng.js";

export type Call = <T>(
  query: string,
  variables: Record<string, unknown>,
) => Promise<{ data: T | null; errors: { message: string }[] }>;

export type SeedContext = {
  /** The index subgraph, as the owner. */
  call: Call;
  /** The Switchboard's reactor client; undefined in a desktop run. */
  client: IReactorClient | undefined;
  workspaceId: string;
  driveId: string;
  projects: string[];
  ticketIds: { id: string; projectId: string }[];
  rng: Rng;
  /** Stamps ids and times in an in-process run; undefined in a desktop run. */
  timeline: SeedTimeline | undefined;
  /** The reactor subgraph at `/graphql/r`, as the owner. */
  reactor<T>(query: string, variables: Record<string, unknown>): Promise<T>;
  /** A document's global state through the reactor subgraph. */
  read<S>(id: string): Promise<S>;
};
