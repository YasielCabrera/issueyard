// The Views screens read the index on the Switchboard, but on
// 6.3.0-dev.17 the workspace documents the index mutations create never
// reach Connect (the delivery defect ./seeded.ts describes), and Connect
// can't hold copies under the Switchboard's ids: a document's id derives
// from header params the reactor subgraph doesn't expose. So the Views
// proofs run on two halves of one workspace:
//
// - Connect holds the workspace seeded in its own reactor (./seeded.ts),
//   with tickets numbered TL-1 onwards.
// - The Switchboard's index holds the same tickets, created as `pnpm seed`
//   creates them: the index mutations make the workspace and project as
//   the owner and the reactor subgraph gives each ticket INIT_TICKET; the
//   allocator numbers them in the same order.
//
// bridgeIndex rewrites the workspace, project and status ids between the
// two in each index request and response. Rows, keys, counts and the
// screens are real; only that mapping stands in for the delivery.
import type { Page } from "@playwright/test";
import { generateId } from "document-model";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import { ticketPolicy } from "../../../document-models/ticket/policy.js";
import type { Seeded } from "./seeded.js";

type Identity = { bearerToken(): Promise<string> };

export type IndexedTicket = {
  title: string;
  /** The status's name. */
  status: string;
  priority?: "HIGH" | "URGENT" | "NONE";
};

export type IndexSeed = {
  workspaceId: string;
  projectId: string;
  /** Status ids by name. */
  statuses: Record<string, string>;
  /** Ticket ids by title. */
  tickets: Record<string, string>;
};

async function post<T>(
  url: string,
  token: string,
  query: string,
  variables: Record<string, unknown>,
) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as {
    data?: T;
    errors?: { message: string }[];
  };
  if (!body.data || body.errors?.length)
    throw new Error(`${query.slice(0, 40)}: ${JSON.stringify(body.errors)}`);
  return body.data;
}

/**
 * Creates a workspace, project TL and `tickets`, in order, on the
 * Switchboard as `owner`, adds `blocks` as a relation, and waits until the
 * index lists every ticket numbered.
 */
