// Calls the replica tests make on a Switchboard's index subgraph.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import type { TestIdentity } from "../harness/renown/index.js";

export type GraphQLBody<T> = {
  data?: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

/** A call to the index subgraph of `switchboard` as `caller`. */
export async function callIndex<T = Record<string, unknown>>(
  switchboard: { url: string },
  caller: TestIdentity,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphQLBody<T>> {
  const response = await fetch(`${switchboard.url}/graphql/ticket-landia`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await caller.bearerToken()}`,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify({ query, variables }),
  });
  return (await response.json()) as GraphQLBody<T>;
}

export const ATTACH = `mutation ($ownerUrl: URL!, $driveId: PHID!) {
  attachReplica(ownerUrl: $ownerUrl, driveId: $driveId)
}`;
export const DETACH = `mutation ($driveId: PHID!) { detachReplica(driveId: $driveId) }`;

export const codeOf = (body: GraphQLBody<unknown>) =>
  body.errors?.[0]?.extensions?.code;
