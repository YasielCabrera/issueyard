import { storedAddress } from "./organization-owner.js";
import { ownerToken } from "./owner-authorization.js";
import { graphqlIndexApi, type IndexApi } from "./index-api.js";
import type { StartTask } from "./start/context.js";

/** How long an owner gets to answer `setMemberName` before Connect stops waiting. */
export const MEMBER_NAME_TIMEOUT_MS = 10_000;

/** A workspace and the owner that holds it. */
export type NamedMembership = { workspaceId: string; ownerUrl: string };

/** The index client of the Switchboard that serves `url`, signed in as the account. */
export const ownerApi = (url: string): IndexApi => {
  const origin = storedAddress(url);
  return graphqlIndexApi({ origin, token: ownerToken(origin) });
};

/**
 * Asks the owner of each membership, all at once, to put `displayName` on
 * the account's profile there. Each owner gets `MEMBER_NAME_TIMEOUT_MS`;
 * one that refuses or doesn't answer is left to `syncMemberNames` at the
 * next start. Never throws.
 */
export async function shareName(
  displayName: string,
  memberships: readonly NamedMembership[],
  apiFor: (url: string) => IndexApi,
): Promise<void> {
  await Promise.all(
    memberships.map(async (membership) => {
      const request = new AbortController();
      const timer = setTimeout(() => request.abort(), MEMBER_NAME_TIMEOUT_MS);
      try {
        await apiFor(membership.ownerUrl).setMemberName(
          { workspaceId: membership.workspaceId, displayName },
          { signal: request.signal },
        );
      } catch {
        // syncMemberNames sends it again at the next start.
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/**
 * Saves the account's name on its home and returns it as the home stored
 * it, then starts `shareName` with every membership's owner without
 * waiting for them (04 "First run").
 */
export async function saveAccountName(input: {
  home: IndexApi;
  displayName: string;
  memberships: readonly NamedMembership[];
  apiFor?: (url: string) => IndexApi;
}): Promise<string> {
  const account = await input.home.setAccountName({
    displayName: input.displayName,
  });
  const saved = account.displayName ?? input.displayName.trim();
  void shareName(saved, input.memberships, input.apiFor ?? ownerApi);
  return saved;
}

/**
 * At start, after `syncMemberships`: the name the home holds goes to the
 * owner of every live membership the home lists, at its current URL. An
 * owner whose profile already has it writes nothing (18 `setMemberName`).
 */
export const syncMemberNames: StartTask = async (context) => {
  const home = context.homeUrl ? context.apiFor(context.homeUrl) : context.api;
  const account = await home.account().catch(() => null);
  if (!account?.displayName) return;
  await shareName(
    account.displayName,
    account.memberships.filter((membership) => !membership.leftAt),
    (url) => context.apiFor(url),
  );
};
