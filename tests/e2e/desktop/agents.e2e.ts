// Account → Your agents (10 "Pairing", criteria 25 and 26) on the desktop
// host: one agent paired through the product and the real `issueyard-mcp
// pair` works in two workspaces, keeps a separate access level in each,
// sees only the projects picked for it until it gets all projects, and once
// removed from one stops there while the other keeps working. Workspace →
// Agents lists it without pairing anything.
import type { Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  AgentClient,
  loadConnections,
} from "../../../packages/agent-client/src/index.js";
import { formatDate, t } from "../../../ui/strings/index.js";
import { projectRoot } from "../../desktop/stack.js";
import { expect, test } from "./fixture.js";
import { anotherProject, firstProject, onboard } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "agents" } });

const SCREENS = path.join(projectRoot, ".ph", "screens", "agents");
const BIN = path.join(projectRoot, "packages/mcp-bridge/bin.mjs");
const LABEL = "Claude Code on e2e-laptop";

async function createWorkspace(page: Page, name: string) {
  await page.getByRole("button", { name: t("switcher.open") }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("switcher.create") })
    .click();
  const dialog = page.getByRole("dialog", { name: t("switcher.createTitle") });
  await dialog.getByLabel(t("onboarding.workspace.name")).fill(name);
  await dialog
    .getByRole("button", { name: t("onboarding.workspace.create") })
    .click();
  await page.waitForURL(new RegExp(`/${name.toLowerCase()}$`));
}

/** Runs `issueyard-mcp pair` with the code; resolves the fingerprint it prints, then its exit. */
function pair(serverUrl: string, code: string, configDir: string) {
  const child = spawn(
    process.execPath,
    [
      BIN,
      "pair",
      serverUrl,
      "--code",
      code,
      "--config-dir",
      configDir,
      "--poll-ms",
      "300",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  const fingerprint = new Promise<string>((resolve, reject) => {
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      const shown = /fingerprint is (\S{8})\./.exec(stderr);
      if (shown) resolve(shown[1]);
    });
    child.on("close", () => reject(new Error(`pair exited: ${stderr}`)));
  });
  const exited = new Promise<number | null>((resolve) =>
    child.on("close", resolve),
  );
  return {
    fingerprint,
    exited,
    stdout: () => stdout,
    stderr: () => stderr,
    kill: () => child.kill(),
  };
}

