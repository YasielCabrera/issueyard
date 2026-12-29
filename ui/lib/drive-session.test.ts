import { expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import {
  AT,
  issue,
  project,
  workspace,
  workspaceData,
} from "../screens/testing/documents.js";
import {
  driveTargets,
  filterRows,
  issueTarget,
  localRows,
  scopeDrive,
} from "./drive-session.js";

function existing() {
  const root = workspace();
  const data = workspaceData(root, "member");
  const workspaceId = root.header.id;
  const { driveId } = data;
  const { global } = root.state;
  global.switchboard.url = "https://owner.test";
  const owner = {
    origin: global.switchboard.url,
    appKey: global.switchboard.appKey,
    workspaceId,
    driveId,
    name: "Acme",
    slug: "acme",
  };
  const visible = project({ workspaceId });
  const projectId = visible.header.id;
  const hidden = project({ workspaceId, key: "SECRET" });
  const other = project({ workspaceId: "other" });
  data.projects = [hidden, other, visible];
  const entry = {
    id: "entry",
    projectId,
    driveId,
    key: "IY",
    restricted: false,
    rosterId: null,
    archived: false,
  };
  global.projects = [
    entry,
    { ...entry, id: "other", projectId: other.header.id },
    {
      ...entry,
      id: "hidden",
      projectId: hidden.header.id,
      driveId: "restricted",
      restricted: true,
      rosterId: "roster",
      key: null,
    },
  ];
  const publicIssue = issue({
    projectId,
    number: 1,
    title: "Customer feedback",
  });
  data.issues = [
    issue({ projectId: other.header.id, number: 1, title: "Foreign feedback" }),
    issue({
      projectId: hidden.header.id,
      number: 1,
      title: "Confidential feedback",
    }),
    publicIssue,
  ];
  return { data, owner, entry, projectId, visible, publicIssue };
}

const title = () => Issue.actions.setTitle({ title: "Next", at: AT });
it("filters local rows before search, including a second organization with the same key", () => {
  const { data, owner, visible, publicIssue } = existing();
  const scope = scopeDrive(data, owner);
  const rows = localRows(scope.issues, scope.projects);
  expect(scope.projects).toEqual([visible]);
  expect(filterRows(rows, "feedback IY-1", "", "").map((r) => r.id)).toEqual([
    publicIssue.header.id,
  ]);
  expect(filterRows(rows, "confidential", "", "")).toEqual([]);
  expect(filterRows(rows, "", "", "another-status")).toEqual([]);
  expect(() => issueTarget(scope, data.issues[0].header.id, title())).toThrow();
  expect(data.issues).toHaveLength(3);
});

it.each(["origin", "appKey", "workspaceId", "driveId"] as const)(
  "checks the exact %s before showing a local copy",
  (key) => {
    const { data, owner } = existing();
    expect(() => scopeDrive(data, { ...owner, [key]: "changed" })).toThrow();
  },
);

it("stops commands as soon as project registrations conflict, independently of row order", () => {
  const { data, owner, entry, publicIssue, visible } = existing();
  const id = publicIssue.header.id;
  const status = visible.state.global.statuses[0].id;
  const held = scopeDrive(data, owner);
  expect(() => issueTarget(held, id, title())).not.toThrow();
  const targets = driveTargets(held, []);
  const move = Issue.actions.setStatus({
    statusId: status,
    sortKey: "a1",
    at: AT,
  });
  expect(() => targets.validate(id, [move])).not.toThrow();
  expect(() => targets.validate(data.issues[0].header.id, [title()])).toThrow();
  expect(() => targets.validate("other-drive", [title()])).toThrow();
  const entries = data.workspace.state.global.projects;
  entries.push({ ...entry, id: "moved", driveId: "another" });
  for (let i = 0; i < 2; i++) {
    entries.reverse();
    expect(scopeDrive(data, owner).issues).toEqual([]);
    expect(() => issueTarget(held, id, title())).toThrow();
    expect(() => targets.validate(id, [move])).toThrow();
  }
  expect(data.projects).toHaveLength(3);
});

it("checks role and workflow again at dispatch, including offline", () => {
  const { data, owner, publicIssue, visible } = existing();
  const scope = scopeDrive(data, owner);
  const id = publicIssue.header.id;
  const guest = { ...scope, role: "guest" as const };
  const comment = (internal: boolean) =>
    Issue.actions.addComment({ id: "reply", body: "Hello", internal, at: AT });
  expect(() => issueTarget(guest, id, comment(false))).not.toThrow();
  expect(() => issueTarget(guest, id, comment(true))).toThrow();
  expect(() => issueTarget(guest, id, title())).toThrow();
  expect(() =>
    driveTargets(guest, []).validate(id, [
      Issue.actions.setStatus({
        statusId: visible.state.global.statuses[0].id,
        sortKey: "a1",
        at: AT,
      }),
    ]),
  ).toThrow();
  expect(() =>
    issueTarget(
      scope,
      id,
      Issue.actions.setStatus({ statusId: "not-here", sortKey: "a1", at: AT }),
    ),
  ).toThrow();
  expect(() =>
    issueTarget({ ...scope, role: null }, id, comment(false)),
  ).toThrow();
});
