import { firstProject, createIssue } from "./workspace.js";
import type { Page } from "@playwright/test";
import { expect } from "vitest";
import type { Tracker } from "../harness/tracker/index.js";
import { t } from "../../ui/strings/index.js";
import { installAndDiscover, type serveConnect } from "./site.js";

type Site = Awaited<ReturnType<typeof serveConnect>>;

async function cloudWorkspace(page: Page, site: Site, slug: string) {
  await page.goto(site.origin + "/onboarding");
  await page.getByRole("button", { name: "Sign in with Renown" }).click();
  await page.getByRole("button", { name: "Sign in as alice" }).click();
  await page.getByLabel("Your name", { exact: false }).first().fill("Alice");
  await page
    .getByRole("button", { name: /Continue/ })
    .first()
    .click();
  await page.getByLabel(t("onboarding.workspace.name")).fill(slug);
  await page
    .getByRole("button", { name: t("onboarding.workspace.create") })
    .click();
  await firstProject(page);
  await createIssue(page, "Only in " + slug, false);
}

async function installedWorkspace(page: Page, site: Site, slug: string) {
  await installAndDiscover(page, site, "alice");
  await page.getByText("Create a workspace", { exact: true }).click();
  await page.getByLabel("Workspace name").fill(slug);
  await page.getByRole("button", { name: "Create and open" }).click();
  await firstProject(page);
  await createIssue(page, "Only in " + slug, false);
}

/** Start with an actual user's new organization. Only inspect the owner's
 * data here. Project creation, signing and upload all go through the UI. */
export async function createInBrowser(
  page: Page,
  tracker: Tracker,
  site: Site,
  slug: string,
  installed: boolean,
) {
  page.setDefaultTimeout(60000);
  await (installed ? installedWorkspace : cloudWorkspace)(page, site, slug);
  const alice = await tracker.identity("alice");
  const { data, errors } = await tracker.call<{
    myMemberships: { workspaceId: string; driveId: string; slug: string }[];
  }>("{ myMemberships { workspaceId driveId slug } }", {}, alice);
  expect(errors).toEqual([]);
  const found = data!.myMemberships.filter((m) => m.slug === slug);
  expect(found).toHaveLength(1);
  const membership = found[0];
  const read = tracker.switchboard.client.read;
  const workspace = (await read.get(membership.workspaceId))
    .state as unknown as {
    global: {
      rosters: Record<string, string>;
      projects: { driveId: string; projectId: string }[];
    };
  };
  expect(workspace.global.projects).toHaveLength(1);
  const [project] = workspace.global.projects;
  expect(project.driveId).toBe(membership.driveId);
  const query = async () => {
    const { results } = await read.find({ type: "issueyard/issue" });
    return results.filter((d) => {
      const { global: issue } = d.state as unknown as {
        global: { title: string; projectId: string; number?: number };
      };
      return (
        issue.projectId === project.projectId &&
        issue.title === "Only in " + slug &&
        issue.number === 1
      );
    });
  };
  await expect.poll(query, { timeout: 60000 }).toHaveLength(1);
  const [issue] = await query();
  return {
    ws: { ...membership, rosters: workspace.global.rosters },
    id: issue.header.id,
  };
}
