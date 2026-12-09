/**
 * Pull requests (08 "Pull requests"): the pass that collects a
 * repository's PRs newest first and applies them oldest first, the
 * references a PR makes, the `PULL_REQUEST` links and their snapshots,
 * and the reads of linked PRs in repositories no project binds. github-sync
 * never moves a ticket for a PR; the automation processor does.
 */
import { generateId } from "document-model";
import { Ticket } from "../../document-models/ticket/index.js";
import { RateLimited, type GitHubClient } from "./client.js";
import { urlKey, type EnginePorts, type RepoContext } from "./engine.js";
import { logGitHub } from "./log.js";
import type { SyncTables } from "./tables.js";
import { projectOf, ticketOf, workspaceOf, type TicketLink } from "./views.js";

export type PullJson = {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  draft?: boolean;
  merged_at: string | null;
  html_url: string;
  updated_at: string;
  head: { ref: string };
  base: { ref: string; repo?: { default_branch?: string } | null };
};

export type ReferenceKind = "closing" | "nonclosing" | "skip";
export type Reference =
  | { kind: ReferenceKind; type: "key"; projectKey: string; number: number }
  | {
      kind: ReferenceKind;
      type: "githubIssue";
      owner: string | null;
      name: string | null;
      number: number;
    };

const CLOSING = [
  "close",
  "closes",
  "closed",
  "closing",
  "fix",
  "fixes",
  "fixed",
  "fixing",
  "resolve",
  "resolves",
  "resolved",
  "resolving",
  "complete",
  "completes",
  "completed",
  "completing",
  "implement",
  "implements",
  "implemented",
  "implementing",
];
const NON_CLOSING = [
  "ref",
  "refs",
  "references",
  "part of",
  "related to",
  "relates to",
  "contributes to",
  "toward",
  "towards",
];
const SKIP = ["skip", "ignore"];
const PAGE_SIZE = 50;
const PAGES_PER_TICK = 5;
const FIRST_PASS_MS = 14 * 24 * 60 * 60_000;
const UNBOUND_INTERVAL_MS = 5 * 60_000;
const UNBOUND_READS = 100;
const CLOSED_KEEP_MS = 30 * 24 * 60 * 60_000;
const DENIED_MS = 24 * 60 * 60_000;

const ITEM =
  "(?:[A-Za-z][A-Za-z0-9]*-\\d+|(?:[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)?#\\d+)";
const LIST = `${ITEM}(?:\\s*(?:,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${ITEM})*`;
const escape = (word: string) => word.replace(/ /g, "\\s+");
const WORDS = [...CLOSING, ...NON_CLOSING, ...SKIP].sort(
  (a, b) => b.length - a.length,
);
const MAGIC = new RegExp(
  `(?<=^|[^A-Za-z0-9])(${WORDS.map(escape).join("|")})\\s*:?\\s+(${LIST})(?![A-Za-z0-9-])`,
  "gi",
);
const BRANCH = /(?<=^|\/)([A-Za-z][A-Za-z0-9]*)-(\d+)(?=$|[-_/])/g;

function kindOf(word: string): ReferenceKind {
  const normal = word.toLowerCase().replace(/\s+/g, " ");
  if (SKIP.includes(normal)) return "skip";
  if (NON_CLOSING.includes(normal)) return "nonclosing";
  return "closing";
}

/**
 * The references a PR makes (08 "References"): ticket keys in its head
 * branch, and keys or GitHub issue refs after a magic word in its title and body.
 * A GitHub issue ref counts only after a closing word.
 */
