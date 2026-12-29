/**
 * The M1 administrative mutations of 18, in the steps of 02 "Creating
 * workspaces and projects". Each checks the caller before it writes; writes
 * go through the request's write client, which signs as this Switchboard's
 * bot, and private tables through the allocator's functions.
 */
import type {
  DocumentPermissionService,
  RequestClients,
} from "@powerhousedao/reactor-api";
import type { IReactorClient } from "@powerhousedao/reactor";
import {
  creationActions,
  generateId,
  setGrant,
  type Action,
  type GlobalStateOf,
  type PHDocument,
} from "document-model";
import { GraphQLError } from "graphql";
import { ISSUEYARD_ICON } from "../../document-models/shared/drive-icon.js";
import { Account } from "../../document-models/account/index.js";
import { accountPolicy } from "../../document-models/account/policy.js";
import { Project } from "../../document-models/project/index.js";
import { projectPolicy } from "../../document-models/project/policy.js";
import { issueOperations } from "../../document-models/issue/policy.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { workspacePolicy } from "../../document-models/workspace/policy.js";
import {
  agentRevokedIn,
  checkApproval,
  gateway,
  markApproved,
  ownedWorkspaces,
  PairingError,
} from "../../processors/agent-gateway/index.js";
import {
  releaseKey,
  reserveKey,
  dropSlug,
  reserveSlug,
} from "../../processors/allocator/index.js";
import {
  adoptionGrants,
  drivePolicy,
  rosterPolicy,
  type BotKeys,
  type Policy,
  type RosterIds,
} from "../../processors/shared/index.js";
import { displayNameOf } from "../../document-models/shared/display-name.js";
import {
  HANDLE,
  handleBase,
  handleFromName,
  isAddressHandle,
  uniqueHandle,
} from "../../document-models/shared/handles.js";
import { isHexColor, isTileIcon } from "../../document-models/shared/rules.js";
import {
  ambiguousDrive,
  childrenOfType,
  documentsOf,
  linkedIds,
  primaryDrive,
} from "./drive-graph.js";
import { creationReceipt } from "./workspace-creation.js";
import { serialized } from "./serialized.js";
import { sameOrigin } from "./origins.js";
import { fail, forbidden, notFound } from "./errors.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import type { IndexReader } from "./reads.js";
import { lookupRenownProfile } from "./renown-read-model.js";
import {
  readRosterOperations,
  rosterMembers,
  syncOwnedNow,
} from "./roster-sync.js";

export const REACTOR_DRIVE = "powerhouse/reactor-drive";
export const GROUP = "powerhouse/reactor-group";
/** The drive app every workspace drive opens in (17 "Repository layout"). */
export const WORKSPACE_APP = "workspace-app";

export const RESERVED_SLUGS = new Set(
  "d settings invite onboarding file w api graphql mcp assets static fonts icons health login logout new admin".split(
    " ",
  ),
);
export const RESERVED_KEYS = new Set([
  "MY",
  "ALL",
  "INBOX",
  "ISSUE",
  "SETTINGS",
  "DASHBOARDS",
]);
const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const KEY = /^[A-Z][A-Z0-9]{0,9}$/;

/** The trimmed name, or `DISPLAY_NAME_INVALID` when it breaks the display-name rule (03 "Account"). */
export function validDisplayName(displayName: string): string {
  return (
    displayNameOf(displayName) ??
    fail(
      "DISPLAY_NAME_INVALID",
      "A name has 1 to 60 characters and no control characters.",
    )
  );
}

/**
 * Where the mutations get the ids and times they write. Production uses
 * `randomIds`: random ids, and the reactor's own creation operations. The
 * seed generator (16 "Seed datasets") swaps in a source drawn from its seed,
 * inside its own Switchboard process, so the same seed writes the same
 * document ids and operations. No request can choose it.
 */
export type IdSource = {
  /** An id for an entry in a document's state. */
  id(): string;
  /** Gives a drafted document its creation time, nonce and the id they derive. */
  header(document: PHDocument): PHDocument;
  /** Gives an action the mutation dispatches its id and time. */
  action<A extends Action>(action: A): A;
  /**
   * True when creation operations must carry this source's ids and times,
   * so documents are created from actions built here rather than by the
   * reactor client, which draws its own.
   */
  readonly stampsCreation: boolean;
};

export const randomIds: IdSource = {
  id: () => generateId(),
  header: (document) => document,
  action: (action) => action,
  stampsCreation: false,
};

export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export const RANK: Record<Role, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

export type AdminContext = {
  caller: string;
  clients: RequestClients;
  /**
   * Reads as this Switchboard, for the rosters and the workspace document a
   * role check needs: the caller may not be admitted to the drive yet.
   */
  botRead: RequestClients["read"];
  permissions: DocumentPermissionService | undefined;
  index: IndexReader;
  /** This Switchboard's own key and the address it is signed in as. */
  host: { key: string; address: string | null };
  /** This Switchboard's URL, for `homeUrl` and `workspace.switchboard.url`. */
  url: string;
  /** `ISSUEYARD_ALLOWED_ACCOUNTS`, parsed; empty admits every account. */
  allowedAccounts: readonly string[];
  now: () => Date;
  ids: IdSource;
};

const at = (context: AdminContext) => context.now().toISOString();

type Execute = {
  readable: Promise<{ job: { result?: { actions: Outcome[] } } }>;
};
type Outcome = {
  kind: string;
  code?: string;
  message?: string;
  reason?: string;
};

/** Dispatches as the bot and fails with the reducer error's own code (18 "Errors"). */
export async function run(
  context: AdminContext,
  documentId: string,
  actions: Action[],
): Promise<void> {
  const write = (await context.clients.write.execute(
    documentId,
    "main",
    actions.map((action) => context.ids.action(action)),
  )) as unknown as Execute;
  const { job } = await write.readable;
  const rejected = job.result?.actions.find(
    (action) => action.kind !== "applied",
  );
  if (rejected?.kind === "reducer-error")
    throw new GraphQLError(rejected.message ?? "The change was refused.", {
      extensions: { code: rejected.code ?? "INVALID_INPUT" },
    });
  if (rejected)
    fail("FORBIDDEN", rejected.reason ?? "The change was denied.", {
      requiredRole: "BOT",
    });
}

