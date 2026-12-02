// The role model of 04 as a recipe on the throwaway model: the policy
// templates every document is born with, createWorkspace and createProject
// as the bot runs them, and the probes the run reports with.
import type { IReactorClient } from "@powerhousedao/reactor";
import { setGrant, type initializeAuth } from "document-model";
import type { DocumentModelModule } from "document-model";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import type { TestSwitchboard } from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";
import { GROUP_TYPE } from "../q02/enforced.js";
import { firstMessage, graphql } from "../q03/lib.js";
import { Spike } from "../q18/model/index.js";

export type Grant = Parameters<typeof initializeAuth>[0]["grants"][number];
export type Policy = { version: 1; grants: Grant[] };

export const DRIVE_TYPE = "powerhouse/document-drive";

/**
 * The throwaway model's operations, each standing for a class of ticket
 * operation in 04's template.
 */
export const OPS = {
  /** ADD_COMMENT, ADD_REACTION, WATCH: guests may run it. */
  comment: "ADD_ITEM",
  /** SET_TITLE, SET_STATUS and other field edits: members and up. */
  fieldEdit: "INCREMENT",
  text: "SET_TEXT",
  /** REDACT_COMMENT and configuration operations: admins and owners. */
  adminOnly: "RENAME_ITEM",
  /** ASSIGN_NUMBER, APPLY_REMOTE and the other system operations: the bot. */
  botOnly: ["SET_BOT_ADDRESS", "BOT_STAMP"],
} as const;

const MEMBER_OPS = [OPS.comment, OPS.fieldEdit, OPS.text];
const ADMIN_OPS = [...MEMBER_OPS, OPS.adminOnly];

export type Rosters = {
  owners: string;
  admins: string;
  members: string;
  guests: string;
  /** The addresses the workspace's bot signs with, past and present. */
  bots: string;
};

const read = (group: string, label: string): Grant => ({
  id: `${label}-read`,
  description: `${label} read`,
  effect: "allow",
  principal: { group },
  capability: { can: "read" },
});

const execute = (
  principal: Grant["principal"],
  id: string,
  scope?: string,
  operation?: readonly string[],
): Grant => ({
  id,
  description: id,
  effect: "allow",
  principal,
  capability: {
    can: "execute",
    ...(scope ? { scope } : {}),
    ...(operation ? { operation: [...operation] } : {}),
  },
});

/**
 * A creator-less policy must keep a grant to an address that may execute on
 * `auth`; a group grant doesn't count (`administrationReachable` in
 * `@powerhousedao/shared`). The workspace's founding bot address holds it.
 */
const authAdministrator = (address: string) =>
  execute({ address }, "auth-administrator", "auth");

/**
 * On a drive the founding bot address executes everything: the bot adds the
 * rosters to the drive before the bots roster that would grant it exists.
 */
const driveAdministrator = (address: string) =>
  execute({ address }, "drive-administrator");

/** The policy every ticket-like document is born with (04 "Roles as rosters"). */
export function documentPolicy(r: Rosters, authAdmin: string): Policy {
  return {
    version: 1,
    grants: [
      read(r.guests, "guests"),
      read(r.members, "members"),
      read(r.admins, "admins"),
      read(r.owners, "owners"),
      read(r.bots, "bots"),
      execute({ group: r.guests }, "guests-comment", "global", [OPS.comment]),
      execute({ group: r.members }, "members-edit", "global", MEMBER_OPS),
      execute({ group: r.admins }, "admins-edit", "global", ADMIN_OPS),
      execute({ group: r.owners }, "owners-edit", "global", ADMIN_OPS),
      execute({ group: r.bots }, "bots-everything"),
      authAdministrator(authAdmin),
    ],
  };
}

/** A workspace or project drive: members add files; nobody else edits it. */
export function drivePolicy(
  readers: string[],
  editors: string[],
  bots: string,
  authAdmin: string,
): Policy {
  return {
    version: 1,
    grants: [
      ...readers.map((group, index) => read(group, `reader-${index}`)),
      read(bots, "bots"),
      ...editors.flatMap((group, index) => [
        execute({ group }, `editor-${index}-files`, "global", [
          "ADD_FILE",
          "ADD_FOLDER",
        ]),
        execute({ group }, `editor-${index}-link`, "document", [
          "ADD_RELATIONSHIP",
        ]),
      ]),
      execute({ group: bots }, "bots-everything"),
      driveAdministrator(authAdmin),
    ],
  };
}

