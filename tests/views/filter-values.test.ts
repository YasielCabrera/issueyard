// Values the filter menu offers for labels and initiatives, and the name an
// initiative group shows.
import { t } from "../../ui/strings/index.js";
import {
  valueLabel,
  valueOptions,
} from "../../ui/screens/views/model/filter-values.js";
import { describeGroup } from "../../ui/screens/views/model/groups.js";
import type { ViewsWorkspace } from "../../ui/screens/views/model/workspace.js";
import { IY, OPS, workspace } from "./fixture.js";

const label = (id: string, name: string, color: string, groupId?: string) => ({
  id,
  name,
  color,
  groupId: groupId ?? null,
  description: null,
});

const grouped: ViewsWorkspace = {
  ...workspace,
  projects: [
    {
      ...IY,
      labels: [
        label("bug", "Bug", "#ef4444"),
        label("reactor", "Reactor", "#3b82f6", "area"),
        label("feature", "Feature", "#22c55e", "kind"),
        label("connect", "Connect", "#a855f7", "area"),
      ],
      labelGroups: [
        { id: "area", name: "Area", color: "#000000" },
        { id: "kind", name: "Kind", color: "#000000" },
      ],
    },
    { ...OPS, labels: [label("ops-bug", "bug", "#f97316", undefined)] },
  ],
};
const PROJECT = { kind: "project", projectId: IY.id } as const;
const WORKSPACE = { kind: "workspace" } as const;

describe("the labels filter", () => {
  it("lists a project's labels under their groups with their colors, ungrouped ones last", () => {
    expect(valueOptions("labels", grouped, PROJECT)).toEqual([
      { value: "reactor", label: "Reactor", color: "#3b82f6", group: "Area" },
      { value: "connect", label: "Connect", color: "#a855f7", group: "Area" },
      { value: "feature", label: "Feature", color: "#22c55e", group: "Kind" },
      {
        value: "bug",
        label: "Bug",
        color: "#ef4444",
        group: t("issue.labels.ungrouped"),
      },
      { value: null, label: t("views.value.noLabels") },
    ]);
  });

  it("adds no headings when no label is in a group", () => {
    const options = valueOptions("labels", workspace, PROJECT);
    expect(options.map((o) => o.group)).toEqual([undefined, undefined]);
    expect(options[0]).toMatchObject({ label: "Bug", color: "#ef4444" });
  });

  it("merges labels by name across projects, keeping the first color", () => {
    const options = valueOptions("labels", grouped, WORKSPACE);
    expect(options.find((o) => o.value === "name:bug")).toMatchObject({
      color: "#ef4444",
      group: t("issue.labels.ungrouped"),
    });
    expect(options.filter((o) => o.value === "name:bug")).toHaveLength(1);
  });
});

const withInitiatives: ViewsWorkspace = {
  ...workspace,
  initiatives: new Map([
    ["i-ph", { title: "Powerhouse 6.3", status: "ACTIVE" }],
    ["i-launch", { title: "Launch", status: "PLANNED" }],
  ]),
};

describe("the initiative filter", () => {
  it("offers each initiative by name between the statuses and No initiative", () => {
    expect(
      valueOptions("initiative", withInitiatives, WORKSPACE).map(
        (o) => o.value,
      ),
    ).toEqual([
      "status:ACTIVE",
      "status:PLANNED",
      "status:PROPOSED",
      "i-launch",
      "i-ph",
      null,
    ]);
  });

  it("reads a chosen initiative by name, and not as deleted before the names load", () => {
    expect(
      valueLabel("initiative", "i-ph", withInitiatives, WORKSPACE),
    ).toEqual({ label: "Powerhouse 6.3", deleted: false });
    expect(valueLabel("initiative", "i-ph", workspace, WORKSPACE).deleted).toBe(
      false,
    );
    expect(
      valueLabel("initiative", "gone", withInitiatives, WORKSPACE),
    ).toEqual({ label: t("views.deleted.initiative"), deleted: true });
  });
});

describe("an initiative group", () => {
  it("shows the initiative's name, not its id", () => {
    expect(
      describeGroup("initiative:i-ph", "initiative", withInitiatives, WORKSPACE)
        .label,
    ).toBe("Powerhouse 6.3");
    expect(
      describeGroup("initiative:gone", "initiative", withInitiatives, WORKSPACE)
        .label,
    ).toBe(t("views.group.deleted"));
    expect(
      describeGroup("initiative:i-ph", "initiative", workspace, WORKSPACE)
        .label,
    ).not.toContain("i-ph");
  });
});
