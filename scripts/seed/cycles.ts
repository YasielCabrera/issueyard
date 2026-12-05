import { Project } from "../../document-models/project/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { addDays, utcDay } from "../../packages/planning/src/index.js";
import type { SeedContext } from "./context.js";

type Action = {
  id: string;
  type: string;
  timestampUtcMs: string;
  input: unknown;
  scope: string;
};

const EXECUTE = `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`;

/**
 * Two cycles per project, one completed and one active, with the project's
 * tickets spread over them and some left out (09). Asking for cycles turns
 * the feature on for the seeded projects.
 */
export async function seedCycles(ctx: SeedContext): Promise<void> {
  const send = (documentId: string, actions: Action[]) =>
    ctx.reactor(EXECUTE, {
      id: documentId,
      actions: actions.map((a) => ({
        id: a.id,
        type: a.type,
        timestampUtcMs: a.timestampUtcMs,
        input: a.input,
        scope: a.scope,
      })),
    });
  const at = new Date().toISOString();
  const today = utcDay(new Date());
  for (const projectId of ctx.projects) {
    const state = await ctx.read<{
      features: Record<string, boolean>;
      cycles: { id: string }[];
    }>(projectId);
    const completed = `cycle-${ctx.rng.id()}`;
    const active = `cycle-${ctx.rng.id()}`;
    const actions: Action[] = [
      Project.actions.setFeatures({
        features: {
          cycles: true,
          initiatives: state.features.initiatives ?? false,
          estimates: state.features.estimates ?? false,
          subTickets: state.features.subTickets ?? true,
        },
        at,
      }),
    ];
    if (state.cycles.length === 0)
      actions.push(
        Project.actions.addCycle({
          id: completed,
          name: "Cycle 1",
          startDate: addDays(today, -21),
          endDate: addDays(today, -8),
          at,
        }),
        Project.actions.addCycle({
          id: active,
          name: "Cycle 2",
          startDate: addDays(today, -7),
          endDate: addDays(today, 6),
          at,
        }),
      );
    await send(projectId, actions);
    if (state.cycles.length > 0) continue;
    for (const ticket of ctx.ticketIds.filter(
      (t) => t.projectId === projectId,
    )) {
      const roll = ctx.rng.next();
      const cycleId = roll < 0.4 ? completed : roll < 0.8 ? active : null;
      if (cycleId)
        await send(ticket.id, [Ticket.actions.setCycle({ cycleId, at })]);
    }
  }
}
