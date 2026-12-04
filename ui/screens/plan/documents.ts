import type { PlanDocument } from "../../lib/workspace.js";

/** A ticket's plans by number; plans still waiting for one last, by id. */
export function plansOfTicket(
  plans: readonly PlanDocument[],
  ticketId: string,
): PlanDocument[] {
  return plans
    .filter((plan) => plan.state.global.ticketId === ticketId)
    .sort(
      (a, b) =>
        (a.state.global.number ?? Number.MAX_SAFE_INTEGER) -
          (b.state.global.number ?? Number.MAX_SAFE_INTEGER) ||
        a.header.id.localeCompare(b.header.id),
    );
}

/**
 * The plan a route segment names: its number (`1`, or `P1`), or a provisional
 * `·a1b2` id fragment (06 route map).
 */
export function planBySegment(
  plans: readonly PlanDocument[],
  segment: string,
): PlanDocument | undefined {
  const number = /^P?(\d+)$/i.exec(segment)?.[1];
  if (number)
    return plans.find((p) => p.state.global.number === Number(number));
  const fragment = segment.replace(/^P?·/i, "");
  const matches = plans.filter((plan) => plan.header.id.startsWith(fragment));
  return matches.length === 1 ? matches[0] : undefined;
}
