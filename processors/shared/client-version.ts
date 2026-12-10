/**
 * The server half of the client version gate (15 "Upgrades and version
 * skew"): a client below `minimumClientVersion` can't write through our API.
 */
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  MIN_CLIENT_VERSION,
  compareVersions,
} from "../../packages/agent-client/src/version.js";

/** `ISSUEYARD_MIN_CLIENT_VERSION`, else `MIN_CLIENT_VERSION`. */
export const minimumClientVersion = (): string =>
  process.env.ISSUEYARD_MIN_CLIENT_VERSION || MIN_CLIENT_VERSION;

const MINIMUM_VARIABLE = "ISSUEYARD_MIN_CLIENT_VERSION";

/**
 * Throws, naming the variable and the expected form, when the configured
 * minimum isn't a version. The server calls it at startup: a typo must stop
 * the start, not lock every client out without a word.
 */
export function assertMinimumClientVersion(): void {
  try {
    compareVersions(minimumClientVersion(), CLIENT_VERSION);
  } catch {
    throw new Error(
      `${MINIMUM_VARIABLE}="${minimumClientVersion()}" is not a version. Use x.y.z or x.y.z-pre, for example 2.0.0.`,
    );
  }
}

let reportedMalformedMinimum = false;

type Headers = Pick<globalThis.Headers, "get"> | Record<string, unknown>;

/** The version a request declared, from a `Headers` or a Node header map. */
export function declaredClientVersion(
  headers: Headers | undefined,
): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as globalThis.Headers).get === "function")
    return (
      (headers as globalThis.Headers).get(CLIENT_VERSION_HEADER) ?? undefined
    );
  const value = (headers as Record<string, unknown>)[
    CLIENT_VERSION_HEADER.toLowerCase()
  ];
  const first: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  return typeof first === "string" ? first : undefined;
}

/**
 * Whether a request is refused: below the minimum, malformed, or, with
 * `requireHeader`, unlabelled. The MCP route passes `requireHeader: false` because a
 * third-party MCP client has no version to send.
 */
export function clientTooOld(
  headers: Headers | undefined,
  requireHeader = true,
): boolean {
  const declared = declaredClientVersion(headers);
  if (declared === undefined) return requireHeader;
  try {
    return compareVersions(declared, minimumClientVersion()) < 0;
  } catch {
    // A malformed header, or a malformed minimum, refuses the request: a
    // typo in the environment must not switch the gate off.
    if (!reportedMalformedMinimum) {
      try {
        assertMinimumClientVersion();
      } catch (error) {
        reportedMalformedMinimum = true;
        console.error((error as Error).message);
      }
    }
    return true;
  }
}

/** The sentence and extensions every refusal carries. */
export const CLIENT_TOO_OLD_MESSAGE = "Update the app to make changes.";

/** What a refused route says, besides its own message field (HTTP 426). */
export const tooOldDetails = () => ({
  code: "CLIENT_TOO_OLD",
  minimumClientVersion: minimumClientVersion(),
});