/**
 * A roster: a group's policy can't name a group (`GroupPrincipalNotAllowedError`),
 * so "every roster reads" is `anyone` reads, bounded by the drive gate, and
 * only the bot's address edits it.
 */
export function rosterPolicy(botAddresses: string[]): Policy {
  return {
    version: 1,
    grants: [
      {
        id: "anyone-read",
        description: "anyone the drive gate admits reads the roster",
        effect: "allow",
        principal: { anyone: true },
        capability: { can: "read" },
      },
      ...botAddresses.map((address, index) =>
        execute({ address }, `bot-${index}`),
      ),
    ],
  };
}

/** A restricted project's document: only its roster reads and edits. */
export function restrictedPolicy(
  project: string,
  admins: string,
  bots: string,
  authAdmin: string,
): Policy {
  return {
    version: 1,
    grants: [
      read(project, "project"),
      read(bots, "bots"),
      execute({ group: project }, "project-edit", "global", MEMBER_OPS),
      execute({ group: admins }, "admins-edit", "global", ADMIN_OPS),
      execute({ group: bots }, "bots-everything"),
      authAdministrator(authAdmin),
    ],
  };
}

/**
 * The bot adopts a document born with its policy in its initial state: it
 * sends every grant that names a group again, unchanged. Until a group is
 * named by an operation in the `auth` scope, the reactor finds it only while
 * that scope has no operation (`groupsProjection` in `@powerhousedao/reactor`
 * reads `query` from the folded grants but `queryOverHistory` from the
 * operations), so the first later policy change would drop every group grant,
 * differently on each peer.
 */
export async function adopt(
  client: IReactorClient,
  documentId: string,
  policy: Policy,
): Promise<string> {
  const named = policy.grants.filter((grant) => "group" in grant.principal);
  if (named.length === 0) {
    return "nothing to adopt";
  }
  return run(
    client,
    documentId,
    named.map((grant) => setGrant({ grant })),
  );
}

/** The permission tables, through the service a createWorkspace mutation holds. */
export type PermissionService = {
  grantPermission(
    documentId: string,
    address: string,
    level: "READ" | "WRITE" | "ADMIN",
    grantedBy: string,
  ): Promise<unknown>;
  revokePermission(documentId: string, address: string): Promise<unknown>;
  setDocumentProtection(
    documentId: string,
    isProtected: boolean,
  ): Promise<unknown>;
};

export function permissionService(sb: TestSwitchboard): PermissionService {
  const service = (
    sb.handle as unknown as {
      api?: { documentPermissionService?: PermissionService };
    }
  ).api?.documentPermissionService;
  if (!service) {
    throw new Error("No documentPermissionService on the API");
  }
  return service;
}

/** Runs actions and returns the outcome the writer gets back; never throws. */
export async function run(
  client: IReactorClient,
  documentId: string,
  actions: object[],
): Promise<string> {
  try {
    const handle = await client.write.execute(
      documentId,
      "main",
      actions as never,
    );
    const receipt = await Promise.race([
      handle.readable,
      new Promise<never>((_, reject) =>
        setTimeout(() => {
          reject(new Error("not readable after 20 s"));
        }, 20_000),
      ),
    ]);
    const outcomes = (receipt.job.result?.actions ?? []) as {
      kind?: string;
      reason?: string;
      error?: string;
    }[];
    const rejected = outcomes.filter((outcome) => outcome.kind !== "applied");
    return rejected.length === 0
      ? "applied"
      : `stored, not applied: ${JSON.stringify(rejected)}`;
  } catch (error) {
    return `refused: ${error instanceof Error ? error.message.slice(0, 220) : String(error)}`;
  }
}

/** Builds a document in memory, with its id known before it is stored. */
export async function draft(
  client: IReactorClient,
  type: string,
  name: string,
  policy?: Policy & { creator?: string },
) {
  const document = await client.read.newDocument(type, {
    name,
    ...(policy ? { initialState: { auth: policy } } : {}),
  });
  // The drive model's createState keeps only `global` and `local`, so
  // `initialState.auth` is dropped for a drive. CREATE_DOCUMENT's
  // UPGRADE_DOCUMENT carries `document.state`, so the policy goes there.
  if (policy) {
    (document.state as { auth: unknown }).auth = policy;
  }
  return document;
}

/** Adds a drafted document to a drive; returns its id or the refusal. */
export async function addTo(
  client: IReactorClient,
  driveId: string,
  document: Awaited<ReturnType<typeof draft>>,
): Promise<{ id: string; outcome: string }> {
  try {
    const handle = await client.write.drives.addFile(driveId, document);
    await handle.readable;
    return { id: handle.documentId, outcome: "applied" };
  } catch (error) {
    return {
      id: document.header.id,
      outcome: `refused: ${error instanceof Error ? error.message.slice(0, 220) : String(error)}`,
    };
  }
}

