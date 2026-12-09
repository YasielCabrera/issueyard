/**
 * The pull-request moves of 08 "Automation". github-sync discovers pull
 * requests and keeps their link snapshots; this module moves tickets when a
 * `PULL_REQUEST` link's snapshot changes, whoever wrote it. Each event fires
 * once per ticket, PR key and event, recorded in `automation_pr_events`;
 * a merge waits while another closing PR of the ticket is still open.
 */
import type { Action, OperationWithContext } from "document-model";
import type { Kysely } from "kysely";
import { Ticket } from "../../document-models/ticket/index.js";
import { actionType, globalStateOf, inputOf } from "../shared/index.js";
import type { Clock } from "../shared/index.js";

export type PrEventsTable = {
  ticket_id: string;
  pr_key: string;
  /**
   * `opened`, `merged` or `suppressed`; `agent_linked` while an agent's
   * link waits for its first snapshot (08 "Agents and GitHub", D29).
   */
  event: string;
  /** `fired` or `waiting`; null for `suppressed`. */
  state: string | null;
  at: Date;
};

export type PrDB = { automation_pr_events: PrEventsTable };

type Link = {
  id: string;
  kind: string;
  key: string;
  state: string | null;
  closing: boolean | null;
  source: string;
};

type TicketState = {
  projectId?: string;
  statusId?: string;
  links?: Link[];
};

/** What the moves read of a project. */
export type PrProject = {
  statuses: { id: string; category: string; isDefault: boolean }[];
  deletedStatuses: { id: string; reassignTo: string }[];
  prOpenedStatusId: string | null;
  prMergedStatusId: string | null;
  /** 05 "Sub-tickets": the parent's close moves its open children. */
  closeChildrenWhenParentCloses: boolean;
};

export type PrDeps = {
  clock: Clock;
  project(projectId: string): Promise<PrProject | undefined>;
  /** A sort key after every ticket of the status: the end of its column. */
  endOfColumn(projectId: string, statusId: string): Promise<string>;
  send(ticketId: string, actions: Action[]): Promise<void>;
  /** github-sync's `enqueuePush`, so a move of a tracked ticket closes its GitHub issue. */
  enqueuePush(ticketId: string, options: { hold?: string[] }): Promise<void>;
  /** Whether a registered agent's key signed the operation, whatever its switch. */
  signedByAgent(entry: OperationWithContext): Promise<boolean>;
  /** Marks the move about to be sent as held, so a cascade it sets off holds too. */
  noteHeldMove(ticketId: string, statusId: string): Promise<void>;
};

const RANK: Record<string, number> = {
  BACKLOG: 0,
  UNSTARTED: 1,
  STARTED: 2,
  COMPLETED: 3,
};

const isPull = (link: Link | undefined): link is Link =>
  link?.kind === "PULL_REQUEST";

export class PrAutomation {
  private readonly db: Kysely<PrDB>;
  private readonly deps: PrDeps;

