// The display schema of 06 "Display schema": shared keys and one object per
// layout. Reading fills missing keys with defaults and replaces invalid
// values, so a stored object from any version renders.

export const LAYOUTS = ["board", "table", "timeline", "calendar"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const GROUP_FIELDS = [
  "none",
  "status",
  "project",
  "assignee",
  "agent",
  "priority",
  "cycle",
  "initiative",
] as const;
export type GroupBy = (typeof GROUP_FIELDS)[number];

export const ORDER_FIELDS = [
  "manual",
  "key",
  "title",
  "status",
  "priority",
  "assignee",
  "estimate",
  "startDate",
  "dueDate",
  "created",
  "updated",
] as const;
export type OrderBy = (typeof ORDER_FIELDS)[number];

export const PROPERTIES = [
  "key",
  "project",
  "status",
  "priority",
  "assignees",
  "agent",
  "labels",
  "estimate",
  "startDate",
  "dueDate",
  "cycle",
  "initiative",
  "subTicketProgress",
  "pullRequests",
  "plans",
  "comments",
  "source",
  "created",
  "updated",
  "statusAge",
] as const;
export type Property = (typeof PROPERTIES)[number];

export type Ordering = { field: OrderBy; direction: "asc" | "desc" };
export type SubTickets = {
  separate: boolean;
  nested: boolean;
  collapsed: boolean;
};

export type ListDisplay = {
  group: GroupBy;
  subGroup: GroupBy;
  ordering: Ordering;
  showEmptyGroups: boolean;
  subTickets: SubTickets;
  showRelations: boolean;
  properties: Property[];
  groupCollapse: Record<string, boolean>;
};
export type BoardDisplay = ListDisplay & { hiddenGroups: string[] };
export type TableDisplay = ListDisplay & {
  columnWidths: Record<string, number>;
};
export type TimelineDisplay = TableDisplay & {
  scale: "week" | "month" | "quarter";
};
export type CalendarDisplay = {
  mode: "month" | "byDay" | "byWeek";
  dateField: "dueDate" | "startDate";
  days: number;
  weeks: number;
  splitByDay: boolean;
  showUnscheduled: boolean;
};

export type Display = {
  version: 1;
  showArchived: boolean;
  weekStart: 0 | 1 | 6;
  board: BoardDisplay;
  table: TableDisplay;
  timeline: TimelineDisplay;
  calendar: CalendarDisplay;
};

const subTickets = (): SubTickets => ({
  separate: true,
  nested: false,
  collapsed: false,
});

/** The defaults of 06, with `weekStart` from the browser locale. */
export function defaultDisplay(
  weekStart: 0 | 1 | 6 = localeWeekStart(),
): Display {
  return {
    version: 1,
    showArchived: false,
    weekStart,
    board: {
      group: "status",
      subGroup: "none",
      ordering: { field: "manual", direction: "asc" },
      showEmptyGroups: true,
      subTickets: subTickets(),
      showRelations: false,
      properties: [
        "key",
        "source",
        "priority",
        "labels",
        "dueDate",
        "assignees",
        "agent",
        "subTicketProgress",
        "pullRequests",
        "statusAge",
      ],
      groupCollapse: {},
      hiddenGroups: [],
    },
    table: {
      group: "status",
      subGroup: "none",
      ordering: { field: "manual", direction: "asc" },
      showEmptyGroups: false,
      subTickets: subTickets(),
      showRelations: false,
      properties: ["priority", "labels", "assignees", "dueDate", "updated"],
      columnWidths: {},
      groupCollapse: {},
    },
    timeline: {
      group: "none",
      subGroup: "none",
      ordering: { field: "startDate", direction: "asc" },
      showEmptyGroups: false,
      subTickets: subTickets(),
      showRelations: false,
      properties: [],
      columnWidths: {},
      groupCollapse: {},
      scale: "week",
    },
    calendar: {
      mode: "month",
      dateField: "dueDate",
      days: 7,
      weeks: 2,
      splitByDay: true,
      showUnscheduled: true,
    },
  };
}

function localeWeekStart(): 0 | 1 | 6 {
  if (typeof navigator === "undefined") return 1;
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
    };
    const first = locale.getWeekInfo?.().firstDay;
    if (first === 7) return 0;
    if (first === 6) return 6;
  } catch {
    // An unknown locale keeps Monday.
  }
  return 1;
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
  fallback: T,
): T => (values.includes(value as T) ? (value as T) : fallback);
const bool = (value: unknown, fallback: boolean) =>
  typeof value === "boolean" ? value : fallback;

