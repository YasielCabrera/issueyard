// The list half of the chunk 2 walk-through needs a workspace with tickets
// in two projects. One is seeded per stack through the product's own
// mutations (`createWorkspace`, `createProject`) and ticket actions the
// Switchboard signs for the owner; each test signs in and attaches it.
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { attachDrive } from "./connect-reactor.js";
import {
  expect,
  finishFirstRun,
  signIn,
  test as desktopTest,
} from "./fixture.js";

export const SLUG = "acme";

export type SeededProject = {
  id: string;
  key: string;
  statuses: Record<string, string>;
  labels: Record<string, string>;
};
export type World = {
  switchboardUrl: string;
  token: string;
  workspaceId: string;
  driveId: string;
  tl: SeededProject;
  ops: SeededProject;
  /** Ticket ids by title. */
  tickets: Record<string, string>;
};

async function graphql<T>(
  url: string,
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T; errors?: unknown[] };
  if (!body.data || body.errors)
    throw new Error(`GraphQL failed: ${JSON.stringify(body.errors)}`);
  return body.data;
}

function client(switchboardUrl: string, token: string) {
  const r = `${switchboardUrl}/graphql/r`;
  const execute = (id: string, type: string, input: Record<string, unknown>) =>
    graphql(
      r,
      token,
      `
        mutation ($id: String!, $actions: [ActionInput!]!) {
          execute(documentIdOrSlug: $id, actions: $actions) {
            id
          }
        }
      `,
      {
        id,
        actions: [
          {
            id: crypto.randomUUID(),
            type,
            timestampUtcMs: new Date().toISOString(),
            input: { ...input, at: new Date().toISOString() },
            scope: "global",
          },
        ],
      },
    );
  return {
    index: <T>(query: string, variables: Record<string, unknown>) =>
      graphql<T>(
        `${switchboardUrl}/graphql/ticket-landia`,
        token,
        query,
        variables,
      ),
    execute,
    async create(type: string, driveId: string) {
      const data = await graphql<{ createEmptyDocument: { id: string } }>(
        r,
        token,
        `
          mutation ($type: String!, $drive: String) {
            createEmptyDocument(documentType: $type, parentIdOrSlug: $drive) {
              id
            }
          }
        `,
        { type, drive: driveId },
      );
      return data.createEmptyDocument.id;
    },
    async state<T>(id: string): Promise<T> {
      const data = await graphql<{
        document: { document: { state: { global: T } } };
      }>(
        r,
        token,
        `
          query ($id: String!) {
            document(idOrSlug: $id) {
              document {
                state
              }
            }
          }
        `,
        { id },
      );
      return data.document.document.state.global;
    },
  };
}

type ProjectState = {
  key: string;
  statuses: { id: string; name: string }[];
  labels: { id: string; name: string }[];
};

async function seedProject(
  api: ReturnType<typeof client>,
  workspaceId: string,
  key: string,
  name: string,
) {
  const { createProject } = await api.index<{
    createProject: { projectId: string };
  }>(
    `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`,
    { input: { workspaceId, key, name } },
  );
  const id = createProject.projectId;
  if (key === "TL")
    await api.execute(id, "CREATE_LABEL", {
      id: crypto.randomUUID().slice(0, 8),
      name: "Bug",
      color: "#ef4444",
    });
  const state = await api.state<ProjectState>(id);
  return {
    id,
    key,
    statuses: Object.fromEntries(state.statuses.map((s) => [s.name, s.id])),
    labels: Object.fromEntries(state.labels.map((l) => [l.name, l.id])),
  };
}

/** Ticket titles per project and status, in board order. */
export const TICKETS = {
  TL: {
    Backlog: [
      "Sketch the onboarding tour",
      "Collect feedback on filters",
      "Archive old views",
    ],
    Todo: Array.from(
      { length: 14 },
      (_, i) => `Todo item ${String(i + 1).padStart(2, "0")}`,
    ),
    "In Progress": [
      "Fix label sync",
      "Polish the board cards",
      "Speed up the palette",
    ],
    "In Review": ["Review drag and drop"],
    Done: Array.from({ length: 6 }, (_, i) => `Shipped thing ${i + 1}`),
  },
  OPS: {
    Todo: ["Rotate the bot key", "Renew certificates", "Back up the data dir"],
    "In Progress": ["Patch the Switchboard", "Upgrade Node"],
    Done: ["Set up monitoring", "Write the runbook"],
  },
} as const;

