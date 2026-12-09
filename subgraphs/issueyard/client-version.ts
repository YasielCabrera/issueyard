import type { SchemaBuilder } from "@powerhousedao/reactor-api";
import {
  CLIENT_TOO_OLD_MESSAGE,
  clientTooOld,
  minimumClientVersion,
} from "../../processors/shared/index.js";
import { fail } from "./errors.js";

type Headers = Parameters<typeof clientTooOld>[0];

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
  const build = schema.mutation.bind(schema) as unknown as (
    name: string,
    spec: { resolve: (call: Call) => unknown },
  ) => unknown;
  const mutation = (name: string, spec: { resolve: (call: Call) => unknown }) =>
    build(name, {
      ...spec,
      resolve: (call: Call) => {
        requireCurrentClient(call.request?.headers);
        return spec.resolve(call);
      },
    });
  return { ...schema, mutation } as unknown as SchemaBuilder<S>;
}
