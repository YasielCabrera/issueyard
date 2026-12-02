/** The project rules of 03 "Operation catalog" that several operations check. */
export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 2_000;
export const STATUS_NAME_MAX = 64;
export const LABEL_NAME_MAX = 50;
export const LABEL_DESCRIPTION_MAX = 100;
export const DAYS_MAX = 365;

export const CATEGORIES = [
  "BACKLOG",
  "UNSTARTED",
  "STARTED",
  "COMPLETED",
  "CANCELED",
] as const;

/** Second-level static route segments that fit the key pattern (12 §6.1). */
const RESERVED_KEYS = new Set([
  "MY",
  "ALL",
  "INBOX",
  "TICKET",
  "SETTINGS",
  "DASHBOARDS",
]);

export const isProjectKey = (key: string) =>
  /^[A-Z][A-Z0-9]{0,9}$/.test(key) && !RESERVED_KEYS.has(key);

/** Names compare without case (05 "Status settings", "Labels"). */
export const sameName = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

type StatusValue = {
  id: string;
  name: string;
  category: string;
  isDefault: boolean;
  closeReason?: string | null;
};

/**
 * 03 "Project": every category has at least one status and exactly one
 * default; ids and names are unique, names are 1 to 64 characters, and only
 * `CANCELED` statuses carry a close reason.
 */
export function isStatusSet(statuses: readonly StatusValue[]) {
  const ids = new Set(statuses.map((s) => s.id));
  const names = new Set(statuses.map((s) => s.name.trim().toLowerCase()));
  return (
    ids.size === statuses.length &&
    names.size === statuses.length &&
    statuses.every(
      (s) =>
        s.name.trim().length >= 1 &&
        s.name.trim().length <= STATUS_NAME_MAX &&
        (s.closeReason == null || s.category === "CANCELED"),
    ) &&
    CATEGORIES.every(
      (category) =>
        statuses.filter((s) => s.category === category && s.isDefault)
          .length === 1,
    )
  );
}