export type Workspace = {
  driveId: string;
  rosters: Rosters;
  workspaceDocId: string;
  ticketId: string;
  steps: { step: string; outcome: string; outsiderReadsDrive?: string }[];
};

/**
 * `createWorkspace` as the owner's bot runs it, in the order that leaves no
 * moment where a document is open: protect the drive's id in the tables
 * before the drive exists, build every document in memory so each policy can
 * name the rosters, store each document with its policy in its initial
 * state, and admit members in the tables last.
 */
export async function createWorkspace(options: {
  sb: TestSwitchboard;
  name: string;
  owners: string[];
  admins?: string[];
  members?: string[];
  guests?: string[];
  /** The table rows (WRITE on the drive) are written for these addresses. */
  admit: string[];
  /** Probed after each step: an authenticated caller with no grant. */
  outsider?: TestIdentity;
  /** Protect the drive in the tables (needed when defaultProtection is off). */
  protectExplicitly: boolean;
}): Promise<Workspace> {
  const { sb } = options;
  const client = sb.client;
  const bot = sb.identity.address ?? "";
  const service = permissionService(sb);
  const group = await client.read.getDocumentModelModule(GROUP_TYPE);
  const groupActions = group.actions as Record<
    string,
    (input: object) => object
  >;
  const steps: Workspace["steps"] = [];
  const probe = async (step: string, outcome: string, driveId: string) => {
    const entry: Workspace["steps"][number] = { step, outcome };
    if (options.outsider) {
      const result = await graphql(
        sb.graphqlUrl,
        `
          query ($id: String!) {
            document(idOrSlug: $id) {
              document {
                id
                state
              }
            }
          }
        `,
        { id: driveId },
        options.outsider,
      );
      entry.outsiderReadsDrive =
        result.errors.length > 0
          ? `refused: ${result.errors[0]}`
          : `allowed: ${JSON.stringify(result.data).slice(0, 160)}`;
    }
    steps.push(entry);
  };

  const rosterPolicyNow = rosterPolicy([bot]);
  const drafts = {
    owners: await draft(client, GROUP_TYPE, "owners", rosterPolicyNow),
    admins: await draft(client, GROUP_TYPE, "admins", rosterPolicyNow),
    members: await draft(client, GROUP_TYPE, "members", rosterPolicyNow),
    guests: await draft(client, GROUP_TYPE, "guests", rosterPolicyNow),
    bots: await draft(client, GROUP_TYPE, "bots", rosterPolicyNow),
  };
  const rosters: Rosters = {
    owners: drafts.owners.header.id,
    admins: drafts.admins.header.id,
    members: drafts.members.header.id,
    guests: drafts.guests.header.id,
    bots: drafts.bots.header.id,
  };
  const all = [rosters.guests, rosters.members, rosters.admins, rosters.owners];
  const drivePolicyNow = drivePolicy(
    all,
    [rosters.members, rosters.admins, rosters.owners],
    rosters.bots,
    bot,
  );
  const drive = await draft(client, DRIVE_TYPE, options.name, drivePolicyNow);
  const driveId = drive.header.id;

  if (options.protectExplicitly) {
    await service.setDocumentProtection(driveId, true);
    await probe("protect the drive's id before it exists", "done", driveId);
  }
  try {
    const created = await client.write.create(drive);
    await created.readable;
    await probe(
      "create the drive with its policy in its initial state",
      "applied",
      driveId,
    );
  } catch (error) {
    await probe(
      "create the drive with its policy in its initial state",
      `refused: ${firstMessage(error)}`,
      driveId,
    );
    throw error;
  }

  for (const [label, document] of Object.entries(drafts)) {
    const added = await addTo(client, driveId, document);
    await probe(
      `add the ${label} roster with its policy`,
      added.outcome,
      driveId,
    );
  }
  const fill = async (rosterId: string, addresses: string[]) => {
    if (addresses.length === 0) {
      return "nothing to add";
    }
    return run(
      client,
      rosterId,
      addresses.map((address) => groupActions.addMember({ address })),
    );
  };
  steps.push({
    step: "owners roster",
    outcome: await fill(rosters.owners, options.owners),
  });
  steps.push({
    step: "admins roster",
    outcome: await fill(rosters.admins, options.admins ?? []),
  });
  steps.push({
    step: "members roster",
    outcome: await fill(rosters.members, options.members ?? []),
  });
  steps.push({
    step: "guests roster",
    outcome: await fill(rosters.guests, options.guests ?? []),
  });
  steps.push({ step: "bots roster", outcome: await fill(rosters.bots, [bot]) });

  const docPolicy = documentPolicy(rosters, bot);
  const workspaceDoc = await addTo(
    client,
    driveId,
    await draft(client, Spike.documentModel.global.id, "workspace", docPolicy),
  );
  await probe(
    "add the workspace document with its policy",
    workspaceDoc.outcome,
    driveId,
  );
  const ticket = await addTo(
    client,
    driveId,
    await draft(client, Spike.documentModel.global.id, "ticket T1", docPolicy),
  );
  await probe("add ticket T1 (created by the bot)", ticket.outcome, driveId);
  steps.push({
    step: "adopt the drive, the workspace document and T1 (send their group grants again)",
    outcome: [
      await adopt(client, driveId, drivePolicyNow),
      await adopt(client, workspaceDoc.id, docPolicy),
      await adopt(client, ticket.id, docPolicy),
    ].join(", "),
  });

  for (const address of options.admit) {
    await service.grantPermission(driveId, address, "WRITE", bot);
  }
  await probe(
    "admit the roster addresses in the tables (WRITE on the drive)",
    "done",
    driveId,
  );
  return {
    driveId,
    rosters,
    workspaceDocId: workspaceDoc.id,
    ticketId: ticket.id,
    steps,
  };
}