  constructor(db: Kysely<PrDB>, deps: PrDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** `suppressPr(ticketId, key)`: a skip word named this ticket in this PR. */
  async suppress(ticketId: string, key: string): Promise<void> {
    await this.db
      .insertInto("automation_pr_events")
      .values({
        ticket_id: ticketId,
        pr_key: key,
        event: "suppressed",
        state: null,
        at: this.deps.clock.now(),
      })
      .onConflict((oc) =>
        oc.columns(["ticket_id", "pr_key", "event"]).doNothing(),
      )
      .execute();
  }

  /** A link operation on an owned ticket. */
  async onLink(entry: OperationWithContext): Promise<void> {
    const type = actionType(entry);
    const ticket = globalStateOf<TicketState>(entry);
    if (!ticket?.projectId || !ticket.statusId) return;
    const ticketId = entry.context.documentId;
    const links = ticket.links ?? [];
    if (type === "REMOVE_LINK") return this.release(ticketId, ticket);
    if (type === "ADD_LINK") {
      const input = inputOf<{ kind: string; key: string; source: string }>(
        entry,
      );
      const link = links.find(
        (item) => item.kind === input.kind && item.key === input.key,
      );
      if (!isPull(link)) return;
      // A placeholder an agent added: github-sync's first snapshot of it
      // tells whether the PR had merged before the agent linked it.
      if (link.state == null && (await this.deps.signedByAgent(entry)))
        await this.db
          .insertInto("automation_pr_events")
          .values({
            ticket_id: ticketId,
            pr_key: link.key,
            event: "agent_linked",
            state: null,
            at: this.deps.clock.now(),
          })
          .onConflict((oc) =>
            oc.columns(["ticket_id", "pr_key", "event"]).doNothing(),
          )
          .execute();
      // A member linking the PR by hand ends a skip word's suppression.
      if (input.source === "USER")
        await this.db
          .deleteFrom("automation_pr_events")
          .where("ticket_id", "=", ticketId)
          .where("pr_key", "=", link.key)
          .where("event", "=", "suppressed")
          .execute();
      if (link.state === "open") await this.opened(ticketId, ticket, link);
      // The merge's branch isn't in ADD_LINK: the snapshot update that
      // carries `mergedIntoDefaultBranch` evaluates it.
      if (link.state === "closed") await this.release(ticketId, ticket);
      return;
    }
    if (type !== "UPDATE_LINK_SNAPSHOT") return;
    const input = inputOf<{
      id: string;
      state?: string;
      closing?: boolean;
      mergedIntoDefaultBranch?: boolean;
    }>(entry);
    const link = links.find((item) => item.id === input.id);
    if (!isPull(link)) return;
    const agentLinked =
      input.state !== undefined &&
      (await this.db
        .deleteFrom("automation_pr_events")
        .where("ticket_id", "=", ticketId)
        .where("pr_key", "=", link.key)
        .where("event", "=", "agent_linked")
        .executeTakeFirst()
        .then((result) => result.numDeletedRows > 0n));
    if (input.state === "open") await this.opened(ticketId, ticket, link);
    if (input.state === "merged")
      await this.merged(
        ticketId,
        ticket,
        link,
        input.mergedIntoDefaultBranch === true,
        agentLinked,
      );
    if (
      input.state === "closed" ||
      input.state === "merged" ||
      input.closing === false
    )
      await this.release(ticketId, ticket);
  }

  private async has(ticketId: string, key: string, event: string) {
    return this.db
      .selectFrom("automation_pr_events")
      .select("state")
      .where("ticket_id", "=", ticketId)
      .where("pr_key", "=", key)
      .where("event", "=", event)
      .executeTakeFirst();
  }

  private async opened(ticketId: string, ticket: TicketState, link: Link) {
    if (link.closing !== true) return;
    if (await this.has(ticketId, link.key, "suppressed")) return;
    const claimed = await this.db
      .insertInto("automation_pr_events")
      .values({
        ticket_id: ticketId,
        pr_key: link.key,
        event: "opened",
        state: "fired",
        at: this.deps.clock.now(),
      })
      .onConflict((oc) =>
        oc.columns(["ticket_id", "pr_key", "event"]).doNothing(),
      )
      .returning("ticket_id")
      .executeTakeFirst();
    if (!claimed) return;
    const project = await this.deps.project(ticket.projectId!);
    await this.move(ticketId, ticket, project?.prOpenedStatusId, "PR_OPENED");
  }

  /** The merge rule, steps 1 to 3 of 08 "Automation". */
  private async merged(
    ticketId: string,
    ticket: TicketState,
    link: Link,
    intoDefault: boolean,
    held: boolean,
  ) {
    if (await this.has(ticketId, link.key, "suppressed")) return;
    const row = await this.has(ticketId, link.key, "merged");
    if (row?.state === "fired") return;
    if (link.closing !== true || !intoDefault) return;
    if (this.blocked(ticket, link.key)) {
      await this.db
        .insertInto("automation_pr_events")
        .values({
          ticket_id: ticketId,
          pr_key: link.key,
          event: "merged",
          state: "waiting",
          at: this.deps.clock.now(),
        })
        .onConflict((oc) =>
          oc.columns(["ticket_id", "pr_key", "event"]).doNothing(),
        )
        .execute();
      return;
    }
    await this.fire(ticketId, ticket, link.key, held);
  }

  /** Another closing PR of the ticket is still open or draft. */
  private blocked(ticket: TicketState, key: string): boolean {
    return (ticket.links ?? []).some(
      (other) =>
        other.kind === "PULL_REQUEST" &&
        other.key !== key &&
        other.closing === true &&
        (other.state === "open" || other.state === "draft"),
    );
  }

  /** Writes the merge as fired, once, and moves the ticket. */
  private async fire(
    ticketId: string,
    ticket: TicketState,
    key: string,
    held = false,
  ) {
    const claimed = await this.db
      .insertInto("automation_pr_events")
      .values({
        ticket_id: ticketId,
        pr_key: key,
        event: "merged",
        state: "fired",
        at: this.deps.clock.now(),
      })
      .onConflict((oc) =>
        oc
          .columns(["ticket_id", "pr_key", "event"])
          .doUpdateSet({ state: "fired" })
          .where("automation_pr_events.state", "=", "waiting"),
      )
      .returning("ticket_id")
      .executeTakeFirst();
    if (!claimed) return;
    const project = await this.deps.project(ticket.projectId!);
    await this.move(
      ticketId,
      ticket,
      project?.prMergedStatusId,
      "PR_MERGED",
      held,
    );
  }

  /** Re-evaluation: a sibling stopped blocking, so waiting merges may fire. */
  private async release(ticketId: string, ticket: TicketState) {
    const waiting = await this.db
      .selectFrom("automation_pr_events")
      .select("pr_key")
      .where("ticket_id", "=", ticketId)
      .where("event", "=", "merged")
      .where("state", "=", "waiting")
      .execute();
    for (const row of waiting)
      if (!this.blocked(ticket, row.pr_key))
        await this.fire(ticketId, ticket, row.pr_key);
  }

  /**
   * Forward only: category rank, then place in the status list. A canceled
   * ticket never moves, and a missing target falls back to its category's
   * default through the deleted status's replacement.
   */
  private async move(
    ticketId: string,
    ticket: TicketState,
    targetId: string | null | undefined,
    reason: "PR_OPENED" | "PR_MERGED",
    held = false,
  ) {
    if (!targetId) return;
    const project = await this.deps.project(ticket.projectId!);
    if (!project) return;
    const statuses = project.statuses;
    const target =
      statuses.find((s) => s.id === targetId) ??
      statuses.find(
        (s) =>
          s.id ===
          project.deletedStatuses.find((d) => d.id === targetId)?.reassignTo,
      );
    const current = statuses.find((s) => s.id === ticket.statusId);
    if (!target || !current || current.category === "CANCELED") return;
    if (target.category === "CANCELED") return;
    const rank = (status: { id: string; category: string }) =>
      (RANK[status.category] ?? -1) * 1_000 + statuses.indexOf(status as never);
    if (rank(target) <= rank(current)) return;
    if (held) await this.deps.noteHeldMove(ticketId, target.id);
    await this.deps.send(ticketId, [
      Ticket.actions.setStatus({
        statusId: target.id,
        sortKey: await this.deps.endOfColumn(ticket.projectId!, target.id),
        reason,
        at: this.deps.clock.now().toISOString(),
      }),
    ]);
    // D29: a move an agent's operation set off moves here and holds the
    // state until a member sends it.
    await this.deps.enqueuePush(ticketId, { hold: held ? ["state"] : [] });
  }
}

export async function upPrEvents(db: Kysely<PrDB>): Promise<void> {
  await db.schema
    .createTable("automation_pr_events")
    .addColumn("ticket_id", "varchar(255)", (col) => col.notNull())
    .addColumn("pr_key", "text", (col) => col.notNull())
    .addColumn("event", "text", (col) => col.notNull())
    .addColumn("state", "text")
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("automation_pr_events_pk", [
      "ticket_id",
      "pr_key",
      "event",
    ])
    .ifNotExists()
    .execute();
}
