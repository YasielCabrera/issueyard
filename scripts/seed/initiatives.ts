import type { IReactorClient } from "@powerhousedao/reactor";
import { addRelationshipAction } from "@powerhousedao/reactor";
import { creationActions, generateId, type Action } from "document-model";
import { InitiativeV1 } from "../../document-models/initiative/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { Ticket } from "../../document-models/ticket/index.js";
import type { SeedTimeline } from "../../tests/harness/seed/index.js";
import type { SeedContext } from "./context.js";

const DAY_MS = 86_400_000;
const LINKED_PER_INITIATIVE = 30;

type InProcess = { client: IReactorClient; timeline: SeedTimeline };

const toInput = (action: Action) => ({
  id: action.id,
  type: action.type,
  timestampUtcMs: action.timestampUtcMs,
  input: action.input,
  scope: action.scope,
});

/** A document born with its policy and `init`, stamped by the seed's timeline. */
async function createStamped(
  inProcess: InProcess,
  driveId: string,
  policy: unknown,
  init: (at: string, revisionId: string) => Action,
): Promise<string> {
  const { client, timeline } = inProcess;
  const draft = await client.read.newDocument("ticket-landia/initiative", {
    name: "",
  });
  (draft.state as { auth?: unknown }).auth = policy;
  timeline.header(draft);
  const id = draft.header.id;
  const stamp = (action: Action) => timeline.action(action);
  const batch = await client.write.executeBatch({
    jobs: [
      {
        key: "create",
        documentId: id,
        scope: "document",
        branch: "main",
        actions: creationActions(
          draft,
          draft.header.protocolVersions ?? {},
        ).map(stamp),
        dependsOn: [],
      },
      {
        key: "parent",
        documentId: driveId,
        scope: "document",
        branch: "main",
        actions: [stamp(addRelationshipAction(driveId, id, "child"))],
        dependsOn: ["create"],
      },
      {
        key: "init",
        documentId: id,
        scope: "global",
        branch: "main",
        actions: [stamp(init(timeline.tick().toISOString(), timeline.id()))],
        dependsOn: ["create"],
      },
    ],
  });
  await batch.readable;
  return id;
}

/** Two initiatives over the seeded projects with target dates and linked tickets (09). */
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
  const iso = (offsetDays: number) =>
    new Date(now + offsetDays * DAY_MS).toISOString().slice(0, 10);

  const specs = [
    {
      title: "Reliability push",
      status: "ACTIVE",
      priority: "HIGH",
      startDate: iso(-14),
      targetDate: iso(30),
    },
    {
      title: "Self-serve onboarding",
      status: "PLANNED",
      priority: "MEDIUM",
      startDate: iso(7),
      targetDate: iso(75),
    },
  ] as const;

  const execute = async (id: string, actions: Action[]) => {
    if (inProcess) {
      const batch = await inProcess.client.write.execute(
        id,
        "main",
        actions.map((action) => inProcess.timeline.action(action)),
      );
      await batch.readable;
      return;
    }
    await ctx.reactor(
      `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
      { id, actions: actions.map(toInput) },
    );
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
      ids.push(await createStamped(inProcess, ctx.driveId, policy, init));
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
    await execute(createDocument.id, [
      init(new Date().toISOString(), generateId()),
    ]);
    ids.push(createDocument.id);
  }

  const taken = new Map<string, number>();
  for (const [index, ticket] of ctx.ticketIds.entries()) {
    const slot = index % ids.length;
    const initiativeId = ids[slot];
    const count = taken.get(initiativeId) ?? 0;
    if (count >= LINKED_PER_INITIATIVE) continue;
    taken.set(initiativeId, count + 1);
    await execute(ticket.id, [
      Ticket.actions.setInitiative({
        initiativeId,
        at: new Date(
          inProcess ? inProcess.timeline.tick().getTime() : Date.now(),
        ).toISOString(),
      }),
    ]);
  }
}
