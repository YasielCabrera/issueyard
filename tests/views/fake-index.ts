// An in-memory IndexClient for the list screens' tests: one project, status
// or priority groups, keyset-like pages by offset, and a change feed the
// test pushes. It also answers the tree reads (children and relations).
import type {
  ChangeBatch,
  IndexClient,
  RefResult,
  SearchHit,
  TicketGroup,
  TicketQuery,
  TicketRow,
} from "../../ui/lib/index-client.js";
import { IndexError } from "../../ui/lib/index-client.js";
import type {
  RelationRow,
  TreeReads,
} from "../../ui/screens/views/tree/tree-reads.js";

export class FakeIndex implements IndexClient, TreeReads {
  rows: TicketRow[] = [];
  /** Ids of rows the view's filters exclude: lists skip them, children don't. */
  unmatched = new Set<string>();
  relations: RelationRow[] = [];
  hits: SearchHit[] = [];
  calls: { name: string; args: unknown[] }[] = [];
  groupLimit = 500;
  private feeds: ((batch: ChangeBatch) => void)[] = [];

  private keyOf(row: TicketRow, field: TicketQuery["group"]) {
    if (field === "PRIORITY") return `priority:${row.priority}`;
    if (field === "NONE") return "all";
    return `status:${row.statusId}`;
  }

  private sorted(query?: TicketQuery) {
    return [...this.rows]
      .filter((r) => !query || !this.unmatched.has(r.id))
      .filter((r) => query?.subTickets !== "TOP_LEVEL" || !r.parentId)
      .sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
      );
  }

  async ticketGroups(
    query: TicketQuery,
    firstPerGroup = 0,
  ): Promise<TicketGroup[]> {
    this.calls.push({ name: "ticketGroups", args: [query, firstPerGroup] });
    const cells = new Map<string, TicketRow[]>();
    for (const row of this.sorted(query)) {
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
        key: key,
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
    const rows = this.sorted(query).filter(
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

  async listTicketIds(query: TicketQuery, limit = 5000) {
    this.calls.push({ name: "listTicketIds", args: [query, limit] });
    return this.sorted(query)
      .slice(0, limit)
      .map((r) => r.id);
  }
  async ticketsByIds(_workspaceId: string, ids: string[]) {
    this.calls.push({ name: "ticketsByIds", args: [ids] });
    return this.rows.filter((r) => ids.includes(r.id));
  }
  async searchTickets(...args: unknown[]) {
    this.calls.push({ name: "searchTickets", args });
    return this.hits;
  }
  async ticketChildren(
    _workspaceId: string,
    parentIds: string[],
    includeArchived: boolean,
  ) {
    this.calls.push({ name: "ticketChildren", args: [parentIds] });
    return this.sorted()
      .filter((r) => parentIds.includes(r.parentId ?? ""))
      .filter((r) => includeArchived || !r.archivedAt);
  }
  async ticketRelations(_workspaceId: string, ticketIds: string[]) {
    this.calls.push({ name: "ticketRelations", args: [ticketIds] });
    return this.relations.filter(
      (r) => ticketIds.includes(r.source.id) || ticketIds.includes(r.target.id),
    );
  }
  async resolveRef(_workspaceId: string, ref: string): Promise<RefResult> {
    const row = this.rows.find(
      (r) => r.key?.toLowerCase() === ref.toLowerCase() || r.id === ref,
    );
    return row
      ? { kind: "TICKET", ticketId: row.id, projectId: row.projectId }
      : { kind: "NOT_FOUND" };
  }
  async firstSortKey(
    _workspaceId: string,
    _projectId: string,
    statusId: string,
  ) {
    return this.sorted().find((r) => r.statusId === statusId)?.sortKey ?? null;
  }
  async indexStatus() {
    return {
      state: "READY" as const,
      indexed: this.rows.length,
      total: this.rows.length,
      cursor: "0",
    };
  }
  async deleteWorkspaceDocument(workspaceId: string, documentId: string) {
    this.calls.push({
      name: "deleteWorkspaceDocument",
      args: [workspaceId, documentId],
    });
    this.rows = this.rows.filter((r) => r.id !== documentId);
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
