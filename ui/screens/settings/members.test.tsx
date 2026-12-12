// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StartContext } from "../../lib/start/context.js";
import { checkMembershipStatus } from "../../lib/start/membership-status.js";
import type {
  WorkspaceAction,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import {
  ALICE,
  BOB,
  documentStore,
  workspace,
  workspaceData,
} from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { CreateProjectDialog } from "../project/create-project-dialog.js";
import { WorkspaceGeneral } from "./workspace-general.js";
import { WorkspaceMembers } from "./workspace-members.js";

vi.mock("sonner", () => ({ toast: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.mocked(toast).mockClear();
});

const rolesOf =
  (map: Record<string, "owner" | "admin" | "member" | "guest">) =>
  (address: string) =>
    map[address] ?? null;

function trusted(api: FakeIndexApi, on: boolean) {
  api.serverInfo = () =>
    Promise.resolve({
      version: "1.0.0",
      minimumClientVersion: "1.0.0",
      appKey: "did:key:bot",
      trustedTeamMode: on,
    });
}

const team = () =>
  workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });

async function openMore(name: string) {
  await userEvent.click(
    screen.getByRole("button", { name: t("members.more", { name }) }),
  );
  return (await screen.findAllByRole("menuitem")).map(
    (item) => item.textContent,
  );
}

const optionsOf = (name: string) =>
  within(screen.getByLabelText(t("members.roleOf", { name })))
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("Workspace → Members roles", () => {
  it("changes a role through setRole, and offers Owner to an owner only", async () => {
    const api = new FakeIndexApi();
    const ws = team();
    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={api}
      />,
    );
    expect(optionsOf("bob")).toEqual([
      t("role.owner"),
      t("role.admin"),
      t("role.member"),
      t("role.guest"),
    ]);
    fireEvent.change(
      screen.getByLabelText(t("members.roleOf", { name: "bob" })),
      {
        target: { value: "admin" },
      },
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "setRole",
        input: { workspaceId: ws.header.id, address: BOB, role: "ADMIN" },
      }),
    );
    cleanup();

    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "admin" })}
        role="admin"
        me={BOB}
        api={api}
      />,
    );
    expect(optionsOf("alice")).toEqual([t("role.owner")]);
    expect(
      screen
        .getByLabelText(t("members.roleOf", { name: "alice" }))
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: `${t("members.remove")} alice` }),
    ).toBeNull();
    expect(optionsOf("bob")).not.toContain(t("role.owner"));
  });

  it("shows a refused role change, and is read-only for a member", async () => {
    const api = new FakeIndexApi();
    api.failNext("setRole", "LAST_OWNER");
    const ws = team();
    const { unmount } = render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={api}
      />,
    );
    fireEvent.change(
      screen.getByLabelText(t("members.roleOf", { name: "alice" })),
      { target: { value: "admin" } },
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("LAST_OWNER"),
    );
    unmount();

    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="member"
        me={BOB}
        api={api}
      />,
    );
    expect(
      screen.queryByLabelText(t("members.roleOf", { name: "bob" })),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: t("members.more", { name: "bob" }),
      }),
    ).toBeNull();
  });

  it("removes a member after confirmation and shows the owner's refusal", async () => {
    const api = new FakeIndexApi();
    const ws = team();
    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={api}
      />,
    );
    await openMore("bob");
    await userEvent.click(
      screen.getByRole("menuitem", { name: t("members.removeFromWorkspace") }),
    );
    expect(api.calls.some((call) => call.method === "removeMember")).toBe(
      false,
    );
    api.failNext("removeMember", "MEMBER_NOT_FOUND");
    await userEvent.click(
      screen.getByRole("button", { name: t("members.remove.confirm") }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("MEMBER_NOT_FOUND"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("members.remove.confirm") }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "removeMember",
        input: { workspaceId: ws.header.id, address: BOB },
      }),
    );
  });

  it("locks the only owner's role and offers no Remove for them, until a second owner exists", async () => {
    const api = new FakeIndexApi();
    const ws = team();
    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={api}
      />,
    );
    const alice = screen.getByLabelText(t("members.roleOf", { name: "alice" }));
    expect(alice).toHaveProperty("disabled", true);
    expect(alice.getAttribute("title")).toBe(t("members.lastOwner"));
    expect(await openMore("alice")).toEqual([t("members.copyAddress")]);
    cleanup();

    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "owner" })}
        role="owner"
        me={ALICE}
        api={api}
      />,
    );
    expect(
      screen.getByLabelText(t("members.roleOf", { name: "alice" })),
    ).toHaveProperty("disabled", false);
    expect(await openMore("alice")).toEqual([
      t("members.copyAddress"),
      t("members.removeFromWorkspace"),
    ]);
  });

  it("shows no address in a row, copies it from More, and marks a member with no name", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const ws = workspace({
      members: [
        { address: ALICE, handle: "alice", displayName: "Alice Liddell" },
        { address: BOB, handle: BOB.slice(2, 8) },
      ],
    });
    render(
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={new FakeIndexApi()}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(rows[0].textContent).toContain("Alice Liddell");
    expect(rows[0].textContent).toContain("@alice");
    expect(rows[0].textContent).not.toContain(ALICE.slice(0, 6));
    expect(rows[0].textContent).not.toContain(t("members.noName"));
    const short = `${BOB.slice(0, 6)}…${BOB.slice(-4)}`;
    expect(rows[1].textContent).toContain(short);
    expect(rows[1].textContent).toContain(t("members.noName"));
    await openMore(short);
    await userEvent.click(
      screen.getByRole("menuitem", { name: t("members.copyAddress") }),
    );
    expect(writeText).toHaveBeenCalledWith(BOB);
  });
});

