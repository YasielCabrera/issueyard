import { generateId, type Action } from "document-model";
import { InitiativeV1 } from "../../document-models/initiative/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { Issue } from "../../document-models/issue/index.js";
import { addDays, utcDay } from "../../packages/planning/src/index.js";
import { createStamped, execute, type SeedContext } from "./context.js";

const LINKED_PER_INITIATIVE = 30;

/** Two initiatives over the seeded projects with target dates and linked issues (09). */
export async function seedInitiatives(ctx: SeedContext): Promise<void> {
  const workspace = await ctx.read<{
    rosters: RosterIds;
    switchboard: { address: string };
  }>(ctx.workspaceId);
  const policy = initiativePolicy(
    workspace.rosters,
    workspace.switchboard.address,
  );
  const inProcess =
    ctx.client && ctx.timeline
      ? { client: ctx.client, timeline: ctx.timeline }
      : undefined;
  const now = inProcess ? inProcess.timeline.tick().getTime() : Date.now();
  const today = utcDay(new Date(now));

  const specs = [
    {
      title: "Reliability push",
      status: "ACTIVE",
      priority: "HIGH",
      startDate: addDays(today, -14),
      targetDate: addDays(today, 30),
    },
    {
      title: "Self-serve onboarding",
      status: "PLANNED",
      priority: "MEDIUM",
      startDate: addDays(today, 7),
      targetDate: addDays(today, 75),
    },
  ] as const;

  const send = async (id: string, actions: Action[]) => {
    if (inProcess) {
      const batch = await inProcess.client.write.execute(
        id,
        "main",
        actions.map((action) => inProcess.timeline.action(action)),
      );
      await batch.readable;
      return;
    }
    await execute(ctx, id, actions);
  };

  const ids: string[] = [];
  for (const spec of specs) {
    const init = (at: string, revisionId: string) =>
      InitiativeV1.actions.initInitiative({
        ...spec,
        description: "",
        revisionId,
        projectIds: ctx.projects,
        at,
      });
    if (inProcess) {
      ids.push(
        await createStamped(
          inProcess,
          ctx.driveId,
          "issueyard/initiative",
          policy,
          init,
        ),
      );
      continue;
    }
    const draft = InitiativeV1.utils.createDocument();
    (draft.state as { auth?: unknown }).auth = policy;
    const { createDocument } = await ctx.reactor<{
      createDocument: { id: string };
    }>(
      `mutation ($document: JSONObject!, $parent: String) { createDocument(document: $document, parentIdOrSlug: $parent) { id } }`,
      { document: draft, parent: ctx.driveId },
    );
    await send(createDocument.id, [
      init(new Date().toISOString(), generateId()),
    ]);
    ids.push(createDocument.id);
  }

  const linked = ctx.issueIds.slice(0, LINKED_PER_INITIATIVE * ids.length);
  for (const [index, issue] of linked.entries()) {
    await send(issue.id, [
      Issue.actions.setInitiative({
        initiativeId: ids[index % ids.length],
        at: (inProcess?.timeline.tick() ?? new Date()).toISOString(),
      }),
    ]);
  }
}
