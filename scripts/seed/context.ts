/**
 * What the dataset steps after the tracker's issues (cycles, initiatives,
 * burn-up fixtures) receive: the index subgraph caller, the reactor of an
 * in-process run, and the numbered issues.
 */
import type { IReactorClient } from "@powerhousedao/reactor";
import { addRelationshipAction } from "@powerhousedao/reactor";
import { creationActions, type Action } from "document-model";
import type { SeedTimeline } from "../../tests/harness/seed/index.js";
import type { Rng } from "./rng.js";

export type Call = <T>(
  query: string,
  variables: Record<string, unknown>,
) => Promise<{ data: T | null; errors: { message: string }[] }>;

export type SeedContext = {
  /** The Switchboard's reactor client; undefined in a desktop run. */
  client: IReactorClient | undefined;
  workspaceId: string;
  driveId: string;
  projects: string[];
  issueIds: { id: string; projectId: string }[];
  rng: Rng;
  /** Stamps ids and times in an in-process run; undefined in a desktop run. */
  timeline: SeedTimeline | undefined;
  /** The reactor subgraph at `/graphql/r`, as the owner. */
  reactor<T>(query: string, variables: Record<string, unknown>): Promise<T>;
  /** A document's global state through the reactor subgraph. */
  read<S>(id: string): Promise<S>;
};

/** Runs `actions` on a document through the reactor subgraph. */
export const execute = (
  ctx: Pick<SeedContext, "reactor">,
  id: string,
  actions: Pick<Action, "id" | "type" | "timestampUtcMs" | "input" | "scope">[],
) =>
  ctx.reactor(
    `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
    {
      id,
      actions: actions.map((action) => ({
        id: action.id,
        type: action.type,
        timestampUtcMs: action.timestampUtcMs,
        input: action.input,
        scope: action.scope,
      })),
    },
  );

/**
 * A seeded run in this process (tests/harness/seed/): issues are created
 * through the Switchboard's own client from actions the timeline stamps,
 * as the reactor subgraph would create them with ids of its own.
 */
export type InProcess = { client: IReactorClient; timeline: SeedTimeline };

/** A document born with its policy and `init`, stamped by the seed's timeline. */
export async function createStamped(
  inProcess: InProcess,
  driveId: string,
  documentType: string,
  policy: unknown,
  init: (at: string, revisionId: string) => Action,
): Promise<string> {
  const { client, timeline } = inProcess;
  const draft = await client.read.newDocument(documentType, { name: "" });
  (draft.state as { auth?: unknown }).auth = policy;
  timeline.header(draft);
  const id = draft.header.id;
  const stamp = (action: Action) => timeline.action(action);
  const batch = await client.write.executeBatch({
    jobs: [
      {
        key: "create",
        documentId: id,
        scope: "document",
        branch: "main",
        actions: creationActions(
          draft,
          draft.header.protocolVersions ?? {},
        ).map(stamp),
        dependsOn: [],
      },
      {
        key: "parent",
        documentId: driveId,
        scope: "document",
        branch: "main",
        actions: [stamp(addRelationshipAction(driveId, id, "child"))],
        dependsOn: ["create"],
      },
      {
        key: "init",
        documentId: id,
        scope: "global",
        branch: "main",
        actions: [stamp(init(timeline.tick().toISOString(), timeline.id()))],
        dependsOn: ["create"],
      },
    ],
  });
  await batch.readable;
  return id;
}
