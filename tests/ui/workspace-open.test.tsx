// @vitest-environment happy-dom
// Opening a workspace this Connect has not attached (12 §4.1, criterion 21).
// The switcher navigates before the attach resolves. The layout shows the
// loading skeleton while that attach is pending, the workspace once the
// drive is open, and an error with Retry when the attach fails.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { resetAccountSession } from "../../ui/lib/account.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import {
  loadWorkspaceRoute,
  resetWorkspaceAttaches,
  type WorkspaceRouteData,
} from "../../ui/lib/workspace-attach.js";
import { ShellWorkspace } from "../../ui/lib/workspace-shell.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { ALICE } from "../../ui/screens/testing/documents.js";
import { WorkspaceRouteBody } from "../../ui/shell/workspace-route.js";
import { SidebarProvider } from "../../ui/components/ui/sidebar.js";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { WorkspaceSwitcher } from "../../ui/shell/workspace-switcher.js";
import { t } from "../../ui/strings/index.js";

const harness = vi.hoisted(() => ({
  accounts: [] as unknown[],
  attach: (_origin: string, _driveId: string): Promise<void> =>
    Promise.resolve(),
}));

vi.mock(
  "../../ui/screens/onboarding/account-step.js",
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      attachRemoteDrive: (origin: string, driveId: string) =>
        harness.attach(origin, driveId),
    };
  },
);

vi.mock("@powerhousedao/reactor-browser", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const { workspace: makeWorkspace, ALICE: alice } =
    await import("../../ui/screens/testing/documents.js");
  const acme = makeWorkspace({ name: "Acme", slug: "acme" });
  acme.header.id = "ws-acme";
  const gamma = makeWorkspace({ name: "Gamma", slug: "gamma" });
  gamma.header.id = "ws-gamma";
  const docs = new Map<string, unknown>([
    [acme.header.id, acme],
    [gamma.header.id, gamma],
  ]);
  for (const name of ["owners", "admins", "members", "guests"])
    docs.set(`roster-${name}`, {
      header: {
        id: `roster-${name}`,
        documentType: "powerhouse/reactor-group",
      },
      state: { global: { members: name === "owners" ? [alice] : [] } },
    });
  const edges = (driveId: string) => ({
    results: [
      {
        targetId: driveId === "drive-3" ? gamma.header.id : acme.header.id,
        relationshipType: "drive/child",
        metadata: { documentType: "issueyard/workspace" },
      },
      ...["owners", "admins", "members", "guests"].map((name) => ({
        targetId: `roster-${name}`,
        relationshipType: "drive/child",
        metadata: { documentType: "powerhouse/reactor-group" },
      })),
    ],
  });
  const client = {
    find: () => Promise.resolve({ results: harness.accounts }),
    subscribe: () => () => undefined,
    getIncomingRelationshipEdges: (id: string) =>
      Promise.resolve({
        results: [
          {
            sourceId: id === "ws-gamma" ? "drive-3" : "drive-1",
            relationshipType: "child",
          },
        ],
      }),
    getOutgoingRelationshipEdges: (driveId: string) =>
      Promise.resolve(edges(driveId)),
    get: () => Promise.reject(new Error("unused")),
  };
  const lists = new Map<string, unknown[]>();
  const drives = [{ header: { id: "drive-1" } }];
  const user = { address: alice };
  const cache = {
    getBatch: (ids: string[]) =>
      Promise.resolve(ids.map((id) => docs.get(id)).filter(Boolean)),
    get: (id: string) => Promise.resolve(docs.get(id)),
  };
  return {
    ...original,
    useReactorClient: () => client,
    getFullReactorClient: () => client,
    useDocumentCache: () => cache,
    useDrives: () => drives,
    useUser: () => user,
    useRenownAuth: () => user,
    useDefaultDrivesUrl: () => undefined,
    useAttachments: () => undefined,
    useDocumentById: (id: string | undefined) => [
      id ? docs.get(id) : undefined,
    ],
    useDocumentsByIds: (ids: string[] | null) => {
      const key = (ids ?? []).join();
      if (!lists.has(key))
        lists.set(key, (ids ?? []).map((id) => docs.get(id)).filter(Boolean));
      return lists.get(key);
    },
    resolveDriveRoute: ({ driveSlug }: { driveSlug: string }) =>
      Promise.resolve(
        driveSlug === "acme"
          ? { kind: "drive", driveId: "drive-1" }
          : { kind: "drive-not-found" },
      ),
  };
});

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  resetAccountSession();
  resetWorkspaceAttaches();
  harness.accounts = [];
  harness.attach = () => Promise.resolve();
});

const AT = "2026-12-01T10:00:00.000Z";

