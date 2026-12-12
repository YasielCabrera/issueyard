/**
 * The tracker dataset: a workspace with projects and numbered issues,
 * built through the product's own paths. The owner's account and every
 * workspace and project come from the index mutations. Each issue is born
 * with the issue template and gets INIT_ISSUE through the reactor
 * subgraph, sent by the owner (in ADMINS on a desktop) and signed by the
 * Switchboard; the allocator numbers it. Extra members are written into the
 * members roster as the bot, and roster sync admits them.
 */
import type { IReactorClient } from "@powerhousedao/reactor";
import { addRelationshipAction } from "@powerhousedao/reactor";
import { creationActions, generateId, type Action } from "document-model";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { Issue } from "../../document-models/issue/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import type {
  RenownDouble,
  TestIdentity,
} from "../../tests/harness/renown/index.js";
import type { SeedTimeline } from "../../tests/harness/seed/index.js";
import { addSecondMember } from "../../tests/harness/second-member/index.js";
import { seedBurnupFixtures } from "./burnup.js";
import type { Call, SeedContext } from "./context.js";
import { seedCycles } from "./cycles.js";
import { seedInitiatives } from "./initiatives.js";
import { createRng } from "./rng.js";

export type TrackerSeed = {
  seed: number;
  issues: number;
  projects: number;
  /** Extra members written into the members roster. */
  members: number;
  /** Dataset steps that run after the issues are numbered; each is off by default. */
  cycles?: boolean;
  initiatives?: boolean;
  burnup?: boolean;
};

const WORDS = [
  "login",
  "billing",
  "search",
  "export",
  "sync",
  "board",
  "cycle",
  "label",
  "invite",
  "upload",
  "deploy",
  "cache",
  "theme",
  "filter",
  "report",
  "webhook",
];
const VERBS = ["Fix", "Add", "Polish", "Speed up", "Remove", "Document"];
const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"] as const;

const LIST = `query ($w: PHID!, $p: PHID, $after: String) {
  listIssues(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }, first: 500, after: $after) {
    rows { id key } hasMore endCursor
  }
}`;

