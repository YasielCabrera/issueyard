// A workspace with projects and numbered tickets for the desktop tests that
// only need data to exist, built through the product's own paths without
// its screens:
//
// - the owner finishes the first run in Connect;
// - the index subgraph creates the workspace and projects as the owner, as
//   `pnpm seed --desktop` does (scripts/seed/tracker.ts), and the reactor
//   subgraph adds labels or deletes a status;
// - onboarding finds the owner's membership, attaches the workspace drive
//   and opens it;
// - each ticket is written from Connect the way the new-ticket dialog's
//   writer does it (ui/screens/ticket/writer.tsx), born with the ticket
//   template, and the allocator on the Switchboard numbers it.
//
// The tickets are written from Connect rather than the reactor subgraph
// because on 6.3.0-dev.17 Connect's first pull of a workspace drive that
// already holds many Switchboard-made tickets applies one ticket's
// CREATE_DOCUMENT a second time and loses its state (with 27 + 7 tickets it
// is always OPS-2), whereas tickets written in Connect arrive whole.
//
// The walk-through (walkthrough.e2e.ts) is the one test that creates all of
// this through the screens instead.
import type { Page } from "@playwright/test";
import { generateId, type Action } from "document-model";
import { Project } from "../../../document-models/project/index.js";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import { ticketPolicy } from "../../../document-models/ticket/policy.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../../packages/agent-client/src/version.js";
import { t } from "../../../ui/strings/index.js";
import { type Desktop, expect, finishFirstRun } from "./fixture.js";

export type TicketSeed = {
  title: string;
  /** The status's name. */
  status: string;
  priority?: "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
};

export type ProjectSeed = {
  key: string;
  name: string;
  /** In board order within each status; numbered in this order. */
  tickets?: TicketSeed[];
  labels?: string[];
  /** Statuses to delete, each moved into another of its category. */
  without?: string[];
};

export type WorldSpec = {
  name: string;
  slug: string;
  projects: ProjectSeed[];
  /** BLOCKS relations, by ticket title. */
  blocks?: { blocker: string; blocked: string }[];
};

export type SeededProject = {
  id: string;
  /** Status ids by name. */
  statuses: Record<string, string>;
};

export type World = {
  slug: string;
  driveId: string;
  workspaceId: string;
  projects: Record<string, SeededProject>;
  /** Each ticket's id and key, by title. */
  tickets: Record<string, { id: string; key: string }>;
};

type Graphql = <T>(
  path: "ticket-landia" | "r",
  query: string,
  variables?: Record<string, unknown>,
) => Promise<T>;

function graphql(url: string, token: () => Promise<string>): Graphql {
  return async (path, query, variables = {}) => {
    const response = await fetch(`${url}/graphql/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await token()}`,
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await response.json()) as {
      data?: never;
      errors?: { message: string }[];
    };
    if (!body.data || body.errors?.length)
      throw new Error(`${query.slice(0, 60)}: ${JSON.stringify(body.errors)}`);
    return body.data;
  };
}

/**
 * Signs the owner in, seeds `spec`, and leaves `page` in the workspace
 * once Connect holds every project and every ticket with its number.
 */
