/**
 * A Switchboard that runs the project's own package (models, processors and
 * the index subgraph) with the hosted auth settings, and the product steps
 * tests repeat: a workspace and a project through the index mutations, an
 * issue as a client creates one, and a second member written into a roster
 * by the bot, as spec 16 "Several members before M8" says.
 */
import type { HostPlugin } from "@powerhousedao/host-core";
import { generateId, type Action } from "document-model";
import { Issue } from "../../../document-models/issue/index.js";
import { issuePolicy } from "../../../document-models/issue/policy.js";
import { Workspace } from "../../../document-models/workspace/index.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../../packages/agent-client/src/version.js";
import type { RosterIds } from "../../../document-models/shared/policy.js";
import {
  RenownDouble,
  testWallet,
  type TestIdentity,
} from "../renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
  type TestSwitchboardOptions,
} from "../switchboard/index.js";

export type Role = "owners" | "admins" | "members" | "guests";

export type GraphQLResult<T = Record<string, unknown>> = {
  data: T | null;
  errors: { message: string; extensions?: Record<string, unknown> }[];
};

export type TrackerWorkspace = {
  workspaceId: string;
  driveId: string;
  slug: string;
  rosters: RosterIds;
  botAddress: string;
};

export type Tracker = {
  renown: RenownDouble;
  switchboard: TestSwitchboard;
  /** A signed-in caller of the index subgraph, created once per name. */
  identity(name: string): Promise<TestIdentity>;
  call<T = Record<string, unknown>>(
    query: string,
    variables?: Record<string, unknown>,
    caller?: TestIdentity,
    headers?: Record<string, string>,
  ): Promise<GraphQLResult<T>>;
  createWorkspace(owner: TestIdentity, slug: string): Promise<TrackerWorkspace>;
  createProject(
    owner: TestIdentity,
    workspace: TrackerWorkspace,
    key: string,
  ): Promise<string>;
  /** An issue as a client creates it: born with the template, then `INIT_ISSUE`. */
  createIssue(
    workspace: TrackerWorkspace,
    projectId: string,
    title: string,
    actions?: Action[],
    initialStatusId?: string,
  ): Promise<string>;
  /** The bot writes the address into a roster and gives it a profile. */
  addMember(
    workspace: TrackerWorkspace,
    member: TestIdentity,
    role?: Role,
  ): Promise<void>;
  stop(): Promise<void>;
};

export type TrackerOptions = {
  /** The first ADMINS entry; the local user of a desktop is in ADMINS (14 §3). */
  admins?: string[];
  plugins?: Record<string, HostPlugin>;
  auth?: TestSwitchboardOptions["auth"];
  port?: number;
  postgres?: TestSwitchboardOptions["postgres"];
  dataDir?: string;
  keepData?: boolean;
  /** Replaces entries of the project's own package, such as the seeded ones. */
  package?: { subgraphs?: string; processors?: string };
  keypairPath?: string;
  /** Another Switchboard's double, so one identity is trusted by both; the caller stops it. */
  renown?: RenownDouble;
  /** The wallet the Switchboard signs in as: `bot` for a hosted one, the device's account for a desktop. */
  signInAs?: string;
};

const CREATE_WORKSPACE = `mutation ($name: String!, $slug: String!) {
  createWorkspace(input: { name: $name, slug: $slug }) { workspaceId driveId slug }
}`;
const CREATE_PROJECT = `mutation ($workspaceId: PHID!, $key: String!) {
  createProject(input: { workspaceId: $workspaceId, key: $key, name: $key }) { projectId }
}`;

function failed(step: string, result: GraphQLResult): never {
  throw new Error(`${step}: ${JSON.stringify(result.errors)}`);
}