export type Project = { driveId: string; rosterId: string; docId: string };

/** `createProject` with `restricted: true`: its own drive and roster. */
export async function createRestrictedProject(options: {
  sb: TestSwitchboard;
  workspace: Workspace;
  roster: string[];
}): Promise<Project> {
  const { sb, workspace } = options;
  const client = sb.client;
  const bot = sb.identity.address ?? "";
  const service = permissionService(sb);
  const group = await client.read.getDocumentModelModule(GROUP_TYPE);
  const groupActions = group.actions as Record<
    string,
    (input: object) => object
  >;
  const rosterDraft = await draft(
    client,
    GROUP_TYPE,
    "project roster",
    rosterPolicy([bot]),
  );
  const rosterId = rosterDraft.header.id;
  const projectDrivePolicy = drivePolicy(
    [rosterId],
    [rosterId],
    workspace.rosters.bots,
    bot,
  );
  const drive = await draft(
    client,
    DRIVE_TYPE,
    "restricted project",
    projectDrivePolicy,
  );
  await service.setDocumentProtection(drive.header.id, true);
  await (
    await client.write.create(drive)
  ).readable;
  await addTo(client, drive.header.id, rosterDraft);
  await run(
    client,
    rosterId,
    options.roster.map((address) => groupActions.addMember({ address })),
  );
  const docPolicy = restrictedPolicy(
    rosterId,
    workspace.rosters.admins,
    workspace.rosters.bots,
    bot,
  );
  const doc = await addTo(
    client,
    drive.header.id,
    await draft(
      client,
      Spike.documentModel.global.id,
      "restricted ticket",
      docPolicy,
    ),
  );
  await adopt(client, drive.header.id, projectDrivePolicy);
  await adopt(client, doc.id, docPolicy);
  for (const address of options.roster) {
    await service.grantPermission(drive.header.id, address, "WRITE", bot);
  }
  return { driveId: drive.header.id, rosterId, docId: doc.id };
}

/** What one side holds of a document: content, policy and history. */
export async function holds(
  client: IReactorClient,
  documentId: string,
  subject?: string,
) {
  const view = subject ? { subject: { address: subject } } : undefined;
  const document = await client.read
    .get(documentId, view as never)
    .catch(() => undefined);
  if (!document) {
    return { present: false };
  }
  const state = document.state as {
    global?: {
      counter?: number;
      items?: { id: string; label: string }[];
      members?: string[];
    };
    auth?: { version?: number; grants?: Grant[]; creator?: string };
  };
  const page = await client.read
    .getOperations(documentId, { scopes: ["global"], ...view }, undefined, {
      cursor: "",
      limit: 500,
    })
    .catch(() => ({ results: [] }));
  return {
    present: true,
    globalScopeServed: Boolean(state.global),
    globalOperations: page.results.length,
    reapplied: page.results.filter((operation) => operation.skip > 0).length,
    denied: page.results
      .filter(
        (operation) => (operation as { deniedReason?: string }).deniedReason,
      )
      .map(
        (operation) =>
          `${operation.action.type} ${JSON.stringify(operation.action.input)}`,
      ),
    counter: state.global?.counter,
    items: state.global?.items?.map((item) => `${item.id}:${item.label}`),
    members: state.global?.members,
    policyVersion: state.auth?.version ?? 0,
    policyGrants: state.auth?.grants?.length ?? 0,
    creator: state.auth?.creator ?? null,
  };
}

