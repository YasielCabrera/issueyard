// Renewing an agent (10 "Expiry and revocation") on a desktop whose own key
// expired as well: one click on Renew, and Renown's approval of both keys is
// all the owner does. The Switchboard then signs as the bot again.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../../packages/agent-client/src/index.js";
import { formatDate, t } from "../../../ui/strings/index.js";
import { expect, lapseHostKey, test } from "./fixture.js";
import { firstProject, newIssue, onboard, openNewIssue } from "./product.js";
import { graphql } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "agent-renew" } });

const LABEL = "Claude Code on e2e-laptop";
const KEY_SECONDS = 12;

test(
  "Renew approves the server's expired key and the agent's in Renown, and finishes on its own",
  { tag: "@slow" },
  async ({ page, desktop }, testInfo) => {
    test.setTimeout(180_000);
    const shot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(`${name}.png`),
        animations: "disabled",
      });
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "IY");

    const { renown } = desktop;
    const url = desktop.stack.switchboardUrl;
    const owner = await renown.identity("owner");
    const { appKey: did } = await renown.identity("owner", "agent", {
      lifetimeDays: KEY_SECONDS / 86_400,
    });
    const expired = Date.now() + KEY_SECONDS * 1000;
    const route = async <T>(name: string, body?: object): Promise<T> => {
      const response = await fetch(`${url}/api/issueyard/agents/${name}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await owner.bearerToken()}`,
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      expect(response.ok, name).toBe(true);
      return (await response.json()) as T;
    };
    type Mine = {
      workspaces: { id: string }[];
      agents: { appKey: string; expiresAt: string }[];
    };
    const { code } = await route<{ code: string }>("pair/start", { did });
    const { pairingId } = await route<{ pairingId: string }>("pairings/claim", {
      code,
      label: LABEL,
    });
    const [{ id: workspaceId }] = (await route<Mine>("mine")).workspaces;
    await graphql(url, () => owner.bearerToken())(
      "issueyard",
      "mutation ($input: ApproveAgentInput!) { approveAgent(input: $input) { id } }",
      {
        input: {
          pairingId,
          fingerprint: did.slice(-8),
          grants: [{ workspaceId, access: "ISSUES", mayPostToGitHub: false }],
        },
      },
    );

    const hostKey = await lapseHostKey(desktop);
    await expect.poll(() => Date.now()).toBeGreaterThan(expired);

    await page.goto("/acme/settings/my-agents");
    // The app asks about its own key first; Renew works without an answer.
    await page.getByRole("button", { name: t("hostKey.later") }).click();
    const serverPage = page.context().waitForEvent("page");
    await page
      .getByRole("button", { name: t("settings.agents.renew"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t("settings.agents.renewTitle", { label: LABEL }),
    });
    await expect(dialog).toContainText(t("settings.agents.renewServer"));
    await shot("server-key");

    const agentPage = serverPage.then(() =>
      page.context().waitForEvent("page"),
    );
    await (
      await serverPage
    )
      .getByRole("button", { name: "Approve as owner" })
      .click();
    await expect(dialog).toContainText(t("settings.agents.renewInRenown"));
    await shot("agent-key");
    await (
      await agentPage
    )
      .getByRole("button", { name: "Approve as owner" })
      .click();

    const until = new Date(Date.now() + 30 * 86_400_000);
    await expect(dialog).toContainText(
      t("settings.agents.renewedUntil", {
        when: formatDate(until, new Date()),
      }),
    );
    await shot("renewed");
    expect(renown.consoleApprovals.slice(1).map((each) => each.appKey)).toEqual(
      [hostKey, did],
    );
    const agent = (await route<Mine>("mine")).agents.find(
      (each) => each.appKey === did,
    );
    expect(Date.parse(agent?.expiresAt ?? "")).toBeGreaterThan(
      Date.now() + 29 * 86_400_000,
    );
    await dialog
      .getByRole("button", { name: t("settings.agents.renewDone") })
      .click();
    await expect(
      page.getByRole("button", {
        name: t("settings.agents.renew"),
        exact: true,
      }),
    ).toHaveCount(0);

    // The bot writes again: it numbers a new issue.
    await expect(page.getByText(t("hostKey.banner"))).toHaveCount(0);
    await page.goto("/acme/IY");
    await openNewIssue(page);
    await newIssue(page, "Numbered after the renewal");
    await expect(
      page.getByRole("button", { name: /^IY-1 / }).first(),
    ).toBeVisible();
  },
);
