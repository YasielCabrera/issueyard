/**
 * The keys of 03 "Account preferences": what `SET_PREFERENCE` accepts for
 * each key, where the value lives and how two writes merge.
 */

type Check = (value: unknown) => boolean;

export type PreferenceRule = {
  /** Nested under a workspace or project id, named by `scope`. */
  scoped: boolean;
  /** `item`: one item of a list per write, keyed by `itemId`. */
  merge: "whole" | "item";
  value: Check;
  /** Per-item lists: the most items the list holds. */
  max?: number;
  /** Recent lists drop their oldest item instead of refusing a new one. */
  recent?: boolean;
};

const isString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;
const isNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
const isTime = (value: unknown) =>
  isString(value) && !Number.isNaN(Date.parse(value));
const oneOf =
  (...values: unknown[]): Check =>
  (value) =>
    values.includes(value);
const listOf =
  (check: Check, max: number, unique = false): Check =>
  (value) =>
    Array.isArray(value) &&
    value.length <= max &&
    value.every(check) &&
    (!unique || new Set(value).size === value.length);

/** A plain object with exactly the given fields, each passing its check. */
const objectOf =
  (fields: Record<string, Check>): Check =>
  (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const keys = Object.keys(value);
    return (
      keys.length === Object.keys(fields).length &&
      Object.entries(fields).every(
        ([name, check]) =>
          keys.includes(name) &&
          check((value as Record<string, unknown>)[name]),
      )
    );
  };

const recentItem = objectOf({ id: isString, at: isTime });

const RULES: Record<string, PreferenceRule> = {
  favorites: {
    scoped: true,
    merge: "item",
    max: 100,
    value: objectOf({
      id: isString,
      kind: oneOf("view", "dashboard", "initiative"),
      position: isNumber,
    }),
  },
  starredProjects: {
    scoped: true,
    merge: "item",
    max: 50,
    value: objectOf({ id: isString, position: isNumber }),
  },
  hiddenProjects: {
    scoped: true,
    merge: "item",
    max: 200,
    value: objectOf({ id: isString }),
  },
  recentProjects: {
    scoped: true,
    merge: "item",
    max: 10,
    recent: true,
    value: recentItem,
  },
  recentIssues: {
    scoped: true,
    merge: "item",
    max: 10,
    recent: true,
    value: recentItem,
  },
  lastProject: { scoped: true, merge: "whole", value: isString },
  projectOrder: {
    scoped: true,
    merge: "whole",
    value: listOf(isString, 200, true),
  },
  "issue.openMode": {
    scoped: false,
    merge: "whole",
    value: oneOf("panel", "page"),
  },
  "issue.statusHistory": {
    scoped: false,
    merge: "whole",
    value: objectOf({
      open: (v) => typeof v === "boolean",
      view: oneOf("compact", "timeline"),
    }),
  },
  "issue.activityOrder": {
    scoped: false,
    merge: "whole",
    value: oneOf("oldest", "newest"),
  },
  confirmGitHubStateChange: {
    scoped: false,
    merge: "whole",
    value: (v) => typeof v === "boolean",
  },
  "cycles.layout": {
    scoped: true,
    merge: "whole",
    value: oneOf("table", "timeline"),
  },
  "initiatives.tabOrder": {
    scoped: true,
    merge: "whole",
    value: listOf(isString, 5, true),
  },
  "initiatives.lastTab": { scoped: true, merge: "whole", value: isString },
  "dashboards.lastTab": { scoped: true, merge: "whole", value: isString },
  "notifications.desktop.types": {
    scoped: false,
    merge: "whole",
    value: listOf(isString, 100, true),
  },
  "notifications.desktopPrompt": {
    scoped: false,
    merge: "whole",
    value: oneOf("dismissed"),
  },
};

const VIEW_TABS: PreferenceRule = {
  scoped: true,
  merge: "whole",
  value: objectOf({
    order: listOf(isString, 100, true),
    hidden: listOf(isString, 100, true),
  }),
};

/** The rule of `key`, or undefined for a key 03 doesn't list. */
export const preferenceRule = (key: string): PreferenceRule | undefined =>
  Object.hasOwn(RULES, key)
    ? RULES[key]
    : /^viewTabs:\S{1,128}$/.test(key)
      ? VIEW_TABS
      : undefined;

/** Every value is at most 16 KB as `JSONText`. */
export const PREFERENCE_VALUE_MAX_BYTES = 16 * 1024;
