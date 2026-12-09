// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { IssueQuery } from "../../ui/lib/index-api.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { useIssueList } from "../../ui/screens/views/data/use-issue-list.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";

const query = (overrides: Partial<IssueQuery> = {}): IssueQuery => ({
  workspaceId: "workspace-1",
  projectId: "project-iy",
  filters: [],
  includeArchived: false,
  group: "STATUS",
  subGroup: "NONE",
  ordering: { field: "MANUAL", direction: "ASC" },
  subIssues: "ALL",
  today: "2026-12-02",
  timeZone: "UTC",
  ...overrides,
});

function setup(index: FakeIndexApi, q: IssueQuery) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IndexApiProvider api={index}>{children}</IndexApiProvider>
  );
  return renderHook(() => useIssueList(q), { wrapper });
}

const keyAt = (n: number) => `a${String(n).padStart(3, "0")}`;

describe("loading a board", () => {
  // AC 06-12
  it("loads every column with its count and first page in one issueGroups call, then pages a column", async () => {
    const index = new FakeIndexApi();
    index.rows = [
      ...Array.from({ length: 60 }, (_, i) =>
        row({ statusId: "iy-todo", sortKey: keyAt(i) }),
      ),
      row({ statusId: "iy-done", statusCategory: "COMPLETED" }),
    ];
    const { result } = setup(index, query());
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
    expect(index.calls.map((c) => c.method)).toEqual(["issueGroups"]);
    expect(
      (index.calls[0].input as { firstPerGroup: number }).firstPerGroup,
    ).toBe(50);
    const todo = result.current.groups.find((g) => g.key === "status:iy-todo")!;
    expect([todo.count, todo.rows.length, todo.hasMore]).toEqual([
      60,
      50,
      true,
    ]);
    await act(() => result.current.loadMore("status:iy-todo", null));
    expect(index.calls.at(-1)).toMatchObject({
      method: "listIssues",
      input: { groupKey: "status:iy-todo", after: "50" },
    });
    expect(
      result.current.groups.find((g) => g.key === "status:iy-todo")!.rows,
    ).toHaveLength(60);
  });

  // AC 06-32
  it("asks for 20 cards per cell with a sub-group, and reports too many groups", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ priority: "HIGH" }), row({ priority: "LOW" })];
    const lanes = setup(index, query({ subGroup: "PRIORITY" }));
    await waitFor(() => expect(lanes.result.current.status.kind).toBe("ready"));
    expect(
      (index.calls[0].input as { firstPerGroup: number }).firstPerGroup,
    ).toBe(20);
    expect(
      lanes.result.current.groups
        .map((g) => g.subKey ?? "")
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["priority:HIGH", "priority:LOW"]);
    index.groupLimit = 1;
    const refused = setup(index, query({ subGroup: "PRIORITY", search: "x" }));
    await waitFor(() =>
      expect(refused.result.current.status).toEqual({
        kind: "error",
        code: "LIMIT_EXCEEDED",
      }),
    );
  });
});

describe("changing the grouping", () => {
  it("shows none of the old grouping's groups while the new one loads", async () => {
    // Held after the first call, so the new grouping stays loading.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    class Held extends FakeIndexApi {
      override async issueGroups(
        input: Parameters<FakeIndexApi["issueGroups"]>[0],
      ) {
        if (this.calls.length > 0) await held;
        return super.issueGroups(input);
      }
    }
    const index = new Held();
    index.rows = [row({ statusId: "iy-todo", priority: "HIGH" })];
    const wrapper = ({ children }: { children: ReactNode }) => (
      <IndexApiProvider api={index}>{children}</IndexApiProvider>
    );
    const { result, rerender } = renderHook(
      (q: IssueQuery) => useIssueList(q),
      { wrapper, initialProps: query() },
    );
    await waitFor(() =>
      expect(result.current.groups.map((g) => g.key)).toEqual([
        "status:iy-todo",
      ]),
    );
    rerender(query({ group: "PRIORITY" }));
    expect(result.current.groups).toEqual([]);
    release();
    await waitFor(() =>
      expect(result.current.groups.map((g) => g.key)).toContain(
        "priority:HIGH",
      ),
    );
  });
});

describe("live refresh", () => {
  // AC 06-13
  it("shows another member's change after an indexChanges batch without a reload", async () => {
    const index = new FakeIndexApi();
    const issue = row();
    index.rows = [issue];
    const { result } = setup(index, query());
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
    index.rows = [
      {
        ...issue,
        statusId: "iy-done",
        statusCategory: "COMPLETED",
        headOperationIndex: 9,
      },
    ];
    act(() =>
      index.push({
        cursor: "2",
        changes: [{ kind: "ISSUE", id: issue.id, projectId: "project-iy" }],
        reset: false,
      }),
    );
    await waitFor(() =>
      expect(result.current.groups.map((g) => g.key)).toEqual([
        "status:iy-done",
      ]),
    );
  });

  it("holds refreshes during a drag and runs one after the drop", async () => {
    const index = new FakeIndexApi();
    index.rows = [row()];
    const { result } = setup(index, query());
    await waitFor(() => expect(result.current.status.kind).toBe("ready"));
    act(() => result.current.pause(true));
    act(() => index.push({ cursor: "3", changes: [], reset: true }));
    await new Promise((r) => setTimeout(r, 400));
    expect(index.calls.filter((c) => c.method === "issueGroups")).toHaveLength(
      1,
    );
    act(() => result.current.pause(false));
    await waitFor(() =>
      expect(
        index.calls.filter((c) => c.method === "issueGroups"),
      ).toHaveLength(2),
    );
  });
});
