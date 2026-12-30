import type { IReactorClient } from "@powerhousedao/reactor";
import type { Page } from "@playwright/test";
import { expect } from "vitest";
import { callIndex } from "../api/replica-support.js";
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
export async function localActionIds(page: Page, id: string, type: string) {
  return page.evaluate(
    async ({ id, type }) => {
      const { read } = (
        window as unknown as { ph: { reactorClient: IReactorClient } }
      ).ph.reactorClient;
      const ops = await read.getOperations(id, { scopes: ["global"] });
      return [
        ...new Set(
          ops.results
            .filter(
              (op) => op.action.type === type && !op.error && !op.deniedReason,
            )
            .map((op) => op.action.id),
        ),
      ].sort();
    },
    { id, type },
  );
}

export async function localGlobal<T>(page: Page, id: string) {
  return page
    .evaluate(async (id) => {
      const { read } = (
        window as unknown as { ph: { reactorClient: IReactorClient } }
      ).ph.reactorClient;
      const { state } = await read.get(id);
      return (state as unknown as { global: T }).global;
    }, id)
    .catch(() => undefined);
}

export const localTitle = async (page: Page, id: string) =>
  (await localGlobal<{ title: string }>(page, id))?.title;

/** Creates the member's account at `url` and adds the workspace to it. */
export async function registerMembership(
  url: string,
  member: TestIdentity,
  input: Record<string, string>,
) {
  for (const mutation of [
    "mutation {createAccount {address}}",
    "mutation($input:MembershipInput!){addMembership(input:$input){address}}",
  ]) {
    const result = await callIndex({ url }, member, mutation, { input });
    expect(result.errors).toBeUndefined();
  }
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