export async function seedIndex(
  switchboardUrl: string,
  owner: Identity,
  tickets: IndexedTicket[],
  blocks?: { blocker: string; blocked: string },
): Promise<IndexSeed> {
  const token = await owner.bearerToken();
  const index = <T>(query: string, variables: Record<string, unknown> = {}) =>
    post<T>(`${switchboardUrl}/graphql/ticket-landia`, token, query, variables);
  const reactor = <T>(query: string, variables: Record<string, unknown>) =>
    post<T>(`${switchboardUrl}/graphql/r`, token, query, variables);
  await index(`mutation { createAccount { address } }`).catch(() => undefined);
  const { createWorkspace } = await index<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    `mutation { createWorkspace(input: { name: "Acme", slug: "acme" }) { workspaceId driveId } }`,
  );
  const workspaceId = createWorkspace.workspaceId;
  const { createProject } = await index<{
    createProject: { projectId: string };
  }>(
    `mutation ($w: PHID!) { createProject(input: { workspaceId: $w, key: "TL", name: "Tracker" }) { projectId } }`,
    { w: workspaceId },
  );
  const projectId = createProject.projectId;
  const read = async <S>(id: string) =>
    (
      await reactor<{ document: { document: { state: { global: S } } } }>(
        `query ($id: String!) { document(identifier: $id) { document { state } } }`,
        { id },
      )
    ).document.document.state.global;
  const workspace = await read<{
    rosters: RosterIds;
    switchboard: { address: string };
  }>(workspaceId);
  const project = await read<{ statuses: { id: string; name: string }[] }>(
    projectId,
  );
  const statuses = Object.fromEntries(
    project.statuses.map((s) => [s.name, s.id]),
  );
  const policy = ticketPolicy(workspace.rosters, workspace.switchboard.address);
  const execute = (
    id: string,
    action: {
      id: string;
      type: string;
      timestampUtcMs: string;
      input: unknown;
      scope: string;
    },
  ) =>
    reactor(
      `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
      {
        id,
        actions: [
          {
            id: action.id,
            type: action.type,
            timestampUtcMs: action.timestampUtcMs,
            input: action.input,
            scope: action.scope,
          },
        ],
      },
    );
  const numbered = async () => {
    const { listTickets } = await index<{
      listTickets: { rows: { key: string | null; blocked: boolean }[] };
    }>(
      `query ($w: PHID!, $p: PHID) { listTickets(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }, first: 50) { rows { key blocked } } }`,
      { w: workspaceId, p: projectId },
    );
    return listTickets.rows;
  };
  const until = async (
    done: (rows: { key: string | null; blocked: boolean }[]) => boolean,
  ) => {
    for (let attempt = 0; ; attempt += 1) {
      if (done(await numbered())) return;
      if (attempt > 120) throw new Error("the index never caught up");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };
  const ids: Record<string, string> = {};
  for (const [n, ticket] of tickets.entries()) {
    // Born with the ticket template, as every client creates a ticket (04).
    const draft = Ticket.utils.createDocument();
    (draft.state as { auth?: unknown }).auth = policy;
    const { createDocument } = await reactor<{
      createDocument: { id: string };
    }>(
      `mutation ($document: JSONObject!, $parent: String) { createDocument(document: $document, parentIdOrSlug: $parent) { id } }`,
      { document: draft, parent: createWorkspace.driveId },
    );
    await execute(
      createDocument.id,
      Ticket.actions.initTicket({
        projectId,
        title: ticket.title,
        description: "",
        revisionId: generateId(),
        statusId: statuses[ticket.status],
        sortKey: `a${String(n).padStart(2, "0")}`,
        priority: ticket.priority ?? "NONE",
        source: "NATIVE",
        at: new Date().toISOString(),
      } as never),
    );
    ids[ticket.title] = createDocument.id;
    // One at a time, so the allocator numbers them in this order.
    await until(
      (rows) =>
        rows.filter((r) => r.key && !r.key.includes("·")).length === n + 1,
    );
  }
  if (blocks) {
    await execute(
      ids[blocks.blocker],
      Ticket.actions.addRelation({
        id: generateId(),
        kind: "BLOCKS",
        targetTicketId: ids[blocks.blocked],
        at: new Date().toISOString(),
      } as never),
    );
    await until((rows) => rows.some((r) => r.blocked));
  }
  return { workspaceId, projectId, statuses, tickets: ids };
}

/** Adds tickets numbered from `from` to Connect's TL project, as seeded.ts adds its own. */
export function addLocalTickets(
  page: Page,
  local: Seeded,
  tickets: IndexedTicket[],
  from: number,
) {
  return page.evaluate(
    async ({ driveId, projectId, tickets, from }) => {
      type Client = {
        read: {
          newDocument(
            type: string,
            options?: object,
          ): Promise<{ header: { id: string } }>;
        };
        write: {
          drives: {
            addFile(
              driveId: string,
              document: object,
            ): Promise<{ documentId: string; readable: Promise<unknown> }>;
          };
          execute(
            id: string,
            branch: string,
            actions: object[],
          ): Promise<{ readable: Promise<unknown> }>;
        };
      };
      const client = (window as unknown as { ph: { reactorClient: Client } }).ph
        .reactorClient;
      const at = () => new Date().toISOString();
      const action = (type: string, input: object) => ({
        id: crypto.randomUUID(),
        type,
        input: { ...input, at: at() },
        scope: "global",
        timestampUtcMs: at(),
      });
      for (const [i, ticket] of tickets.entries()) {
        const number = from + i;
        const document = await client.read.newDocument("ticket-landia/ticket", {
          name: ticket.title,
        });
        const added = await client.write.drives.addFile(driveId, document);
        await added.readable;
        await (
          await client.write.execute(added.documentId, "main", [
            action("INIT_TICKET", {
              projectId,
              title: ticket.title,
              description: "",
              revisionId: crypto.randomUUID(),
              statusId: `tl-${ticket.status.toLowerCase().replace(" ", "-")}`,
              sortKey: `a${number}`,
              priority: ticket.priority ?? "NONE",
              source: "NATIVE",
            }),
            action("ASSIGN_NUMBER", { projectId, number }),
          ])
        ).readable;
      }
    },
    { driveId: local.driveId, projectId: local.projects.TL, tickets, from },
  );
}

/**
 * Routes the page's index requests through a rewrite of the workspace,
 * project and status ids: Connect's ids out, the Switchboard's back.
 */
export async function bridgeIndex(
  page: Page,
  local: Seeded,
  remote: IndexSeed,
) {
  const pairs: [string, string][] = [
    [local.workspaceId, remote.workspaceId],
    [local.projects.TL, remote.projectId],
    ...Object.entries(remote.statuses).map(([name, id]): [string, string] => [
      `tl-${name.toLowerCase().replace(" ", "-")}`,
      id,
    ]),
  ];
  const swap = (text: string, from: 0 | 1) =>
    pairs.reduce(
      (out, pair) => out.split(pair[from]).join(pair[1 - from]),
      text,
    );
  await page.route("**/graphql/ticket-landia", async (route) => {
    const body = route.request().postData();
    const postData = body ? swap(body, 0) : undefined;
    // A pooled connection the Switchboard closed resets once; retry it,
    // and fail the request the way the network would if it resets again.
    const response = await route
      .fetch({ postData })
      .catch(() => route.fetch({ postData }))
      .catch(() => null);
    if (!response) return route.abort("connectionreset");
    await route.fulfill({ response, body: swap(await response.text(), 1) });
  });
}
