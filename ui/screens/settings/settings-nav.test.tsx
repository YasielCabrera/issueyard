// @vitest-environment happy-dom
// AC 12-22
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SidebarProvider } from "../../components/ui/sidebar.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { SettingsNav } from "./settings-nav.js";

afterEach(cleanup);

function data(): WorkspaceData {
  return {
    driveId: "drive-1",
    slug: "acme",
    workspace: workspace({ name: "Acme", slug: "acme" }),
    projects: [project({ key: "IY", name: "Tracker" })],
    tickets: [],
    plans: [],
    me: ALICE,
    role: "owner",
    roleFor: () => "owner",
    folders: new Map(),
  };
}

function show(path: string) {
  renderInRouter(
    <SidebarProvider>
      <WorkspaceProvider data={data()}>
        <SettingsNav />
      </WorkspaceProvider>
    </SidebarProvider>,
    path,
  );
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
