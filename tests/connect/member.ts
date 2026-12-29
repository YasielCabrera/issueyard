import type { IReactorClient } from "@powerhousedao/reactor";
import type { Page } from "@playwright/test";
import { expect } from "vitest";
import type { TestIdentity } from "../harness/renown/index.js";
import type { Tracker } from "../harness/tracker/index.js";

export async function signInToApp(page: Page, origin: string, account: string) {
  await page.goto(origin + "/onboarding");
  await page
    .getByRole("button", { name: "Sign in with Renown" })
    .click({ timeout: 20000 });
  await page.getByRole("button", { name: "Sign in as " + account }).click();
  const name = page.getByLabel("Your name", { exact: false }).first();
  await name
    .or(page.getByText("All issues", { exact: true }).first())
    .first()
    .waitFor();
  if (await name.isVisible()) {
    await name.fill("Member");
    await page
      .getByRole("button", { name: /Continue/ })
      .first()
      .click();
  }
  await page.getByText("All issues", { exact: true }).first().click();
}

// A reorder can materialize the same signed action at a second revision.
// Compare the user actions, including the one whose title is no longer shown.
export async function localTitleIds(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const { reactorClient } = (
      window as unknown as {
        ph: { reactorClient: IReactorClient };
      }
    ).ph;
    const ops = await reactorClient.read.getOperations(id, {
      scopes: ["global"],
    });
    return [
      ...new Set(
        ops.results
          .filter(({ action }) => action.type === "SET_TITLE")
          .map(({ action }) => action.id),
      ),
    ].sort();
  }, id);
}

export async function localTitle(page: Page, id: string) {
  return page
    .evaluate(async (id) => {
      const store = (
        window as unknown as {
          ph: {
            reactorClient: {
              read: {
                get(
                  id: string,
                ): Promise<{ state: { global: { title: string } } }>;
              };
            };
          };
        }
      ).ph;
      return (await store.reactorClient.read.get(id)).state.global.title;
    }, id)
    .catch(() => undefined);
}

export async function inviteMember(
  tracker: Tracker,
  workspaceId: string,
  owner: TestIdentity,
  member: TestIdentity,
) {
  const invited = await tracker.call<{ createInvite: { url: string } }>(
    "mutation ($input: CreateInviteInput!) { createInvite(input:$input) {url} }",
    {
      input: {
        workspaceId,
        role: "MEMBER",
        expiresInDays: 7,
        maxUses: 1,
      },
    },
    owner,
  );
  expect(invited.errors).toEqual([]);
  const token = invited.data!.createInvite.url.split("/invite/")[1];
  const joined = await tracker.call(
    "mutation ($token:String!) {acceptInvite(token:$token) {driveId}}",
    { token },
    member,
  );
  expect(joined.errors).toEqual([]);
}
