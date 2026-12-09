// @vitest-environment happy-dom
// "Update required" (15 "Upgrades and version skew"): a Connect below the
// server's `minimumClientVersion` says so and writes nothing, through the
// document dispatch and through the index client alike.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import type { WorkspaceData } from "../../ui/lib/workspace.js";
import {
  ALICE,
  project,
  ticket,
  workspace,
} from "../../ui/screens/testing/documents.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import { TicketPanelHost } from "../../ui/screens/ticket/ticket-panel.js";
import { OPS, row } from "../views/fixture.js";
import { renderView, stubLayout } from "../views/harness.js";
import { reactor, resetReactor } from "../views/reactor-mock.js";
import { setMinimumClientVersion } from "../../ui/lib/client-gate.js";
import {
  getFullReactorClient,
  useSelectedDocumentSafe,
} from "../../ui/lib/reactor.js";
import { dispatchAsync, type Dispatch } from "../../ui/lib/dispatch.js";
import { graphqlIndexApi } from "../../ui/lib/index-api.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { UpdateRequired } from "../../ui/shell/update-required.js";
import { t } from "../../ui/strings/index.js";

const dispatched: unknown[] = [];

vi.mock("@powerhousedao/reactor-browser", async (orig) => {
  const base = await (
    await import("../views/reactor-mock.js")
  ).mockReactorBrowser(orig);
  return {
    ...base,
    useDispatch: (document: unknown) => [
      document,
      (actions: unknown) => {
        dispatched.push(actions);
      },
    ],
    useDocumentOperations: () => ({
      operations: [],
      hasNextPage: false,
      isLoading: false,
      fetchNextPage: () => undefined,
    }),
  };
});

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
  dispatched.length = 0;
  setMinimumClientVersion(undefined);
});

function renderBanner(minimumClientVersion: string) {
  const api = new FakeIndexApi();
  api.minimumClientVersion = minimumClientVersion;
  render(
    <IndexApiProvider api={api}>
      <UpdateRequired />
    </IndexApiProvider>,
  );
}

const index = (fetch: typeof globalThis.fetch) =>
  graphqlIndexApi({
    origin: "http://127.0.0.1:1",
    token: async () => "token",
    fetch,
  });

