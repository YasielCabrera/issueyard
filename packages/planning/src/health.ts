/**
 * Initiative progress and health (09 "Progress and health"). The input carries
 * the current instant (ISO), so time elapsed is the share of the span that has
 * passed at that moment.
 */
export type InitiativeHealthInput = {
  status: "PROPOSED" | "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELED";
  total: number;
  completed: number;
  canceled: number;
  startDate: string | null;
  targetDate: string | null;
  createdAt: string;
  now: string;
};

export type InitiativeHealth = {
  health: "ON_TRACK" | "AT_RISK" | "OFF_TRACK" | null;
  noHealth: "NO_TARGET_DATE" | "NO_OPEN_WORK" | "STATUS" | null;
  elapsed: number | null;
};

const DAY_MS = 86_400_000;

const dayStart = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

function elapsedShare(input: InitiativeHealthInput, target: string): number {
  const start = input.startDate ?? input.createdAt.slice(0, 10);
  const from = dayStart(start);
  const span = dayStart(target) + DAY_MS - from;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (Date.parse(input.now) - from) / span));
}

export function initiativeHealth(
  input: InitiativeHealthInput,
): InitiativeHealth {
  const none = (noHealth: NonNullable<InitiativeHealth["noHealth"]>) => ({
    health: null,
    noHealth,
    elapsed: null,
  });
  if (input.status === "COMPLETED" || input.status === "CANCELED") {
    return none("STATUS");
  }
  const active = input.total - input.canceled;
  if (active <= 0) return none("NO_OPEN_WORK");
  const progress = input.completed / active;
  const target = input.targetDate;
  const elapsed = target === null ? null : elapsedShare(input, target);
  if (progress >= 1) return { health: "ON_TRACK", noHealth: null, elapsed };
  if (target === null) return none("NO_TARGET_DATE");
  if (input.now.slice(0, 10) > target) {
    return { health: "OFF_TRACK", noHealth: null, elapsed: 1 };
  }
  const gap = progress - elapsedShare(input, target);
  const health =
    gap >= -0.1 ? "ON_TRACK" : gap >= -0.25 ? "AT_RISK" : "OFF_TRACK";
  return { health, noHealth: null, elapsed };
}
