// Documents for component and unit tests, built with the models' own
// reducers and signed the way Connect signs them (Q18 `context.signer`).
// Tests only; no screen imports this file.
import { Project } from "document-models/project";
import { Issue } from "document-models/issue";
import { Workspace } from "document-models/workspace";
import { projectDefaults } from "../../../document-models/project/defaults.js";
import type {
  ProjectDocument,
  IssueDocument,
  IssueState,
  WorkspaceData,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import type { MarkdownContext } from "../issue/markdown.js";

export const AT = "2026-12-01T10:00:00.000Z";
export const ALICE = "0xa11ce00000000000000000000000000000000001";
export const BOB = "0xb0b0000000000000000000000000000000000002";
export const BOT = "0xb07000000000000000000000000000000000000b";

let counter = 0;
const nextId = (prefix: string) =>
  `${prefix}${String(++counter).padStart(6, "0")}`;

/** `action` signed by `address`, by default with its Connect app key. */
export function signed<A>(
  action: A,
  address = ALICE,
  appKey = `did:key:${address.slice(2, 8)}`,
): A {
  return {
    ...action,
    context: {
      signer: {
        user: { address, networkId: "eip155", chainId: 1 },
        app: { name: "issueyard-user", key: appKey },
        signatures: [],
      },
    },
  };
}

export function workspace(
  options: {
    name?: string;
    slug?: string;
    members?: {
      address: string;
      handle: string;
      displayName?: string | null;
    }[];
  } = {},
): WorkspaceDocument {
  let document = Workspace.utils.createDocument();
  document.header.id = nextId("ws");
  document = Workspace.reducer(
    document,
    signed(
      Workspace.actions.initWorkspace({
        name: options.name ?? "Acme",
        slug: options.slug ?? "acme",
        switchboard: { appKey: "did:key:bot", address: BOT, url: null },
        rosters: {
          owners: "roster-owners",
          admins: "roster-admins",
          members: "roster-members",
          guests: "roster-guests",
          bots: "roster-bots",
        },
        settings: { defaultProjectId: null, autoWatch: false },
        at: AT,
      }),
      BOT,
    ),
  );
  for (const [i, member] of (options.members ?? []).entries()) {
    document = Workspace.reducer(
      document,
      signed(
        Workspace.actions.upsertMemberProfile({
          profile: {
            id: `member-${i}`,
            address: member.address,
            handle: member.handle,
            displayName: member.displayName ?? null,
            joinedAt: AT,
          },
          at: AT,
        }),
        BOT,
      ),
    );
  }
  return document;
}

export function project(
  options: { key?: string; name?: string; workspaceId?: string } = {},
): ProjectDocument {
  const key = options.key ?? "IY";
  const document = Project.utils.createDocument();
  document.header.id = nextId("pr");
  const defaults = projectDefaults(
    (name) => `${key.toLowerCase()}-${name.toLowerCase().replace(/ /g, "-")}`,
  );
  return Project.reducer(
    document,
    signed(
      Project.actions.initProject({
        workspaceId: options.workspaceId ?? "ws",
        key,
        name: options.name ?? `${key} project`,
        restricted: false,
        ...defaults,
        at: AT,
      }),
      BOT,
    ),
  );
}

/** An IY project bound to acme/api, its default repository. */
export function boundProject(
  syncMode: "TWO_WAY" | "IMPORT" = "TWO_WAY",
): ProjectDocument {
  return apply(Project, project({ key: "IY" }), [
    Project.actions.addRepository({
      repository: {
        id: "repo-1",
        host: "github.com",
        owner: "acme",
        name: "api",
        githubRepoId: 7,
        connectionId: "c1",
        syncMode,
        intakeStatusId: "iy-backlog",
        importClosedSince: null,
        isDefault: true,
        publishNewIssues: true,
      },
      at: AT,
    }),
  ]);
}

/** Applies `actions` to `document`, each signed by `address`. */
export function apply<D extends { state: unknown }>(
  model: { reducer: (d: never, a: never) => unknown },
  document: D,
  actions: unknown[],
  address = ALICE,
): D {
  return actions.reduce<D>(
    (d, action) =>
      model.reducer(d as never, signed(action, address) as never) as D,
    document,
  );
}

export function issue(
  options: Partial<IssueState> & { by?: string; id?: string } = {},
): IssueDocument {
  let document = Issue.utils.createDocument();
  document.header.id = options.id ?? nextId("tk");
  document = Issue.reducer(
    document,
    signed(
      Issue.actions.initIssue({
        projectId: options.projectId ?? "pr",
        title: options.title ?? "Fix login redirect",
        description: options.description ?? "",
        revisionId: "rev-1",
        statusId: options.statusId ?? "iy-todo",
        sortKey: options.sortKey ?? "a0",
        priority: options.priority ?? "NONE",
        source: "NATIVE",
        at: AT,
      }),
      options.by ?? ALICE,
    ),
  );
  const state = document.state.global;
  if (options.number !== undefined) state.number = options.number;
  if (options.formerNumbers) state.formerNumbers = options.formerNumbers;
  return document;
}

/** `document` tracking acme/api#12. */
export function githubLinked(document: IssueDocument): IssueDocument {
  return apply(
    Issue,
    document,
    [
      Issue.actions.linkGithubIssue({
        repositoryId: "repo-1",
        githubRepoId: 7,
        owner: "acme",
        name: "api",
        number: 12,
        nodeId: "I_12",
        url: "https://github.com/acme/api/issues/12",
        state: "OPEN",
        remoteUpdatedAt: AT,
        base: {
          title: "Fix login redirect",
          bodyHash: "h",
          labels: [],
          assignees: [],
          state: "OPEN",
        },
        keep: "LOCAL",
        remote: {
          title: "Fix login redirect",
          description: "",
          labelIds: [],
          assignees: [],
          statusId: "iy-todo",
        },
        at: AT,
      }),
    ],
    BOT,
  );
}

/** A store for any model: dispatch applies each action with the model's reducer. */
export function documentStore<D, A>(
  model: { reducer: (d: never, a: never) => unknown },
  initial: D,
  address = ALICE,
) {
  let document = initial;
  const dispatched: A[] = [];
  const dispatch = (
    action: A | A[],
    onErrors?: (errors: Error[]) => void,
    onSuccess?: (d: unknown, outcome: { rejected: Error[] }) => void,
  ) => {
    const rejected: Error[] = [];
    for (const a of Array.isArray(action) ? action : [action]) {
      dispatched.push(a);
      document = model.reducer(
        document as never,
        signed(a, address) as never,
      ) as D;
      const last = (
        document as { operations: { global: { error?: string }[] } }
      ).operations.global.at(-1);
      if (last?.error) rejected.push(new Error(last.error));
    }
    if (rejected.length > 0) onErrors?.(rejected);
    onSuccess?.(document, { rejected });
  };
  return {
    get document() {
      return document;
    },
    dispatched,
    dispatch,
  };
}

/** What a workspace route gives its screens, for a screen rendered on its own. */
export function workspaceData(
  doc: WorkspaceDocument,
  role: WorkspaceData["role"] = "owner",
): WorkspaceData {
  return {
    driveId: "drive-1",
    slug: doc.state.global.slug ?? "acme",
    workspace: doc,
    projects: [],
    issues: [],
    plans: [],
    me: ALICE,
    role,
    roleFor: () => role,
  };
}

/** What Markdown reads from the issue and workspace it is shown in. */
export function markdownContext(
  patch: Partial<MarkdownContext> = {},
): MarkdownContext {
  return {
    slug: "acme",
    issueId: "t",
    projects: [],
    issues: [],
    attachments: [],
    keyOf: () => "IY-1",
    ...patch,
  };
}

/** A membership entry of an account document. */
export function membership(
  slug: string,
  name: string,
  driveId: string,
  workspaceId: string,
) {
  return {
    id: `m-${slug}`,
    workspaceId,
    driveId,
    ownerUrl: "http://127.0.0.1:4001",
    slug,
    name,
    joinedAt: AT,
    leftAt: null,
  };
}
