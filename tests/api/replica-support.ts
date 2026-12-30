// Calls the replica tests make on a Switchboard's index subgraph.
import { postGraphql, type GraphQLBody } from "../harness/graphql.js";
import type { TestIdentity } from "../harness/renown/index.js";

/** A call to the index subgraph of `switchboard` as `caller`. */
export async function callIndex<T = Record<string, unknown>>(
  switchboard: { url: string },
  caller: TestIdentity,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphQLBody<T>> {
  const { body } = await postGraphql<T>(
    `${switchboard.url}/graphql/issueyard`,
    query,
    variables,
    { token: await caller.bearerToken() },
  );
  return body;
}

export const ATTACH = `mutation ($ownerUrl: URL!, $driveId: PHID!) {
  attachReplica(ownerUrl: $ownerUrl, driveId: $driveId)
}`;
export const DETACH = `mutation ($driveId: PHID!) { detachReplica(driveId: $driveId) }`;

export const codeOf = (body: GraphQLBody<unknown>) =>
  body.errors?.[0]?.extensions?.code;
