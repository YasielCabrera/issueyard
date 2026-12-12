/** Owner: lane L4. The account registry on the account's home (04 "Changing home"; 18 "Account registry (home)"). */
import { Account } from "../../document-models/account/index.js";
import {
  preferenceRule,
  PREFERENCE_VALUE_MAX_BYTES,
} from "../../document-models/account/v1/preferences.js";
import {
  accountInfo,
  createAccount,
  run,
  validDisplayName,
  type AdminContext,
} from "./admin.js";
import { fail, invalid, limit } from "./errors.js";
import type {
  AccountImportArgs,
  AccountInfoRow,
  MembershipInputArgs,
} from "./sharing-types.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const MAX_IMPORTED_MEMBERSHIPS = 500;

/** `https` or loopback, the only URLs a home or an owner may have (04 "First run", 14 §2). */
export function requireSecureUrl(argument: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid(argument, `${argument} isn't a URL.`);
  }
  if (url.protocol !== "https:" && !LOOPBACK.has(url.hostname))
    invalid(argument, `${argument} must be https or a loopback address.`);
  return url;
}

const originOf = (value: string): string | undefined => {
  try {
    const url = new URL(value);
    const host = LOOPBACK.has(url.hostname) ? "loopback" : url.hostname;
    return `${url.protocol}//${host}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
  } catch {
    return undefined;
  }
};

export const sameOrigin = (a: string, b: string): boolean =>
  originOf(a) !== undefined && originOf(a) === originOf(b);

/** True when the account's registry lives on this Switchboard and hasn't moved. */
export const isHomeOf = (context: AdminContext, account: AccountInfoRow) =>
  sameOrigin(account.homeUrl, context.url);

/** `NOT_HOME` with the URL of the home the account moved to. */
export const notHome = (account: AccountInfoRow): never =>
  fail("NOT_HOME", "Only your home server can do this.", {
    homeUrl: account.homeUrl,
  });

export const noAccount = (): never =>
  fail("ACCOUNT_NOT_FOUND", "This server holds no account for you.");

/**
 * The caller's account on this Switchboard, which must be its home:
 * `ACCOUNT_NOT_FOUND` without an account, and `NOT_HOME` with the new home's
 * URL after a `changeHome`.
 */
export async function requireHome(
  context: AdminContext,
): Promise<AccountInfoRow> {
  const account = await accountInfo(context);
  if (!account) return noAccount();
  if (!isHomeOf(context, account)) return notHome(account);
  return account;
}

/** Upgrades an account document born at an older version (D16) to toVersion. */
export async function ensureAccountVersion(
  context: AdminContext,
  documentId: string,
  toVersion: 2 | 3,
): Promise<void> {
  const document = await context.clients.read.get(documentId);
  const { version } = (
    document.state as unknown as { document: { version: number } }
  ).document;
  if (version >= toVersion) return;
  const upgrade = await context.clients.write.upgradeDocument(
    documentId,
    toVersion,
  );
  await upgrade.readable;
}

/** `setAccountName`: the account's name, on its home (03 "Account"). */
export async function setAccountName(
  context: AdminContext,
  args: { displayName: string },
): Promise<AccountInfoRow> {
  const account = await requireHome(context);
  const displayName = validDisplayName(args.displayName);
  if (account.displayName === displayName) return account;
  await ensureAccountVersion(context, account.documentId, 3);
  await run(context, account.documentId, [
    Account.actions.setDisplayName({
      displayName,
      at: context.now().toISOString(),
    }),
  ]);
  return (await accountInfo(context))!;
}

/** One `SET_PREFERENCE` per value the previous home exported that this one accepts. */
function preferenceActions(preferences: Record<string, unknown>, at: string) {
  const actions: ReturnType<typeof Account.actions.setPreference>[] = [];
  const add = (input: {
    key: string;
    scope?: string;
    itemId?: string;
    value: unknown;
  }) => {
    const value = JSON.stringify(input.value);
    if (new TextEncoder().encode(value).length > PREFERENCE_VALUE_MAX_BYTES)
      return;
    actions.push(Account.actions.setPreference({ ...input, value, at }));
  };
  for (const [key, held] of Object.entries(preferences)) {
    const rule = preferenceRule(key);
    if (!rule) continue;
    if (!rule.scoped) {
      if (rule.merge === "whole" && rule.value(held)) add({ key, value: held });
      continue;
    }
    if (typeof held !== "object" || held === null || Array.isArray(held))
      continue;
    for (const [scope, entry] of Object.entries(held)) {
      if (rule.merge === "whole") {
        if (rule.value(entry)) add({ key, scope, value: entry });
        continue;
      }
      if (!Array.isArray(entry)) continue;
      for (const item of entry.slice(0, rule.max)) {
        if (rule.value(item))
          add({
            key,
            scope,
            itemId: (item as { id: string }).id,
            value: item,
          });
      }
    }
  }
  return actions;
}

/** `createAccount` with `import`: the same account, plus the imported preferences and memberships. */
export async function createAccountWithImport(
  context: AdminContext,
  imported: AccountImportArgs,
): Promise<AccountInfoRow> {
  const existing = await accountInfo(context);
  if (existing) return existing;
  const memberships = [
    ...new Map(
      (imported.memberships ?? []).map((m) => [m.workspaceId, m] as const),
    ).values(),
  ];
  limit("memberships", memberships.length, MAX_IMPORTED_MEMBERSHIPS);
  for (const membership of memberships)
    requireSecureUrl("ownerUrl", membership.ownerUrl);
  const created = await createAccount(context);
  const at = context.now().toISOString();
  const actions = [
    ...preferenceActions(imported.preferences ?? {}, at),
    ...memberships.map((membership) =>
      Account.actions.addMembership({
        id: context.ids.id(),
        ...membership,
        at,
      }),
    ),
  ];
  if (actions.length) await run(context, created.documentId, actions);
  return (await accountInfo(context))!;
}

/** On the old home: `SET_HOME`, then `NOT_HOME` for this account's mutations. */
export async function changeHome(
  context: AdminContext,
  args: { homeUrl: string },
): Promise<AccountInfoRow> {
  requireSecureUrl("homeUrl", args.homeUrl);
  const account = await accountInfo(context);
  if (!account) return noAccount();
  if (sameOrigin(account.homeUrl, args.homeUrl)) return account;
  if (!isHomeOf(context, account)) return notHome(account);
  if (sameOrigin(args.homeUrl, context.url))
    invalid("homeUrl", "This server is already your home.");
  await run(context, account.documentId, [
    Account.actions.setHome({
      homeUrl: args.homeUrl,
      at: context.now().toISOString(),
    }),
  ]);
  return (await accountInfo(context))!;
}

function validated(input: MembershipInputArgs) {
  requireSecureUrl("ownerUrl", input.ownerUrl);
  const slug = input.slug.trim();
  const name = input.name.trim();
  if (!slug || !name) invalid("input", "A membership needs a slug and a name.");
  return { ...input, slug, name };
}

/** `ADD_MEMBERSHIP`; a membership held already is refreshed, so a retry is harmless. */
export async function addMembership(
  context: AdminContext,
  input: MembershipInputArgs,
): Promise<AccountInfoRow> {
  const account = await requireHome(context);
  const membership = validated(input);
  const at = context.now().toISOString();
  const held = account.memberships.some(
    (m) =>
      (m as { workspaceId: string; leftAt?: string | null }).workspaceId ===
        membership.workspaceId &&
      (m as { leftAt?: string | null }).leftAt == null,
  );
  await run(context, account.documentId, [
    held
      ? Account.actions.updateMembership({
          workspaceId: membership.workspaceId,
          slug: membership.slug,
          name: membership.name,
          ownerUrl: membership.ownerUrl,
          at,
        })
      : Account.actions.addMembership({
          id: context.ids.id(),
          ...membership,
          at,
        }),
  ]);
  return (await accountInfo(context))!;
}

/** `REMOVE_MEMBERSHIP`, which sets `leftAt`. */
export async function removeMembership(
  context: AdminContext,
  args: { workspaceId: string },
): Promise<AccountInfoRow> {
  const account = await requireHome(context);
  const held = account.memberships.some(
    (m) =>
      (m as { workspaceId: string; leftAt?: string | null }).workspaceId ===
        args.workspaceId && (m as { leftAt?: string | null }).leftAt == null,
  );
  if (!held) fail("MEMBERSHIP_NOT_FOUND", "This workspace isn't in your list.");
  await run(context, account.documentId, [
    Account.actions.removeMembership({
      workspaceId: args.workspaceId,
      at: context.now().toISOString(),
    }),
  ]);
  return (await accountInfo(context))!;
}
