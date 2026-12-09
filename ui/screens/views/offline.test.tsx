// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TicketQuery } from "../../lib/index-api.js";
import {
  readRecentTickets,
  recordRecentTicket,
  useRecordRecentTicket,
} from "../../lib/recent-tickets.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { findTicket, type WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, ticket, workspace } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { useTicketList } from "./data/use-ticket-list.js";
import { ListState } from "./states.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useDefaultDrivesUrl: () => "https://home.example.test/d/abc",
}));

afterEach(cleanup);

const iy = project({ key: "IY" });
const first = ticket({
  id: "tk-first",
  projectId: iy.header.id,
  number: 1,
  title: "Fix login redirect",
});

const shared: WorkspaceData = {
  driveId: "drive",
  slug: "acme",
  workspace: workspace({ members: [] }),
  projects: [iy],
  tickets: [first],
  plans: [],
  me: ALICE,
  role: "owner",
  roleFor: () => "member",
  folders: new Map(),
};
const data = () => shared;

const workspaceId = data().workspace.header.id;

const query: TicketQuery = {
  workspaceId,
  filters: [],
  includeArchived: false,
  group: "STATUS",
  subGroup: "NONE",
  ordering: { field: "MANUAL", direction: "ASC" },
  subTickets: "ALL",
  today: "2026-12-02",
  timeZone: "UTC",
};

const offlineList = (children: ReactNode = null) => (
  <WorkspaceProvider data={data()}>
    <ListState
      status={{ kind: "offline" }}
      empty={false}
      filtered={false}
      search=""
      onClear={() => undefined}
      onRetry={() => undefined}
    >
      {children}
    </ListState>
  </WorkspaceProvider>
);

describe("lists of a browser-only Connect whose owner is unreachable", () => {
  // AC 06-25
  it("names the host, lists the tickets opened recently, and opens them from the local store", async () => {
    await recordRecentTicket(workspaceId, {
      id: "tk-first",
      key: "IY-1",
      title: "Fix login redirect",
    });
    const view = renderInRouter(offlineList(), "/acme/views");
    expect(
      await screen.findByText(
        t("views.state.offline", { host: "home.example.test" }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(t("views.state.offlineBody"))).toBeTruthy();
    fireEvent.click(await screen.findByText("IY-1 Fix login redirect"));
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/acme/ticket/IY-1"),
    );
    expect(findTicket("IY-1", data().tickets, data().projects)).toBe(first);
  });

  // AC 06-25
  it("records a ticket when its panel or page opens, newest first, once", async () => {
    const other = ticket({
      id: "tk-other",
      projectId: iy.header.id,
      number: 2,
      title: "Second",
    });
    const withBoth = { ...data(), tickets: [first, other] };
    function Recorder() {
      useRecordRecentTicket();
      return null;
    }
    const view = renderInRouter(
      <WorkspaceProvider data={withBoth}>
        <Recorder />
      </WorkspaceProvider>,
      "/acme/views?ticket=IY-1",
    );
    await waitFor(async () =>
      expect((await readRecentTickets(workspaceId)).map((x) => x.key)).toEqual([
        "IY-1",
      ]),
    );
    await act(() => view.router.navigate({ to: "/acme/ticket/IY-2" }));
    await waitFor(async () =>
      expect((await readRecentTickets(workspaceId)).map((x) => x.key)).toEqual([
        "IY-2",
        "IY-1",
      ]),
    );
    await act(() =>
      view.router.navigate({ to: "/acme/views", search: { ticket: "IY-1" } }),
    );
    await waitFor(async () =>
      expect((await readRecentTickets(workspaceId)).map((x) => x.key)).toEqual([
        "IY-1",
        "IY-2",
      ]),
    );
  });

  // AC 06-25
  it("loads again by itself once the owner can be reached", async () => {
    const index = new FakeIndexApi();
    index.failNext("ticketGroups", "NETWORK");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IndexApiProvider api={index}>{children}</IndexApiProvider>
    );
    const { result } = renderHook(() => useTicketList(query), { wrapper });
    await waitFor(() => expect(result.current.status.kind).toBe("offline"));
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
  });
});