describe("trusted-team mode in the UI", () => {
  // AC 12-14
  it("shows the advisory banner and no Guest role, and hides the Restricted switch; without it none of the three applies", async () => {
    const api = new FakeIndexApi();
    const ws = team();
    const members = (on: boolean) => (
      <WorkspaceMembers
        workspace={ws}
        roleFor={rolesOf({ [ALICE]: "owner", [BOB]: "member" })}
        role="owner"
        me={ALICE}
        api={api}
        trustedTeam={on}
      />
    );
    const { rerender } = render(members(true));
    expect(screen.getByRole("note").textContent).toBe(
      t("members.trustedBanner"),
    );
    expect(optionsOf("bob")).not.toContain(t("role.guest"));
    rerender(members(false));
    expect(screen.queryByRole("note")).toBeNull();
    expect(optionsOf("bob")).toContain(t("role.guest"));
    cleanup();

    const dialog = (client: FakeIndexApi) =>
      render(
        <CreateProjectDialog
          open
          onOpenChange={() => undefined}
          api={client}
          workspaceId="ws"
          onCreated={() => undefined}
        />,
      );
    trusted(api, true);
    dialog(api);
    await waitFor(() =>
      expect(
        screen.queryByRole("switch", { name: t("project.create.restricted") }),
      ).toBeNull(),
    );
    cleanup();

    const open = new FakeIndexApi();
    trusted(open, false);
    dialog(open);
    expect(
      await screen.findByRole("switch", {
        name: t("project.create.restricted"),
      }),
    ).toBeTruthy();
  });

  it("creates a restricted project when the switch is on, and a plain one otherwise", async () => {
    const api = new FakeIndexApi();
    render(
      <CreateProjectDialog
        open
        onOpenChange={() => undefined}
        api={api}
        workspaceId="ws"
        onCreated={() => undefined}
      />,
    );
    await userEvent.type(
      screen.getByLabelText(t("project.create.name")),
      "Secrets",
    );
    await userEvent.click(
      await screen.findByRole("switch", {
        name: t("project.create.restricted"),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("project.create.submit") }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toEqual({
        method: "createProject",
        input: {
          workspaceId: "ws",
          key: "SECR",
          name: "Secrets",
          restricted: true,
        },
      }),
    );
  });
});

describe("Workspace → General: leaving and deleting", () => {
  const general = (
    role: "owner" | "admin" | "member",
    api: FakeIndexApi,
    onGone = () => undefined,
  ) => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace({ name: "Acme", slug: "acme" }),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, role)}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role={role}
          dispatch={store.dispatch}
          api={api}
          onGone={onGone}
        />
      </WorkspaceProvider>,
    );
    return store.document.header.id;
  };

  // AC 04-13
  it("leaves after confirmation, tells the home, and names the last owner's refusal", async () => {
    const api = new FakeIndexApi();
    const onGone = vi.fn();
    const id = general("member", api, onGone);
    expect(
      screen.queryByRole("button", { name: t("workspace.delete.open") }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.open") }),
    );
    api.failNext("leaveWorkspace", "LAST_OWNER");
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.confirm") }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("LAST_OWNER"),
    );
    expect(onGone).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.confirm") }),
    );
    await waitFor(() => expect(onGone).toHaveBeenCalled());
    expect(
      api.calls
        .map((call) => call.method)
        .filter((m) => /Workspace|Membership/.test(m)),
    ).toEqual(["leaveWorkspace", "leaveWorkspace", "removeMembership"]);
    expect(api.calls.at(-1)).toEqual({
      method: "removeMembership",
      input: { workspaceId: id },
    });
  });

  it("deletes only after the owner types the slug", async () => {
    const api = new FakeIndexApi();
    const onGone = vi.fn();
    const id = general("owner", api, onGone);
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.delete.open") }),
    );
    const confirm = screen.getByRole("button", {
      name: t("workspace.delete.confirm"),
    });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await userEvent.type(
      screen.getByLabelText(t("workspace.delete.typeSlug", { slug: "acme" })),
      "acme",
    );
    await userEvent.click(confirm);
    await waitFor(() => expect(onGone).toHaveBeenCalled());
    expect(
      api.calls.find((call) => call.method === "deleteWorkspace")?.input,
    ).toEqual({ workspaceId: id, confirmSlug: "acme" });
  });

  it("offers Delete to owners only", () => {
    general("admin", new FakeIndexApi());
    expect(
      screen.queryByRole("button", { name: t("workspace.delete.open") }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: t("workspace.leave.open") }),
    ).toBeTruthy();
  });

  it("disables Leave for the only owner and says why", () => {
    const store = documentStore<WorkspaceDocument, WorkspaceAction>(
      Workspace,
      workspace({ name: "Acme", slug: "acme" }),
    );
    render(
      <WorkspaceProvider data={workspaceData(store.document, "owner")}>
        <WorkspaceGeneral
          workspace={store.document}
          projects={[]}
          role="owner"
          lastOwner
          dispatch={store.dispatch}
          api={new FakeIndexApi()}
        />
      </WorkspaceProvider>,
    );
    expect(
      screen.getByRole("button", { name: t("workspace.leave.open") }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByText(t("workspace.leave.lastOwner", { name: "Acme" })),
    ).toBeTruthy();
  });
});

