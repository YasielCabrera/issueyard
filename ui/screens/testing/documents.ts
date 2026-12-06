// Documents for component and unit tests, built with the models' own
// reducers and signed the way Connect signs them (Q18 `context.signer`).
// Tests only; no screen imports this file.
import { Project } from "document-models/project";
import { Ticket } from "document-models/ticket";
import { Workspace } from "document-models/workspace";
import { projectDefaults } from "../../../document-models/project/defaults.js";
import type {
  ProjectDocument,
  TicketAction,
  TicketDocument,
  TicketState,
  WorkspaceData,
  WorkspaceDocument,
} from "../../lib/workspace.js";

export const AT = "2026-12-01T10:00:00.000Z";
export const ALICE = "0xa11ce00000000000000000000000000000000001";
export const BOB = "0xb0b0000000000000000000000000000000000002";
export const BOT = "0xb07000000000000000000000000000000000000b";

let counter = 0;
const nextId = (prefix: string) =>
  `${prefix}${String(++counter).padStart(6, "0")}`;

/** `action` signed by `address` with the Connect app key. */
export function signed<A>(action: A, address = ALICE): A {
  return {
    ...action,
    context: {
      signer: {
        user: { address, networkId: "eip155", chainId: 1 },
        app: {
          name: "ticket-landia-user",
          key: `did:key:${address.slice(2, 8)}`,
        },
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
  const key = options.key ?? "TL";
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

export function ticket(
  options: Partial<TicketState> & { by?: string; id?: string } = {},
): TicketDocument {
  let document = Ticket.utils.createDocument();
  document.header.id = options.id ?? nextId("tk");
  document = Ticket.reducer(
    document,
    signed(
      Ticket.actions.initTicket({
        projectId: options.projectId ?? "pr",
        title: options.title ?? "Fix login redirect",
        description: options.description ?? "",
        revisionId: "rev-1",
        statusId: options.statusId ?? "tl-todo",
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

/** A ticket store whose dispatch applies actions with the ticket reducer. */
export function ticketStore(initial: TicketDocument, address = ALICE) {
  let document = initial;
  const dispatched: TicketAction[] = [];
  return {
    get document() {
      return document;
    },
    dispatched,
    dispatch(action: TicketAction | TicketAction[]) {
      for (const a of Array.isArray(action) ? action : [action]) {
        dispatched.push(a);
        document = Ticket.reducer(document, signed(a, address));
      }
    },
  };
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
    tickets: [],
    plans: [],
    me: ALICE,
    role,
    roleFor: () => role,
    folders: new Map(),
  };
}
