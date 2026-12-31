import { Project } from "../../document-models/project/index.js";
import { Issue } from "../../document-models/issue/index.js";
import { addDays, utcDay } from "../../packages/planning/src/index.js";
import { execute, type SeedContext } from "./context.js";

/**
 * Two cycles per project, one completed and one active, with the project's
 * issues spread over them and some left out (09). Asking for cycles turns
 * the feature on for the seeded projects.
 */
export async function seedCycles(ctx: SeedContext): Promise<void> {
  const at = new Date().toISOString();
  const today = utcDay(new Date());
  for (const projectId of ctx.projects) {
    const state = await ctx.read<{
      features: Record<
        "cycles" | "initiatives" | "estimates" | "subIssues",
        boolean
      >;
    }>(projectId);
    const completed = `cycle-${ctx.rng.id()}`;
    const active = `cycle-${ctx.rng.id()}`;
    await execute(ctx, projectId, [
      Project.actions.setFeatures({
        features: { ...state.features, cycles: true },
        at,
      }),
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
    ]);
    for (const issue of ctx.issueIds.filter((t) => t.projectId === projectId)) {
      const roll = ctx.rng.next();
      const cycleId = roll < 0.4 ? completed : roll < 0.8 ? active : null;
      if (cycleId)
        await execute(ctx, issue.id, [Issue.actions.setCycle({ cycleId, at })]);
    }
  }
}