async function draft(
  context: AdminContext,
  type: string,
  name: string,
  policy?: Policy,
) {
  // In trusted-team mode no document carries a policy: with the flags off a
  // reactor checks the policy but not the roster grants in it (04, Q38).
  const born = (await trustedTeam(context)) ? undefined : policy;
  const document = await context.clients.read.newDocument(type, {
    name,
    ...(born ? { initialState: { auth: born } } : {}),
  });
  // A drive's model keeps only `global` and `local` of the initial state, so
  // a policy goes on the drafted state, which the creating operation carries.
  if (born) (document.state as { auth?: unknown }).auth = born;
  return context.ids.header(document);
}

/**
 * The reactor's ADD_RELATIONSHIP action, written out here because the
 * reactor package carries WebAssembly and a host build refuses it as a
 * value import of built code.
 */
const childLink = (sourceId: string, targetId: string): Action => ({
  id: generateId(),
  type: "ADD_RELATIONSHIP",
  scope: "document",
  timestampUtcMs: new Date().toISOString(),
  input: { sourceId, targetId, relationshipType: "child" },
});

/**
 * Creates a document from creation actions stamped by the id source, and
 * links it to `parentId`, as the reactor client's own create and addFile
 * do with ids of their own.
 */
async function createStamped(
  context: AdminContext,
  document: PHDocument,
  parentId?: string,
) {
  const documentId = document.header.id;
  const stamp = (action: Action) => context.ids.action(action);
  const jobs = [
    {
      key: "create",
      documentId,
      scope: "document",
      branch: "main",
      actions: creationActions(
        document,
        document.header.protocolVersions ?? {},
      ).map(stamp),
      dependsOn: [] as string[],
    },
  ];
  if (parentId)
    jobs.push({
      key: "parent",
      documentId: parentId,
      scope: "document",
      branch: "main",
      actions: [stamp(childLink(parentId, documentId))],
      dependsOn: ["create"],
    });
  const batch = await context.clients.write.executeBatch({ jobs });
  await batch.readable;
  return documentId;
}

async function create(context: AdminContext, document: PHDocument) {
  if (context.ids.stampsCreation) {
    await createStamped(context, document);
    return;
  }
  const created = await context.clients.write.create(document);
  await created.readable;
}

async function addTo(
  context: AdminContext,
  driveId: string,
  document: PHDocument,
  folder?: string,
) {
  if (context.ids.stampsCreation && !folder)
    return createStamped(context, document, driveId);
  const write = await context.clients.write.drives.addFile(
    driveId,
    document,
    folder,
  );
  await write.readable;
  return write.documentId;
}

async function adopt(
  context: AdminContext,
  documentId: string,
  policy: Policy,
) {
  const grants = (await trustedTeam(context)) ? [] : adoptionGrants(policy);
  if (grants.length)
    await run(
      context,
      documentId,
      grants.map((grant) => setGrant({ grant }) as Action),
    );
}

