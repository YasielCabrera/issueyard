// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import type { Role, WorkspaceDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, apply, project, workspace } from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { WorkspaceInvites } from "./workspace-invites.js";

afterEach(cleanup);

const WS = "ws-1";

function hosted(options: { restricted?: boolean } = {}): WorkspaceDocument {
  let document = workspace({
    members: [
      { address: ALICE, handle: "alice", displayName: "Alice" },
      { address: BOB, handle: "bob" },
    ],
  });
  document.header.id = WS;
  document.state.global.switchboard.url = "https://home.example.dev";
  if (options.restricted)
    document = apply(Workspace, document, [
      Workspace.actions.registerProject({
        entry: {
          id: "entry-1",
          projectId: "pr-secret",
          key: null,
          driveId: "drive-secret",
          restricted: true,
          rosterId: "roster-secret",
          archived: false,
        },
        at: "2026-12-01T10:00:00.000Z",
      }),
    ]);
  return document;
}

function setup(
  role: Role | null = "admin",
  options: { restricted?: boolean } = {},
) {
  const api = new FakeIndexApi();
  const secret = project({ key: "SEC", name: "Security" });
  secret.header.id = "pr-secret";
  const view = render(
    <WorkspaceInvites
      workspace={hosted(options)}
      projects={options.restricted ? [secret] : []}
      role={role}
      api={api}
      now={new Date("2026-12-05T00:00:00.000Z")}
    />,
  );
  return { api, ...view };
}

describe("Settings → Invites & roles", () => {
  // AC 04-10
  it("lists the invites of the workspace with role, uses and state, and revokes one", async () => {
    const api = new FakeIndexApi();
    api.invitesFake.seed(WS, { role: "GUEST", uses: 1, maxUses: 3 });
    api.invitesFake.seed(WS, { role: "MEMBER" });
    render(
      <WorkspaceInvites
        workspace={hosted()}
        projects={[]}
        role="admin"
        api={api}
      />,
    );
    const rows = await screen.findAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[2]).getByText(t("role.guest"))).toBeTruthy();
    expect(
      within(rows[2]).getByText(t("invites.uses", { uses: 1, max: 3 })),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", {
        name: t("invites.revoke.label", { role: t("role.member") }),
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByText(t("invites.state.revoked"))).toHaveLength(1),
    );
    expect(api.calls.find((c) => c.method === "revokeInvite")?.input).toEqual({
      workspaceId: WS,
      id: "invite-2",
    });
  });

  // AC 04-10
  it("creates a link, shows it once, and lists it", async () => {
    const { api } = setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.settings.create") }),
    );
    await userEvent.selectOptions(
      screen.getByLabelText(t("invites.dialog.role")),
      "GUEST",
    );
    const days = screen.getByLabelText(t("invites.dialog.expires"));
    await userEvent.clear(days);
    await userEvent.type(days, "14");
    await userEvent.click(
      screen.getByRole("button", { name: t("invites.dialog.submit") }),
    );
    const link = (await screen.findByLabelText(
      t("invites.dialog.copy"),
    )) as HTMLInputElement;
    expect(link.value).toMatch(/^https:\/\/app\.test\/invite\//);
    expect(api.calls.find((c) => c.method === "createInvite")?.input).toEqual({
      workspaceId: WS,
      role: "GUEST",
      projectIds: [],
      expiresInDays: 14,
      maxUses: 1,
    });
    await userEvent.click(
      screen.getByRole("button", { name: t("invites.dialog.copy") }),
    );
    expect(writeText).toHaveBeenCalledWith(link.value);
    await userEvent.click(
      screen.getByRole("button", { name: t("invites.dialog.done") }),
    );
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(2));
    expect(screen.queryByDisplayValue(link.value)).toBeNull();
  });

  // AC 04-10
  it("offers an owner role only to an owner, and the restricted projects to choose from", async () => {
    const { api } = setup("admin", { restricted: true });
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.settings.create") }),
    );
    const options = within(screen.getByLabelText(t("invites.dialog.role")))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual([
      t("role.admin"),
      t("role.member"),
      t("role.guest"),
    ]);
    await userEvent.click(screen.getByLabelText("Security"));
    await userEvent.click(
      screen.getByRole("button", { name: t("invites.dialog.submit") }),
    );
    await screen.findByLabelText(t("invites.dialog.copy"));
    expect(
      api.calls.find((c) => c.method === "createInvite")?.input,
    ).toMatchObject({ projectIds: ["pr-secret"] });
    cleanup();
    setup("owner");
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.settings.create") }),
    );
    expect(
      within(screen.getByLabelText(t("invites.dialog.role")))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toContain(t("role.owner"));
  });

  // AC 04-10
  it("offers no guest role in trusted-team mode", async () => {
    const api = new FakeIndexApi();
    api.serverInfo = () =>
      Promise.resolve({
        version: "1",
        minimumClientVersion: "1.0.0",
        appKey: "k",
        trustedTeamMode: true,
      });
    render(
      <WorkspaceInvites
        workspace={hosted()}
        projects={[]}
        role="owner"
        api={api}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.settings.create") }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByLabelText(t("invites.dialog.role")))
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).not.toContain(t("role.guest")),
    );
  });

  // AC 04-10
  it("shows a member no invites and no create button, and calls nothing", () => {
    const { api } = setup("member");
    expect(screen.getByText(t("invites.settings.adminsOnly"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("invites.settings.create") }),
    ).toBeNull();
    expect(api.calls).toEqual([]);
  });

  // AC 04-10
  it("says to move a desktop-owned workspace to a cloud home, and offers no invite", () => {
    const api = new FakeIndexApi();
    const document = workspace();
    render(
      <WorkspaceInvites
        workspace={document}
        projects={[]}
        role="owner"
        api={api}
      />,
    );
    expect(screen.getByText(t("invites.settings.desktopOwned"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("invites.settings.create") }),
    ).toBeNull();
    expect(api.calls).toEqual([]);
  });

  // AC 04-10
  it("shows the sentence of the error when creating fails", async () => {
    const { api } = setup("owner");
    await userEvent.click(
      await screen.findByRole("button", { name: t("invites.settings.create") }),
    );
    api.failNext("createInvite", "LIMIT_EXCEEDED");
    await userEvent.click(
      screen.getByRole("button", { name: t("invites.dialog.submit") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("LIMIT_EXCEEDED"),
    );
  });
});
