// @vitest-environment happy-dom
// The shell reads the open workspace drive's files once (one listing, one
// subscription) and shares them through the workspace context.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  ShellWorkspace,
  useWorkspaceFiles,
} from "../../ui/lib/workspace-shell.js";
import { useOptionalWorkspace } from "../../ui/lib/workspace-context.js";
import { WORKSPACE_TYPE } from "../../ui/lib/workspace.js";

const calls = { listings: 0, subscriptions: 0, recorders: 0 };

vi.mock("../../ui/lib/recent-issues.js", async (orig) => {
  const original = await orig<Record<string, unknown>>();
  return {
    ...original,
    useRecordRecentIssue: () => {
      calls.recorders += 1;
    },
  };
});

vi.mock("@powerhousedao/reactor-browser", async (orig) => {
  const original = await orig<Record<string, unknown>>();
  const { workspace } = await import("../../ui/screens/testing/documents.js");
  const ws = workspace({ name: "Acme" });
  const client = {
    getIncomingRelationshipEdges: () =>
      Promise.resolve({
        results: [{ sourceId: "drive-1", relationshipType: "drive/child" }],
      }),
    getOutgoingRelationshipEdges: () => {
      calls.listings += 1;
      return Promise.resolve({
        results: [
          {
            targetId: ws.header.id,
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
    },
    subscribe: (search: { parentId?: string }) => {
      if (search.parentId) calls.subscriptions += 1;
      return () => undefined;
    },
    get: () => Promise.reject(new Error("not used")),
  };
  const rosters: Record<string, unknown> = {};
  const byId = (id: string | null | undefined) =>
    id === ws.header.id
      ? ws
      : id?.startsWith("roster-")
        ? (rosters[id] ??= {
            header: { id },
            state: { global: { members: [] } },
          })
        : undefined;
  // Stable values, as the real hooks return: a new function or list on
  // every render would restart the listing effect.
  const getDocuments = (ids: string[]) =>
    Promise.resolve(
      ids.map((id) => ({
        header: {
          id,
          documentType:
            id === ws.header.id
              ? "issueyard/workspace"
              : "powerhouse/reactor-group",
        },
      })),
    );
  const cache = {
    getBatch: getDocuments,
    get: (id: string) => getDocuments([id]).then(([doc]) => doc),
  };
  const lists = new Map<string, unknown[]>();
  return {
    ...original,
    useReactorClient: () => client,
    getFullReactorClient: () => client,
    useDocumentCache: () => cache,
    useDocumentById: (id: string | undefined) => [byId(id)],
    useDocumentsByIds: (ids: string[] | null) => {
      const key = (ids ?? []).join();
      if (!lists.has(key))
        lists.set(key, (ids ?? []).map(byId).filter(Boolean));
      return lists.get(key);
    },
    useRenownAuth: () => ({ address: undefined }),
  };
});

afterEach(cleanup);

function Probe() {
  const files = useWorkspaceFiles();
  const data = useOptionalWorkspace();
  return (
    <p>
      {data
        ? `${data.workspace.state.global.name}: ${
            files?.filter((f) => f.documentType === WORKSPACE_TYPE).length
          }`
        : "loading"}
    </p>
  );
}

describe("the shell's workspace", () => {
  it("lists the drive's files once and shares them", async () => {
    const root = createRootRoute({
      component: () => (
        <ShellWorkspace>
          <Probe />
          <Outlet />
        </ShellWorkspace>
      ),
    });
    const app = createRoute({ getParentRoute: () => root, id: "_app" });
    const space = createRoute({
      getParentRoute: () => app,
      path: "$workspace",
      loader: () => ({ driveId: "drive-1" }),
    });
    const router = createRouter({
      routeTree: root.addChildren([app.addChildren([space])]),
      history: createMemoryHistory({ initialEntries: ["/acme"] }),
    });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText("Acme: 1")).toBeTruthy();
    await waitFor(() => expect(calls.listings).toBe(1));
    expect(calls.subscriptions).toBe(1);
  });

  // AC 06-25
  it("records the issues the URL opens, from one place in the shell", async () => {
    const root = createRootRoute({
      component: () => (
        <ShellWorkspace>
          <Outlet />
        </ShellWorkspace>
      ),
    });
    const router = createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    calls.recorders = 0;
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(calls.recorders).toBeGreaterThan(0));
  });
});
