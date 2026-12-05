// A widget's `config` (11 "Widget config"): one JSON object with `version` and
// the keys of its type. A missing or invalid key reads as its default, an
// unknown key is kept as it is on save, and a `version` above what this
// client knows is "Unsupported widget".
import {
  EMPTY_FILTER_SET,
  readFilterSet,
  type FilterSet,
} from "../../../packages/filters/src/index.js";

export const CONFIG_VERSION = 1;

export const WIDGET_TYPES = [
  "ticket_count",
  "breakdown",
  "throughput",
  "burnup",
  "pulse",
  "recent_tickets",
  "activity_feed",
  "initiative_progress",
  "github_sync_health",
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** How the settings popover edits a key; `filters` is edited as JSON text. */
export type KeySpec =
  | { control: "choice"; options: readonly string[]; default: string }
  | { control: "int"; min: number; max: number; default: number }
  | { control: "text"; default: string | null }
  | { control: "filters"; default: FilterSet }
  | { control: "list"; default: readonly string[] };

const choice = (
  options: readonly string[],
  fallback = options[0],
): KeySpec => ({ control: "choice", options, default: fallback });
const int = (min: number, max: number, fallback: number): KeySpec => ({
  control: "int",
  min,
  max,
  default: fallback,
});
const text = (fallback: string | null = null): KeySpec => ({
  control: "text",
  default: fallback,
});
const filters = (fallback: FilterSet = EMPTY_FILTER_SET): KeySpec => ({
  control: "filters",
  default: fallback,
});
const list = (): KeySpec => ({ control: "list", default: [] });

export const OPEN_FILTERS: FilterSet = {
  version: 1,
  match: "all",
  conditions: [
    {
      id: "open",
      field: "statusCategory",
      op: "is_not",
      values: ["COMPLETED", "CANCELED"],
    },
  ],
};

export const CONFIG_SPECS: Record<WidgetType, Record<string, KeySpec>> = {
  ticket_count: {
    filters: filters(OPEN_FILTERS),
    measure: choice(["COUNT", "POINTS"]),
  },
  breakdown: {
    by: choice(["STATUS", "PRIORITY", "ASSIGNEE", "LABEL", "PROJECT"]),
    filters: filters(),
    measure: choice(["COUNT", "POINTS"]),
  },
  throughput: { weeks: int(4, 52, 12), filters: filters() },
  burnup: {
    source: choice(["CYCLE", "INITIATIVE", "ALL"]),
    cycleId: text("active"),
    initiativeId: text(),
    days: int(30, 365, 90),
    measure: choice(["COUNT", "POINTS"]),
    forecastWeeks: int(1, 8, 4),
    forecast: choice(["LINE", "RANGE"], "RANGE"),
  },
  pulse: {
    granularity: choice(["HOUR", "DAY", "WEEK"], "DAY"),
    who: choice(["EVERYONE", "ME"]),
    filters: filters(),
  },
  recent_tickets: {
    sort: choice(["CREATED", "UPDATED"]),
    limit: int(5, 50, 10),
    filters: filters(),
  },
  activity_feed: {
    limit: int(1, 100, 20),
    actor: text(),
    types: list(),
    filters: filters(),
  },
  initiative_progress: {
    initiativeIds: list(),
    sort: choice(["TARGET", "PROGRESS", "HEALTH"]),
  },
  github_sync_health: { projectIds: list() },
};

/**
 * The specs a dashboard offers: a project's has no `PROJECT` breakdown, and a
 * workspace's burn-up offers no cycle source, since "active" needs a project
 * (`readWidgetConfig` still keeps a stored one that names its cycle).
 */
export function specsFor(
  type: WidgetType,
  projectScoped: boolean,
): Record<string, KeySpec> {
  const specs = CONFIG_SPECS[type];
  if (type === "breakdown" && projectScoped)
    return {
      ...specs,
      by: choice(["STATUS", "PRIORITY", "ASSIGNEE", "LABEL"]),
    };
  if (type === "burnup" && !projectScoped)
    return { ...specs, source: choice(["INITIATIVE", "ALL"], "ALL") };
  return specs;
}

export type ConfigValues = Record<string, unknown>;

export type ReadConfig =
  | { kind: "ok"; values: ConfigValues; raw: Record<string, unknown> }
  | { kind: "unsupported" };

export const isWidgetType = (type: string): type is WidgetType =>
  (WIDGET_TYPES as readonly string[]).includes(type);

function readKey(spec: KeySpec, value: unknown): unknown {
  switch (spec.control) {
    case "choice":
      return typeof value === "string" && spec.options.includes(value)
        ? value
        : spec.default;
    case "int":
      return typeof value === "number" &&
        Number.isInteger(value) &&
        value >= spec.min &&
        value <= spec.max
        ? value
        : spec.default;
    case "text":
      return typeof value === "string" && value !== "" ? value : spec.default;
    case "filters":
      return readFilterSet(value)?.set ?? spec.default;
    case "list":
      return Array.isArray(value) && value.every((v) => typeof v === "string")
        ? value
        : spec.default;
  }
}

/**
 * What a widget of `type` shows for the stored `config`: every key of its type
 * with the stored value or the default, and the stored object for saving.
 */
export function readWidgetConfig(
  type: string,
  config: string,
  projectScoped = true,
): ReadConfig {
  if (!isWidgetType(type)) return { kind: "unsupported" };
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(config);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      raw = parsed as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const version = typeof raw.version === "number" ? raw.version : 1;
  if (version > CONFIG_VERSION) return { kind: "unsupported" };
  const values: ConfigValues = {};
  for (const [key, spec] of Object.entries(specsFor(type, projectScoped)))
    values[key] = readKey(spec, raw[key]);
  // 11: a workspace burn-up reads `CYCLE` only with an explicit cycle; `"active"` needs a project.
  if (
    type === "burnup" &&
    !projectScoped &&
    raw.source === "CYCLE" &&
    typeof raw.cycleId === "string" &&
    raw.cycleId !== "" &&
    raw.cycleId !== "active"
  )
    values.source = "CYCLE";
  return { kind: "ok", values, raw };
}

/** The stored text after changing `patch` keys of `raw`; unknown keys stay. */
export function writeWidgetConfig(
  raw: Record<string, unknown>,
  patch: Record<string, unknown>,
): string {
  return JSON.stringify({ ...raw, version: CONFIG_VERSION, ...patch });
}
