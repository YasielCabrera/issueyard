// The last page of the inbox this device loaded, per account and workspace,
// kept in IndexedDB for when the owner can't be reached (11 "Offline cache").
import { readLocal, writeLocal } from "../../lib/local-store.js";
import type { InboxFilter, InboxItem, InboxPage } from "./api.js";

export type CachedInbox = {
  rows: InboxItem[];
  hasMore: boolean;
  savedAt: string;
};

const keyOf = (address: string, workspaceId: string) =>
  `inbox-cache:${address}:${workspaceId}`;

/** Whether `filter` is the inbox as it opens: only that page is worth caching. */
export const isDefaultFilter = (filter: InboxFilter) =>
  filter.includeRead &&
  !filter.includeSnoozed &&
  !filter.types?.length &&
  !filter.projectIds?.length;

export const saveInbox = (
  address: string,
  workspaceId: string,
  page: InboxPage,
  now: Date,
) =>
  writeLocal(keyOf(address, workspaceId), {
    rows: page.rows,
    hasMore: page.hasMore,
    savedAt: now.toISOString(),
  } satisfies CachedInbox);

export const loadInbox = (address: string, workspaceId: string) =>
  readLocal<CachedInbox>(keyOf(address, workspaceId));

/** Deletes the copies of `address` for `workspaceIds`: what sign-out does. */
export async function forgetInbox(
  address: string,
  workspaceIds: readonly string[],
) {
  await Promise.all(
    workspaceIds.map((id) => writeLocal(keyOf(address, id), undefined)),
  );
}