/** Waits until the index holds the document, at most 2 seconds (18 "Administrative mutations"). */
async function indexed(
  context: AdminContext,
  table: "workspaces" | "projects",
  id: string,
  predicate: (row: { head_operation_index: number }) => boolean = () => true,
): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const row = await context.index
      .selectFrom(table)
      .select("head_operation_index")
      .where("id", "=", id)
      .executeTakeFirst();
    if (row && predicate(row)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function requireAllowed(context: AdminContext) {
  if (
    context.allowedAccounts.length &&
    !context.allowedAccounts.includes(context.caller)
  )
    fail("ACCOUNT_NOT_ALLOWED", "This Switchboard doesn't admit this account.");
}

// ---- Roles ----

export type WorkspaceState = {
  icon?: string | null;
  name: string;
  slug: string;
  rosters: RosterIds;
  switchboard: { address?: string | null; appKey: string; url?: string | null };
  formerSwitchboards?: {
    appKey: string;
    replacedAt: string;
    address?: string | null;
  }[];
  members: {
    id: string;
    address: string;
    handle: string;
    joinedAt?: string;
    [field: string]: unknown;
  }[];
  projects: {
    id: string;
    projectId: string;
    key: string | null;
    driveId: string;
    restricted: boolean;
    rosterId?: string | null;
  }[];
  agents: GlobalStateOf<typeof Workspace>["agents"];
  githubConnections: { id: string; ownerAddress: string }[];
};

export async function workspaceOf(context: AdminContext, workspaceId: string) {
  const document = await context.clients.read
    .get(workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "issueyard/workspace")
    return notFound("workspace");
  return {
    document,
    state: (document.state as unknown as { global: WorkspaceState }).global,
  };
}

type BotState = Pick<WorkspaceState, "switchboard" | "formerSwitchboards">;

/** The keys whose roster operations count: the bot's and, before `replacedAt`, its predecessors' (14 4). */
export const botOf = (state: BotState): BotKeys => ({
  current: state.switchboard.appKey,
  former: state.formerSwitchboards ?? [],
});

/** The caller's role from the rosters, or null when no roster holds them. */
export async function roleOf(
  context: AdminContext,
  state: BotState & { rosters: RosterIds },
): Promise<Role | null> {
  const { rosters } = state;
  for (const [roster, role] of [
    [rosters.owners, "OWNER"],
    [rosters.admins, "ADMIN"],
    [rosters.members, "MEMBER"],
    [rosters.guests, "GUEST"],
  ] as const)
    if (
      (await rosterAddresses(context, roster, state)).includes(context.caller)
    )
      return role;
  return null;
}

/** A workspace the caller isn't in is NOT_FOUND; one they're in below `role` is FORBIDDEN. */
export async function requireRole(
  context: AdminContext,
  workspaceId: string,
  role: Role,
) {
  const workspace = await workspaceOf(context, workspaceId);
  const held = await roleOf(context, workspace.state);
  if (held === null) return notFound("workspace");
  if (RANK[held] < RANK[role]) forbidden(role);
  return { ...workspace, role: held };
}

const probes = new Map<string, boolean>();

/**
 * Whether the reactor's enforcement flags are off (D6, 04 "Trusted-team
 * mode"). A reactor holds no decision model without `authEnforcement`, and
 * `evaluateActions` says so before it looks at anything else. The flags are
 * fixed for the life of the process, so each Switchboard is asked once.
 */
export async function probeTrustedTeam(
  client: Pick<IReactorClient, "evaluateActions">,
  hostKey: string,
): Promise<boolean> {
  const known = hostKey ? probes.get(hostKey) : undefined;
  if (known !== undefined) return known;
  let trusted = false;
  try {
    await client.evaluateActions("trusted-team-probe", "main", []);
  } catch (error) {
    trusted =
      error instanceof Error && error.name === "AuthEnforcementDisabledError";
  }
  if (hostKey) probes.set(hostKey, trusted);
  return trusted;
}

export const trustedTeam = (context: AdminContext) =>
  probeTrustedTeam(context.clients.write, context.host.key);

/** `ROLE_UNAVAILABLE`: trusted-team mode offers no guest role (04 "Trusted-team mode"). */
export async function requireAssignableRole(context: AdminContext, role: Role) {
  if (role === "GUEST" && (await trustedTeam(context)))
    fail("ROLE_UNAVAILABLE", "Guests aren't available in trusted-team mode.");
}

/**
 * The address this Switchboard signs as, or `SERVER_SIGNED_OUT`: its key's
 * Renown credential expires, and the next start then signs it out.
 */
export function requireBot(context: AdminContext) {
  if (!context.host.address)
    fail(
      "SERVER_SIGNED_OUT",
      "This Switchboard isn't signed in, so it can't act as a workspace's bot.",
    );
  return context.host.address;
}

/**
 * The addresses a roster holds, lowercase. With the workspace `state` they
 * come from the operations its bot signed, as roster sync folds them (14 4),
 * so another signer's `ADD_MEMBER` admits nobody. Without it the roster
 * document's own member list is read, as the workspace move does for the
 * bots roster, whose new entry the replaced key signs after `replacedAt`.
 */
export async function rosterAddresses(
  context: AdminContext,
  rosterId: string,
  state?: BotState,
): Promise<string[]> {
  if (state)
    return [
      ...rosterMembers(
        await readRosterOperations(context.botRead, rosterId),
        botOf(state),
      ),
    ];
  const roster = await context.botRead.get(rosterId).catch(() => undefined);
  const members =
    (roster?.state as { global?: { members?: string[] } } | undefined)?.global
      ?.members ?? [];
  return members.map((address) => address.toLowerCase());
}

/** The roster model's `ADD_MEMBER` and `REMOVE_MEMBER`, for the bot to dispatch. */
export async function rosterActions(context: AdminContext) {
  const group = await context.clients.read.getDocumentModelModule(GROUP);
  const actions = group.actions as Record<string, (input: object) => Action>;
  return {
    add: (address: string) => actions.addMember({ address }),
    remove: (address: string) => actions.removeMember({ address }),
  };
}

/**
 * The profile `UPSERT_MEMBER_PROFILE` writes for an address that joins. The
 * name is `displayName` when the caller passed the account's, else the
 * Renown username. The handle comes from that name, else from the Renown
 * username, else the address stand-in, suffixed `-2`, `-3` and so on while
 * another member has it (P21).
 */
export async function newMemberProfile(
  context: AdminContext,
  taken: readonly { handle: string }[],
  address: string,
  displayName?: string | null,
) {
  const renown = await lookupRenownProfile(address);
  const name = displayName ?? renown?.username ?? null;
  const handle = uniqueHandle(
    handleBase(name, renown?.username, address),
    taken.map((member) => member.handle),
  );
  return {
    id: context.ids.id(),
    address,
    handle,
    displayName: name,
    avatarUrl: renown?.userImage ?? null,
    githubLogin: null,
    githubUserId: null,
    autoWatch: null,
    joinedAt: at(context),
  };
}

// ---- Accounts ----

const homeSlug = (address: string) => `account-${address.slice(2, 10)}`;

export async function accountInfo(context: AdminContext) {
  const drives = await documentsOf(context.botRead, {
    slugs: [homeSlug(context.caller)],
  });
  if (!drives.length) return null;
  const matches: { drive: PHDocument; account: PHDocument; home: boolean }[] =
    [];
  let foreign = false;
  for (const drive of drives) {
    const children = await childrenOfType(
      context.botRead,
      drive.header.id,
      "issueyard/account",
    );
    if (children.length > 1) return ambiguousDrive();
    const account = children.at(0);
    const state = (
      account?.state as unknown as
        | { global: { address?: string; homeUrl: string } }
        | undefined
    )?.global;
    // `createAccount` stopped before it finished. The next call finishes it.
    if (!account || !state?.address) continue;
    if (state.address.toLowerCase() === context.caller.toLowerCase()) {
      matches.push({
        drive,
        account,
        home: sameOrigin(state.homeUrl, context.url),
      });
    } else foreign = true;
  }
  if (!matches.length && !foreign) return null;
  const eligible =
    matches.length === 1 ? matches : matches.filter((entry) => entry.home);
  if (eligible.length !== 1) return ambiguousDrive();
  const [{ drive, account }] = eligible;
  const parents = await linkedIds(
    context.botRead,
    account.header.id,
    "incoming",
  );
  if (parents.length !== 1 || parents[0] !== drive.header.id)
    return ambiguousDrive();
  const state = (
    account.state as unknown as {
      global: {
        address: string;
        displayName?: string | null;
        homeUrl: string;
        memberships?: {
          workspaceId: string;
          driveId: string;
          ownerUrl: string;
          id: string;
          leftAt: string | null;
          slug: string;
          name: string;
          joinedAt: string;
        }[];
        devices?: unknown[];
      };
    }
  ).global;
  return {
    address: state.address,
    displayName: state.displayName ?? null,
    homeUrl: state.homeUrl,
    driveId: drive.header.id,
    documentId: account.header.id,
    memberships: state.memberships ?? [],
    devices: state.devices ?? [],
    createdAt: account.header.createdAtUtcIso,
  };
}

/** `createAccount`: the home drive and the account document, or the existing account unchanged. */
export function createAccount(context: AdminContext) {
  return serialized(homeSlug(context.caller), () =>
    createLocalAccount(context),
  );
}

/** A home drive that a stopped `createAccount` left without its account. */
async function unfinishedHome(context: AdminContext) {
  const drives = await documentsOf(context.botRead, {
    slugs: [homeSlug(context.caller)],
  });
  if (!drives.length) return undefined;
  if (drives.length > 1) return ambiguousDrive();
  const [drive] = drives;
  const { grants } = (drive.state as unknown as { auth?: Partial<Policy> })
    .auth ?? { grants: undefined };
  if (
    grants?.length &&
    !grants.some(
      ({ principal }) =>
        "address" in principal &&
        principal.address.toLowerCase() === context.caller.toLowerCase(),
    )
  )
    return ambiguousDrive();
  const children = await childrenOfType(
    context.botRead,
    drive.header.id,
    "issueyard/account",
  );
  return { driveId: drive.header.id, accountId: children.at(0)?.header.id };
}

async function createLocalAccount(context: AdminContext) {
  requireAllowed(context);
  const existing = await accountInfo(context);
  if (existing) return existing;
  const bot = requireBot(context);
  const policy = accountPolicy(context.caller, bot);
  const home = await unfinishedHome(context);
  const drive = await draft(context, REACTOR_DRIVE, "Account", policy);
  drive.header.slug = homeSlug(context.caller);
  const driveId = home?.driveId ?? drive.header.id;
  await context.permissions?.setDocumentProtection(driveId, true);
  if (!home) await create(context, drive);
  const accountId =
    home?.accountId ??
    (await addTo(
      context,
      driveId,
      await draft(context, "issueyard/account", "Account", policy),
    ));
  await run(context, accountId, [
    Account.actions.initAccount({
      address: context.caller,
      homeUrl: context.url,
      at: at(context),
    }),
  ]);
  await context.permissions?.grantPermission(
    driveId,
    context.caller,
    "WRITE",
    bot,
  );
  return (await accountInfo(context))!;
}

// ---- Workspaces and projects ----

type WorkspaceIntent = {
  name: string;
  slug: string;
  requestId?: string | null;
};

/** Clients may repeat a creation after losing the response or the owner restarting. */
export function createWorkspace(context: AdminContext, input: WorkspaceIntent) {
  return serialized(
    `create-workspace:${context.host.key}:${context.caller}:${input.requestId ?? input.slug}`,
    async () => {
      const undo: (() => Promise<void>)[] = [];
      try {
        return await provisionWorkspace(context, input, undo);
      } catch (error) {
        for (const step of undo) await step();
        throw error;
      }
    },
  );
}

async function provisionWorkspace(
  context: AdminContext,
  input: WorkspaceIntent,
  undo: (() => Promise<void>)[],
) {
  requireAllowed(context);
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80)
    fail("NAME_INVALID", "A workspace name has 1 to 80 characters.");
  if (!SLUG.test(input.slug) || RESERVED_SLUGS.has(input.slug))
    fail(
      "SLUG_INVALID",
      "A slug starts with a letter and has 2 to 40 lowercase letters, digits and dashes.",
    );
  const bot = requireBot(context);

  const rosterNames = [
    "owners",
    "admins",
    "members",
    "guests",
    "bots",
  ] as const;
  const newRosters = await Promise.all(
    rosterNames.map((roster) =>
      draft(context, GROUP, roster, rosterPolicy([bot])),
    ),
  );
  const rosterIds = (docs: PHDocument[]) =>
    Object.fromEntries(
      rosterNames.map((roster, i) => [roster, docs[i].header.id]),
    ) as RosterIds;
  const initial = rosterIds(newRosters);
  const newWorkspace = await draft(
    context,
    "issueyard/workspace",
    name,
    workspacePolicy(initial, bot),
  );
  const newDrive = await draft(
    context,
    REACTOR_DRIVE,
    name,
    drivePolicy(initial, bot),
  );
  newDrive.header.slug = input.slug;
  (newDrive.state as unknown as { global: { icon?: string } }).global.icon =
    ISSUEYARD_ICON;
  newDrive.header.meta = {
    ...newDrive.header.meta,
    preferredEditor: WORKSPACE_APP,
  };
  const drafts = {
    workspace: newWorkspace,
    drive: newDrive,
    rosters: newRosters,
  };
  const receipt = await creationReceipt(context, { ...input, name }, drafts);
  const {
    workspace,
    drive,
    rosters: rosterDrafts,
  } = receipt?.resume ? receipt.drafts : drafts;
  const rosters = rosterIds(rosterDrafts);
  const workspacePolicyNow = workspacePolicy(rosters, bot);
  const workspaceId = workspace.header.id;
  if (receipt?.committed) {
    await requireOwnedWorkspace(context, workspaceId);
    if ((await primaryDrive(context, workspaceId)) !== receipt.driveId)
      return ambiguousDrive();
    await requireRole(context, workspaceId, "MEMBER");
    if (!receipt.registered) {
      await registerCreatedWorkspace(
        context,
        workspaceId,
        receipt.driveId,
        input.slug,
        name,
      );
      await receipt.save("registered");
    }
    return { workspaceId, driveId: receipt.driveId, slug: input.slug };
  }
  try {
    await reserveSlug(input.slug, workspaceId);
  } catch (error) {
    if ((error as { code?: string }).code === "SLUG_TAKEN")
      fail("SLUG_TAKEN", "Another workspace has this slug.");
    throw error;
  }

  const driveDraft = drivePolicy(rosters, bot);
  const driveId = drive.header.id;
  // Releases up to 1.0.17 send no request ID, so they can't resume a creation.
  if (!receipt)
    undo.push(async () => {
      await context.clients.write
        .deleteDocument(driveId, "cascade" as never)
        .catch(() => undefined);
      await dropSlug(input.slug, workspaceId);
    });
  const existing = receipt?.resume
    ? await documentsOf(context.botRead, {
        ids: [driveId, workspaceId, ...Object.values(rosters)],
      })
    : [];
  const prior = new Map(existing.map((d) => [d.header.id, d]));
  const addChild = async (doc: PHDocument) => {
    const held = prior.get(doc.header.id);
    if (!held) return addTo(context, driveId, doc);
    if (held.header.documentType !== doc.header.documentType)
      return ambiguousDrive();
    const parents = await linkedIds(context.botRead, doc.header.id, "incoming");
    if (parents.length === 0)
      await run(context, driveId, [childLink(driveId, doc.header.id)]);
    else if (parents.length !== 1 || parents[0] !== driveId)
      return ambiguousDrive();
  };
  if (prior.has(driveId)) {
    const root = prior.get(driveId)!;
    if (
      root.header.documentType !== REACTOR_DRIVE ||
      root.header.slug !== input.slug
    )
      return ambiguousDrive();
    const children = await childrenOfType(
      context.botRead,
      driveId,
      "issueyard/workspace",
    );
    if (children.some((d) => d.header.id !== workspaceId))
      return ambiguousDrive();
  }
  await context.permissions?.setDocumentProtection(driveId, true);
  if (!prior.has(driveId)) await create(context, drive);
  for (const roster of rosterDrafts) await addChild(roster);
  const group = await context.clients.read.getDocumentModelModule(GROUP);
  const addMember = (group.actions as Record<string, (input: object) => Action>)
    .addMember;
  for (const [roster, address] of [
    [rosters.owners, context.caller],
    [rosters.bots, bot],
  ]) {
    if (
      !prior.has(roster) ||
      !(await rosterAddresses(context, roster)).includes(address.toLowerCase())
    )
      await run(context, roster, [addMember({ address })]);
  }
  await addChild(workspace);
  const saved = (
    prior.get(workspaceId)?.state as
      | { global?: Partial<GlobalStateOf<typeof Workspace>> }
      | undefined
  )?.global;
  if (
    saved?.switchboard?.appKey &&
    (saved.switchboard.appKey !== context.host.key ||
      saved.slug !== input.slug ||
      rosterNames.some((r) => saved.rosters?.[r] !== rosters[r]))
  )
    return ambiguousDrive();
  const actions: Action[] = [];
  if (!saved?.switchboard?.appKey)
    actions.push(
      Workspace.actions.initWorkspace({
        name,
        slug: input.slug,
        switchboard: {
          address: bot,
          appKey: context.host.key,
          url: context.url,
        },
        rosters,
        settings: { defaultProjectId: null, autoWatch: true },
        at: at(context),
      }),
    );
  if (
    !saved?.members?.some(
      (m) => m.address.toLowerCase() === context.caller.toLowerCase(),
    )
  ) {
    const home = await accountInfo(context);
    const profile = await newMemberProfile(
      context,
      [],
      context.caller,
      home?.displayName,
    );
    actions.push(
      Workspace.actions.upsertMemberProfile({ profile, at: at(context) }),
    );
  }
  if (actions.length) await run(context, workspaceId, actions);
  await adopt(context, driveId, driveDraft);
  await adopt(context, workspaceId, workspacePolicyNow);
  for (const address of new Set([context.caller, bot]))
    await context.permissions?.grantPermission(driveId, address, "WRITE", bot);
  await receipt?.save("committed");
  await indexed(context, "workspaces", workspaceId);
  await registerCreatedWorkspace(
    context,
    workspaceId,
    driveId,
    input.slug,
    name,
  );
  await receipt?.save("registered");
  return { workspaceId, driveId, slug: input.slug };
}

