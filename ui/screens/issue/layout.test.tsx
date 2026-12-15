// @vitest-environment happy-dom
// 05 "Issue detail layout": Plans right after the description, connections
// grouped with one rule between the groups that show, relations by kind with
// blockers first, and empty states for members only.
import { cleanup, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { apply, issue, project, workspace } from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { plan } from "../testing/plan-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";
const iy = project({ key: "IY" });
const other = (number: number, title: string) =>
  issue({ projectId: iy.header.id, number, title });

async function setup(
  options: {
    role?: Role;
    related?: number;
    blockedBy?: boolean;
    plans?: ReturnType<typeof plan>[];
    wide?: boolean;
  } = {},
) {
  const others = Array.from({ length: options.related ?? 0 }, (_, i) =>
    other(10 + i, `Related issue ${i + 1}`),
  );
  const blocker = other(9, "The blocker");
  const subject = apply(
    Issue,
    issue({ projectId: iy.header.id, number: 1, title: "Subject" }),
    others.map((o, i) =>
      Issue.actions.addRelation({
        id: `r${i}`,
        kind: "RELATES",
        targetIssueId: o.header.id,
        at: AT,
      }),
    ),
  );
  const issues = [...others];
  if (options.blockedBy)
    issues.push(
      apply(Issue, blocker, [
        Issue.actions.addRelation({
          id: "rb",
          kind: "BLOCKS",
          targetIssueId: subject.header.id,
          at: AT,
        }),
      ]),
    );
  const harness = renderIssue({
    issue: subject,
    issues,
    plans: options.plans ?? [],
    projects: [iy],
    workspace: workspace(),
    role: options.role ?? "member",
    container: "page",
    wide: options.wide,
  });
  await rendered();
  return harness;
}

const rendered = () =>
  screen.findByRole("region", { name: t("issue.activity.title") });

const region = (name: string) => screen.queryByRole("region", { name });

describe("Plans", () => {
  it("shows members an empty state with New plan and Ask agent to plan", async () => {
    await setup();
    const plans = region(t("plan.section"))!;
    expect(within(plans).getByText(t("plan.empty"))).toBeTruthy();
    expect(
      within(plans).getByRole("button", { name: t("plan.new") }),
    ).toBeTruthy();
    expect(
      within(plans).getByRole("button", { name: t("plan.askAgent") }),
    ).toBeTruthy();
  });

  it("shows guests no Plans, Relations or Links section while they are empty", async () => {
    await setup({ role: "guest" });
    expect(region(t("plan.section"))).toBeNull();
    expect(region(t("issue.section.relations"))).toBeNull();
    expect(region(t("issue.section.links"))).toBeNull();
    expect(screen.queryByLabelText(t("issue.addBar"))).toBeNull();
  });

  it("comes right after the description, before the connections", async () => {
    await setup({ related: 1 });
    const plans = region(t("plan.section"))!;
    const relations = region(t("issue.section.relations"))!;
    const addBar = screen.getByLabelText(t("issue.addBar"));
    expect(
      addBar.compareDocumentPosition(plans) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      plans.compareDocumentPosition(relations) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("offers Show archived, not the empty state, when every plan is archived", async () => {
    const archived = plan("x", { title: "Old approach", number: 1 });
    const subject = issue({ projectId: iy.header.id, number: 1 });
    archived.state.global.issueId = subject.header.id;
    archived.state.global.status = "ARCHIVED";
    renderIssue({
      issue: subject,
      plans: [archived],
      projects: [iy],
      workspace: workspace(),
      role: "member",
      container: "page",
    });
    await rendered();
    const plans = region(t("plan.section"))!;
    expect(within(plans).queryByText(t("plan.empty"))).toBeNull();
    expect(within(plans).queryByText("Old approach")).toBeNull();
    await userEvent.setup().click(
      within(plans).getByRole("button", {
        name: t("plan.showArchived", { count: 1 }),
      }),
    );
    expect(within(plans).getByText("Old approach")).toBeTruthy();
    expect(within(plans).getByText(t("plan.badge.archived"))).toBeTruthy();
  });
});

describe("Relations", () => {
  it("lists blockers first, under a heading of their own", async () => {
    await setup({ related: 2, blockedBy: true });
    const groups = [
      ...region(t("issue.section.relations"))!.querySelectorAll(
        "[data-relation-group]",
      ),
    ].map((g) => g.getAttribute("data-relation-group"));
    expect(groups).toEqual(["blockedBy", "relates"]);
  });

  it("folds related issues past four behind Show N more", async () => {
    await setup({ related: 6 });
    const relations = region(t("issue.section.relations"))!;
    expect(relations.querySelectorAll("[data-issue-row]")).toHaveLength(3);
    const user = userEvent.setup();
    await user.click(
      within(relations).getByRole("button", {
        name: t("issue.relation.showMore", { count: 3 }),
      }),
    );
    expect(relations.querySelectorAll("[data-issue-row]")).toHaveLength(6);
    await user.click(
      within(relations).getByRole("button", {
        name: t("issue.relation.showFewer"),
      }),
    );
    expect(relations.querySelectorAll("[data-issue-row]")).toHaveLength(3);
  });

  it("shows four related issues without folding", async () => {
    await setup({ related: 4 });
    const relations = region(t("issue.section.relations"))!;
    expect(relations.querySelectorAll("[data-issue-row]")).toHaveLength(4);
    expect(
      within(relations).queryByRole("button", { name: /Show \d+ more/ }),
    ).toBeNull();
  });

  it("says when there are none, with the add button in its heading", async () => {
    await setup();
    const relations = region(t("issue.section.relations"))!;
    expect(within(relations).getByText(t("issue.relation.none"))).toBeTruthy();
    expect(
      within(relations).getByRole("button", { name: t("issue.add.relation") }),
    ).toBeTruthy();
  });
});

describe("connections", () => {
  it("sit in the sidebar under the properties on the wide page", async () => {
    await setup({ related: 1, wide: true });
    const sidebar = document.querySelector("[data-slot=issue-properties]")!;
    expect(
      within(sidebar as HTMLElement).getByRole("region", {
        name: t("issue.section.relations"),
      }),
    ).toBeTruthy();
  });

  it("hold only groups that show, so one rule sits between each pair", async () => {
    await setup({ related: 1 });
    const relations = region(t("issue.section.relations"))!;
    const groups = [...relations.parentElement!.children];
    expect(groups.length).toBeGreaterThanOrEqual(2);
    for (const group of groups)
      expect(group.childElementCount).toBeGreaterThan(0);
  });
});
