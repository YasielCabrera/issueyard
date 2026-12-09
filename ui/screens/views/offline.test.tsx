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
import type { IssueQuery } from "../../lib/index-api.js";
import {
  readRecentIssues,
  recordRecentIssue,
  useRecordRecentIssue,
} from "../../lib/recent-issues.js";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { findIssue, type WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, issue, workspace } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { useIssueList } from "./data/use-issue-list.js";
import { ListState } from "./states.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useDefaultDrivesUrl: () => "https://home.example.test/d/abc",
}));

afterEach(cleanup);

const iy = project({ key: "IY" });
const first = issue({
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
  issues: [first],
  plans: [],
  me: ALICE,
  role: "owner",
  roleFor: () => "member",
  folders: new Map(),
};
const data = () => shared;

const workspaceId = data().workspace.header.id;

const query: IssueQuery = {
  workspaceId,
  filters: [],
  includeArchived: false,
  group: "STATUS",
  subGroup: "NONE",
  ordering: { field: "MANUAL", direction: "ASC" },
  subIssues: "ALL",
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
  it("names the host, lists the issues opened recently, and opens them from the local store", async () => {
    await recordRecentIssue(workspaceId, {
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
      expect(view.router.state.location.pathname).toBe("/acme/issue/IY-1"),
    );
    expect(findIssue("IY-1", data().issues, data().projects)).toBe(first);
  });

  // AC 06-25
  it("records an issue when its panel or page opens, newest first, once", async () => {
    const other = issue({
      id: "tk-other",
      projectId: iy.header.id,
      number: 2,
      title: "Second",
    });
    const withBoth = { ...data(), issues: [first, other] };
    function Recorder() {
      useRecordRecentIssue();
      return null;
    }
    const view = renderInRouter(
      <WorkspaceProvider data={withBoth}>
        <Recorder />
      </WorkspaceProvider>,
      "/acme/views?issue=IY-1",
    );
    await waitFor(async () =>
      expect((await readRecentIssues(workspaceId)).map((x) => x.key)).toEqual([
        "IY-1",
      ]),
    );
    await act(() => view.router.navigate({ to: "/acme/issue/IY-2" }));
    await waitFor(async () =>
      expect((await readRecentIssues(workspaceId)).map((x) => x.key)).toEqual([
        "IY-2",
        "IY-1",
      ]),
    );
    await act(() =>
      view.router.navigate({ to: "/acme/views", search: { issue: "IY-1" } }),
    );
    await waitFor(async () =>
      expect((await readRecentIssues(workspaceId)).map((x) => x.key)).toEqual([
        "IY-1",
        "IY-2",
      ]),
    );
  });

  // AC 06-25
  it("loads again by itself once the owner can be reached", async () => {
    const index = new FakeIndexApi();
    index.failNext("issueGroups", "NETWORK");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IndexApiProvider api={index}>{children}</IndexApiProvider>
    );
    const { result } = renderHook(() => useIssueList(query), { wrapper });
    await waitFor(() => expect(result.current.status.kind).toBe("offline"));
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
  });
});
