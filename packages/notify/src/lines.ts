/** The inbox line of each type (11 "Event types"); also the body of a desktop notification. */
export type LineNames = Record<string, string | null | undefined>;

const who = (names: LineNames) =>
  names.human
    ? `${names.actor} (for ${names.human})`
    : (names.actor ?? "Someone");

const text = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

export function inboxLine(
  type: string,
  payload: Record<string, unknown>,
  names: LineNames,
): string {
  const excerpt = names.excerpt ? `: ${names.excerpt}` : "";
  switch (type) {
    case "assigned":
      return `${who(names)} assigned you`;
    case "mentioned": {
      const place = text(payload.in, "comment").replace("_", " ");
      return `${who(names)} mentioned you in ${/^[aeiou]/.test(place) ? "an" : "a"} ${place}${excerpt}`;
    }
    case "commented":
      return names.excerpt
        ? `${who(names)} commented: ${names.excerpt}`
        : `${who(names)} commented`;
    case "status_changed":
      return `${who(names)} changed status: ${names.fromStatus ?? "?"} → ${names.toStatus ?? "?"}`;
    case "reacted":
      return `${who(names)} reacted ${text(payload.emoji)} to your comment`;
    case "plan_ready":
      return `${who(names)} marked ${names.plan ?? names.issue} ready for review`;
    case "plan_commented":
      return `${who(names)} commented on ${names.plan ?? names.issue}${excerpt}`;
    case "agent_started":
      return `${who(names)} started working on ${names.issue}`;
    case "github_conflict":
      return `${listFields(payload.fields)} changed on GitHub and here`;
    case "sync_error":
      // The error can be raw text, so it shows only in the opened item (12 §4.8).
      return `Sync with ${String(payload.repository)} failed`;
    case "edit_not_applied":
      return `Your edit to ${names.plan ?? names.issue} didn't apply because the ${payload.target === "plan" ? "plan" : "description"} changed`;
    case "forged_operation":
      return `A forged system operation on ${names.issue ?? "a document"} was ignored`;
    case "sync_stuck":
      return `${names.issue ?? "A document"} can't sync: a change is stuck`;
    default:
      return type;
  }
}

function listFields(fields: unknown): string {
  const list = Array.isArray(fields) ? fields.map(String) : [];
  if (list.length === 0) return "Fields";
  const text = list.join(" and ").replace(/, /g, ", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
