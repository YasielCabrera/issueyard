// @vitest-environment happy-dom
// The account menu (12 §4.1) opens the account door of settings.
import { cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectDocument } from "../lib/workspace.js";
import { WorkspaceProvider } from "../lib/workspace-context.js";
import {
  ALICE,
  project,
  workspace,
  workspaceData,
} from "../screens/testing/documents.js";
import { renderInRouter } from "../screens/testing/render.js";
import { t } from "../strings/index.js";
import { AccountMenu } from "./account-menu.js";

const auth = vi.hoisted(() => ({ address: undefined as string | undefined }));
const connections = vi.hoisted(() => ({
  states: [] as { state: string; requiresAuth?: boolean }[],
}));

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useRenownAuth: () => ({ address: auth.address, openProfile: () => {} }),
  useTheme: () => ({ theme: "light", isSystem: true, setTheme: () => {} }),
  useConnectionStates: () =>
    new Map(connections.states.map((s, i) => [`remote-${i}`, s])),
}));

afterEach(() => {
  cleanup();
  auth.address = undefined;
  connections.states = [];
});

async function open(options: {
  workspace: boolean;
  projects?: ProjectDocument[];
}) {
  const menu = <AccountMenu trigger={<button>{t("account.menu")}</button>} />;
  const data = workspaceData(workspace({ name: "Acme", slug: "acme" }));
  data.projects = options.projects ?? [];
  renderInRouter(
    options.workspace ? (
      <WorkspaceProvider data={data}>{menu}</WorkspaceProvider>
    ) : (
      menu
    ),
    "/acme",
  );
  await userEvent.click(
    await screen.findByRole("button", { name: t("account.menu") }),
  );
  return screen.findByRole("menu");
}

const settingsItems = () =>
  (["account.settings", "account.notifications", "account.agents"] as const)
    .map((key) => screen.queryByRole("menuitem", { name: t(key) }))
    .map((item) => item?.getAttribute("href") ?? null);

describe("the account menu", () => {
  it("opens Account settings, Notifications and Your agents of the open workspace", async () => {
    auth.address = ALICE;
    await open({ workspace: true });
    expect(settingsItems()).toEqual([
      "/acme/settings/preferences",
      "/acme/settings/notifications",
      "/acme/settings/my-agents",
    ]);
    expect(
      screen.getByRole("menuitem", { name: t("account.copyAddress") }),
    ).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: t("account.signOut") }),
    ).toBeTruthy();
  });

  it("offers no settings without an open workspace, or signed out", async () => {
    auth.address = ALICE;
    await open({ workspace: false });
    expect(settingsItems()).toEqual([null, null, null]);
    cleanup();
    auth.address = undefined;
    await open({ workspace: true });
    expect(settingsItems()).toEqual([null, null, null]);
    expect(
      screen.getByRole("menuitem", { name: t("account.signIn") }),
    ).toBeTruthy();
  });

  it("says where sync stands, signed in or out", async () => {
    auth.address = ALICE;
    await open({ workspace: true });
    expect(screen.getByText(t("sync.synced"))).toBeTruthy();
    expect(
      screen.queryByRole("menuitem", { name: t("sync.github.review") }),
    ).toBeNull();
    cleanup();
    connections.states = [{ state: "reconnecting" }];
    auth.address = undefined;
    await open({ workspace: false });
    expect(screen.getByText(t("sync.offline"))).toBeTruthy();
  });

  it("opens the Repositories settings of the project whose GitHub sync failed", async () => {
    auth.address = ALICE;
    const failing = project({ key: "API" });
    Object.assign(failing.state.global, {
      repositories: [{ id: "r1" }, { id: "r2" }],
      syncStatus: [
        { repositoryId: "r1", lastError: "token expired" },
        { repositoryId: "r2", lastError: "token expired" },
      ],
    });
    await open({ workspace: true, projects: [project(), failing] });
    expect(
      screen.getByText(t("sync.github.failed", { count: 2 })),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("menuitem", { name: t("sync.github.review") })
        .getAttribute("href"),
    ).toBe("/acme/API/settings/repositories");
  });

  it("offers a new sign-in once when the owner refuses the credential", async () => {
    connections.states = [{ state: "error", requiresAuth: true }];
    auth.address = ALICE;
    await open({ workspace: true });
    expect(screen.getByText(t("sync.signIn"))).toBeTruthy();
    expect(
      screen.getAllByRole("menuitem", { name: t("account.signIn") }),
    ).toHaveLength(1);
    cleanup();
    auth.address = undefined;
    await open({ workspace: true });
    expect(
      screen.getAllByRole("menuitem", { name: t("account.signIn") }),
    ).toHaveLength(1);
  });
});