async function registerCreatedWorkspace(
  context: AdminContext,
  workspaceId: string,
  driveId: string,
  slug: string,
  name: string,
) {
  const home = await accountInfo(context);
  if (!home || !sameOrigin(home.homeUrl, context.url)) return;
  const prior = home.memberships.filter(
    (m) => m.workspaceId === workspaceId || m.driveId === driveId,
  );
  if (prior.length) {
    if (
      prior.some(
        (m) =>
          m.workspaceId !== workspaceId ||
          m.driveId !== driveId ||
          !sameOrigin(m.ownerUrl, context.url),
      )
    )
      return ambiguousDrive();
    return;
  }
  await run(context, home.documentId, [
    Account.actions.addMembership({
      id: context.ids.id(),
      workspaceId,
      driveId,
      ownerUrl: context.url,
      slug,
      name,
      at: at(context),
    }),
  ]);
}

const DEFAULT_STATUSES = [
  ["Backlog", "BACKLOG", "#71717a", true, null, false],
  ["Todo", "UNSTARTED", "#6b7280", true, null, false],
  ["In Progress", "STARTED", "#eab308", true, null, false],
  ["In Review", "STARTED", "#8b5cf6", false, null, false],
  ["Done", "COMPLETED", "#22c55e", true, null, false],
  ["Canceled", "CANCELED", "#ef4444", true, "NOT_PLANNED", true],
] as const;

