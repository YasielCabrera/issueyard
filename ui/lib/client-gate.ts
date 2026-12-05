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
const reported = new Set<string>();

/**
 * Records what `serverInfo` reported; a version this build meets lifts the
 * gate. A minimum that isn't a version keeps writes refused (and is logged
 * once), the way the server refuses on one.
 */
export function setMinimumClientVersion(version: string | undefined): void {
  if (version === undefined) {
    minimum = undefined;
    return;
  }
  try {
    minimum =
      compareVersions(CLIENT_VERSION, version) < 0 ? version : undefined;
  } catch (error) {
    minimum = version;
    if (!reported.has(version)) {
      reported.add(version);
      console.error(
        `The server's minimum client version "${version}" is not a version: ${(error as Error).message}`,
      );
    }
  }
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
