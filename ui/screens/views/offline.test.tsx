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
import {
  IndexApiError,
  type IssueGroup,
  type IssueQuery,
} from "../../lib/index-api.js";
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

describe("list responses while a replica is starting", () => {
  function openList(index: FakeIndexApi) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IndexApiProvider api={index}>{children}</IndexApiProvider>
    );
    return renderHook((q: IssueQuery) => useIssueList(q), {
      wrapper,
      initialProps: query,
    });
  }
  it("recovers a quiet workspace after its initial projection, without a change event", async () => {
    vi.useFakeTimers();
    try {
      const index = new FakeIndexApi();
      const error = new IndexApiError("NOT_FOUND", "Still indexing", {
        kind: "workspace",
      });
      const fetch = vi
        .spyOn(index, "issueGroups")
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error);
      const { result } = openList(index);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(result.current.status).toEqual({
        kind: "error",
        code: "NOT_FOUND",
      });
      expect(result.current.groups).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(result.current.status.kind).toBe("ready");
      await act(() => vi.advanceTimersByTimeAsync(60000));
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["NOT_FOUND", "workspace", 5],
    ["NOT_FOUND", "project", 1],
    ["FORBIDDEN", "workspace", 1],
  ] as const)(
    "bounds retries for %s on a %s and never clears a refusal on its own",
    async (code, kind, calls) => {
      vi.useFakeTimers();
      try {
        const index = new FakeIndexApi();
        const fetch = vi
          .spyOn(index, "issueGroups")
          .mockRejectedValue(new IndexApiError(code, "Unavailable", { kind }));
        const { result } = openList(index);
        await act(() => vi.advanceTimersByTimeAsync(60000));
        expect(fetch).toHaveBeenCalledTimes(calls);
        expect(result.current.status).toEqual({ kind: "error", code });
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("cancels the delayed read when leaving a workspace", async () => {
    vi.useFakeTimers();
    try {
      const index = new FakeIndexApi();
      const fetch = vi.spyOn(index, "issueGroups").mockRejectedValueOnce(
        new IndexApiError("NOT_FOUND", "Still indexing", {
          kind: "workspace",
        }),
      );
      const { unmount } = openList(index);
      await act(() => vi.advanceTimersByTimeAsync(0));
      unmount();
      await act(() => vi.advanceTimersByTimeAsync(60000));
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards a page returned for an earlier workspace with the same group key", async () => {
    const index = new FakeIndexApi();
    vi.spyOn(index, "issueGroups").mockImplementation(({ query: q }) =>
      Promise.resolve([
        {
          key: "same",
          count: 5,
          firstPage: { rows: [], endCursor: q.workspaceId, hasMore: true },
        },
      ]),
    );
    const pending =
      Promise.withResolvers<Awaited<ReturnType<FakeIndexApi["listIssues"]>>>();
    vi.spyOn(index, "listIssues").mockReturnValueOnce(pending.promise);
    const { result, rerender } = openList(index);
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
    const page = result.current.loadMore("same", null);
    rerender({ ...query, workspaceId: "second" });
    await waitFor(() =>
      expect(result.current.groups[0]?.endCursor).toBe("second"),
    );
    await act(async () => {
      pending.resolve({ rows: [], endCursor: "stale", hasMore: false });
      await page;
    });
    expect(result.current.groups[0]).toMatchObject({
      endCursor: "second",
      hasMore: true,
    });
  });
  it("keeps a successful refresh when a slower initial read fails", async () => {
    const index = new FakeIndexApi();
    const pending = Promise.withResolvers<IssueGroup[]>();
    vi.spyOn(index, "issueGroups").mockReturnValueOnce(pending.promise);
    const { result } = openList(index);
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
    await act(async () => {
      pending.reject(
        new IndexApiError("NOT_FOUND", "Still indexing", { kind: "workspace" }),
      );
      await pending.promise.catch(() => {});
    });
    expect(result.current.status.kind).toBe("ready");
  });

  it("keeps a later refusal when an old successful read completes", async () => {
    const index = new FakeIndexApi();
    const pending = Promise.withResolvers<IssueGroup[]>();
    vi.spyOn(index, "issueGroups")
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new IndexApiError("FORBIDDEN", "Refused"));
    const { result } = openList(index);
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.status.kind).toBe("error"));
    await act(async () => {
      pending.resolve([]);
      await pending.promise;
    });
    expect(result.current.status).toEqual({ kind: "error", code: "FORBIDDEN" });
  });
});