function validKey(key: string) {
  if (!KEY.test(key) || RESERVED_KEYS.has(key))
    fail(
      "KEY_INVALID",
      "A key is 1 to 10 capital letters and digits, starting with a letter.",
    );
}

async function reserve(workspaceId: string, key: string, projectId: string) {
  try {
    await reserveKey(workspaceId, key, projectId);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "DUPLICATE_KEY")
      fail("DUPLICATE_KEY", "Another project of this workspace has this key.");
    if (code === "KEY_FIXED")
      fail(
        "KEY_FIXED",
        "The project's first issue has a number, so its key is fixed.",
      );
    throw error;
  }
}

/**
 * The policy of a restricted project's drive: its roster reads it, members
 * and above add files, the bots do everything (Q38). The roster also holds
 * the project's guests, who have no editor grant, so a guest's Connect can't
 * add a document (04 "Guests"). Roles inside it come from the documents' own
 * policies, which are the workspace's template.
 */
function restrictedDrivePolicy(
  rosterId: string,
  rosters: RosterIds,
  bot: string,
): Policy {
  const policy = drivePolicy({ ...rosters, guests: rosterId }, bot);
  const readers = new Set([rosterId, rosters.bots]);
  return {
    ...policy,
    grants: policy.grants.filter(
      (grant) =>
        !grant.description?.startsWith("drive-reader-") ||
        ("group" in grant.principal && readers.has(grant.principal.group)),
    ),
  };
}

/**
 * A restricted project's own drive and roster, as `createWorkspace` makes the
 * workspace drive: the drive's id is protected before the drive exists, and
 * every document is born with its policy and adopted. The caller, the owners
 * and the admins go in the roster; table rows come from roster sync.
 */
async function createProjectDrive(
  context: AdminContext,
  workspace: WorkspaceState,
  name: string,
  bot: string,
) {
  const rosterDraft = await draft(context, GROUP, name, rosterPolicy([bot]));
  const rosterId = rosterDraft.header.id;
  const policy = restrictedDrivePolicy(rosterId, workspace.rosters, bot);
  const drive = await draft(context, REACTOR_DRIVE, name, policy);
  const driveId = drive.header.id;
  drive.header.slug = `restricted-${driveId.toLowerCase().slice(0, 12)}`;
  await context.permissions?.setDocumentProtection(driveId, true);
  await create(context, drive);
  await addTo(context, driveId, rosterDraft);
  const staff = new Set([
    context.caller,
    ...(await rosterAddresses(context, workspace.rosters.owners, workspace)),
    ...(await rosterAddresses(context, workspace.rosters.admins, workspace)),
  ]);
  const roster = await rosterActions(context);
  await run(
    context,
    rosterId,
    [...staff].map((address) => roster.add(address)),
  );
  await adopt(context, driveId, policy);
  return { driveId, rosterId };
}