function readBooleanMap(value: unknown): Record<string, boolean> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => typeof v === "boolean"),
  ) as Record<string, boolean>;
}

function readList(
  raw: Raw,
  fallback: ListDisplay,
  layout: Layout,
): ListDisplay {
  const group = oneOf(GROUP_FIELDS, raw.group, fallback.group);
  const boardGroup = layout === "board" && group === "none" ? "status" : group;
  let subGroup = oneOf(GROUP_FIELDS, raw.subGroup, fallback.subGroup);
  if (subGroup === boardGroup) subGroup = "none";
  const ordering = isObject(raw.ordering) ? raw.ordering : {};
  const sub = isObject(raw.subTickets) ? raw.subTickets : {};
  const properties = Array.isArray(raw.properties)
    ? [
        ...new Set(
          raw.properties.filter((p): p is Property =>
            PROPERTIES.includes(p as Property),
          ),
        ),
      ]
    : fallback.properties;
  return {
    group: boardGroup,
    subGroup,
    ordering: {
      field: oneOf(ORDER_FIELDS, ordering.field, fallback.ordering.field),
      direction: oneOf(
        ["asc", "desc"],
        ordering.direction,
        fallback.ordering.direction,
      ),
    },
    showEmptyGroups: bool(raw.showEmptyGroups, fallback.showEmptyGroups),
    subTickets: {
      separate: bool(sub.separate, fallback.subTickets.separate),
      nested: bool(sub.nested, fallback.subTickets.nested),
      collapsed: bool(sub.collapsed, fallback.subTickets.collapsed),
    },
    showRelations: bool(raw.showRelations, fallback.showRelations),
    properties,
    groupCollapse: readBooleanMap(raw.groupCollapse),
  };
}

function readWidths(value: unknown): Record<string, number> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, v]) => typeof v === "number" && v >= 56 && v <= 800,
    ),
  ) as Record<string, number>;
}

function readInt(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : fallback;
}

/**
 * Reads a stored or overlaid display object (06 "Display schema"): missing
 * keys take the defaults, unknown keys and invalid values are dropped, and a
 * `subGroup` equal to `group` becomes `none`.
 */
export function readDisplay(
  value: unknown,
  defaults = defaultDisplay(),
): Display {
  const raw = isObject(value) ? value : {};
  const board = isObject(raw.board) ? raw.board : {};
  const table = isObject(raw.table) ? raw.table : {};
  const timeline = isObject(raw.timeline) ? raw.timeline : {};
  const calendar = isObject(raw.calendar) ? raw.calendar : {};
  const weekStart = [0, 1, 6].includes(raw.weekStart as number)
    ? (raw.weekStart as 0 | 1 | 6)
    : defaults.weekStart;
  return {
    version: 1,
    showArchived: bool(raw.showArchived, defaults.showArchived),
    weekStart,
    board: {
      ...readList(board, defaults.board, "board"),
      hiddenGroups: Array.isArray(board.hiddenGroups)
        ? board.hiddenGroups.filter((g): g is string => typeof g === "string")
        : [],
    },
    table: {
      ...readList(table, defaults.table, "table"),
      columnWidths: readWidths(table.columnWidths),
    },
    timeline: {
      ...readList(timeline, defaults.timeline, "timeline"),
      columnWidths: readWidths(timeline.columnWidths),
      scale: oneOf(
        ["week", "month", "quarter"],
        timeline.scale,
        defaults.timeline.scale,
      ),
    },
    calendar: {
      mode: oneOf(
        ["month", "byDay", "byWeek"],
        calendar.mode,
        defaults.calendar.mode,
      ),
      dateField: oneOf(
        ["dueDate", "startDate"],
        calendar.dateField,
        defaults.calendar.dateField,
      ),
      days: readInt(calendar.days, 1, 7, defaults.calendar.days),
      weeks: readInt(calendar.weeks, 1, 4, defaults.calendar.weeks),
      splitByDay: bool(calendar.splitByDay, defaults.calendar.splitByDay),
      showUnscheduled: bool(
        calendar.showUnscheduled,
        defaults.calendar.showUnscheduled,
      ),
    },
  };
}

