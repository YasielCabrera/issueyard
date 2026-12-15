// The in-memory IndexApi every component test renders against: the same
// types as the GraphQL client, with the rules of 18 that the screens depend
// on. Lists come from `rows` in sortKey order, grouped by status or priority,
// paged by offset; the change feed is what the test pushes.
import {
  IndexApiError,
  type AccountInfo,
  type ActivityRow,
  type PlanRevision,
  type ChangeBatch,
  type IndexApi,
  type RefResult,
  type RelationRow,
  type SearchHit,
  type IssueGroup,
  type IssueQuery,
  type IssueRow,
  type PendingUpgrade,
} from "../../lib/index-api.js";
import { displayNameOf } from "../../../document-models/shared/display-name.js";
import { inDateWindow } from "../views/model/dated.js";
import { ALICE } from "./documents.js";
import { FakeDevices } from "./fake-devices.js";
import { FakeHome } from "./fake-home.js";
import { FakeInvites } from "./fake-invites.js";
import { FakeMembers } from "./fake-members.js";
import { FakeMove } from "./fake-move.js";

type Method = Exclude<keyof IndexApi, "watchChanges">;
type Input<M extends Method> = Parameters<IndexApi[M]>[0];

export class FakeIndexApi implements IndexApi {
  /** Every call, with the input the screen sent. */
  calls: { method: Method; input: unknown }[] = [];
  account_: AccountInfo | null = null;
  rows: IssueRow[] = [];
  /** Ids of rows the view's filters exclude: lists skip them, children don't. */
  unmatched = new Set<string>();
  relations: RelationRow[] = [];
  hits: SearchHit[] = [];
  /** Revisions by plan id, newest first. */
  revisions = new Map<string, PlanRevision[]>();
  /** Activity rows, newest first. */
  activity: ActivityRow[] = [];
  /** Answers of resolveRef by uppercase ref, before the rows' keys: a moved key. */
  refs = new Map<string, RefResult>();
  /** What `serverInfo` reports as the oldest client the server accepts. */
  minimumClientVersion = "1.0.0";
  takenSlugs = new Set(["taken"]);
  /** What `pendingUpgrades` answers; `forceUpgrade` upgrades all of a type but `upgradeFailures`. */
  upgrades: PendingUpgrade[] = [];
  upgradeFailures = 0;
  /** The most groups issueGroups returns before LIMIT_EXCEEDED. */
  groupLimit = 500;
  private failures = new Map<string, string>();
  private feeds: ((batch: ChangeBatch) => void)[] = [];
  readonly address: string;
  /** The rules of each M8 feature, in its own file; this class records the calls. */
  readonly membersFake = new FakeMembers(this);
  readonly invitesFake = new FakeInvites(this);
  readonly homeFake = new FakeHome(this);
  readonly devicesFake = new FakeDevices(this);
  readonly moveFake = new FakeMove(this);

  constructor(options: { address?: string } = {}) {
    this.address = options.address ?? ALICE;
  }

  /** Makes the next call of `method` fail with `code`. */
  failNext(method: Method, code: string) {
    this.failures.set(method, code);
  }

  /** Pushes an `indexChanges` batch to every watcher. */
  push(batch: ChangeBatch) {
    for (const feed of this.feeds) feed(batch);
  }