export async function startTracker(
  options: TrackerOptions = {},
): Promise<Tracker> {
  const renown = options.renown ?? (await RenownDouble.start());
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs: options.signInAs ?? "bot",
    auth: {
      enabled: true,
      resolveIdentity: true,
      requireAuthenticatedCaller: true,
      requireAuthenticatedCallerExemptPaths: [
        "/health",
        "/ready",
        "/graphql/issueyard-public",
      ],
      documentPermissions: { enabled: true },
      defaultProtection: false,
      admins: options.admins ?? [testWallet("alice").address],
      ...options.auth,
    },
    package: {
      documentModels: `${REPO_ROOT}/document-models/index.ts`,
      processors: `${REPO_ROOT}/processors/index.ts`,
      subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
      ...options.package,
    },
    ...(options.keypairPath ? { keypairPath: options.keypairPath } : {}),
    ...(options.plugins ? { plugins: options.plugins } : {}),
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    ...(options.port && { port: options.port }),
    ...(options.postgres && { postgres: options.postgres }),
    ...(options.keepData ? { keepData: true } : {}),
  });
  const identities = new Map<string, Promise<TestIdentity>>();
  const identity = (name: string) => {
    let known = identities.get(name);
    if (!known) {
      known = renown.identity(name, "user");
      identities.set(name, known);
    }
    return known;
  };

  const call = async <T>(
    query: string,
    variables: Record<string, unknown> = {},
    caller?: TestIdentity,
    headers: Record<string, string> = {},
  ): Promise<GraphQLResult<T>> => {
    const all: Record<string, string> = {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      ...headers,
    };
    if (caller) all.authorization = `Bearer ${await caller.bearerToken()}`;
    const response = await fetch(`${switchboard.url}/graphql/issueyard`, {
      method: "POST",
      headers: all,
      body: JSON.stringify({ query, variables }),
    });
    const text = await response.text();
    try {
      const body = JSON.parse(text) as Partial<GraphQLResult<T>>;
      return { data: body.data ?? null, errors: body.errors ?? [] };
    } catch {
      return {
        data: null,
        errors: [{ message: `HTTP ${response.status}: ${text}` }],
      };
    }
  };

  const run = async (documentId: string, actions: Action[]) => {
    const job = await switchboard.client.write.execute(
      documentId,
      "main",
      actions,
    );
    await job.readable;
  };

  return {
    renown,
    switchboard,
    identity,
    call,
    async createWorkspace(owner, slug) {
      await call(`mutation { createAccount { address } }`, {}, owner);
      const created = await call<{
        createWorkspace: { workspaceId: string; driveId: string };
      }>(CREATE_WORKSPACE, { name: slug, slug }, owner);
      if (!created.data) failed("createWorkspace", created);
      const { workspaceId, driveId } = created.data.createWorkspace;
      const workspace = await switchboard.client.read.get(workspaceId);
      const state = (
        workspace.state as unknown as {
          global: { rosters: RosterIds; switchboard: { address: string } };
        }
      ).global;
      return {
        workspaceId,
        driveId,
        slug,
        rosters: state.rosters,
        botAddress: state.switchboard.address,
      };
    },
    async createProject(owner, workspace, key) {
      const created = await call<{ createProject: { projectId: string } }>(
        CREATE_PROJECT,
        { workspaceId: workspace.workspaceId, key },
        owner,
      );
      if (!created.data) failed("createProject", created);
      return created.data.createProject.projectId;
    },
    async createIssue(
      workspace,
      projectId,
      title,
      actions = [],
      initialStatusId,
    ) {
      const project = await switchboard.client.read.get(projectId);
      const todo = (
        project.state as unknown as {
          global: { statuses: { id: string; category: string }[] };
        }
      ).global.statuses.find((status) => status.category === "UNSTARTED")!;
      const policy = issuePolicy(workspace.rosters, workspace.botAddress);
      const issue = await switchboard.client.read.newDocument(
        "issueyard/issue",
        { initialState: { auth: policy } },
      );
      (issue.state as { auth?: unknown }).auth = policy;
      const added = await switchboard.client.write.drives.addFile(
        workspace.driveId,
        issue,
      );
      await added.readable;
      await run(added.documentId, [
        Issue.actions.initIssue({
          projectId,
          title,
          description: "",
          revisionId: generateId(),
          statusId: initialStatusId ?? todo.id,
          sortKey: `a${Date.now().toString(36)}`,
          priority: "NONE",
          source: "NATIVE",
          at: new Date().toISOString(),
        } as never),
        ...actions,
      ]);
      return added.documentId;
    },
    async addMember(workspace, member, role = "members") {
      const group = await switchboard.client.read.getDocumentModelModule(
        "powerhouse/reactor-group",
      );
      const addMember = (
        group.actions as Record<string, (input: object) => Action>
      ).addMember;
      const address = member.address.toLowerCase();
      await run(workspace.rosters[role], [addMember({ address })]);
      await run(workspace.workspaceId, [
        Workspace.actions.upsertMemberProfile({
          profile: {
            id: generateId(),
            address,
            handle: address.slice(2, 8),
            displayName: null,
            avatarUrl: null,
            githubLogin: null,
            githubUserId: null,
            autoWatch: null,
            joinedAt: new Date().toISOString(),
          },
          at: new Date().toISOString(),
        }),
      ]);
    },
    async stop() {
      await switchboard.stop();
      if (!options.renown) await renown.stop();
    },
  };
}