export function parseReferences(pr: {
  head: string;
  text: string;
}): Reference[] {
  const out: Reference[] = [];
  for (const match of pr.head.matchAll(BRANCH))
    out.push({
      kind: "closing",
      type: "key",
      projectKey: match[1],
      number: Number(match[2]),
    });
  for (const match of pr.text.matchAll(MAGIC)) {
    const kind = kindOf(match[1]);
    for (const item of match[2].matchAll(new RegExp(ITEM, "g"))) {
      const text = item[0];
      const key = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(text);
      if (key) {
        out.push({
          kind,
          type: "key",
          projectKey: key[1],
          number: Number(key[2]),
        });
        continue;
      }
      if (kind === "nonclosing") continue;
      const githubIssue = /^(?:([^/#]+)\/([^/#]+))?#(\d+)$/.exec(text)!;
      out.push({
        kind,
        type: "githubIssue",
        owner: githubIssue[1] ?? null,
        name: githubIssue[2] ?? null,
        number: Number(githubIssue[3]),
      });
    }
  }
  return out;
}

export function snapshotState(pr: PullJson): string {
  if (pr.merged_at) return "merged";
  if (pr.state === "closed") return "closed";
  return pr.draft ? "draft" : "open";
}

export function pullKey(
  host: string,
  owner: string,
  name: string,
  number: number,
): string {
  return `${host}/${owner}/${name}#${number}`.toLowerCase();
}

type PrCursor = {
  watermark: Date | null;
  passStart: Date | null;
  passPage: number | null;
};

export class PullRequests {
  private readonly tables: SyncTables;
  private readonly ports: EnginePorts;
  private readonly unboundAt = new Map<string, number>();
  private readonly checkedAt = new Map<string, number>();
  private readonly denied = new Map<string, number>();

  constructor(tables: SyncTables, ports: EnginePorts) {
    this.tables = tables;
    this.ports = ports;
  }

  private get db() {
    return this.tables.db;
  }

  private async cursor(repositoryId: string): Promise<PrCursor> {
    const row = await this.db
      .selectFrom("repository_cursors")
      .select(["pr_watermark", "pr_pass_start", "pr_pass_page"])
      .where("repository_id", "=", repositoryId)
      .executeTakeFirst();
    const date = (value: Date | string | null | undefined) =>
      value == null ? null : new Date(value);
    return {
      watermark: date(row?.pr_watermark),
      passStart: date(row?.pr_pass_start),
      passPage: row?.pr_pass_page == null ? null : Number(row.pr_pass_page),
    };
  }

  private async setCursor(
    repositoryId: string,
    patch: Partial<{
      pr_watermark: Date;
      pr_pass_start: Date | null;
      pr_pass_page: number | null;
    }>,
  ): Promise<void> {
    await this.db
      .insertInto("repository_cursors")
      .values({ repository_id: repositoryId, ...patch })
      .onConflict((conflict) =>
        conflict.column("repository_id").doUpdateSet(patch),
      )
      .execute();
  }

  // ---- One pass ----

  /**
   * Step 3 of a run (08 "Polling"): collect the PRs updated since the
   * watermark into the pass buffer, at most five pages a tick, then apply
   * them oldest first and move the watermark to the pass's start.
   */
  async pass(context: RepoContext): Promise<void> {
    const { binding, repository, client } = context;
    const repositoryId = binding.repositoryId;
    const cursor = await this.cursor(repositoryId);
    const watermark =
      cursor.watermark ?? new Date(binding.boundAt.getTime() - FIRST_PASS_MS);
    const path = `/repos/${repository.owner}/${repository.name}/pulls`;
    const query = (page: number) => ({
      state: "all",
      sort: "updated",
      direction: "desc",
      per_page: PAGE_SIZE,
      page,
    });
    const firstKey = urlKey(path, query(1));
    const continuing = cursor.passPage != null;
    const first = await client.get<PullJson[]>(path, query(1), {
      etag: continuing ? null : await this.tables.etag(repositoryId, firstKey),
    });
    if (first.notModified) return;
    if (first.status !== 200) return;
    const baseline = first.etag;
    let passStart = cursor.passStart;
    if (!passStart) {
      passStart = first.body[0]
        ? new Date(first.body[0].updated_at)
        : watermark;
      await this.setCursor(repositoryId, { pr_pass_start: passStart });
    }

    let page = cursor.passPage ?? 1;
    let reads = 0;
    let reached = false;
    let response = page === 1 ? first : null;
    while (reads < PAGES_PER_TICK) {
      const current =
        response ?? (await client.get<PullJson[]>(path, query(page)));
      response = null;
      if (current.status !== 200) return;
      reads += 1;
      if (continuing && reads === 1 && page > 1) {
        // PRs updated in between moved to the front: a page with nothing
        // already buffered means the walk must step back one more page.
        const known = await this.buffered(
          repositoryId,
          current.body.map((pr) => pr.number),
        );
        if (!known) {
          page -= 1;
          continue;
        }
      }
      for (const pr of current.body) {
        if (Date.parse(pr.updated_at) < watermark.getTime()) {
          reached = true;
          break;
        }
        await this.buffer(repositoryId, pr);
      }
      if (reached || !current.nextPage) {
        reached = true;
        break;
      }
      page += 1;
    }

    if (reads > 1 || continuing) {
      const check = await client.get<PullJson[]>(path, query(1), {
        etag: baseline,
      });
      if (!check.notModified) {
        // A PR changed while this tick read: read these pages again.
        await this.setCursor(repositoryId, {
          pr_pass_page: cursor.passPage ?? 1,
        });
        return;
      }
    }
    if (!reached) {
      await this.setCursor(repositoryId, { pr_pass_page: page });
      return;
    }
    await this.apply(context);
    await this.setCursor(repositoryId, {
      pr_watermark: passStart,
      pr_pass_start: null,
      pr_pass_page: null,
    });
    await this.db
      .deleteFrom("pr_pass_buffer")
      .where("repository_id", "=", repositoryId)
      .execute();
    await this.tables.setEtag(repositoryId, firstKey, baseline);
  }

  private async buffered(repositoryId: string, numbers: number[]) {
    if (!numbers.length) return false;
    const row = await this.db
      .selectFrom("pr_pass_buffer")
      .select("pr_number")
      .where("repository_id", "=", repositoryId)
      .where("pr_number", "in", numbers)
      .executeTakeFirst();
    return !!row;
  }

  private async buffer(repositoryId: string, pr: PullJson): Promise<void> {
    const values = {
      updated_at: new Date(pr.updated_at),
      payload: JSON.stringify(pr),
    };
    await this.db
      .insertInto("pr_pass_buffer")
      .values({ repository_id: repositoryId, pr_number: pr.number, ...values })
      .onConflict((conflict) =>
        conflict.columns(["repository_id", "pr_number"]).doUpdateSet(values),
      )
      .execute();
  }

  /** Applies the buffered PRs oldest first. Each step is safe to repeat. */
  private async apply(context: RepoContext): Promise<void> {
    const rows = await this.db
      .selectFrom("pr_pass_buffer")
      .select(["payload"])
      .where("repository_id", "=", context.binding.repositoryId)
      .orderBy("updated_at")
      .orderBy("pr_number")
      .execute();
    for (const row of rows)
      await this.applyPull(context, JSON.parse(row.payload) as PullJson);
  }

  // ---- Links and snapshots ----

  /**
   * One PR's references become links (08 "Links and snapshots"): a new
   * reference adds an automation link, a changed PR updates the snapshot
   * and `closing`, a skip word suppresses automation for the pair, and a
   * reference that disappeared removes the automation link it made.
   */
  async applyPull(context: RepoContext, pr: PullJson): Promise<void> {
    const { binding, repository, workspace } = context;
    const key = pullKey(
      context.client.source.host,
      repository.owner,
      repository.name,
      pr.number,
    );
    const referenced = new Map<string, ReferenceKind>();
    for (const ref of parseReferences({
      head: pr.head.ref,
      text: `${pr.title}\n${pr.body ?? ""}`,
    })) {
      const ticketId = await this.resolve(context, ref);
      if (!ticketId) continue;
      const known = referenced.get(ticketId);
      if (known === "skip") continue;
      if (ref.kind === "skip" || ref.kind === "closing" || !known)
        referenced.set(ticketId, ref.kind);
    }
    const state = snapshotState(pr);
    const intoDefault =
      pr.base.ref ===
      (pr.base.repo?.default_branch ?? binding.defaultBranch ?? "main");
    const linked = await this.ports.ticketsWithLink("PULL_REQUEST", key);
    const at = this.ports.clock.now().toISOString();
    for (const ticketId of new Set([...referenced.keys(), ...linked])) {
      const ticket = ticketOf(await this.ports.read(ticketId));
      if (!ticket) continue;
      const project = projectOf(await this.ports.read(ticket.projectId));
      if (project?.workspaceId !== workspace.id) continue;
      const link = ticket.links.find(
        (item) => item.kind === "PULL_REQUEST" && item.key === key,
      );
      const kind = referenced.get(ticketId);
      if (kind === "skip") {
        await this.ports.suppressPr(ticketId, key);
        if (link?.source === "AUTOMATION")
          await this.ports.execute(ticketId, [
            Ticket.actions.removeLink({
              id: link.id,
              source: "AUTOMATION",
              at,
            }),
          ]);
        else if (link && link.closing !== false)
          await this.ports.execute(ticketId, [
            Ticket.actions.updateLinkSnapshot({
              id: link.id,
              closing: false,
              at,
            }),
          ]);
        continue;
      }
      if (!kind) {
        if (link?.source === "AUTOMATION")
          await this.ports.execute(ticketId, [
            Ticket.actions.removeLink({
              id: link.id,
              source: "AUTOMATION",
              at,
            }),
          ]);
        else if (link) await this.snapshot(ticketId, link, pr, intoDefault);
        continue;
      }
      const closing = kind === "closing";
      if (!link) {
        if (
          ticket.linkTombstones.some(
            (item) => item.kind === "PULL_REQUEST" && item.key === key,
          )
        )
          continue;
        const id = generateId();
        await this.ports.execute(ticketId, [
          Ticket.actions.addLink({
            id,
            kind: "PULL_REQUEST",
            key,
            url: pr.html_url,
            title: pr.title,
            state,
            source: "AUTOMATION",
            closing,
            at,
          }),
        ]);
        // A merge's branch travels on the snapshot update, so a PR found
        // already merged reaches automation with `mergedIntoDefaultBranch`.
        if (state === "merged")
          await this.ports.execute(ticketId, [
            Ticket.actions.updateLinkSnapshot({
              id,
              state,
              mergedIntoDefaultBranch: intoDefault,
              at,
            }),
          ]);
        continue;
      }
      const nextClosing =
        link.source === "AUTOMATION"
          ? closing
          : closing && link.closing !== true
            ? true
            : undefined;
      await this.snapshot(ticketId, link, pr, intoDefault, nextClosing);
    }
  }

  private async snapshot(
    ticketId: string,
    link: TicketLink,
    pr: PullJson,
    intoDefault: boolean,
    closing?: boolean,
  ): Promise<void> {
    const state = snapshotState(pr);
    const patch: {
      title?: string;
      state?: string;
      closing?: boolean;
      mergedIntoDefaultBranch?: boolean;
    } = {};
    if (link.title !== pr.title) patch.title = pr.title;
    if (link.state !== state && link.state !== "merged") {
      patch.state = state;
      if (state === "merged") patch.mergedIntoDefaultBranch = intoDefault;
    }
    if (closing !== undefined && link.closing !== closing)
      patch.closing = closing;
    if (!Object.keys(patch).length) return;
    await this.ports.execute(ticketId, [
      Ticket.actions.updateLinkSnapshot({
        id: link.id,
        ...patch,
        at: this.ports.clock.now().toISOString(),
      }),
    ]);
  }

  /** A reference's ticket: a key of any project of the workspace, or a tracked GitHub issue. */
  private async resolve(
    context: RepoContext,
    ref: Reference,
  ): Promise<string | undefined> {
    const { binding, repository } = context;
    if (ref.type === "key")
      return this.ports.ticketByKey(
        binding.workspaceId,
        ref.projectKey,
        ref.number,
      );
    let githubRepoId = binding.githubRepoId;
    if (
      ref.owner &&
      ref.name &&
      (ref.owner.toLowerCase() !== repository.owner.toLowerCase() ||
        ref.name.toLowerCase() !== repository.name.toLowerCase())
    ) {
      const other = await this.boundRepo(
        binding.workspaceId,
        ref.owner,
        ref.name,
      );
      if (other == null) return undefined;
      githubRepoId = other;
    }
    const link = await this.tables.link(
      binding.workspaceId,
      githubRepoId,
      ref.number,
    );
    return link?.tracking === "TRACKED" ? link.ticketId : undefined;
  }

  private async boundRepo(
    workspaceId: string,
    owner: string,
    name: string,
  ): Promise<number | null> {
    for (const binding of await this.tables.bindings()) {
      if (binding.workspaceId !== workspaceId) continue;
      const project = projectOf(await this.ports.read(binding.projectId));
      const repository = project?.repositories.find(
        (item) => item.id === binding.repositoryId,
      );
      if (
        repository &&
        repository.owner.toLowerCase() === owner.toLowerCase() &&
        repository.name.toLowerCase() === name.toLowerCase()
      )
        return binding.githubRepoId;
    }
    return null;
  }

  // ---- Linked PRs in repositories no project binds ----

  /**
   * Step 4 of a run (08 "Links and snapshots"), every 5 min per workspace:
   * reads each linked PR of an unbound repository through a connection
   * that binds another repository of the same owner, least recently
   * checked first, at most 100 a run, on the background budget.
   */
  async unboundTick(): Promise<void> {
    const now = this.ports.clock.nowMs();
    const workspaces = new Set(
      (await this.tables.bindings()).map((binding) => binding.workspaceId),
    );
    for (const workspaceId of workspaces) {
      const last = this.unboundAt.get(workspaceId);
      if (last != null && now - last < UNBOUND_INTERVAL_MS) continue;
      this.unboundAt.set(workspaceId, now);
      try {
        await this.unbound(workspaceId);
      } catch (error) {
        if (!(error instanceof RateLimited))
          logGitHub("unbound_pulls_failed", { error: String(error) }, "warn");
      }
    }
  }

  private async unbound(workspaceId: string): Promise<void> {
    const workspace = workspaceOf(await this.ports.read(workspaceId));
    if (!workspace || workspace.switchboard?.appKey !== this.ports.hostKey())
      return;
    const repos: {
      host: string;
      owner: string;
      name: string;
      connectionId: string;
    }[] = [];
    for (const binding of await this.tables.bindings()) {
      if (binding.workspaceId !== workspaceId) continue;
      const project = projectOf(await this.ports.read(binding.projectId));
      const repository = project?.repositories.find(
        (item) => item.id === binding.repositoryId,
      );
      if (repository)
        repos.push({
          host: repository.host,
          owner: repository.owner.toLowerCase(),
          name: repository.name.toLowerCase(),
          connectionId: repository.connectionId,
        });
    }
    const now = this.ports.clock.nowMs();
    const candidates = [];
    for (const row of await this.ports.openPullLinks(workspaceId)) {
      const parsed = /^([^/]+)\/([^/]+)\/([^#]+)#(\d+)$/.exec(row.key);
      if (!parsed) continue;
      const [, host, owner, name, number] = parsed;
      const bound = repos.some(
        (r) => r.host === host && r.owner === owner && r.name === name,
      );
      const ticket = ticketOf(await this.ports.read(row.ticket_id));
      const link = ticket?.links.find(
        (item) => item.kind === "PULL_REQUEST" && item.key === row.key,
      );
      if (!ticket || !link || link.state === "merged") continue;
      // A bound repository's pass snapshots its PRs as they change. A link
      // a person or an agent added to a PR the pass has already gone past
      // has no snapshot until this reads it once.
      if (bound && link.state != null) continue;
      const updated = Date.parse(link.updatedAt ?? "");
      if (link.state === "closed" && now - updated > CLOSED_KEEP_MS) continue;
      const through = repos.find((r) => r.host === host && r.owner === owner);
      if (!through) continue;
      candidates.push({
        ticketId: ticket.id,
        link,
        host,
        owner,
        name,
        number: Number(number),
        connectionId: through.connectionId,
      });
    }
    candidates.sort(
      (a, b) =>
        (this.checkedAt.get(a.link.key) ?? 0) -
        (this.checkedAt.get(b.link.key) ?? 0),
    );
    for (const item of candidates.slice(0, UNBOUND_READS)) {
      const connection = workspace.githubConnections.find(
        (c) => c.id === item.connectionId,
      );
      if (!connection) continue;
      const deniedKey = `${connection.id}:${item.owner}/${item.name}`;
      if (now - (this.denied.get(deniedKey) ?? -Infinity) < DENIED_MS) continue;
      const client: GitHubClient = await this.ports.sources.client(
        connection.secretRef,
      );
      const path = `/repos/${item.owner}/${item.name}/pulls/${item.number}`;
      const etagKey = `unbound:${workspaceId}`;
      const response = await client.get<PullJson>(path, undefined, {
        etag: await this.tables.etag(etagKey, path),
      });
      this.checkedAt.set(item.link.key, now);
      if (response.status === 403 || response.status === 404) {
        this.denied.set(deniedKey, now);
        continue;
      }
      if (response.notModified || response.status !== 200) continue;
      await this.tables.setEtag(etagKey, path, response.etag);
      const pr = response.body;
      await this.snapshot(
        item.ticketId,
        item.link,
        pr,
        pr.base.ref === pr.base.repo?.default_branch,
      );
    }
  }
}