describe("Update required", () => {
  // AC 15-9
  it("shows the banner and refuses every write locally when the server's minimum is above this build", async () => {
    renderBanner("99.0.0");
    expect(await screen.findByText(t("update.required"))).toBeTruthy();

    const dispatch = vi.fn();
    await expect(
      dispatchAsync(dispatch, { type: "CREATE_TICKET" }),
    ).rejects.toMatchObject({ code: "CLIENT_TOO_OLD" });
    expect(dispatch).not.toHaveBeenCalled();

    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(
      index(fetch).setHandle({ workspaceId: "w", handle: "alice" }),
    ).rejects.toMatchObject({ code: "CLIENT_TOO_OLD" });
    expect(fetch).not.toHaveBeenCalled();
  });

  // AC 15-9
  it("fails closed and logs once when the server's minimum isn't a version", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderBanner("two");
    expect(await screen.findByText(t("update.required"))).toBeTruthy();
    setMinimumClientVersion("two");
    expect(error).toHaveBeenCalledOnce();
    const dispatch = vi.fn();
    await expect(
      dispatchAsync(dispatch, { type: "CREATE_TICKET" }),
    ).rejects.toMatchObject({ code: "CLIENT_TOO_OLD" });
    error.mockRestore();
  });

  // AC 15-9
  it("shows nothing and lets writes through when this build meets the minimum", async () => {
    renderBanner("1.0.0");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    const dispatch = vi.fn<Dispatch<unknown>>((_actions, _onErrors, done) =>
      done?.({}, { rejected: [] }),
    );
    await dispatchAsync(dispatch, { type: "CREATE_TICKET" });
    expect(dispatch).toHaveBeenCalledOnce();
  });

  // AC 15-9
  it("keeps reads working while writes are refused", async () => {
    renderBanner("99.0.0");
    await screen.findByText(t("update.required"));
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify({ data: { resolveRef: null } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    await index(fetch).resolveRef({ workspaceId: "w", ref: "IY-1" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

const banner = (view: ReactNode) => (
  <>
    <UpdateRequired />
    {view}
  </>
);

function renderOutdatedView(
  index: FakeIndexApi,
  folders?: WorkspaceData["folders"],
) {
  index.minimumClientVersion = "99.0.0";
  return renderView({
    index,
    folders,
    fixed: [
      {
        id: "all",
        label: "All",
        fixedFilters: [],
        base: { ...fixedBase("board"), layout: "table" as const },
      },
    ],
    around: banner,
  });
}

describe("Update required checks again", () => {
  afterEach(() => vi.useRealTimers());

  function renderFlaky(answers: (string | Error)[]) {
    const api = new FakeIndexApi();
    const serverInfo = vi.fn(async () => {
      const next = answers.length > 1 ? answers.shift()! : answers[0];
      if (next instanceof Error) throw next;
      return {
        ...(await FakeIndexApi.prototype.serverInfo.call(api)),
        minimumClientVersion: next,
      };
    });
    api.serverInfo = serverInfo;
    render(
      <IndexApiProvider api={api}>
        <UpdateRequired />
      </IndexApiProvider>,
    );
    return serverInfo;
  }
  const banner = () => screen.queryByText(t("update.required"));
  const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  // AC 15-9
  it("retries a failed check with a growing delay, and gates once one answers", async () => {
    vi.useFakeTimers();
    const serverInfo = renderFlaky([
      new Error("offline"),
      new Error("offline"),
      "99.0.0",
    ]);
    await tick(0);
    expect(serverInfo).toHaveBeenCalledTimes(1);
    expect(banner()).toBeNull();
    await tick(2_000);
    expect(serverInfo).toHaveBeenCalledTimes(2);
    await tick(3_999);
    expect(serverInfo).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(serverInfo).toHaveBeenCalledTimes(3);
    expect(banner()).toBeTruthy();
  });

  // AC 15-9
  it("caps the retry delay", async () => {
    vi.useFakeTimers();
    const serverInfo = renderFlaky([new Error("offline")]);
    await tick(10 * 60_000);
    const calls = serverInfo.mock.calls.length;
    await tick(60_000);
    expect(serverInfo.mock.calls.length).toBe(calls + 1);
  });

  // AC 15-9
  it("sees a minimum raised mid-session after ten minutes, and on focus or coming online", async () => {
    vi.useFakeTimers();
    const serverInfo = renderFlaky(["1.0.0", "99.0.0", "1.0.0", "99.0.0"]);
    await tick(0);
    expect(banner()).toBeNull();
    await tick(10 * 60_000 - 1);
    expect(banner()).toBeNull();
    await tick(1);
    expect(banner()).toBeTruthy();
    window.dispatchEvent(new Event("focus"));
    await tick(0);
    expect(banner()).toBeNull();
    window.dispatchEvent(new Event("online"));
    await tick(0);
    expect(banner()).toBeTruthy();
    expect(serverInfo).toHaveBeenCalledTimes(4);
  });
});

describe("Update required through the screens", () => {
  // AC 15-9
  it("sends nothing to the reactor when a ticket's title is edited in the side panel", async () => {
    const iy = project({ key: "IY" });
    const data: WorkspaceData = {
      driveId: "drive",
      slug: "acme",
      workspace: workspace(),
      projects: [iy],
      tickets: [
        ticket({ projectId: iy.header.id, number: 1, title: "Fix login" }),
      ],
      plans: [],
      me: ALICE,
      role: "owner",
      roleFor: () => "owner",
      folders: new Map(),
    };
    const api = new FakeIndexApi();
    api.minimumClientVersion = "99.0.0";
    const page = () => (
      <WorkspaceProvider data={data}>
        <IndexApiProvider api={api}>
          <TooltipProvider>
            <UpdateRequired />
            <TicketPanelHost />
          </TooltipProvider>
        </IndexApiProvider>
      </WorkspaceProvider>
    );
    const root = createRootRoute();
    render(
      <RouterProvider
        router={createRouter({
          routeTree: root.addChildren([
            createRoute({
              getParentRoute: () => root,
              path: "$",
              component: page,
            }),
          ]),
          history: createMemoryHistory({
            initialEntries: ["/acme/IY?ticket=IY-1"],
          }),
        })}
      />,
    );
    await screen.findByText(t("update.required"));
    const title = await screen.findByLabelText(t("ticket.title"));
    await userEvent.click(title);
    await userEvent.type(title, " now{Enter}");
    expect(dispatched).toEqual([]);
    expect(reactor.writes).toEqual([]);
  });

  // AC 15-9
  it("sends nothing to the reactor when a ticket is created from the table's quick add", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ title: "Existing" })];
    renderOutdatedView(index);
    await screen.findByText(t("update.required"));
    const input = await screen.findByLabelText(t("views.table.quickAdd"));
    fireEvent.change(input, { target: { value: "Brand new" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(reactor.added).toEqual([]);
    expect(reactor.writes).toEqual([]);
  });

  // AC 15-9
  it("sends nothing to the reactor when tickets are moved to another project", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ title: "Alpha" })];
    renderOutdatedView(
      index,
      new Map([[OPS.id, { root: "f-ops", tickets: "f-ops-t" }]]),
    );
    await screen.findByText(t("update.required"));
    fireEvent.click(await screen.findByText("Alpha"), { ctrlKey: true });
    const bar = await screen.findByTestId("bulk-bar");
    fireEvent.click(within(bar).getByText(t("views.move.menu")));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByText(t("views.move.confirm")));
    await waitFor(() =>
      expect(screen.getAllByRole("alert").length).toBeGreaterThan(0),
    );
    expect(reactor.writes).toEqual([]);
    expect(reactor.moves).toEqual([]);
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("The reactor client gate", () => {
  // AC 15-9
  it("refuses a top-level execute and every other non-read call while update required, and lets reads through", async () => {
    setMinimumClientVersion("99.0.0");
    const client = getFullReactorClient()!;
    expect(() => client.execute("doc", "main", [])).toThrow(
      expect.objectContaining({ code: "CLIENT_TOO_OLD" }),
    );
    expect(() => client.write.execute("doc", "main", [])).toThrow(
      expect.objectContaining({ code: "CLIENT_TOO_OLD" }),
    );
    expect(() =>
      client.write.drives.moveNode("drive", "node", "folder"),
    ).toThrow(expect.objectContaining({ code: "CLIENT_TOO_OLD" }));
    expect(reactor.writes).toEqual([]);
    expect(reactor.moves).toEqual([]);
    await expect(client.find({})).resolves.toBeDefined();
    await expect(client.read.getOperations("doc")).resolves.toBeDefined();
  });

  // AC 15-9
  it("lets the same calls through once this build meets the minimum", async () => {
    setMinimumClientVersion(undefined);
    await getFullReactorClient()!.execute("doc", "main", []);
    expect(reactor.writes).toHaveLength(1);
  });

  // AC 15-9
  it("guards the dispatch a document hook returns", () => {
    setMinimumClientVersion("99.0.0");
    const onErrors = vi.fn();
    const seen: unknown[] = [];
    function Probe() {
      const [, dispatch] = useSelectedDocumentSafe();
      seen.push(dispatch);
      return null;
    }
    render(<Probe />);
    (seen[0] as (a: unknown, e: typeof onErrors) => void)({}, onErrors);
    expect(onErrors).toHaveBeenCalledWith([
      expect.objectContaining({ code: "CLIENT_TOO_OLD" }),
    ]);
  });
});

describe("The write door", () => {
  const GATED = [
    "useDispatch",
    "useReactorClient",
    "getFullReactorClient",
    "addDocument",
    "useDocumentById",
    "useDocumentOfType",
    "useDriveById",
    "useSelectedDocument",
    "useSelectedDocumentSafe",
    "useSelectedDocumentOfType",
    "useSelectedDrive",
    "useSelectedDriveSafe",
    "useReactorHalves",
    "dispatchActions",
    "createDispatch",
  ];
  const named = new RegExp(
    String.raw`import\s*(?:type\s*)?\{[^}]*\b(?:${GATED.join("|")})\b[^}]*\}\s*from\s*"@powerhousedao/reactor-browser"`,
  );
  const namespace =
    /import\s*\*\s*as\s+\w+\s+from\s*"@powerhousedao\/reactor-browser"/;

  // AC 15-9
  it("is the only importer of the reactor's dispatch, client and document creation under ui/", () => {
    const door = join("ui", "lib", "reactor.ts");
    const offenders = sources("ui").filter((file) => {
      if (file === door) return false;
      const text = readFileSync(file, "utf8");
      return named.test(text) || namespace.test(text);
    });
    expect(offenders).toEqual([]);
  });

  // AC 15-9
  it("recognises each way of importing past the door", () => {
    for (const name of GATED)
      expect(
        named.test(
          `import { a, ${name}, b } from "@powerhousedao/reactor-browser";`,
        ),
      ).toBe(true);
    expect(
      namespace.test(
        'import * as reactor from "@powerhousedao/reactor-browser";',
      ),
    ).toBe(true);
    expect(
      named.test(
        'import { useDocumentsByIds } from "@powerhousedao/reactor-browser";',
      ),
    ).toBe(false);
  });
});