async function seed(
  switchboardUrl: string,
  token: string,
  owner: string,
): Promise<World> {
  const api = client(switchboardUrl, token);
  const { createWorkspace } = await api.index<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    `mutation ($input: CreateWorkspaceInput!) { createWorkspace(input: $input) { workspaceId driveId } }`,
    { input: { name: "Acme", slug: SLUG } },
  );
  const { workspaceId, driveId } = createWorkspace;
  const tl = await seedProject(api, workspaceId, "TL", "Ticket Landia");
  const ops = await seedProject(api, workspaceId, "OPS", "Operations");
  const tickets: Record<string, string> = {};
  for (const project of [tl, ops]) {
    const byStatus = TICKETS[project.key as "TL" | "OPS"] as Record<
      string,
      readonly string[]
    >;
    for (const [status, titles] of Object.entries(byStatus)) {
      for (const [i, title] of titles.entries()) {
        const id = await api.create("ticket-landia/ticket", driveId);
        await api.execute(id, "INIT_TICKET", {
          projectId: project.id,
          title,
          description: "",
          revisionId: crypto.randomUUID().slice(0, 12),
          statusId: project.statuses[status],
          sortKey: `a${String(i).padStart(2, "0")}`,
          priority: i % 3 === 0 ? "HIGH" : "NONE",
          source: "NATIVE",
          assignees: i % 2 === 0 ? [{ address: owner }] : [],
          labelIds:
            project.key === "TL" && i % 4 === 0 ? [project.labels.Bug] : [],
        });
        tickets[title] = id;
      }
    }
  }
  return { switchboardUrl, token, workspaceId, driveId, tl, ops, tickets };
}

export const test = desktopTest.extend<object, { world: World }>({
  world: [
    async ({ desktop, browser }, provide) => {
      const page = await browser.newPage({ baseURL: desktop.stack.connectUrl });
      await finishFirstRun(page, "owner");
      await page.close();
      const owner = await desktop.renown.identity("owner");
      const world = await seed(
        desktop.stack.switchboardUrl,
        await owner.bearerToken(),
        desktop.address.owner,
      );
      await provide(world);
    },
    { scope: "worker", timeout: 300_000 },
  ],
});

export { expect };

/** Signs the owner in, attaches the workspace drive, and opens `path` under the workspace. */
export async function openWorkspace(page: Page, world: World, path = "") {
  await signIn(page, "owner");
  await page.waitForFunction(
    () =>
      !!(window as unknown as { ph?: { reactorClientModule?: unknown } }).ph
        ?.reactorClientModule,
  );
  await attachDrive(page, world.switchboardUrl, world.driveId);
  await page.waitForFunction(
    (id) =>
      (
        window as unknown as { ph?: { drives?: { header: { id: string } }[] } }
      ).ph?.drives?.some((drive) => drive.header.id === id),
    world.driveId,
    { timeout: 60_000 },
  );
  await page.goto(`/${SLUG}${path}`);

  await expect(
    page
      .getByRole("navigation", { name: t("sidebar.label") })
      .getByText("Ticket Landia"),
  ).toBeVisible({
    timeout: 60_000,
  });
}

export const board = (page: Page) => page.getByTestId("board");
export const column = (page: Page, name: string) =>
  board(page)
    .getByTestId("board-column")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
export const card = (page: Page, title: string) =>
  page.getByTestId("ticket-card").filter({ hasText: title });
export const row = (page: Page, title: string) =>
  page.getByTestId("ticket-row").filter({ hasText: title });

/** Drags with the pointer past the 6 px activation distance (06 "Drag and drop"). */
export async function drag(
  page: Page,
  from: ReturnType<Page["locator"]>,
  to: ReturnType<Page["locator"]>,
  where: "top" | "center" = "center",
) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, {
    steps: 4,
  });
  const y = where === "top" ? b.y + 8 : b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y, { steps: 12 });
  await page.mouse.up();
}
