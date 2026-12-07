// What the replica tests of the topology share: a workspace on the hosted
// Switchboard, desktops that replicate it through `attachReplica`, Connect
// peers (a reactor built as Connect builds its own) that write tickets, and
// the reads that tell what each side holds.
import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import { generateId } from "document-model";
import { expect } from "vitest";
import {
  AccountV1,
  ProjectV1,
  ReactorGroupV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.ts";
import { Ticket } from "../../document-models/ticket/index.ts";
import { ticketPolicy } from "../../document-models/ticket/policy.ts";
import type { RosterIds } from "../../document-models/shared/policy.ts";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.ts";
import type { TestIdentity } from "../harness/renown/index.ts";
import {
  readOperations,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.ts";
import { eventually, type Desktop, type World } from "./world.ts";

/** A first sync of a workspace takes about a minute on a loaded machine (spike S1). */
export const REPLICATION_MS = 240_000;

const MODELS = [
  reactorDriveDocumentModelModule,
  ReactorGroupV1,
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
];

type Body<T> = {
  data?: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

/** A call to the index subgraph at `url` (a desktop's or the hosted one) as `caller`. */
export async function callIndex<T = Record<string, unknown>>(
  url: string,
  caller: TestIdentity,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<Body<T>> {
  const response = await fetch(`${url}/graphql/ticket-landia`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  return (await response.json()) as Body<T>;
}

export type Row = { id: string; key: string | null; title: string };

const LIST = `query ($workspaceId: PHID!) {
  listTickets(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title }
  }
}`;

/** The ticket rows the index at `url` lists; none while it doesn't hold the workspace. */
export async function rowsAt(
  url: string,
  caller: TestIdentity,
  workspaceId: string,
): Promise<Row[]> {
  const body = await callIndex<{ listTickets: { rows: Row[] } }>(
    url,
    caller,
    LIST,
    { workspaceId },
  );
  return body.data?.listTickets.rows ?? [];
}

const RESOLVE = `query ($workspaceId: PHID!, $ref: String!) {
  resolveRef(workspaceId: $workspaceId, ref: $ref) { kind ticketId key }
}`;

export async function resolveAt(
  url: string,
  caller: TestIdentity,
  workspaceId: string,
  ref: string,
) {
  const body = await callIndex<{
    resolveRef: { kind: string; ticketId: string | null; key: string | null };
  }>(url, caller, RESOLVE, { workspaceId, ref });
  return body.data?.resolveRef;
}

export type Hosted = {
  workspaceId: string;
  driveId: string;
  projectId: string;
};

/** A workspace and a project on the hosted Switchboard, owned by the desktops' account. */
export async function hostedWorkspace(
  world: World,
  slug: string,
  keys: string[] = ["RP"],
): Promise<Hosted & { projectIds: string[] }> {
  const alice = world.desktops.a.owner;
  await world.hosted(alice, "mutation { createAccount { address } }");
  const created = await world.hosted<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    alice,
    `mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }`,
    { slug },
  );
  expect(created.errors).toEqual([]);
  const { workspaceId, driveId } = created.data!.createWorkspace;
  const projectIds: string[] = [];
  for (const key of keys) {
    const project = await world.hosted<{
      createProject: { projectId: string };
    }>(
      alice,
      `mutation ($workspaceId: PHID!, $key: String!) { createProject(input: { workspaceId: $workspaceId, key: $key, name: $key }) { projectId } }`,
      { workspaceId, key },
    );
    expect(project.errors).toEqual([]);
    projectIds.push(project.data!.createProject.projectId);
  }
  return { workspaceId, driveId, projectId: projectIds[0], projectIds };
}

const ATTACH = `mutation ($ownerUrl: URL!, $driveId: PHID!) {
  attachReplica(ownerUrl: $ownerUrl, driveId: $driveId)
}`;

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

/** What a Connect needs from the workspace and the project to write a ticket. */
export async function ticketWriter(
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
  const policy = ticketPolicy(workspace.rosters, workspace.switchboard.address);
  return async (title: string) => {
    const { client } = connected.peer;
    const draft = await client.read.newDocument("ticket-landia/ticket", {
      initialState: { auth: policy },
    });
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await client.write.drives.addFile(hosted.driveId, draft);
    await added.readable;
    await (
      await client.write.execute(added.documentId, "main", [
        Ticket.actions.initTicket({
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
      ])
    ).readable;
    return added.documentId;
  };
}

/** The operations signed with `appKey` on the documents `ids`, as the peer holds them. */
export async function signedBy(
  peer: ClientPeer,
  ids: string[],
  appKey: string,
) {
  let count = 0;
  for (const id of ids) {
    for (const scope of ["global", "document", "auth"]) {
      const operations = await readOperations(peer.client, id, scope).catch(
        () => [],
      );
      count += operations.filter(
        (entry) => entry.signerAppKey === appKey,
      ).length;
    }
  }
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
