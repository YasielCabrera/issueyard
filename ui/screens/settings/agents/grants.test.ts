import { describe, expect, it } from "vitest";
import type { GrantableWorkspace, GrantState } from "./api.js";
import { accessSummary, inOrder } from "./grants.js";

const workspace = (
  id: string,
  projects: GrantableWorkspace["projects"] = [],
): GrantableWorkspace => ({
  id,
  name: id,
  slug: id.toLowerCase(),
  role: "owner",
  projects,
});

const WORKSPACES = [
  workspace("Acme", [
    { id: "iy", key: "IY", name: "Tracker" },
    { id: "ops", key: "OPS", name: "Operations" },
  ]),
  workspace("Beta"),
  workspace("Gamma"),
];

const grant = (
  workspaceId: string,
  overrides: Partial<GrantState> = {},
): GrantState => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
  projectIds: null,
  revokedAt: null,
  lastUsedAt: null,
  ...overrides,
});

const VIEW = { access: "read-only" } as const;
const POSTS = { mayPostToGitHub: true };

describe("accessSummary", () => {
  it.each<[string, GrantState[]]>([
    ["", []],
    ["Can edit issues in Acme", [grant("Acme")]],
    [
      "Can view issues in Acme and Beta",
      [grant("Acme", VIEW), grant("Beta", VIEW)],
    ],
    [
      "Can edit issues in 3 workspaces · Posts to GitHub",
      [grant("Acme", POSTS), grant("Beta", POSTS), grant("Gamma", POSTS)],
    ],
    ["Can edit Tracker in Acme", [grant("Acme", { projectIds: ["iy"] })]],
    [
      "Can edit 2 projects in Acme",
      [grant("Acme", { projectIds: ["iy", "ops"] })],
    ],
    ["Can edit 1 project in Acme", [grant("Acme", { projectIds: ["gone"] })]],
    [
      "Can edit some projects in Acme and Beta",
      [grant("Acme", { projectIds: ["iy"] }), grant("Beta")],
    ],
    ["Different access in 2 workspaces", [grant("Acme", POSTS), grant("Beta")]],
    // A viewing agent posts nothing, whatever its switch was left at.
    ["Can view issues in Acme", [grant("Acme", { ...VIEW, ...POSTS })]],
    ["Can edit issues in a workspace you can no longer open", [grant("Lost")]],
    ["Can edit issues in 2 workspaces", [grant("Acme"), grant("Lost")]],
  ])("says “%s”", (text, grants) => {
    expect(accessSummary(grants, WORKSPACES)).toBe(text);
  });
});

describe("inOrder", () => {
  it("lists workspaces, agents and their grants by name, whatever order they came in", () => {
    const agent = (id: string, label: string, grants: GrantState[]) => ({
      id,
      label,
      appKey: `did:key:${id}`,
      client: null,
      expiresAt: null,
      grants,
    });
    const { workspaces, agents } = inOrder({
      workspaces: [...WORKSPACES].reverse(),
      agents: [
        agent("1", "Cursor", []),
        agent("2", "Claude Code", [
          grant("Gone"),
          grant("Beta"),
          grant("Acme"),
        ]),
      ],
    });
    expect(workspaces.map(({ name }) => name)).toEqual([
      "Acme",
      "Beta",
      "Gamma",
    ]);
    expect(agents.map(({ label }) => label)).toEqual(["Claude Code", "Cursor"]);
    expect(agents[0].grants.map((each) => each.workspaceId)).toEqual([
      "Acme",
      "Beta",
      "Gone",
    ]);
  });
});