function caller(url: string, owner: TestIdentity): Call {
  return async (query, variables) => {
    const response = await fetch(`${url}/graphql/issueyard`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        authorization: `Bearer ${await owner.bearerToken()}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await response.json()) as {
      data?: never;
      errors?: { message: string }[];
    };
    return { data: body.data ?? null, errors: body.errors ?? [] };
  };
}

async function must<T>(
  step: string,
  result: Promise<{ data: T | null; errors: { message: string }[] }>,
): Promise<T> {
  const { data, errors } = await result;
  if (!data) throw new Error(`${step}: ${JSON.stringify(errors)}`);
  return data;
}

/** Every listed issue of a project, by its keys. */
async function listed(call: Call, workspaceId: string, projectId: string) {
  const keys: (string | null)[] = [];
  let after: string | null = null;
  for (;;) {
    const page: {
      listIssues: {
        rows: { key: string | null }[];
        hasMore: boolean;
        endCursor: string | null;
      };
    } = await must(
      "listIssues",
      call(LIST, { w: workspaceId, p: projectId, after }),
    );
    keys.push(...page.listIssues.rows.map((row) => row.key));
    if (!page.listIssues.hasMore) return keys;
    after = page.listIssues.endCursor;
  }
}

/**
 * A seeded run in this process (tests/harness/seed/): issues are created
 * through the Switchboard's own client from actions the timeline stamps,
 * as the reactor subgraph would create them with ids of its own.
 */
export type InProcess = { client: IReactorClient; timeline: SeedTimeline };

async function createStampedIssue(
  inProcess: InProcess,
  driveId: string,
  policy: unknown,
  init: (at: string, revisionId: string) => Action,
): Promise<string> {
  const { client, timeline } = inProcess;
  const draft = await client.read.newDocument("issueyard/issue", {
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

/** The seeded owner's name, so the app's name step lets them through. */
export const SEED_OWNER_NAME = "Seed Owner";

export async function seedTracker(
  target: {
    url: string;
    owner: TestIdentity;
    renown: RenownDouble;
    inProcess?: InProcess;
  },
  options: TrackerSeed,
  log: (line: string) => void = () => undefined,
) {
  const rng = createRng(options.seed);
  const call = caller(target.url, target.owner);
  await must(
    "createAccount",
    call(`mutation { createAccount { address } }`, {}),
  );
  await must(
    "setAccountName",
    call(
      `mutation ($name: String!) { setAccountName(displayName: $name) { address } }`,
      { name: SEED_OWNER_NAME },
    ),
  );
  const slug = `seed-${options.seed}`;
  const { createWorkspace } = await must<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    "createWorkspace",
    call(
      `mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }`,
      { slug },
    ),
  );
  const projectIds: string[] = [];
  for (let i = 0; i < options.projects; i += 1) {
    const key = `S${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) || ""}`;
    const { createProject } = await must<{
      createProject: { projectId: string };
    }>(
      "createProject",
      call(
        `mutation ($w: PHID!, $key: String!) { createProject(input: { workspaceId: $w, key: $key, name: $key }) { projectId } }`,
        { w: createWorkspace.workspaceId, key },
      ),
    );
    projectIds.push(createProject.projectId);
  }
  log(`workspace ${slug} with ${projectIds.length} projects`);

  // The reactor subgraph, as the owner: on a desktop the local user is in
  // ADMINS, and the Switchboard signs these unsigned actions as the bot.
  const reactor = async <T>(
    query: string,
    variables: Record<string, unknown>,
  ) => {
    const response = await fetch(`${target.url}/graphql/r`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await target.owner.bearerToken()}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await response.json()) as {
      data?: T;
      errors?: { message: string }[];
    };
    if (!body.data || body.errors?.length)
      throw new Error(JSON.stringify(body.errors));
    return body.data;
  };
  const read = async <S>(id: string) =>
    (
      await reactor<{ document: { document: { state: { global: S } } } }>(
        `query ($id: String!) { document(identifier: $id) { document { state } } }`,
        { id },
      )
    ).document.document.state.global;
  const workspace = await read<{
    rosters: RosterIds;
    switchboard: { address: string };
  }>(createWorkspace.workspaceId);
  const statuses = new Map<string, string>();
  for (const projectId of projectIds) {
    const project = await read<{
      statuses: { id: string; category: string }[];
    }>(projectId);
    statuses.set(
      projectId,
      project.statuses.find((s) => s.category === "UNSTARTED")!.id,
    );
  }
  const policy = issuePolicy(workspace.rosters, workspace.switchboard.address);
  const issueIds: { id: string; projectId: string }[] = [];
  for (let n = 0; n < options.issues; n += 1) {
    const projectId = projectIds[n % projectIds.length];
    const title = `${rng.pick(VERBS)} ${rng.pick(WORDS)} ${rng.pick(WORDS)}`;
    const priority = rng.pick(PRIORITIES);
    const init = (at: string, revisionId: string) =>
      Issue.actions.initIssue({
        projectId,
        title,
        description: "",
        revisionId,
        statusId: statuses.get(projectId)!,
        sortKey: `a${n.toString(36).padStart(4, "0")}`,
        priority,
        source: "NATIVE",
        at,
      } as never);
    if (target.inProcess) {
      issueIds.push({
        id: await createStampedIssue(
          target.inProcess,
          createWorkspace.driveId,
          policy,
          init,
        ),
        projectId,
      });
    } else {
      // Born with the issue template, as every client creates an issue (04).
      const draft = Issue.utils.createDocument();
      (draft.state as { auth?: unknown }).auth = policy;
      const { createDocument } = await reactor<{
        createDocument: { id: string };
      }>(
        `mutation ($document: JSONObject!, $parent: String) { createDocument(document: $document, parentIdOrSlug: $parent) { id } }`,
        { document: draft, parent: createWorkspace.driveId },
      );
      issueIds.push({ id: createDocument.id, projectId });
      const action = init(new Date().toISOString(), generateId());
      await reactor(
        `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
        {
          id: createDocument.id,
          actions: [
            {
              id: action.id,
              type: action.type,
              timestampUtcMs: action.timestampUtcMs,
              input: action.input,
              scope: action.scope,
            },
          ],
        },
      );
    }
    if ((n + 1) % 50 === 0) log(`created ${n + 1}/${options.issues}`);
  }

  const members: string[] = [];
  for (let m = 1; m <= options.members; m += 1) {
    const member = await target.renown.identity(`member-${m}`, "user");
    await addSecondMember({
      switchboardUrl: target.url,
      admin: target.owner,
      workspaceId: createWorkspace.workspaceId,
      rosters: workspace.rosters,
      member,
      ...(target.inProcess ? { timeline: target.inProcess.timeline } : {}),
    });
    members.push(member.address.toLowerCase());
  }

  // Wait for the owner to number every issue.
  const deadline = Date.now() + 120_000;
  let numbered = 0;
  let total = 0;
  for (;;) {
    numbered = 0;
    total = 0;
    for (const projectId of projectIds) {
      const keys = await listed(call, createWorkspace.workspaceId, projectId);
      total += keys.length;
      numbered += keys.filter((key) => key !== null).length;
    }
    if (numbered === options.issues || Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  const context: SeedContext = {
    call,
    client: target.inProcess?.client,
    workspaceId: createWorkspace.workspaceId,
    driveId: createWorkspace.driveId,
    projects: projectIds,
    issueIds,
    rng,
    timeline: target.inProcess?.timeline,
    reactor,
    read,
  };
  if (options.cycles) await seedCycles(context);
  if (options.initiatives) await seedInitiatives(context);
  if (options.burnup) await seedBurnupFixtures(context);
  return {
    workspaceId: createWorkspace.workspaceId,
    driveId: createWorkspace.driveId,
    slug,
    projectIds,
    memberAddresses: members,
    listed: total,
    numbered,
  };
}