describe("start-up membership check", () => {
  const context = (api: FakeIndexApi): StartContext => ({
    api,
    apiFor: () => api,
    devices: [],
    homeUrl: null,
    local: undefined,
    localOrigin: undefined,
    memberships: [
      {
        id: "m1",
        workspaceId: "ws-gone",
        driveId: "drive-gone",
        ownerUrl: "https://home.example",
        slug: "acme",
        name: "Acme",
        joinedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "m2",
        workspaceId: "ws-kept",
        driveId: "drive-kept",
        ownerUrl: "https://home.example",
        slug: "kept",
        name: "Kept",
        joinedAt: "2026-12-01T00:00:00.000Z",
      },
    ],
  });

  // AC 04-13
  it("tells a removed member, leaves the home's registry and detaches the replica", async () => {
    const api = new FakeIndexApi();
    api.membersFake.statuses.set("ws-gone", { state: "REMOVED" });
    api.membersFake.statuses.set("ws-kept", {
      state: "MEMBER",
      slug: "kept",
      name: "Kept",
    });
    await checkMembershipStatus(context(api));
    expect(vi.mocked(toast).mock.calls).toEqual([
      [t("members.status.removed", { name: "Acme" })],
    ]);
    expect(
      api.calls.filter(
        (call) =>
          /Membership$|Replica$/.test(call.method) &&
          call.method !== "membershipStatus",
      ),
    ).toEqual([
      { method: "removeMembership", input: { workspaceId: "ws-gone" } },
      { method: "detachReplica", input: { driveId: "drive-gone" } },
    ]);
  });

  // AC 04-13
  it("tells the member of a deleted workspace, and says nothing for an unknown one", async () => {
    const api = new FakeIndexApi();
    api.membersFake.statuses.set("ws-gone", { state: "DELETED" });
    await checkMembershipStatus(context(api));
    expect(vi.mocked(toast).mock.calls).toEqual([
      [t("members.status.deleted", { name: "Acme" })],
    ]);
  });
});