/** `createProject`: an owner or admin adds a project to the workspace drive, or to a drive of its own. */
export async function createProject(
  context: AdminContext,
  input: {
    workspaceId: string;
    key: string;
    name: string;
    restricted?: boolean;
    icon?: string | null;
    color?: string | null;
  },
) {
  const { state: workspace, document } = await requireRole(
    context,
    input.workspaceId,
    "ADMIN",
  );
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80)
    fail("NAME_INVALID", "A project name has 1 to 80 characters.");
  // A key that differs from a taken one only in case is DUPLICATE_KEY, so
  // the reservation, which ignores case, comes before the case check.
  validKey(input.key.toUpperCase());
  const icon = input.icon?.trim() || null;
  const color = input.color || null;
  if (color !== null && !isHexColor(color))
    fail("COLOR_INVALID", "A project color is a hex color like #6b7280.");
  if (icon !== null && !isTileIcon(icon))
    fail(
      "ICON_INVALID",
      "A project icon is short text or a PNG, JPEG, WebP or GIF data URL of at most 32 KiB.",
    );
  const restricted = input.restricted === true;
  if (restricted && (await trustedTeam(context)))
    fail(
      "RESTRICTED_UNAVAILABLE",
      "Restricted projects aren't available in trusted-team mode.",
    );
  const bot = requireBot(context);
  const workspaceDrive = await driveOf(context, document.header.id);
  const policy = projectPolicy(workspace.rosters, bot);
  const project = await draft(context, "issueyard/project", name, policy);
  const projectId = project.header.id;
  await reserve(input.workspaceId, input.key, projectId);
  if (input.key !== input.key.toUpperCase()) {
    await releaseKey(input.workspaceId, projectId);
    validKey(input.key);
  }
  let ownDrive: string | undefined;
  try {
    let driveId = workspaceDrive;
    let rosterId: string | null = null;
    if (restricted) {
      const created = await createProjectDrive(context, workspace, name, bot);
      ownDrive = driveId = created.driveId;
      rosterId = created.rosterId;
    }
    await addTo(context, driveId, project);
    const statuses = DEFAULT_STATUSES.map(
      ([statusName, category, color, isDefault, closeReason, collapsed]) => ({
        id: context.ids.id(),
        name: statusName,
        category,
        color,
        isDefault,
        closeReason,
        collapsedByDefault: collapsed,
      }),
    );
    const byName = (statusName: string) =>
      statuses.find((status) => status.name === statusName)!.id;
    await run(context, projectId, [
      Project.actions.initProject({
        workspaceId: input.workspaceId,
        key: input.key,
        name,
        restricted,
        rosterId,
        statuses,
        features: {
          cycles: false,
          initiatives: true,
          estimates: false,
          subIssues: true,
        },
        automation: {
          agentStartedStatusId: byName("In Progress"),
          prOpenedStatusId: byName("In Review"),
          prMergedStatusId: byName("Done"),
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: false,
        },
        at: at(context),
      }),
      ...(icon !== null || color !== null
        ? [Project.actions.setProjectDetails({ icon, color, at: at(context) })]
        : []),
    ]);
    await adopt(context, projectId, policy);
    await run(context, input.workspaceId, [
      Workspace.actions.registerProject({
        entry: {
          id: context.ids.id(),
          projectId,
          key: restricted ? null : input.key,
          driveId,
          restricted,
          rosterId,
          archived: false,
        },
        at: at(context),
      }),
    ]);
    if (restricted)
      await syncOwnedNow(context, input.workspaceId, workspaceDrive);
  } catch (error) {
    if (ownDrive)
      await context.clients.write
        .deleteDocument(ownDrive, "cascade" as never)
        .catch(() => undefined);
    else
      await context.clients.write
        .deleteDocument(projectId)
        .catch(() => undefined);
    await releaseKey(input.workspaceId, projectId);
    throw error;
  }
  await indexed(context, "projects", projectId);
  return {
    projectId,
    driveId: ownDrive ?? workspaceDrive,
    key: input.key,
  };
}

export const driveOf = primaryDrive;

/** `setProjectKey`: until the first number, an admin changes the key. */
export async function setProjectKey(
  context: AdminContext,
  args: { workspaceId: string; projectId: string; key: string },
) {
  const { state: workspace } = await requireRole(
    context,
    args.workspaceId,
    "ADMIN",
  );
  const entry = workspace.projects.find(
    (project) => project.projectId === args.projectId,
  );
  if (!entry) return notFound("project");
  validKey(args.key);
  await reserve(args.workspaceId, args.key, args.projectId);
  await run(context, args.projectId, [
    Project.actions.setProjectKey({ key: args.key, at: at(context) }),
  ]);
  await run(context, args.workspaceId, [
    Workspace.actions.updateProjectEntry({
      id: entry.id,
      key: args.key,
      archived: null,
      at: at(context),
    }),
  ]);
  return args.key;
}

/** `setHandle`: any member changes their own handle. */
export async function setHandle(
  context: AdminContext,
  args: { workspaceId: string; handle: string },
) {
  const { state } = await requireRole(context, args.workspaceId, "GUEST");
  if (!HANDLE.test(args.handle))
    fail(
      "HANDLE_INVALID",
      "A handle has up to 39 lowercase letters, digits and dashes.",
    );
  const own = state.members.find(
    (member) => member.address.toLowerCase() === context.caller,
  );
  if (!own) return notFound("member");
  if (
    state.members.some(
      (member) => member !== own && member.handle === args.handle,
    )
  )
    fail("DUPLICATE_HANDLE", "Another member has this handle.");
  await run(context, args.workspaceId, [
    Workspace.actions.upsertMemberProfile({
      profile: { ...own, handle: args.handle } as never,
      at: at(context),
    }),
  ]);
  return args.handle;
}

/**
 * `setMemberName`: a member's own profile takes the account's new name. A
 * handle that is still the address stand-in becomes one derived from the
 * name, unique in the workspace; a handle the member chose stays.
 */
export async function setMemberName(
  context: AdminContext,
  args: { workspaceId: string; displayName: string },
) {
  const { state } = await requireRole(context, args.workspaceId, "GUEST");
  const displayName = validDisplayName(args.displayName);
  const own = state.members.find(
    (member) => member.address.toLowerCase() === context.caller,
  );
  if (!own) return notFound("member");
  const derived = handleFromName(displayName);
  const handle =
    derived && isAddressHandle(own.handle, own.address)
      ? uniqueHandle(
          derived,
          state.members
            .filter((member) => member !== own)
            .map((member) => member.handle),
        )
      : own.handle;
  if (own.displayName === displayName && own.handle === handle) return handle;
  await run(context, args.workspaceId, [
    Workspace.actions.upsertMemberProfile({
      profile: { ...own, displayName, handle } as never,
      at: at(context),
    }),
  ]);
  return handle;
}

const DELETABLE = new Set([
  "issueyard/issue",
  "issueyard/plan",
  "issueyard/initiative",
  "issueyard/dashboard",
  "issueyard/view",
]);