/** Polls `read` every 100 ms until `done` or `ms` pass; returns the last value. */
export async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms: number,
): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    value = await read();
  }
  return value;
}

export type WsMessage = {
  id?: string;
  type: string;
  payload?: {
    data?: Record<string, unknown> | null;
    errors?: { message: string; extensions?: Record<string, unknown> }[];
  } & Record<string, unknown>;
};

/**
 * One graphql-ws connection (`graphql-transport-ws`) to the Switchboard's
 * `/graphql/subscriptions`, signed in as the caller, as Connect opens it.
 */
export async function openSubscriptions(
  url: string,
  caller: TestIdentity,
  headers: Record<string, string> = {},
) {
  // Node's WebSocket takes extra headers, such as Origin, in its options.
  const Socket = WebSocket as unknown as new (
    url: string,
    options: { protocols: string; headers: Record<string, string> },
  ) => WebSocket;
  const socket = new Socket(
    `${url.replace("http", "ws")}/graphql/subscriptions`,
    { protocols: "graphql-transport-ws", headers },
  );
  const messages: WsMessage[] = [];
  const waiters = new Set<() => void>();
  socket.onmessage = (event) => {
    messages.push(JSON.parse(String(event.data)) as WsMessage);
    for (const wake of waiters) wake();
  };
  const closed = new Promise<number>((resolve) => {
    socket.onclose = (event) => resolve(event.code);
  });
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("WebSocket failed"));
  });
  const token = await caller.bearerToken();
  socket.send(
    JSON.stringify({
      type: "connection_init",
      payload: { authorization: `Bearer ${token}` },
    }),
  );
  /** Waits until a message passes `match`, up to `ms`. */
  const next = (match: (m: WsMessage) => boolean, ms = 10_000) =>
    new Promise<WsMessage>((resolve, reject) => {
      const check = () => {
        const found = messages.find(match);
        if (!found) return;
        messages.splice(messages.indexOf(found), 1);
        waiters.delete(check);
        clearTimeout(timer);
        resolve(found);
      };
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error(`no matching message in ${ms} ms`));
      }, ms);
      waiters.add(check);
      check();
    });
  await next((m) => m.type === "connection_ack");
  return {
    messages,
    next,
    closed,
    subscribe(id: string, query: string, variables: Record<string, unknown>) {
      socket.send(
        JSON.stringify({
          id,
          type: "subscribe",
          payload: { query, variables },
        }),
      );
    },
    complete(id: string) {
      socket.send(JSON.stringify({ id, type: "complete" }));
    },
    close() {
      socket.close();
    },
  };
}
