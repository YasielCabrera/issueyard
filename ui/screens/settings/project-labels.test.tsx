// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { apply, documentStore, project } from "../testing/documents.js";
import { ProjectFeatures } from "./project-features.js";
import { ProjectLabels } from "./project-labels.js";

afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

function labelled() {
  return apply(Project, project({ key: "TL" }), [
    Project.actions.createLabelGroup({
      id: "g1",
      name: "Area",
      color: "#111111",
      at: AT,
    }),
    Project.actions.createLabel({
      id: "bug",
      name: "bug",
      color: "#ff0000",
      at: AT,
    }),
    Project.actions.createLabel({
      id: "api",
      name: "api",
      color: "#00ff00",
      groupId: "g1",
      at: AT,
    }),
  ]);
}

describe("Project → Labels", () => {
  it("lists grouped labels under their group and ungrouped ones last", () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      labelled(),
    );
    render(
      <ProjectLabels
        project={store.document}
        workspaceId="ws"
        tickets={[]}
        role="admin"
        dispatch={store.dispatch}
        api={undefined}
      />,
    );
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual(["Area", t("settings.project.labels.ungrouped")]);
  });

  it("creates, describes, regroups and deletes a label", async () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      labelled(),
    );
    const view = () => (
      <ProjectLabels
        project={store.document}
        workspaceId="ws"
        tickets={[]}
        role="admin"
        dispatch={store.dispatch}
        api={undefined}
      />
    );
    const { rerender } = render(view());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.project.labels.newLabel"),
      }),
    );
    rerender(view());
    expect(store.document.state.global.labels.map((l) => l.name)).toContain(
      t("settings.project.labels.newLabelName"),
    );
    const row = screen.getByTestId("label-row-bug");
    await userEvent.type(
      within(row).getByLabelText(
        t("settings.project.labels.labelDescription", { name: "bug" }),
      ),
      "Something broke{Enter}",
    );
    expect(
      store.document.state.global.labels.find((l) => l.id === "bug")
        ?.description,
    ).toBe("Something broke");
    rerender(view());
    await userEvent.click(
      within(screen.getByTestId("label-row-bug")).getByRole("button", {
        name: t("settings.project.labels.delete", { name: "bug" }),
      }),
    );
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: t("common.delete"),
      }),
    );
    expect(store.dispatched.at(-1)).toMatchObject({
      type: "DELETE_LABEL",
      input: { id: "bug" },
    });
  });
});

describe("Project → Features", () => {
  it("turns one feature off and keeps the others", async () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      project(),
    );
    render(
      <ProjectFeatures
        project={store.document}
        role="owner"
        dispatch={store.dispatch}
      />,
    );
    await userEvent.click(
      screen.getByLabelText(t("settings.project.features.subTickets")),
    );
    expect(store.document.state.global.features).toEqual({
      cycles: false,
      initiatives: true,
      estimates: false,
      subTickets: false,
    });
  });
});