/** `deleteWorkspaceDocument`: the role rule of P18 for each kind, then the bot deletes it. */
export async function deleteWorkspaceDocument(
  context: AdminContext,
  args: { workspaceId: string; documentId: string },
) {
  const { role } = await requireRole(context, args.workspaceId, "GUEST");
  const driveId = await driveOf(context, args.workspaceId);
  const document = await context.clients.read
    .get(args.documentId)
    .catch(() => undefined);
  if (!document) return notFound("document");
  const parents = await linkedIds(context.botRead, args.documentId, "incoming");
  if (parents.length !== 1 || parents[0] !== driveId)
    return notFound("document");
  const type = document.header.documentType;
  if (!DELETABLE.has(type))
    fail(
      "DOCUMENT_KIND_UNSUPPORTED",
      "This kind of document can't be deleted here.",
    );
  const quarantined = await context.index
    .selectFrom("document_flags")
    .select("document_id")
    .where("document_id", "=", args.documentId)
    .where("reason", "=", "OFF_TEMPLATE")
    .executeTakeFirst();
  const global = (
    document.state as unknown as {
      global: {
        github?: unknown;
        createdBy?: { address?: string | null };
        private?: boolean;
        ownerAddress?: string | null;
      };
    }
  ).global;
  const admin = RANK[role] >= RANK.ADMIN;
  if (quarantined) {
    if (!admin) forbidden("ADMIN");
  } else if (type === "issueyard/issue") {
    if (global.github)
      fail(
        "ISSUE_LINKED",
        "Stop tracking the GitHub issue before deleting the issue.",
      );
    const creator = String(global.createdBy?.address ?? "").toLowerCase();
    if (!admin && !(role === "MEMBER" && creator === context.caller))
      forbidden("ADMIN");
  } else if (type === "issueyard/view" && global.private) {
    if (String(global.ownerAddress ?? "").toLowerCase() !== context.caller)
      forbidden("OWNER");
  } else if (RANK[role] < RANK.MEMBER) forbidden("MEMBER");
  await removeDocument(context, driveId, args.documentId);
  return true;
}

/**
 * Removes a document's file node and deletes it. A reactor drive links its
 * files by relationship, so the node goes first to keep the drive from
 * pointing at a deleted document.
 */
export async function removeDocument(
  context: AdminContext,
  driveId: string,
  documentId: string,
) {
  const removed = await context.clients.write.drives
    .removeNode(driveId, documentId)
    .catch(() => undefined);
  await removed?.readable.catch(() => undefined);
  // Removing a reactor drive's node can delete the document with it.
  try {
    const deleted = await context.clients.write.deleteDocument(documentId);
    await deleted.readable;
  } catch (error) {
    if (
      !/was deleted/.test(
        error instanceof Error ? error.message : String(error),
      )
    )
      throw error;
  }
}

/** The operations a member's issue may run, for tests that check the template. */
export const memberIssueOperations = issueOperations.member;

// ---- Agents (10 "Pairing", "Expiry and revocation") ----

type AgentEntry = WorkspaceState["agents"][number];

/** `AgentInfo` of 18, without `lastUsedAt`, which the resolver adds. */
function agentInfo(agent: AgentEntry) {
  return {
    id: agent.id,
    label: agent.label,
    appKey: agent.appKey,
    onBehalfOf: agent.onBehalfOf,
    access: agent.access,
    revokedAt: agent.revokedAt ?? null,
  };
}

function pairingFailed(error: unknown): never {
  if (error instanceof PairingError) fail(error.code, error.message);
  throw error;
}

/** One workspace an agent may work in, and what it may do there (10 "Pairing"). */
export type AgentGrant = {
  workspaceId: string;
  access: AgentEntry["access"];
  mayPostToGitHub: boolean;
  defaultProjectId?: string | null;
  /** The projects the agent may work in; null or absent for every project. */
  projectIds?: readonly string[] | null;
};

type Delegation = (
  address: string,
  appKey: string,
) => Promise<{ held: boolean; expiresAt: string | null }>;

async function requireDelegation(
  delegation: Delegation,
  address: string,
  appKey: string,
) {
  const held = await delegation(address, appKey);
  if (!held.held)
    fail(
      "DELEGATION_MISSING",
      "Renown holds no delegation from your account to this agent's key. Approve it in Renown, then try again.",
    );
  return held;
}

/** A workspace this Switchboard owns where the caller may register an agent. */
async function grantable(context: AdminContext, grant: AgentGrant) {
  await requireOwnedWorkspace(context, grant.workspaceId);
  const workspace = await requireRole(context, grant.workspaceId, "MEMBER");
  if (
    grant.defaultProjectId &&
    !workspace.state.projects.some(
      (project) => project.projectId === grant.defaultProjectId,
    )
  )
    fail(
      "INVALID_INPUT",
      `The default project isn't in ${workspace.state.name}.`,
    );
  if (grant.projectIds) {
    if (grant.projectIds.length === 0)
      fail("INVALID_INPUT", "Pick at least one project, or all projects.");
    if (new Set(grant.projectIds).size !== grant.projectIds.length)
      fail("INVALID_INPUT", "Name each project once.");
    const known = new Set(
      workspace.state.projects.map((project) => project.projectId),
    );
    if (grant.projectIds.some((id) => !known.has(id)))
      fail(
        "INVALID_INPUT",
        `A project you picked isn't in ${workspace.state.name}.`,
      );
  }
  return workspace;
}

/** The caller's agents with `agentId` in the workspaces this Switchboard owns. */
async function ownAgent(context: AdminContext, agentId: string) {
  const { deps } = await gateway();
  const entries = (await ownedWorkspaces(deps, context.host.key))
    .flatMap((workspace) => workspace.agents)
    .filter(
      (agent) => agent.id === agentId && agent.onBehalfOf === context.caller,
    );
  const live = entries.find((agent) => !agent.revokedAt);
  if (!live)
    fail("AGENT_NOT_FOUND", "This agent isn't yours, or it was revoked.");
  return live;
}

/**
 * `approveAgent`: the caller made the pairing, the fingerprint matches,
 * and Renown holds the member's delegation to the key. Only then is the
 * key registered, in every workspace and mode (D13, 10 criterion 16). A new
 * agent is registered under one id in each workspace of `grants`; a
 * renewal gets the new expiry in every workspace that still grants it.
 */
