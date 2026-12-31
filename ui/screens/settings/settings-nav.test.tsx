// @vitest-environment happy-dom
// AC 12-22
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "../../components/ui/sidebar.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { Role, WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { project, workspace, workspaceData } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import {
  settingsLocation,
  SettingsNav,
  settingsRowActive,
} from "./settings-nav.js";

const host = vi.hoisted(() => ({ drivesUrl: undefined as string | undefined }));

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useDefaultDrivesUrl: () => host.drivesUrl,
  useRenownAuth: () => ({ address: undefined }),
}));

afterEach(() => {
  cleanup();
  host.drivesUrl = undefined;
  vi.unstubAllGlobals();
});

function data(role: Role = "owner"): WorkspaceData {
  return {
    ...workspaceData(workspace(), role),
    projects: [project({ key: "IY", name: "Tracker" })],
  };
}

function show(path: string, role: Role = "owner") {
  renderInRouter(
    <SidebarProvider>
      <WorkspaceProvider data={data(role)}>
        <SettingsNav />
      </WorkspaceProvider>
    </SidebarProvider>,
    path,
  );
}

/** The links of the nav, as `name → href`, without the marks screen readers skip. */
async function links() {
  await screen.findByRole("link", {
    name: t("settings.back", { name: "Acme" }),
  });
  return screen.getAllByRole("link").map((link) => {
    const copy = link.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[aria-hidden]").forEach((mark) => mark.remove());
    return `${copy.textContent} → ${link.getAttribute("href")}`;
  });
}

describe("settings back link", () => {
  it("names the workspace, not the slug", async () => {
    show("/acme/settings/general");
    const link = await screen.findByRole("link", {
      name: t("settings.back", { name: "Acme" }),
    });
    expect(link.getAttribute("href")).toBe("/acme");
    expect(screen.queryByRole("link", { name: "Back to acme" })).toBeNull();
  });

  it("names the project, not the key", async () => {
    show("/acme/IY/settings/general");
    const link = await screen.findByRole("link", {
      name: t("settings.back", { name: "Tracker" }),
    });
    expect(link.getAttribute("href")).toBe("/acme/IY");
    expect(screen.queryByRole("link", { name: "Back to IY" })).toBeNull();
  });
});

// AC 12-24
describe("the workspace door", () => {
  it("lists the workspace's sections, then your profile there, then the way to your account", async () => {
    show("/acme/settings/general");
    expect(await links()).toEqual([
      "Back to Acme → /acme",
      `${t("settings.general")} → /acme/settings/general`,
      `${t("settings.members")} → /acme/settings/members`,
      `${t("settings.invites")} → /acme/settings/invites`,
      `${t("settings.agents")} → /acme/settings/agents`,
      `${t("settings.github")} → /acme/settings/github`,
      `${t("settings.projects")} → /acme/settings/projects`,
      `${t("settings.profile")} → /acme/settings/profile`,
      `${t("settings.cross.account.link")} → /acme/settings/preferences`,
    ]);
    expect(
      screen.getByText(t("settings.group.member", { name: "Acme" })),
    ).toBeTruthy();
  });

  it("keeps Invites & roles from a member, who only sees a permission note there, but not GitHub", async () => {
    show("/acme/settings/members", "member");
    const shown = await links();
    expect(shown).not.toContain(
      `${t("settings.invites")} → /acme/settings/invites`,
    );
    expect(shown).toContain(`${t("settings.github")} → /acme/settings/github`);
  });

  it("keeps GitHub from a guest, who can't connect an account", async () => {
    show("/acme/settings/members", "guest");
    expect(await links()).not.toContain(
      `${t("settings.github")} → /acme/settings/github`,
    );
  });

  it("is the door Your profile opens in", async () => {
    show("/acme/settings/profile", "member");
    const shown = await links();
    expect(shown).toContain(
      `${t("settings.general")} → /acme/settings/general`,
    );
    expect(shown).not.toContain(
      `${t("settings.preferences")} → /acme/settings/preferences`,
    );
  });
});

// AC 12-24
describe("the account door", () => {
  it("lists what follows the account, then this computer's, then the way back to the workspace", async () => {
    show("/acme/settings/my-agents");
    expect(await links()).toEqual([
      "Back to Acme → /acme",
      `${t("settings.preferences")} → /acme/settings/preferences`,
      `${t("settings.notifications")} → /acme/settings/notifications`,
      `${t("settings.myAgents")} → /acme/settings/my-agents`,
      `${t("settings.devices")} → /acme/settings/devices`,
      `${t("settings.appearance")} → /acme/settings/appearance`,
      `${t("settings.about")} → /acme/settings/about`,
      `${t("settings.cross.workspace.link", { name: "Acme" })} → /acme/settings/general`,
    ]);
    expect(screen.getByText(t("settings.group.device"))).toBeTruthy();
  });

  it("offers Backup & restore in the desktop app, to an owner", async () => {
    host.drivesUrl = "http://localhost:7879/d/acme";
    vi.stubGlobal("phDesktop", {
      pickBackupFolder: () => Promise.resolve(null),
      restartStack: () => Promise.resolve(),
    });
    show("/acme/settings/about");
    expect(await links()).toContain(
      `${t("settings.backup")} → /acme/settings/backup`,
    );
    cleanup();
    show("/acme/settings/about", "admin");
    expect(await links()).not.toContain(
      `${t("settings.backup")} → /acme/settings/backup`,
    );
  });
});

describe("the sidebar's Settings row", () => {
  it("is current in the workspace door and project settings, not in the account door", () => {
    const at = (path: string) => settingsRowActive(settingsLocation(path));
    expect(at("/acme/settings/general")).toBe(true);
    expect(at("/acme/settings/profile")).toBe(true);
    expect(at("/acme/IY/settings/labels")).toBe(true);
    expect(at("/acme/settings/preferences")).toBe(false);
    expect(at("/acme/settings/backup")).toBe(false);
    expect(at("/acme/inbox")).toBe(false);
  });
});
