// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Issue } from "document-models/issue";
import { afterEach, describe, expect, it } from "vitest";
import { effective } from "../../../packages/filters/src/sql.js";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { CyclesPage } from "../cycles/list.js";
import {
  AT,
  apply,
  documentStore,
  project,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { renderIssue } from "../testing/issue-harness.js";
import { ProjectFeatures } from "./project-features.js";

afterEach(cleanup);

describe("Project → Features: Cycles", { timeout: 30_000 }, () => {
  // AC 09-15
  it("keeps the cycles and an issue's cycleId when turned off, hides the Cycles page and filter, and shows them again", async () => {
    const base = project({ key: "IY" });
    const features = base.state.global.features;
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      apply(Project, base, [
        Project.actions.setFeatures({
          features: { ...features, cycles: true },
          at: AT,
        }),
        Project.actions.addCycle({
          id: "c1",
          name: "Sprint 1",
          startDate: "2026-12-07",
          endDate: "2026-12-20",
          at: AT,
        }),
      ]),
    );
    const member = apply(Issue, issue({ projectId: base.header.id }), [
      Issue.actions.setCycle({ cycleId: "c1", at: AT }),
    ]);

    const { container } = render(
      <ProjectFeatures
        project={store.document}
        role="admin"
        dispatch={store.dispatch}
      />,
    );
    await userEvent.click(
      screen.getByRole("switch", {
        name: t("settings.project.features.cycles"),
      }),
    );
    expect(store.dispatched.at(-1)).toMatchObject({
      type: "SET_FEATURES",
      input: { features: { cycles: false } },
    });
    const global = store.document.state.global;
    expect(global.features.cycles).toBe(false);
    expect(global.cycles.map((c) => c.id)).toEqual(["c1"]);
    const edited = apply(Issue, member, [
      Issue.actions.setTitle({ title: "Edited while cycles are off", at: AT }),
    ]);
    expect(edited.state.global.cycleId).toBe("c1");
    void container;
    cleanup();

    const page = (document: ProjectDocument) =>
      renderInRouter(
        <CyclesPage
          project={document}
          workspaceSlug="acme"
          role="admin"
          dispatch={store.dispatch}
          api={undefined}
          layout="table"
          onLayout={() => undefined}
          today="2026-12-10"
        />,
      );
    page(store.document);
    expect(await screen.findByText(t("cycles.off.title"))).toBeTruthy();
    expect(
      screen.getByRole("link", { name: t("cycles.off.settings") }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("cycles.new") })).toBeNull();
    cleanup();

    const condition = {
      id: "x",
      field: "cycle",
      op: "is",
      values: ["c1"],
    } as never;
    const context = (cycles: boolean) =>
      ({
        features: {
          cycles,
          initiatives: true,
          estimates: true,
          subIssues: true,
        },
      }) as never;
    expect(effective(condition, context(false))).toBe(false);

    store.dispatch(
      Project.actions.setFeatures({
        features: { ...global.features, cycles: true },
        at: AT,
      }),
    );
    expect(effective(condition, context(true))).toBe(true);
    page(store.document);
    expect(
      (await screen.findAllByRole("button", { name: t("cycles.new") })).length,
    ).toBeGreaterThan(0);
    expect(store.document.state.global.cycles.map((c) => c.id)).toEqual(["c1"]);
  });

  // AC 09-15
  it("hides an issue's Cycle property while cycles are off and shows the kept cycle when they are on", async () => {
    const base = project({ key: "IY" });
    const features = base.state.global.features;
    const withFeature = (cycles: boolean) =>
      apply(Project, base, [
        Project.actions.addCycle({
          id: "c1",
          name: "Sprint 1",
          startDate: "2026-12-07",
          endDate: "2026-12-20",
          at: AT,
        }),
        Project.actions.setFeatures({
          features: { ...features, cycles },
          at: AT,
        }),
      ]);
    const edited = apply(Issue, issue({ projectId: base.header.id }), [
      Issue.actions.setCycle({ cycleId: "c1", at: AT }),
      Issue.actions.setTitle({ title: "Edited while cycles are off", at: AT }),
    ]);
    expect(edited.state.global.cycleId).toBe("c1");

    renderIssue({
      issue: edited,
      projects: [withFeature(false)],
      workspace: workspace(),
    });
    await screen.findByDisplayValue("Edited while cycles are off");
    expect(
      screen.queryByRole("button", { name: t("cycles.property.label") }),
    ).toBeNull();
    cleanup();

    renderIssue({
      issue: edited,
      projects: [withFeature(true)],
      workspace: workspace(),
    });
    expect(
      (await screen.findByRole("button", { name: t("cycles.property.label") }))
        .textContent,
    ).toContain("Sprint 1");
  });
});
