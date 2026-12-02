/**
 * The mapping of 05 "Activity timeline": which ticket operations make an
 * entry, its family, and the summary that carries the previous value of a
 * changed field. The `ticket-index` processor writes the rows from it, and
 * the client's local overlay maps its own operations with the same module.
 */

export type ActivityFamily =
  | "CREATED"
  | "COMMENT"
  | "STATUS"
  | "FIELDS"
  | "PEOPLE"
  | "LABELS"
  | "RELATIONS"
  | "LINKS"
  | "ATTACHMENTS"
  | "GITHUB"
  | "PLAN"
  | "ARCHIVE"
  | "MOVE";

/** The fields of a ticket an entry compares, before and after the operation. */
export type TicketFields = {
  projectId: string;
  number: number | null;
  title: string;
  statusId: string;
  priority: string;
  estimate: number | null;
  startDate: string | null;
  dueDate: string | null;
  cycleId: string | null;
  initiativeId: string | null;
  parentId: string | null;
  links?: readonly { key: string; kind: string; state?: string | null }[];
  attachments?: readonly { id: string; name: string }[];
};

export type ActivityEntry = {
  /** `activity.type`: the operation in snake case, `ticket_created` for `INIT_TICKET`. */
  type: string;
  family: ActivityFamily;
  summary: Record<string, unknown>;
};

export type ActivityOperation = {
  type: string;
  input: Record<string, unknown>;
  /** The signer's address, for the watcher rule. */
  signerAddress: string | null;
};

const FIELD_OPERATIONS: Record<string, (keyof TicketFields)[]> = {
  SET_TITLE: ["title"],
  SET_DESCRIPTION: [],
  SET_PRIORITY: ["priority"],
  SET_ESTIMATE: ["estimate"],
  SET_DATES: ["startDate", "dueDate"],
  SET_CYCLE: ["cycleId"],
  SET_INITIATIVE: ["initiativeId"],
  SET_PARENT: ["parentId"],
};

const FAMILY: Record<string, ActivityFamily> = {
  ADD_ASSIGNEE: "PEOPLE",
  REMOVE_ASSIGNEE: "PEOPLE",
  SET_AGENT: "PEOPLE",
  CLEAR_AGENT: "PEOPLE",
  ADD_LABEL: "LABELS",
  REMOVE_LABEL: "LABELS",
  ADD_RELATION: "RELATIONS",
  REMOVE_RELATION: "RELATIONS",
  ADD_LINK: "LINKS",
  REMOVE_LINK: "LINKS",
  ADD_COMMENT: "COMMENT",
  ARCHIVE: "ARCHIVE",
  RESTORE: "ARCHIVE",
};

const snake = (type: string) => type.toLowerCase();
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * The entry an operation adds to the timeline, or null when the timeline
 * hides it. `before` is null for the ticket's first indexed operation.
 * Operations stored with an error never reach this function.
 */
export function activityFor(
  operation: ActivityOperation,
  before: TicketFields | null,
  after: TicketFields,
): ActivityEntry | null {
  const { type, input } = operation;
  if (type === "INIT_TICKET")
    return {
      type: "ticket_created",
      family: "CREATED",
      summary: { projectId: after.projectId },
    };

  const fields = FIELD_OPERATIONS[type];
  if (fields) {
    const changes = fields
      .filter((field) => before === null || before[field] !== after[field])
      .map((field) => ({
        field,
        from: before?.[field] ?? null,
        to: after[field],
      }));
    if (type !== "SET_DESCRIPTION" && changes.length === 0) return null;
    return {
      type: snake(type),
      family: "FIELDS",
      summary:
        type === "SET_DESCRIPTION" ? { field: "description" } : { changes },
    };
  }

  switch (type) {
    case "SET_STATUS":
      if (before !== null && before.statusId === after.statusId) return null;
      return {
        type: "set_status",
        family: "STATUS",
        summary: { from: before?.statusId ?? null, to: after.statusId },
      };
    case "MOVE_TO_PROJECT":
      return {
        type: "move_to_project",
        family: "MOVE",
        summary: {
          fromProjectId: before?.projectId ?? null,
          fromNumber: before?.number ?? null,
          toProjectId: after.projectId,
        },
      };
    case "RENUMBER":
      return {
        type: "renumber",
        family: "MOVE",
        summary: {
          projectId: after.projectId,
          from: input.replaces,
          to: input.number,
          reason: "DUPLICATE",
        },
      };
    case "WATCH":
    case "UNWATCH": {
      const address = text(input.address).toLowerCase();
      if (address === operation.signerAddress) return null;
      return { type: snake(type), family: "PEOPLE", summary: { address } };
    }
    case "UPDATE_LINK_SNAPSHOT": {
      const key = text(input.key);
      const link = after.links?.find(
        (entry) => entry.key === key || entry.key === input.id,
      );
      const previous = before?.links?.find((entry) => entry.key === link?.key);
      const state = link?.state ?? null;
      if (
        link?.kind !== "PULL_REQUEST" ||
        (state !== "merged" && state !== "closed") ||
        previous?.state === state
      )
        return null;
      return {
        type: "pull_request_" + state,
        family: "LINKS",
        summary: { key: link.key, state },
      };
    }
    case "ADD_ATTACHMENT":
    case "REMOVE_ATTACHMENT": {
      const id = text(input.id);
      const name =
        (input.name as string | undefined) ??
        before?.attachments?.find((entry) => entry.id === id)?.name ??
        null;
      return {
        type: snake(type),
        family: "ATTACHMENTS",
        summary: { id, name },
      };
    }
  }

  const family = FAMILY[type];
  if (!family) return null;
  const summary = Object.fromEntries(
    Object.entries(input).filter(([key]) => key !== "at" && key !== "body"),
  );
  return { type: snake(type), family, summary };
}

/** Operations whose entry is visible move `tickets.updated_at` (03 "Index tables"). */
export function movesUpdatedAt(entry: ActivityEntry | null): boolean {
  return entry !== null;
}
