/** Recipient rules of 11 "Recipient rules": pure, so the notifier and its tests share them. */
export const NOTIFICATION_TYPES = [
  "assigned",
  "mentioned",
  "commented",
  "status_changed",
  "reacted",
  "plan_ready",
  "plan_commented",
  "agent_started",
  "github_conflict",
  "sync_error",
  "edit_not_applied",
  "forged_operation",
  "sync_stuck",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** A person who qualifies for several types gets the first (rule 5). */
export const PRECEDENCE: readonly NotificationType[] = [
  "assigned",
  "mentioned",
  "plan_ready",
  "github_conflict",
  "agent_started",
  "status_changed",
  "plan_commented",
  "commented",
  "reacted",
  "sync_error",
  "edit_not_applied",
  "forged_operation",
  "sync_stuck",
];

/** The types that name the actor themselves or the system, so no actor is removed. */
const KEEPS_ACTOR = new Set<NotificationType>([
  "sync_error",
  "edit_not_applied",
  "forged_operation",
  "sync_stuck",
]);

/** The agent's human stays a candidate for these (decision N4). */
const HUMAN_STAYS = new Set<NotificationType>(["plan_ready", "mentioned"]);

export type Candidate = { address: string; type: NotificationType };

export type RecipientActor = {
  kind: "HUMAN" | "AGENT" | "BOT" | "GITHUB";
  address: string | null;
  /** The human behind an agent key. */
  human?: string | null;
  /** A GitHub author mapped to a member: removed from the candidates of a bot operation. */
  mappedMember?: string | null;
};

const lower = (address: string) => address.toLowerCase();

/** Rule 3. */
export function removeActor(
  candidates: Candidate[],
  actor: RecipientActor,
): Candidate[] {
  return candidates.filter(({ address, type }) => {
    if (KEEPS_ACTOR.has(type)) return true;
    const key = lower(address);
    if (actor.kind === "HUMAN") return key !== actor.address?.toLowerCase();
    if (actor.kind === "AGENT") {
      if (key === actor.address?.toLowerCase()) return false;
      return !(
        !HUMAN_STAYS.has(type) &&
        actor.human &&
        key === actor.human.toLowerCase()
      );
    }
    return !(actor.mappedMember && key === actor.mappedMember.toLowerCase());
  });
}

/**
 * Rules 2 to 5 over the candidates of rule 1. `eligible` is rule 4 (and keeps
 * agents and non-members out, rule 2).
 */
export function selectRecipients(
  candidates: Candidate[],
  actor: RecipientActor,
  eligible: (address: string) => boolean,
): Candidate[] {
  const chosen = new Map<string, Candidate>();
  for (const candidate of removeActor(candidates, actor)) {
    if (!eligible(candidate.address)) continue;
    const key = lower(candidate.address);
    const held = chosen.get(key);
    if (
      !held ||
      PRECEDENCE.indexOf(candidate.type) < PRECEDENCE.indexOf(held.type)
    )
      chosen.set(key, { address: key, type: candidate.type });
  }
  return [...chosen.values()];
}