/** Each named side's view of the documents, side by side. */
export async function compare(
  sides: Record<string, IReactorClient>,
  documents: Record<string, string>,
) {
  const result: Record<string, Record<string, unknown>> = {};
  for (const [label, id] of Object.entries(documents)) {
    result[label] = {};
    for (const [side, client] of Object.entries(sides)) {
      result[label][side] = await holds(client, id);
    }
  }
  return result;
}

/** Attaches a drive; returns the remote name or the refusal. */
export async function attach(peer: ClientPeer, driveId: string) {
  try {
    return { remote: await peer.attachDrive(driveId), outcome: "attached" };
  } catch (error) {
    return {
      remote: `${peer.name}-${driveId}`,
      outcome: `refused: ${firstMessage(error)}`,
    };
  }
}

/** The peer's dead letters and sync status for one document. */
export async function syncView(peer: ClientPeer, documentId: string) {
  const letters: string[] = [];
  for (const remote of peer.syncManager.list()) {
    try {
      const page = await peer.syncManager.listDeadLetters(
        remote.meta.name,
        undefined,
        100,
      );
      for (const letter of page.results) {
        if (letter.documentId === documentId) {
          letters.push(firstMessage(letter.errorMessage).slice(0, 200));
        }
      }
    } catch {
      // a remote the Switchboard refused
    }
  }
  return {
    syncStatus: peer.syncManager.getSyncStatus(documentId) ?? null,
    deadLetters: letters,
  };
}

/** A GraphQL read of one document as a caller, summarized. */
export async function readOver(
  sb: TestSwitchboard,
  caller: TestIdentity | undefined,
  documentId: string,
) {
  const result = await graphql(
    sb.graphqlUrl,
    `
      query ($id: String!) {
        document(idOrSlug: $id) {
          document {
            id
            state
          }
        }
      }
    `,
    { id: documentId },
    caller,
  );
  if (result.errors.length > 0) {
    return `refused: ${result.errors[0]}`;
  }
  const state = (
    result.data as {
      document?: { document?: { state?: Record<string, unknown> } };
    }
  )?.document?.document?.state;
  return `allowed: scopes ${Object.keys(state ?? {}).join(", ")}; global ${JSON.stringify(
    (state as { global?: unknown } | undefined)?.global ?? null,
  ).slice(0, 80)}`;
}

/**
 * The reactor subgraph's `execute` with an unsigned action, as a raw client
 * would call it. The Switchboard signs what arrives unsigned.
 */
export async function executeOverGraphql(
  sb: TestSwitchboard,
  caller: TestIdentity,
  documentId: string,
  type: string,
  input: Record<string, unknown>,
) {
  const result = await graphql(
    sb.graphqlUrl,
    `
      mutation ($id: String!, $actions: [ActionInput!]!) {
        execute(documentIdOrSlug: $id, actions: $actions) {
          id
        }
      }
    `,
    {
      id: documentId,
      actions: [
        {
          id: crypto.randomUUID(),
          type,
          timestampUtcMs: new Date().toISOString(),
          input,
          scope: "global",
        },
      ],
    },
    caller,
  );
  return result.errors.length > 0 ? `refused: ${result.errors[0]}` : "accepted";
}

/** Who signed each stored global operation of a type, as address and app name. */
export async function signersOf(
  client: IReactorClient,
  documentId: string,
  type: string,
) {
  const page = await client.read
    .getOperations(documentId, { scopes: ["global"] }, undefined, {
      cursor: "",
      limit: 500,
    })
    .catch(() => ({ results: [] }));
  return page.results
    .filter((operation) => operation.action.type === type)
    .map((operation) => ({
      input: operation.action.input,
      address:
        operation.action.context?.signer?.user?.address?.toLowerCase() ?? null,
      app: operation.action.context?.signer?.app?.name ?? null,
      deniedReason:
        (operation as { deniedReason?: string }).deniedReason ?? null,
      error: operation.error ?? null,
    }));
}

export const groupActionsOf = (module: DocumentModelModule) =>
  module.actions as Record<string, (input: object) => object>;
