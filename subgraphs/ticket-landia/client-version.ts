/**
 * The server half of the version gate (15 "Upgrades and version skew"): a
 * client below `minimumClientVersion` can't write through our API.
 */
import type { SchemaBuilder } from "@powerhousedao/reactor-api";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  compareVersions,
} from "../../packages/agent-client/src/version.js";
import { fail } from "./errors.js";

/** `TICKET_LANDIA_MIN_CLIENT_VERSION`, else this build's own version. */
export const minimumClientVersion = (): string =>
  process.env.TICKET_LANDIA_MIN_CLIENT_VERSION || CLIENT_VERSION;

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
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first : undefined;
}

/**
 * Whether a request is refused: below the minimum, or, with `requireHeader`,
 * unlabelled. The MCP route passes `requireHeader: false` because a
 * third-party MCP client has no version to send.
 */
export function clientTooOld(
  headers: Headers | undefined,
  requireHeader = true,
): boolean {
  const declared = declaredClientVersion(headers);
  if (declared === undefined) return requireHeader;
  return compareVersions(declared, minimumClientVersion()) < 0;
}

/** The sentence and extensions every refusal carries. */
export const CLIENT_TOO_OLD_MESSAGE = "Update the app to make changes.";

/** What a refused route says, besides its own message field (HTTP 426). */
export const tooOldDetails = () => ({
  code: "CLIENT_TOO_OLD",
  minimumClientVersion: minimumClientVersion(),
});

/** Throws `CLIENT_TOO_OLD` in the index subgraph's error shape. */
export function requireCurrentClient(headers: Headers | undefined): void {
  if (clientTooOld(headers))
    fail("CLIENT_TOO_OLD", CLIENT_TOO_OLD_MESSAGE, {
      minimumClientVersion: minimumClientVersion(),
    });
}

/**
 * `schema` with one gate over every `mutation` entry built through it, so
 * a mutation added later is gated without its author doing anything.
 */
export function withClientGate<S>(schema: SchemaBuilder<S>): SchemaBuilder<S> {
  type Call = { request?: { headers?: Headers } };
  const build = schema.mutation as unknown as (
    name: string,
    spec: { resolve: (call: Call) => unknown },
  ) => unknown;
  const mutation = (name: string, spec: { resolve: (call: Call) => unknown }) =>
    build.call(schema, name, {
      ...spec,
      resolve: (call: Call) => {
        requireCurrentClient(call.request?.headers);
        return spec.resolve(call);
      },
    });
  return { ...schema, mutation } as unknown as SchemaBuilder<S>;
}