export async function approveAgent(
  context: AdminContext,
  input: {
    pairingId: string;
    fingerprint: string;
    grants?: readonly AgentGrant[] | null;
  },
  delegation: Delegation,
) {
  requireBot(context);
  const { db, deps } = await gateway();
  const grants = input.grants ?? [];
  const pairing = await checkApproval(
    db,
    { ...input, caller: context.caller },
    context.now(),
  ).catch(pairingFailed);
  const stamp = at(context);
  let id: string;
  let workspaceIds: string[];
  if (pairing.agentId) {
    if (grants.length > 0)
      fail(
        "INVALID_INPUT",
        "A renewal keeps the agent's workspaces. Change them in Settings → Your agents.",
      );
    id = pairing.agentId;
    const renewed = (await ownedWorkspaces(deps, context.host.key)).filter(
      (workspace) =>
        workspace.agents.some(
          (agent) =>
            agent.id === id &&
            agent.appKey === pairing.did &&
            agent.onBehalfOf === context.caller &&
            !agent.revokedAt,
        ),
    );
    if (renewed.length === 0)
      fail("AGENT_NOT_FOUND", "This agent isn't yours, or it was revoked.");
    const held = await requireDelegation(
      delegation,
      pairing.member,
      pairing.did,
    );
    workspaceIds = renewed.map((workspace) => workspace.id);
    for (const workspaceId of workspaceIds)
      await run(context, workspaceId, [
        Workspace.actions.updateAgent({
          id,
          expiresAt: held.expiresAt,
          at: stamp,
        }),
      ]);
  } else {
    if (grants.length === 0)
      fail("INVALID_INPUT", "Pick at least one workspace for the agent.");
    workspaceIds = grants.map((grant) => grant.workspaceId);
    if (new Set(workspaceIds).size !== workspaceIds.length)
      fail("INVALID_INPUT", "Name each workspace once.");
    for (const grant of grants) {
      const workspace = await grantable(context, grant);
      if (workspace.state.agents.some((agent) => agent.appKey === pairing.did))
        fail("DUPLICATE_AGENT_KEY", "This agent key is already registered.");
    }
    const held = await requireDelegation(
      delegation,
      pairing.member,
      pairing.did,
    );
    id = context.ids.id();
    for (const grant of grants)
      await run(context, grant.workspaceId, [
        Workspace.actions.registerAgent({
          entry: {
            id,
            label: pairing.label,
            appKey: pairing.did,
            onBehalfOf: pairing.member,
            access: grant.access,
            mayPostToGitHub: grant.mayPostToGitHub,
            client: pairing.client,
            defaultProjectId: grant.defaultProjectId ?? null,
            projectIds: grant.projectIds ? [...grant.projectIds] : null,
            createdAt: stamp,
            expiresAt: held.expiresAt,
            revokedAt: null,
          },
          at: stamp,
        }),
      ]);
  }
  await markApproved(db, pairing.id, id);
  const infos = [];
  for (const workspaceId of workspaceIds) {
    const after = await workspaceOf(context, workspaceId);
    const agent = after.state.agents.find((entry) => entry.id === id);
    if (agent) infos.push(agentInfo(agent));
  }
  return infos;
}

/**
 * `grantAgent`: lets one of the caller's agents work in another workspace
 * of this Switchboard, or changes what it may do in one it works in. The
 * key's Renown delegation names the member, not a workspace, so a new
 * workspace needs no new approval, only a delegation Renown still holds.
 */
export async function grantAgent(
  context: AdminContext,
  input: { agentId: string; grant: AgentGrant },
  delegation: Delegation,
) {
  requireBot(context);
  const { grant } = input;
  const source = await ownAgent(context, input.agentId);
  const workspace = await grantable(context, grant);
  const stamp = at(context);
  const existing = workspace.state.agents.find(
    (agent) => agent.id === source.id || agent.appKey === source.appKey,
  );
  if (existing) {
    if (
      existing.onBehalfOf !== context.caller ||
      existing.appKey !== source.appKey
    )
      fail("DUPLICATE_AGENT_KEY", "This agent key is already registered.");
    if (existing.revokedAt)
      fail(
        "AGENT_REVOKED",
        `This agent was removed from ${workspace.state.name}. Pair a new agent to work there.`,
      );
    await run(context, grant.workspaceId, [
      Workspace.actions.updateAgent({
        id: existing.id,
        access: grant.access,
        mayPostToGitHub: grant.mayPostToGitHub,
        defaultProjectId: grant.defaultProjectId ?? null,
        projectIds: grant.projectIds ? [...grant.projectIds] : null,
        at: stamp,
      }),
    ]);
  } else {
    const held = await requireDelegation(
      delegation,
      context.caller,
      source.appKey,
    );
    await run(context, grant.workspaceId, [
      Workspace.actions.registerAgent({
        entry: {
          id: source.id,
          label: source.label,
          appKey: source.appKey,
          onBehalfOf: context.caller,
          access: grant.access,
          mayPostToGitHub: grant.mayPostToGitHub,
          client: source.client ?? null,
          defaultProjectId: grant.defaultProjectId ?? null,
          projectIds: grant.projectIds ? [...grant.projectIds] : null,
          createdAt: stamp,
          expiresAt: held.expiresAt,
          revokedAt: null,
        },
        at: stamp,
      }),
    ]);
  }
  const after = await workspaceOf(context, grant.workspaceId);
  const agent = after.state.agents.find((entry) => entry.id === source.id);
  if (!agent)
    fail("AGENT_NOT_FOUND", "This agent isn't registered in the workspace.");
  return agentInfo(agent);
}

/**
 * `revokeAgent`: the agent's member or an admin, in one workspace.
 * `REVOKE_AGENT`, then the agent's prepared batches there go; the resolver
 * refuses its cached credential.
 */
export async function revokeAgent(
  context: AdminContext,
  input: { workspaceId: string; agentId: string },
) {
  const workspace = await requireRole(context, input.workspaceId, "MEMBER");
  requireBot(context);
  const agent = workspace.state.agents.find(
    (entry) => entry.id === input.agentId,
  );
  if (!agent)
    fail("AGENT_NOT_FOUND", "This agent isn't registered in the workspace.");
  if (agent.onBehalfOf !== context.caller && RANK[workspace.role] < RANK.ADMIN)
    forbidden("ADMIN");
  if (!agent.revokedAt)
    await run(context, input.workspaceId, [
      Workspace.actions.revokeAgent({ id: agent.id, at: at(context) }),
    ]);
  await agentRevokedIn(agent.appKey, input.workspaceId);
  return agent;
}

/** `agents`: the workspace's agents, for a member of it. */
export async function workspaceAgents(
  context: AdminContext,
  workspaceId: string,
) {
  const workspace = await requireRole(context, workspaceId, "GUEST");
  return workspace.state.agents.map(agentInfo);
}