export async function seedWorld(
  page: Page,
  desktop: Desktop,
  spec: WorldSpec,
): Promise<World> {
  await finishFirstRun(page, "owner");
  const owner = await desktop.renown.identity("owner");
  const call = graphql(desktop.stack.switchboardUrl, () => owner.bearerToken());
  const execute = (id: string, actions: Action[]) =>
    call(
      "r",
      `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
      {
        id,
        actions: actions.map((a) => ({
          id: a.id,
          type: a.type,
          timestampUtcMs: a.timestampUtcMs,
          input: a.input,
          scope: a.scope,
        })),
      },
    );
  const read = async <S>(id: string) =>
    (
      await call<{ document: { document: { state: { global: S } } } }>(
        "r",
        `query ($id: String!) { document(identifier: $id) { document { state } } }`,
        { id },
      )
    ).document.document.state.global;
  const at = () => new Date().toISOString();

  const { createWorkspace } = await call<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    "ticket-landia",
    `mutation ($name: String!, $slug: String!) { createWorkspace(input: { name: $name, slug: $slug }) { workspaceId driveId } }`,
    { name: spec.name, slug: spec.slug },
  );
  const { workspaceId, driveId } = createWorkspace;
  const workspace = await read<{
    rosters: RosterIds;
    switchboard: { address: string };
  }>(workspaceId);
  const policy = ticketPolicy(workspace.rosters, workspace.switchboard.address);

  const projects: Record<string, SeededProject> = {};
  const tickets: World["tickets"] = {};
  for (const seed of spec.projects) {
    const { createProject } = await call<{
      createProject: { projectId: string };
    }>(
      "ticket-landia",
      `mutation ($w: PHID!, $key: String!, $name: String!) { createProject(input: { workspaceId: $w, key: $key, name: $name }) { projectId } }`,
      { w: workspaceId, key: seed.key, name: seed.name },
    );
    const id = createProject.projectId;
    const state = await read<{
      statuses: { id: string; name: string; category: string }[];
    }>(id);
    const statuses = Object.fromEntries(
      state.statuses.map((s) => [s.name, s.id]),
    );
    const projectActions: Action[] = [
      ...(seed.labels ?? []).map((name) =>
        Project.actions.createLabel({
          id: generateId(),
          name,
          color: "#ef4444",
          at: at(),
        }),
      ),
      ...(seed.without ?? []).map((name) => {
        const status = state.statuses.find((s) => s.name === name)!;
        const into = state.statuses.find(
          (s) => s.category === status.category && s.id !== status.id,
        )!;
        delete statuses[name];
        return Project.actions.deleteStatus({
          id: status.id,
          reassignTo: into.id,
          at: at(),
        });
      }),
    ];
    if (projectActions.length) await execute(id, projectActions);
    projects[seed.key] = { id, statuses };
  }

  // Onboarding opens the workspace of an account that has one.
  await page.goto("/onboarding");
  await page.waitForURL(new RegExp(`/${spec.slug}(/|$)`), { timeout: 60_000 });
  const sidebar = page.getByRole("navigation", { name: t("sidebar.label") });
  for (const seed of spec.projects)
    await expect(sidebar.getByText(seed.name, { exact: true })).toBeVisible({
      timeout: 60_000,
    });

  for (const seed of spec.projects) {
    const { id: projectId, statuses } = projects[seed.key];
    for (const [n, ticket] of (seed.tickets ?? []).entries()) {
      const init = Ticket.actions.initTicket({
        projectId,
        title: ticket.title,
        description: "",
        revisionId: generateId(),
        statusId: statuses[ticket.status],
        sortKey: `a${String(n).padStart(3, "0")}`,
        priority: ticket.priority ?? "NONE",
        source: "NATIVE",
        at: at(),
      } as never);
      const id = await writeInConnect(page, {
        driveId,
        name: ticket.title,
        auth: policy,
        actions: [init],
      });
      // One at a time, so the allocator numbers them in this order.
      const number = await numberInConnect(page, id, ticket.title);
      tickets[ticket.title] = { id, key: `${seed.key}-${number}` };
    }
  }

  for (const { blocker, blocked } of spec.blocks ?? [])
    await executeInConnect(page, tickets[blocker].id, [
      Ticket.actions.addRelation({
        id: generateId(),
        kind: "BLOCKS",
        targetTicketId: tickets[blocked].id,
        at: at(),
      } as never),
    ]);
  return { slug: spec.slug, driveId, workspaceId, projects, tickets };
}

type ConnectClient = {
  read: {
    newDocument(type: string): Promise<{
      header: { id: string; name: string };
      state: Record<string, unknown>;
    }>;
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
  get(id: string): Promise<{ state: { global: { number: number | null } } }>;
};

/** Stores a new ticket in the drive's root and applies `actions`, as the writer does. */
function writeInConnect(
  page: Page,
  input: { driveId: string; name: string; auth: unknown; actions: Action[] },
) {
  return page.evaluate(async (input) => {
    const client = (
      window as unknown as { ph: { reactorClient: ConnectClient } }
    ).ph.reactorClient;
    const draft = await client.read.newDocument("ticket-landia/ticket");
    draft.state.auth = input.auth;
    draft.header.name = input.name;
    const added = await client.write.drives.addFile(input.driveId, draft);
    await added.readable;
    await (
      await client.write.execute(added.documentId, "main", input.actions)
    ).readable;
    return added.documentId;
  }, input);
}

function executeInConnect(page: Page, id: string, actions: Action[]) {
  return page.evaluate(
    async ({ id, actions }) => {
      const client = (
        window as unknown as { ph: { reactorClient: ConnectClient } }
      ).ph.reactorClient;
      await (
        await client.write.execute(id, "main", actions)
      ).readable;
    },
    { id, actions },
  );
}

/** The number the allocator gave the ticket, once Connect has it. */
async function numberInConnect(page: Page, id: string, title: string) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const number = await page.evaluate(async (id) => {
      const client = (
        window as unknown as { ph: { reactorClient: ConnectClient } }
      ).ph.reactorClient;
      return (await client.get(id)).state.global.number;
    }, id);
    if (number != null) return number;
    if (Date.now() > deadline)
      throw new Error(`"${title}" was never numbered in Connect`);
    await page.waitForTimeout(250);
  }
}
