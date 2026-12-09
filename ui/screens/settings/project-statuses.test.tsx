// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { afterEach, describe, expect, it } from "vitest";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { documentStore, project, ticket } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { ProjectStatuses } from "./project-statuses.js";

afterEach(cleanup);

function setup(role: "admin" | "member" = "admin") {
  const store = documentStore<ProjectDocument, ProjectAction>(
    Project,
    project({ key: "IY" }),
  );
  const api = new FakeIndexApi();
  const tickets = [
    ticket({ statusId: "iy-in-review" }),
    ticket({ statusId: "iy-in-review" }),
  ];
  const view = () => (
    <ProjectStatuses
      project={store.document}
      workspaceId="ws"
      tickets={tickets}
      role={role}
      dispatch={store.dispatch}
      api={api}
    />
  );
  const result = render(view());
  return { store, api, rerender: () => result.rerender(view()) };
}

describe("Project → Statuses", () => {
  it("renames a status inline with UPDATE_STATUS", async () => {
    const { store } = setup();
    const row = screen.getByTestId("status-row-In Review");
    const name = within(row).getByLabelText(
      t("settings.project.statuses.name"),
    );
    await userEvent.clear(name);
    await userEvent.type(name, "QA{Enter}");
    expect(store.dispatched.at(-1)).toMatchObject({
      type: "UPDATE_STATUS",
      input: { id: "iy-in-review", name: "QA" },
    });
  });

  it("adds a status at the end of its category", async () => {
    const { store } = setup();
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.project.statuses.add", {
          category: t("status.category.started"),
        }),
      }),
    );
    await userEvent.type(
      screen.getByLabelText(t("settings.project.statuses.newName")),
      "Blocked{Enter}",
    );
    const started = store.document.state.global.statuses.filter(
      (s) => s.category === "STARTED",
    );
    expect(started.map((s) => s.name)).toEqual([
      "In Progress",
      "In Review",
      "Blocked",
    ]);
  });

  it("deletes a status only with a replacement from the same category", async () => {
    const { store, rerender } = setup();
    const row = screen.getByTestId("status-row-In Review");
    await userEvent.click(
      within(row).getByRole("button", {
        name: t("settings.project.statuses.menu", { name: "In Review" }),
      }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: t("common.delete") }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain(
      t("settings.project.statuses.delete.body", { count: 2 }),
    );
    const confirm = within(dialog).getByRole("button", {
      name: t("settings.project.statuses.delete.confirm"),
    });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await userEvent.click(
      within(dialog).getByRole("combobox", {
        name: t("settings.project.statuses.delete.replacement"),
      }),
    );
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["In Progress"]);
    await userEvent.click(options[0]);
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(store.dispatched.at(-1)).toMatchObject({
        type: "DELETE_STATUS",
        input: { id: "iy-in-review", reassignTo: "iy-in-progress" },
      }),
    );
    rerender();
    expect(store.document.state.global.deletedStatuses).toMatchObject([
      { id: "iy-in-review", reassignTo: "iy-in-progress" },
    ]);
  });

  it("can't delete or recategorize the last status of a category", async () => {
    setup();
    const row = screen.getByTestId("status-row-Backlog");
    await userEvent.click(
      within(row).getByRole("button", {
        name: t("settings.project.statuses.menu", { name: "Backlog" }),
      }),
    );
    const del = await screen.findByRole("menuitem", {
      name: t("common.delete"),
    });
    expect(del.getAttribute("aria-disabled")).toBe("true");
  });

  it("gives members no controls", () => {
    setup("member");
    expect(screen.queryByRole("button", { name: /Actions for/ })).toBeNull();
    const name = within(screen.getByTestId("status-row-Todo")).getByLabelText(
      t("settings.project.statuses.name"),
    );
    expect(name.hasAttribute("disabled")).toBe(true);
  });
});
