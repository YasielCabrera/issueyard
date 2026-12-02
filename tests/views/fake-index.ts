// An in-memory IndexClient for the list screens' tests: one project, status
// or priority groups, keyset-like pages by offset, and a change feed the
// test pushes.
import type {
  ChangeBatch,
  IndexClient,
  TicketGroup,
  TicketQuery,
  TicketRow,
} from "../../ui/lib/index-client.js";
import { IndexError } from "../../ui/lib/index-client.js";

export class FakeIndex implements IndexClient {
  rows: TicketRow[] = [];
  calls: { name: string; args: unknown[] }[] = [];
  groupLimit = 500;
  private feeds: ((batch: ChangeBatch) => void)[] = [];

  private keyOf(row: TicketRow, field: TicketQuery["group"]) {
    if (field === "PRIORITY") return `priority:${row.priority}`;
    if (field === "NONE") return "all";
    return `status:${row.statusId}`;
  }

  private sorted() {
    return [...this.rows].sort((a, b) =>
      a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
    );
  }

  async ticketGroups(
    query: TicketQuery,
    firstPerGroup = 0,
  ): Promise<TicketGroup[]> {
    this.calls.push({ name: "ticketGroups", args: [query, firstPerGroup] });
    const cells = new Map<string, TicketRow[]>();
    for (const row of this.sorted()) {
      const key = this.keyOf(row, query.group);
      const sub =
        query.subGroup === "NONE" ? "" : `|${this.keyOf(row, query.subGroup)}`;
      cells.set(key + sub, [...(cells.get(key + sub) ?? []), row]);
    }
    if (cells.size > this.groupLimit)
      throw new IndexError("LIMIT_EXCEEDED", "too many groups", {
        argument: "group",
        limit: this.groupLimit,
      });
    return [...cells].map(([id, rows]) => {
      const [key, subKey] = id.split("|");
      const page = rows.slice(0, firstPerGroup);
      return {
        key: key!,
        subKey: subKey ?? null,
        count: rows.length,
        estimateSum: null,
        firstPage:
          firstPerGroup > 0
            ? {
                rows: page,
                endCursor: String(page.length),
                hasMore: rows.length > page.length,
              }
            : null,
      };
    });
  }

  async listTickets(
    query: TicketQuery,
    args: {
      groupKey?: string | null;
      first?: number;
      after?: string | null;
    } = {},
  ) {
    this.calls.push({ name: "listTickets", args: [query, args] });
    const rows = this.sorted().filter(
      (r) => !args.groupKey || this.keyOf(r, query.group) === args.groupKey,
    );
    const start = Number(args.after ?? 0);
    const page = rows.slice(start, start + (args.first ?? 50));
    return {
      rows: page,
      endCursor: String(start + page.length),
      hasMore: start + page.length < rows.length,
    };
  }

  async listTicketIds() {
    return this.rows.map((r) => r.id);
  }
  async ticketsByIds(_workspaceId: string, ids: string[]) {
    return this.rows.filter((r) => ids.includes(r.id));
  }
  async searchTickets() {
    return [];
  }
  async resolveRef() {
    return { kind: "NOT_FOUND" as const };
  }
  async firstSortKey() {
    return this.sorted()[0]?.sortKey ?? null;
  }
  async indexStatus() {
    return {
      state: "READY" as const,
      indexed: this.rows.length,
      total: this.rows.length,
      cursor: "0",
    };
  }
  async deleteWorkspaceDocument() {
    return true;
  }
  watchChanges(_workspaceId: string, onBatch: (batch: ChangeBatch) => void) {
    this.feeds.push(onBatch);
    return () => {
      this.feeds = this.feeds.filter((f) => f !== onBatch);
    };
  }

  /** Pushes an `indexChanges` batch to every watcher. */
  push(batch: ChangeBatch) {
    for (const feed of this.feeds) feed(batch);
  }
}