function membership(
  slug: string,
  name: string,
  driveId: string,
  workspaceId: string,
) {
  return {
    id: `m-${slug}`,
    workspaceId,
    driveId,
    ownerUrl: "http://127.0.0.1:4001",
    slug,
    name,
    joinedAt: AT,
    leftAt: null,
  };
}

function routeData(value: unknown): WorkspaceRouteData | undefined {
  if (!value || typeof value !== "object") return undefined;
  if ("attaching" in value) return { attaching: true };
  if ("failed" in value && "name" in value && typeof value.name === "string")
    return { failed: true, name: value.name };
  if ("driveId" in value && typeof value.driveId === "string")
    return { driveId: value.driveId };
  return undefined;
}

function routeSlug(value: unknown) {
  if (!value || typeof value !== "object" || !("workspace" in value))
    return undefined;
  return typeof value.workspace === "string" ? value.workspace : undefined;
}

function renderApp() {
  harness.accounts = [
    {
      header: { id: "account-1" },
      state: {
        global: {
          address: ALICE,
          preferences: "{}",
          memberships: [
            membership("acme", "Acme", "drive-1", "ws-acme"),
            membership("gamma", "Gamma", "drive-3", "ws-gamma"),
          ],
        },
      },
    },
  ];
  const root = createRootRoute();
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: () => (
      <IndexApiProvider api={new FakeIndexApi()}>
        <ShellWorkspace>
          <TooltipProvider>
            <SidebarProvider>
              <WorkspaceSwitcher />
              <Outlet />
            </SidebarProvider>
          </TooltipProvider>
        </ShellWorkspace>
      </IndexApiProvider>
    ),
  });
  const space = createRoute({
    getParentRoute: () => app,
    path: "$workspace",
    loader: ({ params, abortController }) =>
      loadWorkspaceRoute({
        slug: params.workspace,
        store: { drives: [] },
        arrivals: {
          isPending: () => false,
          isDrivePending: () => false,
          subscribe: () => () => undefined,
        },
        signal: abortController.signal,
      }),
    component: function WorkspacePage() {
      const data = routeData(space.useLoaderData());
      const slug = routeSlug(space.useParams());
      return data && slug ? (
        <WorkspaceRouteBody slug={slug} data={data} />
      ) : null;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([app.addChildren([space])]),
    history: createMemoryHistory({ initialEntries: ["/acme"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

function pendingAttach() {
  let release: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  let settled = false;
  harness.attach = () =>
    new Promise<void>((resolve, fail) => {
      release = () => {
        settled = true;
        resolve();
      };
      reject = (error) => {
        settled = true;
        fail(error);
      };
    });
  return {
    release: () => release(),
    reject: (error: Error) => reject(error),
    settled: () => settled,
  };
}

const home = () => t("project.first.title");

async function openGamma() {
  await userEvent.click(
    await screen.findByRole("button", { name: t("switcher.open") }),
  );
  const dialog = await screen.findByRole("dialog");
  await userEvent.click(dialog.querySelector("[data-workspace-row=gamma]")!);
}

describe("opening a workspace that is not attached", () => {
  // AC 12-21
  it("navigates before the attach resolves, then shows the workspace", async () => {
    const pending = pendingAttach();
    const router = renderApp();
    expect(await screen.findByText(home())).toBeTruthy();
    await openGamma();
    await waitFor(() => expect(router.state.location.pathname).toBe("/gamma"));
    expect(pending.settled()).toBe(false);
    expect(
      screen.getByRole("status", { name: t("loading.label") }),
    ).toBeTruthy();
    expect(screen.queryByText(home())).toBeNull();
    expect(screen.queryByText(t("notFound.title"))).toBeNull();

    pending.release();
    expect(await screen.findByText(home())).toBeTruthy();
    expect(screen.queryByText(t("notFound.title"))).toBeNull();
    expect(router.state.location.pathname).toBe("/gamma");
  });

  // AC 12-21
  it("shows an error with Retry when the attach fails, then opens on retry", async () => {
    const pending = pendingAttach();
    const router = renderApp();
    expect(await screen.findByText(home())).toBeTruthy();
    await openGamma();
    await waitFor(() => expect(router.state.location.pathname).toBe("/gamma"));
    pending.reject(new Error("sync timed out"));
    expect(
      await screen.findByText(
        t("switcher.openFailed.title", { workspace: "Gamma" }),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(t("notFound.title"))).toBeNull();

    const again = pendingAttach();
    await userEvent.click(
      screen.getByRole("button", { name: t("switcher.retry") }),
    );
    expect(
      await screen.findByRole("status", { name: t("loading.label") }),
    ).toBeTruthy();
    expect(again.settled()).toBe(false);
    again.release();
    expect(await screen.findByText(home())).toBeTruthy();
    expect(router.state.location.pathname).toBe("/gamma");
  });
});
