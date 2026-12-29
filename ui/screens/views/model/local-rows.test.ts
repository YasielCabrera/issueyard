import { expect, it } from "vitest";
import { organizationListQuery } from "../../../lib/owner-preview.js";
import {
  AT,
  issue,
  project,
  workspace,
  workspaceData,
} from "../../testing/documents.js";
import { composeGroups } from "./compose.js";
import { matchContext } from "./filters.js";
import { localIssueRows, localMatches } from "./local-rows.js";
import { viewsWorkspace } from "./workspace.js";

function fixture() {
  const organization = workspace();
  const workspaceId = organization.header.id;
  const primary = project({ workspaceId });
  const projectId = primary.header.id;
  const parent = issue({
    projectId,
    number: 1,
    title: "New release",
    description: "Launch notes",
  });
  const data = {
    ...workspaceData(organization),
    projects: [primary],
    issues: [parent],
  };
  return { data, parent, projectId, workspaceId };
}

it("limits offline search, parent links, issue counts and blockers to the selected drive", () => {
  const { data, parent, projectId, workspaceId } = fixture();
  const child = issue({
    projectId,
    number: 2,
    statusId: "iy-done",
    title: "Release checklist",
  });
  child.state.global.parentId = parent.header.id;
  const unrelated = issue({
    projectId: "other-drive",
    number: 1,
    title: "Another organization's release",
  });
  const archived = issue({ projectId, number: 3 });
  archived.state.global.archivedAt = AT;
  parent.state.global.relations = [child, unrelated].map((target) => ({
    kind: "BLOCKS",
    id: "link-" + target.header.id,
    targetIssueId: target.header.id,
    createdAt: AT,
  }));
  data.issues.push(child, unrelated, archived);
  const local = localIssueRows(data);
  const query = organizationListQuery(workspaceId);
  expect([...localMatches(local, query, new Map()).keys()]).toEqual([
    parent.header.id,
    child.header.id,
  ]);
  expect(local.rows.get(parent.header.id)).toMatchObject({
    childCount: 1,
    childDoneCount: 1,
    relationCount: 1,
  });
  expect(local.rows.get(child.header.id)).toMatchObject({
    blocked: true,
    parentChain: [{ key: "IY-1", title: "New release" }],
  });
  expect(
    localMatches(local, { ...query, subIssues: "TOP_LEVEL" }, new Map()).size,
  ).toBe(1);
  expect(
    localMatches(local, { ...query, includeArchived: true }, new Map()).size,
  ).toBe(3);
  expect([
    ...localMatches(
      local,
      organizationListQuery(
        workspaceId,
        projectId,
        "  LAUNCH  iy-1   release ",
      ),
      new Map(),
    ).keys(),
  ]).toEqual([parent.header.id]);
  expect(
    localMatches(
      local,
      organizationListQuery(workspaceId, "other-drive"),
      new Map(),
    ).size,
  ).toBe(0);
});

it("keeps pending edits searchable until the local document catches up", () => {
  const { data, parent, workspaceId } = fixture();
  const local = localIssueRows(data);
  const row = local.rows.get(parent.header.id)!;
  const query = organizationListQuery(workspaceId, undefined, "correction");
  const edit = {
    row: { ...row, title: "Correction" },
    expectHead: row.headOperationIndex + 1,
  };
  const overlays = new Map([[row.id, edit]]);
  expect(localMatches(local, query, overlays).get(row.id)).toEqual(edit.row);
  row.headOperationIndex++;
  expect(localMatches(local, query, overlays).size).toBe(0);
});

it("groups and sorts 10,000 locally cached issues with the desktop board model", () => {
  const { data, parent, workspaceId } = fixture();
  data.issues = Array.from({ length: 10000 }, (_, i) => {
    const number = 10000 - i;
    return {
      ...parent,
      header: { ...parent.header, id: "issue-" + number },
      state: {
        ...parent.state,
        global: { ...parent.state.global, number, estimate: 2 },
      },
    };
  });
  const views = viewsWorkspace(data);
  const scope = { kind: "workspace" } as const;
  const query = organizationListQuery(workspaceId);
  const local = localIssueRows(data);
  const rows = localMatches(local, query, new Map());
  const groups = composeGroups({
    local: rows,
    groups: [],
    overlays: new Map(),
    group: "status",
    subGroup: "none",
    ordering: { field: "key", direction: "asc" },
    showEmptyGroups: false,
    filterSets: [],
    match: matchContext(views, scope),
    data: views,
    scope,
  });
  expect(groups).toHaveLength(1);
  expect(groups[0].count).toBe(10000);
  expect(groups[0].estimateSum).toBe(20000);
  expect(groups[0].rows.map((row) => row.number)).toEqual(
    Array.from({ length: 10000 }, (_, i) => i + 1),
  );
  expect([
    ...localMatches(local, { ...query, search: "IY-9134" }, new Map()).keys(),
  ]).toEqual(["issue-9134"]);
});
