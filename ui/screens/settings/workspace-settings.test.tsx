// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexApiProvider } from "../../lib/use-index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type {
  WorkspaceAction,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  documentStore,
  project,
  workspace,
  workspaceData,
} from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { renderInRouter } from "../testing/render.js";
import { driveText } from "../../strings/drive.js";
import { WorkspaceGeneral } from "./workspace-general.js";
import { WorkspaceMembers } from "./workspace-members.js";
import { WorkspaceProjects } from "./workspace-projects.js";

afterEach(cleanup);

describe("Workspace → General", () => {
  it("renames the workspace on Enter and shows Saved", async () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace(),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "owner")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="owner"
          dispatch={store.dispatch}
        />
      </WorkspaceProvider>,
    );
    const name = screen.getByLabelText(t("settings.workspace.name"));
    await userEvent.clear(name);
    await userEvent.type(name, "Acme Labs{Enter}");
    expect(store.dispatched.map((a) => a.type)).toEqual(["SET_WORKSPACE_NAME"]);
    expect(store.document.state.global.name).toBe("Acme Labs");
    expect(await screen.findByText(t("settings.saved"))).toBeTruthy();
  });

  it("shows the reducer's sentence when a name is refused", async () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace(),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "admin")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="admin"
          dispatch={store.dispatch}
        />
      </WorkspaceProvider>,
    );
    const name = screen.getByLabelText(t("settings.workspace.name"));
    fireEvent.change(name, { target: { value: "x".repeat(81) } });
    fireEvent.blur(name);
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("settings.retry"),
    );
  });

  it("is read-only for a member", () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace(),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "member")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="member"
          dispatch={store.dispatch}
        />
      </WorkspaceProvider>,
    );
    expect(
      screen
        .getByLabelText(t("settings.workspace.name"))
        .hasAttribute("disabled"),
    ).toBe(true);
    // The details and Member defaults groups each say why they are read-only.
    expect(screen.getAllByText(t("settings.adminsOnly"))).toHaveLength(2);
    expect(
      screen.queryByLabelText(t("settings.notifications.workspaceDefault")),
    ).toBeNull();
  });

  it.each([
    ["https://issues.example.org", "https://issues.example.org/d/drive-1"],
    // A replica on this computer: its address means nothing elsewhere.
    ["http://127.0.0.1:4001", undefined],
  ])("offers the drive address of %s only when it is hosted", (origin, url) => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace(),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "member")}>
        <WorkspaceGeneral
          workspace={store.document}
          driveId="drive-1"
          projects={[]}
          role="member"
          dispatch={store.dispatch}
          owner={{ api: undefined, host: new URL(origin).host, origin }}
        />
      </WorkspaceProvider>,
    );
    expect(screen.queryByText(/\/d\/drive-1$/)?.textContent).toBe(url);
    expect(
      screen.queryAllByRole("button", {
        name: driveText("drive.setup.copy"),
      }),
    ).toHaveLength(url ? 1 : 0);
  });

  it("says its settings reach everyone in the workspace", () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace({ name: "Acme" }),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "owner")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="owner"
          dispatch={store.dispatch}
        />
      </WorkspaceProvider>,
    );
    expect(
      screen.getByText(t("settings.scope.workspace", { name: "Acme" })),
    ).toBeTruthy();
  });

  it("lets an admin set the members' auto-watch default through SET_WORKSPACE_SETTINGS", async () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace(),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "admin")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="admin"
          dispatch={store.dispatch}
        />
      </WorkspaceProvider>,
    );
    screen.getByLabelText(t("settings.notifications.workspaceDefault")).click();
    await vi.waitFor(() =>
      expect(store.dispatched.map((a) => a.type)).toEqual([
        "SET_WORKSPACE_SETTINGS",
      ]),
    );
    expect(store.document.state.global.settings.autoWatch).toBe(true);
  });
});

describe("Workspace → Members", () => {
  it("lists each member with the role the rosters give, and former members", () => {
    const ws = workspace({
      members: [
        { address: ALICE, handle: "alice" },
        { address: BOB, handle: "bob" },
      ],
    });
    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={(a) => (a === ALICE ? "owner" : null)}
      />,
    );
    expect(screen.getByText(t("role.owner"))).toBeTruthy();
    expect(screen.getByText(t("role.former"))).toBeTruthy();
    expect(
      screen.getByText(t("settings.workspace.members.moveToInvite")),
    ).toBeTruthy();
  });
});

describe("Workspace → Projects", () => {
  it("creates a project with the suggested key", async () => {
    const api = new FakeIndexApi();
    renderInRouter(
      <IndexApiProvider api={api}>
        <WorkspaceProjects
          slug="acme"
          workspaceId="ws"
          projects={[project({ key: "IY" })]}
          role="admin"
          api={api}
        />
      </IndexApiProvider>,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("project.create.open") }),
    );
    await userEvent.type(
      screen.getByLabelText(t("project.create.name")),
      "Gateway Ops",
    );
    expect(screen.getByDisplayValue("GO").id).toBe("project-key");
    await userEvent.click(
      screen.getByRole("button", { name: t("project.create.submit") }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "createProject",
        input: { workspaceId: "ws", key: "GO", name: "Gateway Ops" },
      }),
    );
  });

  it("refuses a reserved key before submitting and shows DUPLICATE_KEY after", async () => {
    const api = new FakeIndexApi();
    api.failNext("createProject", "DUPLICATE_KEY");
    renderInRouter(
      <WorkspaceProjects
        slug="acme"
        workspaceId="ws"
        projects={[]}
        role="owner"
        api={api}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("project.create.open") }),
    );
    await userEvent.type(
      screen.getByLabelText(t("project.create.name")),
      "Mine",
    );
    const key = screen.getByLabelText(t("project.create.key"));
    await userEvent.clear(key);
    await userEvent.type(key, "my");
    expect(screen.getByText(t("project.create.keyReserved"))).toBeTruthy();
    await userEvent.clear(key);
    await userEvent.type(key, "IY");
    await userEvent.click(
      screen.getByRole("button", { name: t("project.create.submit") }),
    );
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
  });

  it("offers New project to admins only", async () => {
    renderInRouter(
      <WorkspaceProjects
        slug="acme"
        workspaceId="ws"
        projects={[]}
        role="member"
        api={undefined}
      />,
    );
    await screen.findByText(t("settings.projects"));
    expect(
      screen.queryByRole("button", { name: t("project.create.open") }),
    ).toBeNull();
  });
});
