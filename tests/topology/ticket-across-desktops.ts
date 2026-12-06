// What the topology test does once the world stands: a workspace on the
// hosted Switchboard, two Connect peers (one per desktop), and a ticket that
// goes from the first to the second. Imported by the test only after it
// decided to run, because these imports take a while.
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
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.ts";
import { eventually, type World } from "./world.ts";

const MODELS = [
  reactorDriveDocumentModelModule,
  ReactorGroupV1,
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
];

export async function ticketAcrossDesktops(world: World) {
  const peers: ClientPeer[] = [];
  try {
    const { a, b } = world.desktops;
    const alice = a.owner;

    for (const desktop of [a, b]) {
      const info = await fetch(`${desktop.url}/graphql/ticket-landia`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await alice.bearerToken()}`,
        },
        body: JSON.stringify({ query: "{ serverInfo { appKey } }" }),
      });
      expect(info.status).toBe(200);
    }

    const hostedInfo = await world.hosted<{ serverInfo: { appKey: string } }>(
      alice,
      "{ serverInfo { appKey } }",
    );
    expect(hostedInfo.data?.serverInfo.appKey).toBe(world.hostedBotKey);
    expect(
      (await world.hosted(alice, "mutation { createAccount { address } }"))
        .errors,
    ).toEqual([]);
    const created = await world.hosted<{
      createWorkspace: { workspaceId: string; driveId: string };
    }>(
      alice,
      `mutation { createWorkspace(input: { name: "Topology", slug: "topology" }) { workspaceId driveId } }`,
    );
    const { workspaceId, driveId } = created.data!.createWorkspace;
    const project = await world.hosted<{
      createProject: { projectId: string };
    }>(
      alice,
      `mutation ($workspaceId: PHID!) { createProject(input: { workspaceId: $workspaceId, key: "TP", name: "TP" }) { projectId } }`,
      { workspaceId },
    );
    const projectId = project.data!.createProject.projectId;

    const connect = async (name: string) => {
      const peer = await startClientPeer({
        name,
        identity: alice,
        renown: world.renown,
        switchboard: { graphqlUrl: `${world.homeUrl}/graphql` },
        documentModels: MODELS,
      });
      peers.push(peer);
      const remote = await peer.attachDrive(driveId);
      const pull = () => peer.syncManager.triggerPull(remote);
      return { peer, pull };
    };
    const desktopA = await connect("desktop-a-connect");
    const desktopB = await connect("desktop-b-connect");

    const readGlobal = async <T>(
      { peer, pull }: typeof desktopA,
      id: string,
    ) => {
      pull();
      const document = await peer.client.read.get(id).catch(() => null);
      return (document?.state as unknown as { global?: T } | undefined)?.global;
    };

    type WorkspaceState = {
      rosters: RosterIds;
      switchboard: { address: string };
    };
    const workspace = await eventually(
      "the workspace on desktop A",
      async () => {
        const state = await readGlobal<WorkspaceState>(desktopA, workspaceId);
        return state?.rosters?.guests && state.switchboard?.address
          ? state
          : undefined;
      },
    );
    type Statuses = { statuses: { id: string; category: string }[] };
    const { statuses } = await eventually(
      "the project on desktop A",
      async () => {
        const state = await readGlobal<Statuses>(desktopA, projectId);
        return state?.statuses.length ? state : undefined;
      },
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;

    const policy = ticketPolicy(
      workspace.rosters,
      workspace.switchboard.address,
    );
    const draft = await desktopA.peer.client.read.newDocument(
      "ticket-landia/ticket",
      { initialState: { auth: policy } },
    );
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await desktopA.peer.client.write.drives.addFile(
      driveId,
      draft,
    );
    await added.readable;
    const ticketId = added.documentId;
    const title = `Made on desktop A ${generateId().slice(0, 8)}`;
    await (
      await desktopA.peer.client.write.execute(ticketId, "main", [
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

    const reachesDesktopB = await eventually(
      "the ticket on desktop B",
      async () => {
        const state = await readGlobal<{ title?: string }>(desktopB, ticketId);
        return state?.title === title ? state : undefined;
      },
    );
    expect(reachesDesktopB.title).toBe(title);

    const listed = await eventually(
      "the ticket in the hosted index",
      async () => {
        const result = await world.hosted<{
          listTickets: { rows: { id: string; title: string }[] };
        }>(
          alice,
          `query ($workspaceId: PHID!) { listTickets(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) { rows { id title } } }`,
          { workspaceId },
        );
        return result.data?.listTickets.rows.find((row) => row.title === title);
      },
    );
    expect(listed.id).toBe(ticketId);
  } finally {
    for (const peer of peers) await peer.stop();
  }
}