  private record<M extends Method, T>(
    method: M,
    input: Input<M>,
    result: () => T,
  ): Promise<T> {
    this.calls.push({ method, input });
    const code = this.failures.get(method);
    if (code) {
      this.failures.delete(method);
      return Promise.reject(new IndexApiError(code, code));
    }
    try {
      return Promise.resolve(result());
    } catch (error) {
      return Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  private keyOf(row: IssueRow, field: IssueQuery["group"]) {
    if (field === "PRIORITY") return `priority:${row.priority}`;
    if (field === "CYCLE") return `cycle:${row.cycleId ?? "none"}`;
    if (field === "INITIATIVE")
      return `initiative:${row.initiativeId ?? "none"}`;
    if (field === "NONE") return "all";
    return `status:${row.statusId}`;
  }

  /** The date rules of 06 "Index queries": `dateWindow`, and `startDate`/`dueDate is_not_set` conditions. */
  private datesMatch(row: IssueRow, query: IssueQuery) {
    if (query.dateWindow && !inDateWindow(row, query.dateWindow)) return false;
    for (const set of query.filters as {
      conditions?: { field: string; op: string }[];
    }[])
      for (const c of set.conditions ?? [])
        if (
          c.op === "is_not_set" &&
          (c.field === "startDate" || c.field === "dueDate") &&
          row[c.field]
        )
          return false;
    return true;
  }

  private sorted(query?: IssueQuery) {
    return [...this.rows]
      .filter((r) => !query || !this.unmatched.has(r.id))
      .filter((r) => !query || this.datesMatch(r, query))
      .filter((r) => query?.subIssues !== "TOP_LEVEL" || !r.parentId)
      .sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0,
      );
  }

  account() {
    return this.record("account", undefined, () => this.account_);
  }
  createAccount(input?: Input<"createAccount">) {
    return this.record("createAccount", input, () => {
      if (input?.import) return this.homeFake.importAccount(input.import);
      this.account_ ??= {
        address: this.address,
        displayName: null,
        homeUrl: "http://127.0.0.1:7879",
        driveId: "home-drive",
        documentId: "account-doc",
        memberships: [],
        createdAt: "2026-12-01T10:00:00.000Z",
      };
      return this.account_;
    });
  }
  changeHome(input: Input<"changeHome">) {
    return this.record("changeHome", input, () =>
      this.homeFake.changeHome(input),
    );
  }
  addMembership(input: Input<"addMembership">) {
    return this.record("addMembership", input, () =>
      this.homeFake.addMembership(input),
    );
  }
  setAccountName(input: Input<"setAccountName">) {
    return this.record("setAccountName", input, () => {
      const displayName = displayNameOf(input.displayName);
      if (displayName === null)
        throw new IndexApiError(
          "DISPLAY_NAME_INVALID",
          "A name has 1 to 60 characters.",
        );
      if (!this.account_)
        throw new IndexApiError("ACCOUNT_NOT_FOUND", "No account.");
      this.account_ = { ...this.account_, displayName };
      return this.account_;
    });
  }
  removeMembership(input: Input<"removeMembership">) {
    return this.record("removeMembership", input, () =>
      this.homeFake.removeMembership(input),
    );
  }
  registerDevice(input: Input<"registerDevice">) {
    return this.record("registerDevice", input, () =>
      this.devicesFake.registerDevice(input),
    );
  }
  revokeDevice(input: Input<"revokeDevice">) {
    return this.record("revokeDevice", input, () =>
      this.devicesFake.revokeDevice(input),
    );
  }
  attachReplica(input: Input<"attachReplica">) {
    return this.record("attachReplica", input, () =>
      this.moveFake.attachReplica(input),
    );
  }
  detachReplica(input: Input<"detachReplica">) {
    return this.record("detachReplica", input, () =>
      this.moveFake.detachReplica(input),
    );
  }
  moveWorkspace(input: Input<"moveWorkspace">) {
    return this.record("moveWorkspace", input, () =>
      this.moveFake.moveWorkspace(input),
    );
  }
  membershipStatus(input: Input<"membershipStatus">) {
    return this.record("membershipStatus", input, () =>
      this.membersFake.membershipStatus(input),
    );
  }
  setRole(input: Input<"setRole">) {
    return this.record("setRole", input, () => this.membersFake.setRole(input));
  }
  removeMember(input: Input<"removeMember">) {
    return this.record("removeMember", input, () =>
      this.membersFake.removeMember(input),
    );
  }
  leaveWorkspace(input: Input<"leaveWorkspace">) {
    return this.record("leaveWorkspace", input, () =>
      this.membersFake.leaveWorkspace(input),
    );
  }
  setWorkspaceSlug(input: Input<"setWorkspaceSlug">) {
    return this.record("setWorkspaceSlug", input, () =>
      this.membersFake.setWorkspaceSlug(input),
    );
  }
  deleteWorkspace(input: Input<"deleteWorkspace">) {
    return this.record("deleteWorkspace", input, () =>
      this.membersFake.deleteWorkspace(input),
    );
  }
  createInvite(input: Input<"createInvite">) {
    return this.record("createInvite", input, () =>
      this.invitesFake.createInvite(input),
    );
  }
  revokeInvite(input: Input<"revokeInvite">) {
    return this.record("revokeInvite", input, () =>
      this.invitesFake.revokeInvite(input),
    );
  }
  acceptInvite(input: Input<"acceptInvite">) {
    return this.record("acceptInvite", input, () =>
      this.invitesFake.acceptInvite(input),
    );
  }
  pendingUpgrades(input: Input<"pendingUpgrades">) {
    return this.record("pendingUpgrades", input, () => this.upgrades);
  }
  forceUpgrade(input: Input<"forceUpgrade">) {
    return this.record("forceUpgrade", input, () => {
      const failed = this.upgradeFailures;
      let upgraded = 0;
      this.upgrades = this.upgrades.flatMap((upgrade) => {
        if (upgrade.documentType !== input.documentType) return [upgrade];
        upgraded = upgrade.documents - failed;
        return failed > 0 ? [{ ...upgrade, documents: failed, failed }] : [];
      });
      return { upgraded, failed };
    });
  }
  invites(input: Input<"invites">) {
    return this.record("invites", input, () => this.invitesFake.invites(input));
  }
  invite(input: Input<"invite">) {
    return this.record("invite", input, () => this.invitesFake.invite(input));
  }
  myMemberships() {
    return this.record("myMemberships", undefined, () =>
      this.membersFake.myMemberships(undefined),
    );
  }
  myDevices() {
    return this.record("myDevices", undefined, () =>
      this.devicesFake.myDevices(undefined),
    );
  }
  serverInfo() {
    return this.record("serverInfo", undefined, () => ({
      version: "1.0.0",
      minimumClientVersion: this.minimumClientVersion,
      appKey: "did:key:bot",
      trustedTeamMode: false,
    }));
  }
  createWorkspace(input: Input<"createWorkspace">) {
    return this.record("createWorkspace", input, () => {
      if (this.takenSlugs.has(input.slug))
        throw new IndexApiError("SLUG_TAKEN", "taken");
      this.takenSlugs.add(input.slug);
      return {
        workspaceId: `ws-${input.slug}`,
        driveId: `drive-${input.slug}`,
        slug: input.slug,
      };
    });
  }
  createProject(input: Input<"createProject">) {
    return this.record("createProject", input, () => ({
      projectId: `project-${input.key}`,
      driveId: "drive",
      key: input.key,
    }));
  }
  setProjectKey(input: Input<"setProjectKey">) {
    return this.record("setProjectKey", input, () => input.key);
  }
  setHandle(input: Input<"setHandle">) {
    return this.record("setHandle", input, () => input.handle);
  }
  handleByWorkspace = new Map<string, string>();
  setMemberName(input: Input<"setMemberName">) {
    return this.record("setMemberName", input, () => {
      if (displayNameOf(input.displayName) === null)
        throw new IndexApiError(
          "DISPLAY_NAME_INVALID",
          "A name has 1 to 60 characters.",
        );
      return this.handleByWorkspace.get(input.workspaceId) ?? "handle";
    });
  }
  deleteWorkspaceDocument(input: Input<"deleteWorkspaceDocument">) {
    return this.record("deleteWorkspaceDocument", input, () => {
      this.rows = this.rows.filter((r) => r.id !== input.documentId);
      return true;
    });
  }
  clearDeadLetter(input: Input<"clearDeadLetter">) {
    return this.record("clearDeadLetter", input, () => true);
  }
  resolveRef(input: Input<"resolveRef">) {
    return this.record("resolveRef", input, (): RefResult => {
      const known = this.refs.get(input.ref.toUpperCase());
      if (known) return known;
      const ref = input.ref.toLowerCase();
      // `owner/repo#n` and GitHub issue URLs name a linked issue (18 "resolveRef").
      const github =
        /^(?:https?:\/\/)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(
          ref,
        ) ?? /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref);
      const row = this.rows.find((r) =>
        github
          ? r.githubRepo?.toLowerCase() === github[1] &&
            r.githubNumber === Number(github[2])
          : r.key?.toLowerCase() === ref || r.id === input.ref,
      );
      return row
        ? {
            kind: "ISSUE",
            issueId: row.id,
            projectId: row.projectId,
            key: row.key ?? null,
          }
        : { kind: "NOT_FOUND", issueId: null, projectId: null, key: null };
    });
  }
  firstSortKey(input: Input<"firstSortKey">) {
    return this.record(
      "firstSortKey",
      input,
      () =>
        this.sorted().find((r) => r.statusId === input.statusId)?.sortKey ??
        null,
    );
  }
  issueCounts(input: Input<"issueCounts">) {
    return this.record("issueCounts", input, () => ({
      byStatus: [],
      byLabel: [],
    }));
  }
  issueGroups(input: Input<"issueGroups">) {
    return this.record("issueGroups", input, (): IssueGroup[] => {
      const { query } = input;
      const firstPerGroup = input.firstPerGroup ?? 0;
      const cells = new Map<string, IssueRow[]>();
      for (const row of this.sorted(query)) {
        const key = this.keyOf(row, query.group);
        const sub =
          query.subGroup === "NONE"
            ? ""
            : `|${this.keyOf(row, query.subGroup)}`;
        cells.set(key + sub, [...(cells.get(key + sub) ?? []), row]);
      }
      if (cells.size > this.groupLimit)
        throw new IndexApiError("LIMIT_EXCEEDED", "too many groups", {
          argument: "group",
          limit: this.groupLimit,
        });
      return [...cells].map(([id, rows]) => {
        const [key, subKey] = id.split("|");
        const page = rows.slice(0, firstPerGroup);
        return {
          key,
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
    });
  }
  listIssues(input: Input<"listIssues">) {
    return this.record("listIssues", input, () => {
      const rows = this.sorted(input.query).filter(
        (r) =>
          !input.groupKey ||
          this.keyOf(r, input.query.group) === input.groupKey,
      );
      const start = Number(input.after ?? 0);
      const page = rows.slice(start, start + (input.first ?? 50));
      return {
        rows: page,
        endCursor: String(start + page.length),
        hasMore: start + page.length < rows.length,
      };
    });
  }
  listIssueIds(input: Input<"listIssueIds">) {
    return this.record("listIssueIds", input, () =>
      this.sorted(input.query)
        .slice(0, input.limit ?? 5000)
        .map((r) => r.id),
    );
  }
  issuesByIds(input: Input<"issuesByIds">) {
    return this.record("issuesByIds", input, () =>
      this.rows.filter((r) => input.ids.includes(r.id)),
    );
  }
  issueChildren(input: Input<"issueChildren">) {
    return this.record("issueChildren", input, () =>
      this.sorted()
        .filter((r) => input.parentIds.includes(r.parentId ?? ""))
        .filter((r) => input.includeArchived || !r.archivedAt),
    );
  }
  issueRelations(input: Input<"issueRelations">) {
    return this.record("issueRelations", input, () =>
      this.relations.filter(
        (r) =>
          input.issueIds.includes(r.source.id) ||
          input.issueIds.includes(r.target.id),
      ),
    );
  }
  searchIssues(input: Input<"searchIssues">) {
    return this.record("searchIssues", input, () => this.hits);
  }
  planRevisions(input: Input<"planRevisions">) {
    return this.record("planRevisions", input, () => {
      const rows = (this.revisions.get(input.planId) ?? [])
        .filter((r) => input.revision == null || r.revision === input.revision)
        .map((r) => ({ ...r, body: input.withBody ? r.body : null }));
      return { rows, endCursor: null, hasMore: false };
    });
  }
  planActivity(input: Input<"planActivity">) {
    return this.record("planActivity", input, () => ({
      rows: this.activity.filter(
        (r) =>
          (!input.issueId || r.issueId === input.issueId) &&
          (!input.planId || r.planId === input.planId),
      ),
      endCursor: null,
      hasMore: false,
    }));
  }
  indexStatus(input: Input<"indexStatus">) {
    return this.record("indexStatus", input, () => ({
      state: "READY" as const,
      indexed: this.rows.length,
      total: this.rows.length,
      cursor: "0",
    }));
  }
  watchChanges(
    _input: { workspaceId: string },
    onBatch: (batch: ChangeBatch) => void,
  ) {
    this.feeds.push(onBatch);
    return () => {
      this.feeds = this.feeds.filter((f) => f !== onBatch);
    };
  }
}
