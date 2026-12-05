// The local half of the version gate (15 "Upgrades and version skew"): once
// the server's `minimumClientVersion` is above this build's, no write leaves
// Connect, whichever path it takes.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  compareVersions,
} from "../../packages/agent-client/src/version.js";

export { CLIENT_VERSION };

/** Headers every call to the Switchboard carries. */
export const clientVersionHeaders = {
  [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
};

let minimum: string | undefined;

/** Records what `serverInfo` reported; a version this build meets lifts the gate. */
export function setMinimumClientVersion(version: string | undefined): void {
  minimum =
    version !== undefined && compareVersions(CLIENT_VERSION, version) < 0
      ? version
      : undefined;
}

/** The minimum version this build is below, or undefined while writes are allowed. */
export const updateRequiredFor = (): string | undefined => minimum;

/** What a write refused locally rejects with. */
export class ClientTooOldError extends Error {
  readonly code = "CLIENT_TOO_OLD";
  constructor(readonly minimumClientVersion: string) {
    super("Update the app to make changes.");
  }
}

/** Throws `ClientTooOldError` while the gate is closed. */
export function assertWritable(): void {
  if (minimum !== undefined) throw new ClientTooOldError(minimum);
}