export const AVAILABLE_LAYOUTS: readonly Layout[] = LAYOUTS;

export type ListLayout = "board" | "table";
export const listDisplay = (
  display: Display,
  layout: ListLayout,
): ListDisplay => display[layout];

/**
 * The keys of `next` that differ from `base`, so an overlay holds only what
 * the user changed (06: display overlay values replace saved values key by key).
 */
export function displayPatch(base: Display, next: Display): Raw {
  const patch: Raw = {};
  for (const key of Object.keys(next) as (keyof Display)[]) {
    if (JSON.stringify(base[key]) !== JSON.stringify(next[key]))
      patch[key] = next[key];
  }
  return patch;
}

/** The saved display with an overlay's keys laid over it, key by key. */
export function applyDisplayPatch(base: Display, patch: Raw): Display {
  return readDisplay({ ...base, ...patch }, base);
}

/** The features whose fields a view hides while no project in its scope has them on (09 "Features"). */
export type FeatureFlags = { cycles: boolean; initiatives: boolean };

const LIST_LAYOUTS = ["board", "table", "timeline"] as const;
const FALLBACK_GROUP = { board: "status", table: "status", timeline: "none" };

const hiddenFields = (on: FeatureFlags) =>
  (
    [
      ["cycle", on.cycles],
      ["initiative", on.initiatives],
    ] as const
  )
    .filter(([, shown]) => !shown)
    .map(([field]) => field);

/**
 * `display` without the grouping and property of a feature that is off: its
 * cycles and values stay in the documents and in the stored display, and
 * come back with the feature (09 "Features").
 */
export function hideOffFeatures(display: Display, on: FeatureFlags): Display {
  const hidden = hiddenFields(on);
  if (hidden.length === 0) return display;
  const next = { ...display };
  for (const layout of LIST_LAYOUTS) {
    const list = display[layout];
    next[layout] = {
      ...list,
      group: hidden.includes(list.group as never)
        ? FALLBACK_GROUP[layout]
        : list.group,
      subGroup: hidden.includes(list.subGroup as never)
        ? "none"
        : list.subGroup,
      properties: list.properties.filter((p) => !hidden.includes(p as never)),
    } as never;
  }
  return next;
}

/** An edit of the shown display, written over the stored one without losing what `hideOffFeatures` hid. */
export function restoreHidden(
  edited: Display,
  stored: Display,
  on: FeatureFlags,
): Display {
  const hidden = hiddenFields(on);
  if (hidden.length === 0) return edited;
  const next = { ...edited };
  for (const layout of LIST_LAYOUTS) {
    const was = stored[layout];
    const list = edited[layout];
    next[layout] = {
      ...list,
      group:
        hidden.includes(was.group as never) &&
        list.group === FALLBACK_GROUP[layout]
          ? was.group
          : list.group,
      subGroup:
        hidden.includes(was.subGroup as never) && list.subGroup === "none"
          ? was.subGroup
          : list.subGroup,
      properties: [
        ...list.properties,
        ...was.properties.filter(
          (p) => hidden.includes(p as never) && !list.properties.includes(p),
        ),
      ],
    } as never;
  }
  return next;
}
