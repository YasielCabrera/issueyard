// What the replica tests of the topology share: a workspace on the hosted
// Switchboard, desktops that replicate it through `attachReplica`, Connect
// peers (a reactor built as Connect builds its own) that write issues, and
// the reads that tell what each side holds.
import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import { generateId } from "document-model";
import { expect } from "vitest";
import {
  AccountV1,
  ProjectV1,
  ReactorGroupV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.ts";
import { Issue } from "../../document-models/issue/index.ts";
import { issuePolicy } from "../../document-models/issue/policy.ts";
import type { RosterIds } from "../../document-models/shared/policy.ts";
import { ATTACH, callIndex as callIndexOf } from "../api/replica-support.ts";
import { LIST_ISSUES } from "../harness/graphql.ts";
import type { TestIdentity } from "../harness/renown/index.ts";
import { storeDocument } from "../harness/store-document.ts";
import {
  readOperations,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.ts";
import { eventually, type Desktop, type World } from "./world.ts";

/** A first sync of a workspace takes about a minute on a loaded machine (spike S1). */
export const REPLICATION_MS = 240_000;

export const MODELS: object[] = [
  reactorDriveDocumentModelModule,
  ReactorGroupV1,
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
];

/** A call to the index subgraph at `url` (a desktop's or the hosted one) as `caller`. */
export const callIndex = <T = Record<string, unknown>>(
  url: string,
  caller: TestIdentity,
  query: string,
  variables?: Record<string, unknown>,
) => callIndexOf<T>({ url }, caller, query, variables);

export type Row = { id: string; key: string | null; title: string };

/** The issue rows the index at `url` lists; none while it doesn't hold the workspace. */
export async function rowsAt(
  url: string,
  caller: TestIdentity,
  workspaceId: string,
): Promise<Row[]> {
  const body = await callIndex<{ listIssues: { rows: Row[] } }>(
    url,
    caller,
    LIST_ISSUES,
    { workspaceId },
  );
  return body.data?.listIssues.rows ?? [];
}

const RESOLVE = `query ($workspaceId: PHID!, $ref: String!) {
  resolveRef(workspaceId: $workspaceId, ref: $ref) { kind issueId key }
}`;

export async function resolveAt(
  url: string,
  caller: TestIdentity,
  workspaceId: string,
  ref: string,
) {
  const body = await callIndex<{
    resolveRef: { kind: string; issueId: string | null; key: string | null };
  }>(url, caller, RESOLVE, { workspaceId, ref });
  return body.data?.resolveRef;
}

export type Hosted = {
  workspaceId: string;
  driveId: string;
  projectId: string;
};

/** A workspace and projects on the Switchboard at `url`, owned by `owner`. */
export async function workspaceAt(
  url: string,
  owner: TestIdentity,
  slug: string,
  keys: string[],
): Promise<Hosted & { projectIds: string[] }> {
  await callIndex(url, owner, "mutation { createAccount { address } }");
  const created = await callIndex<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    url,
    owner,
    `mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }`,
    { slug },
  );
  expect(created.errors).toBeUndefined();
  const { workspaceId, driveId } = created.data!.createWorkspace;
  const projectIds: string[] = [];
  for (const key of keys) {
    const project = await callIndex<{ createProject: { projectId: string } }>(
      url,
      owner,
      `mutation ($workspaceId: PHID!, $key: String!) { createProject(input: { workspaceId: $workspaceId, key: $key, name: $key }) { projectId } }`,
      { workspaceId, key },
    );
    expect(project.errors).toBeUndefined();
    projectIds.push(project.data!.createProject.projectId);
  }
  return { workspaceId, driveId, projectId: projectIds[0], projectIds };
}

/** A workspace and projects on the hosted Switchboard, owned by the desktops' account. */
export const hostedWorkspace = (
  world: World,
  slug: string,
  keys: string[] = ["RP"],
) => workspaceAt(world.homeUrl, world.desktops.a.owner, slug, keys);

/** The desktop's Switchboard replicates the drive of `ownerUrl`, through the mutation Connect calls. */
export async function attach(
  desktop: Desktop,
  ownerUrl: string,
  driveId: string,
) {
  const result = await callIndex(desktop.url, desktop.owner, ATTACH, {
    ownerUrl,
    driveId,
  });
  expect(result.errors).toBeUndefined();
}

/** A Connect of `desktop.owner`, attached to `driveId` on the Switchboard at `graphqlUrl`. */
export async function connect(
  world: World,
  name: string,
  graphqlUrl: string,
  driveId: string,
) {
  const peer = await startClientPeer({
    name,
    identity: world.desktops.a.owner,
    renown: world.renown,
    switchboard: { graphqlUrl },
    documentModels: MODELS,
  });
  const remote = await peer.attachDrive(driveId);
  const pull = () => peer.syncManager.triggerPull(remote);
  return { peer, pull };
}
export type Connected = Awaited<ReturnType<typeof connect>>;

export async function readGlobal<T>({ peer, pull }: Connected, id: string) {
  pull();
  const document = await peer.client.read.get(id).catch(() => null);
  return (document?.state as unknown as { global?: T } | undefined)?.global;
}

type WorkspaceState = { rosters: RosterIds; switchboard: { address: string } };
type Statuses = { statuses: { id: string; category: string }[] };

/** What a Connect needs from the workspace and the project to write an issue. */
export async function issueWriter(
  connected: Connected,
  hosted: Hosted,
  projectId = hosted.projectId,
) {
  const workspace = await eventually(
    "the workspace in the Connect",
    async () => {
      const state = await readGlobal<WorkspaceState>(
        connected,
        hosted.workspaceId,
      );
      if (state?.rosters?.guests && state.switchboard?.address) return state;
      throw new Error(`state: ${JSON.stringify(state)?.slice(0, 600)}`);
    },
  );
  const { statuses } = await eventually(
    "the project in the Connect",
    async () => {
      const state = await readGlobal<Statuses>(connected, projectId);
      return state?.statuses.length ? state : undefined;
    },
  );
  const todo = statuses.find((status) => status.category === "UNSTARTED")!;
  const policy = issuePolicy(workspace.rosters, workspace.switchboard.address);
  return (title: string) =>
    storeDocument(
      connected.peer.client,
      hosted.driveId,
      "issueyard/issue",
      policy,
      [
        Issue.actions.initIssue({
          projectId,
          title,
          description: "",
          revisionId: generateId(),
          statusId: todo.id,
          sortKey: `a${Date.now().toString(36)}`,
          priority: "NONE",
          source: "NATIVE",
          at: new Date().toISOString(),
        } as never),
      ],
    );
}

const timeOf = (raw: string) =>
  /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);

/** The operations on `ids` signed with `appKey` at or after `sinceMs`, as the peer holds them. */
export async function signedBy(
  peer: ClientPeer,
  ids: string[],
  appKey: string,
  sinceMs = 0,
) {
  let count = 0;
  for (const id of ids)
    for (const scope of ["global", "document", "auth"])
      count += (await readOperations(peer.client, id, scope)).filter(
        (entry) =>
          entry.signerAppKey === appKey &&
          timeOf(entry.timestampUtcMs) >= sinceMs,
      ).length;
  return count;
}

export async function appKeyOf(desktop: Desktop): Promise<string> {
  const info = await callIndex<{ serverInfo: { appKey: string } }>(
    desktop.url,
    desktop.owner,
    "{ serverInfo { appKey } }",
  );
  return info.data!.serverInfo.appKey;
}
