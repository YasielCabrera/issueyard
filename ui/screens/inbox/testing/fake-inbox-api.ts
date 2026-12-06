import { IndexApiError } from "../../../lib/index-api.js";
import type {
  InboxApi,
  InboxFilter,
  InboxItem,
  InboxTotals,
  NotifierStatus,
} from "../api.js";

const down = () => Promise.reject(new IndexApiError("NETWORK", "unreachable"));

export const NOW = "2026-12-01T10:00:00.000Z";

export function item(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: "n1",
    type: "ASSIGNED",
    createdAt: NOW,
    readAt: null,
    snoozedUntil: null,
    projectId: "pr",
    projectKey: "TL",
    ticketId: "t1",
    ticketKey: "TL-1",
    ticketTitle: "Fix login redirect",
    ticketStatusId: "todo",
    ticketArchived: false,
    planId: null,
    planNumber: null,
    commentId: null,
    actor: { kind: "HUMAN", address: "0xb0b", agentId: null, label: null },
    payload: {},
    excerpt: null,
    ...overrides,
  };
}

/** An in-memory inbox: rows and counts per workspace, and the pushes `inboxChanged` would send. */
export class FakeInboxApi implements InboxApi {
  rows: InboxItem[];
  totals: Record<string, InboxTotals> = {};
  calls: string[] = [];
  /** The rows a page returns, as the server's page size would cut them. */
  pageSize = 50;
  paused: NotifierStatus | null = null;
  /** Every call fails as a request to an unreachable owner does. */
  unreachable = false;
  private watchers = new Map<string, (totals: InboxTotals) => void>();

  constructor(rows: InboxItem[] = []) {
    this.rows = rows;
  }

  private unread() {
    return this.rows.filter((r) => !r.readAt).length;
  }

  push(
    workspaceId: string,
    totals: InboxTotals = { unread: this.unread(), newestCreatedAt: NOW },
  ) {
    this.totals[workspaceId] = totals;
    this.watchers.get(workspaceId)?.(totals);
  }

  inbox(input: { filter?: InboxFilter }) {
    if (this.unreachable) return down();
    this.calls.push("inbox");
    const rows = this.rows.filter(
      (r) => input.filter?.includeRead !== false || !r.readAt,
    );
    return Promise.resolve({
      rows: rows.slice(0, this.pageSize),
      endCursor: null,
      hasMore: rows.length > this.pageSize,
    });
  }
  item(_ws: string, id: string) {
    if (this.unreachable) return down();
    this.calls.push(`item:${id}`);
    return Promise.resolve(this.rows.find((r) => r.id === id) ?? null);
  }
  status() {
    if (this.unreachable) return down();
    this.calls.push("status");
    return Promise.resolve(this.paused);
  }
  retry() {
    if (this.unreachable) return down();
    this.calls.push("retry");
    this.paused = null;
    return Promise.resolve(1);
  }
  count(workspaceId: string) {
    if (this.unreachable) return down();
    this.calls.push(`count:${workspaceId}`);
    return Promise.resolve(
      this.totals[workspaceId] ?? {
        unread: this.unread(),
        newestCreatedAt: null,
      },
    );
  }
  setRead(_ws: string, ids: string[], read: boolean) {
    if (this.unreachable) return down();
    this.calls.push(`setRead:${ids.join(",")}:${read}`);
    for (const row of this.rows)
      if (ids.includes(row.id)) row.readAt = read ? NOW : null;
    return Promise.resolve(ids.length);
  }
  markAllRead() {
    if (this.unreachable) return down();
    this.calls.push("markAllRead");
    for (const row of this.rows) row.readAt ??= NOW;
    return Promise.resolve(0);
  }
  snooze(_ws: string, ids: string[], until: string | null) {
    if (this.unreachable) return down();
    this.calls.push(`snooze:${ids.join(",")}:${until}`);
    return Promise.resolve(ids.length);
  }
  remove(_ws: string, ids: string[]) {
    if (this.unreachable) return down();
    this.calls.push(`remove:${ids.join(",")}`);
    this.rows = this.rows.filter((r) => !ids.includes(r.id));
    return Promise.resolve(ids.length);
  }
  removeWhere(_ws: string, kind: string) {
    if (this.unreachable) return down();
    this.calls.push(`removeWhere:${kind}`);
    return Promise.resolve(0);
  }
  setAutoWatch(_ws: string, autoWatch: boolean | null) {
    this.calls.push(`setAutoWatch:${autoWatch}`);
    return Promise.resolve();
  }
  watch(workspaceId: string, onCount: (totals: InboxTotals) => void) {
    this.watchers.set(workspaceId, onCount);
    return () => this.watchers.delete(workspaceId);
  }
}