test(
  "one agent paired under Your agents works in two workspaces, with an access level in each, and stops only where it was removed",
  { tag: "@slow" },
  async ({ page, desktop }) => {
    test.setTimeout(240_000);
    const configDir = mkdtempSync(path.join(tmpdir(), "iy-e2e-agent-"));
    try {
      await onboard(page, "owner", "Acme");
      await firstProject(page, "Tracker", "IY");
      await anotherProject(page, "acme", "Website", "WEB");
      await createWorkspace(page, "Beta");
      await firstProject(page, "Operations", "OPS");

      // The account section, not the workspace one, pairs agents.
      await page.goto("/beta/settings/agents");
      await expect(page.getByRole("main")).toContainText(
        t("settings.agents.description"),
      );
      await expect(
        page.getByRole("button", { name: t("settings.agents.pair") }),
      ).toHaveCount(0);

      await page.goto("/acme/settings/my-agents");
      await page
        .getByRole("button", { name: t("settings.agents.pair") })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByRole("button", { name: t("settings.agents.pairCode") })
        .click();
      await dialog
        .getByRole("button", { name: t("settings.agents.pairNoCode.create") })
        .click();
      await dialog.getByLabel(t("settings.agents.label")).fill(LABEL);
      // Every workspace the member owns is picked already.
      await expect(page.getByRole("checkbox", { name: "Acme" })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: "Beta" })).toBeChecked();
      const acmeProjects = page
        .getByRole("group", { name: "Acme" })
        .getByRole("button", { name: t("settings.agents.projects") });
      await expect(acmeProjects).toHaveText(t("settings.agents.projects.all"));
      await acmeProjects.click();
      await page.getByRole("menuitemcheckbox", { name: /^Tracker/ }).click();
      await page.keyboard.press("Escape");
      await expect(acmeProjects).toHaveText("Tracker");
      await page
        .getByRole("combobox", { name: t("settings.agents.keyDays") })
        .click();
      await page
        .getByRole("option", {
          name: t("settings.agents.keyDays.days", { count: 90 }),
        })
        .click();
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: path.join(SCREENS, "pair-form.png"),
        animations: "disabled",
      });
      await page
        .getByRole("button", { name: t("settings.agents.continue") })
        .click();
      const code = (await page.getByTestId("pairing-code").textContent())!;
      await page
        .getByRole("button", { name: t("settings.agents.showCommand") })
        .click();
      await expect(page.getByTestId("pair-command")).toHaveText(
        `issueyard-mcp pair ${desktop.stack.switchboardUrl} --code ${code.trim()}`,
      );

      const bridge = pair(desktop.stack.switchboardUrl, code.trim(), configDir);
      try {
        const fingerprint = await bridge.fingerprint;
        await expect(dialog).toContainText(
          t("settings.agents.request", {
            label: LABEL,
            fingerprint,
            workspaces: "Acme and Beta",
          }),
        );
        await page
          .getByLabel(t("settings.agents.fingerprint"))
          .fill(fingerprint);
        const [renownTab] = await Promise.all([
          page.context().waitForEvent("page"),
          page
            .getByRole("button", { name: t("settings.agents.approve") })
            .click(),
        ]);
        await renownTab
          .getByRole("button", { name: "Approve as owner" })
          .click();
        await expect(
          renownTab.getByRole("heading", { name: "Approved" }),
        ).toBeVisible();
        await renownTab.close();
        await expect(dialog).toContainText(
          t("settings.agents.approved", { label: LABEL }),
        );
        await dialog
          .getByRole("button", { name: t("settings.agents.renewDone") })
          .click();
        // Renown signed the key for the 90 days the form asked for.
        await page.getByRole("button", { name: LABEL }).click();
        await expect(page.getByRole("main")).toContainText(
          t("settings.myAgents.keyExpires", {
            fingerprint,
            when: formatDate(
              new Date(Date.now() + 90 * 86_400_000),
              new Date(),
            ),
          }),
        );
        expect(await bridge.exited, bridge.stderr()).toBe(0);
      } finally {
        bridge.kill();
      }
      expect(JSON.parse(bridge.stdout())).toMatchObject({
        mcpServers: {
          issueyard: { args: expect.arrayContaining(["serve", "--workspace"]) },
        },
      });

      const [connection] = loadConnections({ configDir });
      expect(connection.workspaces.map((entry) => entry.slug).sort()).toEqual([
        "acme",
        "beta",
      ]);
      const clientFor = (slug: string) =>
        AgentClient.open(
          { configDir },
          connection,
          connection.workspaces.find((entry) => entry.slug === slug)!,
        );
      const acme = await clientFor("acme");
      const beta = await clientFor("beta");
      for (const [client, slug] of [
        [acme, "acme"],
        [beta, "beta"],
      ] as const)
        expect(
          (await client.callTool("iy_workspace_get", {})).structuredContent,
        ).toMatchObject({ slug });

      // Acme was limited to Tracker: Website looks missing until the
      // paired agent gets all projects back.
      expect(
        (await acme.callTool("iy_workspace_get", {})).structuredContent,
      ).toMatchObject({ projects: [expect.objectContaining({ key: "IY" })] });
      const hidden = await acme.callTool("iy_issue_create", {
        title: "Outside the grant",
        project: "WEB",
      });
      expect(hidden.structuredContent).toMatchObject({
        code: "not_found",
        details: { kind: "project" },
      });

      await page.reload();
      const agent = page.getByRole("group", { name: LABEL });
      await agent.getByRole("button", { name: LABEL }).click();
      const pairedProjects = agent
        .getByRole("group", { name: "Acme" })
        .getByRole("button", { name: t("settings.agents.projects") });
      await expect(pairedProjects).toHaveText("Tracker");
      await pairedProjects.click();
      await page
        .getByRole("menuitemcheckbox", {
          name: t("settings.agents.projects.all"),
        })
        .click();
      await page.keyboard.press("Escape");
      await expect(pairedProjects).toHaveText(
        t("settings.agents.projects.all"),
      );
      await expect(async () => {
        const widened = await acme.callTool("iy_issue_create", {
          title: "In Website once allowed",
          project: "WEB",
        });
        expect(widened.isError).toBeFalsy();
      }).toPass({ timeout: 20_000 });

      // Read-only in Beta only.
      const betaGrant = agent.getByRole("group", { name: "Beta" });
      await betaGrant.getByLabel(t("settings.agents.access")).click();
      await page
        .getByRole("option", { name: t("settings.agents.access.readOnly") })
        .click();
      await expect(async () => {
        const write = await beta.callTool("iy_issue_create", {
          title: "Read-only here",
          project: "OPS",
        });
        expect(write.structuredContent).toMatchObject({
          code: "denied",
          details: { reason: "access_level" },
        });
      }).toPass({ timeout: 20_000 });
      const allowed = await acme.callTool("iy_issue_create", {
        title: "Written by the agent",
        project: "IY",
      });
      expect(allowed.isError).toBeFalsy();
      await page.screenshot({ path: path.join(SCREENS, "your-agents.png") });

      // Removed from Acme, it stops there and keeps working in Beta.
      await agent
        .getByRole("button", {
          name: t("settings.myAgents.more", { workspace: "Acme" }),
        })
        .click();
      await page
        .getByRole("menuitem", { name: t("settings.myAgents.remove") })
        .click();
      await page
        .getByRole("dialog", {
          name: t("settings.myAgents.removeTitle", { workspace: "Acme" }),
        })
        .getByRole("button", { name: t("settings.myAgents.removeConfirm") })
        .click();
      await expect(agent).toContainText(
        t("settings.myAgents.removedFrom", { workspaces: "Acme" }),
      );
      await expect(async () => {
        const after = await acme.callTool("iy_workspace_get", {});
        expect(after.structuredContent).toMatchObject({
          code: "denied",
          details: { reason: "revoked" },
        });
      }).toPass({ timeout: 20_000 });
      expect(
        (await beta.callTool("iy_workspace_get", {})).structuredContent,
      ).toMatchObject({ slug: "beta" });

      await page.goto("/beta/settings/agents");
      await expect(page.getByTestId("agent-row")).toContainText(LABEL);
      await page.screenshot({
        path: path.join(SCREENS, "workspace-agents.png"),
      });
    } finally {
      rmSync(configDir, { recursive: true, force: true });
    }
  },
);
