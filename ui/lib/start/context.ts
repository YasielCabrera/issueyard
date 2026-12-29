import type { AccountDevice, AccountMembership } from "../account.js";
import type { IndexApi } from "../index-api.js";

/**
 * What a start-up task gets when Connect starts with a signed-in account:
 * the account's home and local clients, its registry as the home's document
 * holds it, and a way to reach the Switchboard of another URL (an owner).
 * A task that can't reach a Switchboard skips it; the next start retries.
 */
export type StartContext = {
  current?: () => boolean;
  inactiveWorkspaceIds?: readonly string[];
  /** The Switchboard Connect talks to: the local one on a desktop, else the home or the first owner. */
  api: IndexApi;
  /** The workspaces of the account registry, left ones excluded. */
  memberships: readonly AccountMembership[];
  /** The devices of the account registry, signed-out ones included. */
  devices: readonly AccountDevice[];
  /** The home the account document names. */
  homeUrl: string | null;
  /** The Switchboard of this desktop; undefined on a browser-only Connect, which is no device. */
  local: IndexApi | undefined;
  /** The origin of `local`. */
  localOrigin: string | undefined;
  /** The index client of the Switchboard at `url`, signed in as the account. */
  apiFor(url: string): IndexApi;
};

/** A task of `ui/shell/start-tasks.tsx`: it runs once per start and never throws into the shell. */
export type StartTask = (context: StartContext) => Promise<void>;
