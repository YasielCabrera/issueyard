// Shared by spikes S1 and Q36: a hosted owner that runs the project's package,
// a desktop Switchboard whose reactor `replica-reactor.js` builds, and the
// steps both spikes repeat.
import type { HostPlugin } from "@powerhousedao/host-core";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../../tests/harness/tracker/index.js";
import {
  freshDataDir,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import { ADD_REMOTE, LIST_REMOTES, signedOperations } from "../q26/lib.js";
import { gql } from "../q02/enforced.js";

export { until };

export const REPLICA_PLUGIN = "./hosts/desktop/plugins/replica-reactor.js";
export const REVOCATION_PLUGIN =
  "./hosts/switchboard/plugins/agent-revocation.js";

async function plugin<T>(file: string): Promise<T> {
  const module = (await import(pathToFileURL(join(REPO_ROOT, file)).href)) as {
    default: T;
  };
  return module.default;
}

export async function replicaPlugin(): Promise<HostPlugin> {
  return (await plugin<() => HostPlugin>(REPLICA_PLUGIN.slice(2)))();
}

export async function revocationPlugin(): Promise<HostPlugin> {
  return plugin<HostPlugin>(REVOCATION_PLUGIN.slice(2));
}

const PACKAGE = {
  documentModels: `${REPO_ROOT}/document-models/index.ts`,
  processors: `${REPO_ROOT}/processors/index.ts`,
  subgraphs: `${REPO_ROOT}/spikes/s1-replica-plugin/subgraphs.ts`,
};

/** The hosted owner: the project's package, hosted settings, signed in as its bot. */
export async function startOwner(
  plugins: Record<string, HostPlugin> = {},
): Promise<Tracker> {
  return startTracker({
    package: { subgraphs: PACKAGE.subgraphs },
    ...(Object.keys(plugins).length > 0 ? { plugins } : {}),
  });
}

export type Replica = TestSwitchboard & { alice: TestIdentity };

/**
 * A desktop Switchboard under the desktop settings of 14 §3, whose reactor the
 * plugin builds. Its key is delegated to Alice's address, as a device's is.
 */
export async function startReplica(
  owner: Tracker,
  options: { dataDir?: string } = {},
): Promise<Replica> {
  const alice = await owner.identity("alice");
  const dataDir = options.dataDir ?? freshDataDir("s1-replica");
  const switchboard = await startTestSwitchboard({
    renown: owner.renown,
    signInAs: "alice",
    dataDir,
    keepData: true,
    package: PACKAGE,
    auth: {
      enabled: true,
      resolveIdentity: true,
      requireAuthenticatedCaller: true,
      requireAuthenticatedCallerExemptPaths: [
        "/health",
        "/ready",
        "/graphql/ticket-landia-public",
      ],
      documentPermissions: { enabled: true },
      defaultProtection: false,
      admins: [alice.address],
    },
    plugins: { [REPLICA_PLUGIN]: await replicaPlugin() },
  });
  return Object.assign(switchboard, { alice });
}

export async function addRemote(
  replica: Replica,
  owner: Tracker,
  driveId: string,
): Promise<void> {
  const { body } = await gql(replica, replica.alice, ADD_REMOTE, {
    name: `owner-${driveId}`,
    driveId,
    url: owner.switchboard.graphqlUrl,
  });
  const errors = (body as { errors?: { message: string }[] }).errors;
  if (errors?.length) throw new Error(`add remote: ${errors[0]?.message}`);
}

export async function remotesOf(replica: Replica) {
  const { body } = await gql(replica, replica.alice, LIST_REMOTES);
  return (
    (
      body as {
        data?: { q26Remotes: { name: string; channelClass: string }[] };
      }
    ).data?.q26Remotes ?? []
  );
}

export const SCOPES = ["global", "auth", "document"] as const;

/** Operations per scope for each document id; null when the side lacks the document. */
export async function countsFor(
  switchboard: TestSwitchboard,
  ids: Record<string, string>,
) {
  const result: Record<string, Record<string, number> | null> = {};
  for (const [name, id] of Object.entries(ids)) {
    const document = await switchboard.client.read.get(id).catch(() => null);
    if (!document) {
      result[name] = null;
      continue;
    }
    const operations = await signedOperations(switchboard.client, id);
    result[name] = Object.fromEntries(
      SCOPES.map((scope) => [
        scope,
        operations.filter((operation) => operation.scope === scope).length,
      ]),
    );
  }
  return result;
}

/** Operations on the documents whose signer's app key is `appKey`. */
export async function signedBy(
  switchboard: TestSwitchboard,
  appKey: string,
  ids: Record<string, string>,
) {
  let count = 0;
  for (const id of Object.values(ids)) {
    const operations = await signedOperations(switchboard.client, id).catch(
      () => [],
    );
    count += operations.filter(
      (operation) => operation.appKey === appKey,
    ).length;
  }
  return count;
}

export const LIST = `query ($workspaceId: PHID!) {
  listTickets(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title }
  }
}`;

type Rows = {
  listTickets: { rows: { id: string; key: string | null; title: string }[] };
};

/** The ticket rows the index subgraph of `switchboard` answers to `caller`. */
export async function listRows(
  switchboard: TestSwitchboard,
  caller: TestIdentity,
  workspaceId: string,
) {
  const response = await fetch(`${switchboard.url}/graphql/ticket-landia`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await caller.bearerToken()}`,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify({ query: LIST, variables: { workspaceId } }),
  });
  const body = (await response.json()) as { data?: Rows };
  return body.data?.listTickets.rows ?? [];
}

export type Seeded = {
  workspace: TrackerWorkspace;
  projectId: string;
  tickets: string[];
  ids: Record<string, string>;
};

/** A workspace, a project and `count` tickets on the owner, numbered by its allocator. */
export async function seed(
  owner: Tracker,
  alice: TestIdentity,
  count: number,
): Promise<Seeded> {
  const workspace = await owner.createWorkspace(alice, "s1");
  const projectId = await owner.createProject(alice, workspace, "SO");
  const tickets: string[] = [];
  for (let n = 1; n <= count; n += 1) {
    tickets.push(await owner.createTicket(workspace, projectId, `ticket ${n}`));
  }
  const ids: Record<string, string> = {
    drive: workspace.driveId,
    workspace: workspace.workspaceId,
    project: projectId,
    ...Object.fromEntries(
      Object.entries(workspace.rosters).map(([role, id]) => [
        `roster-${role}`,
        id,
      ]),
    ),
    ...Object.fromEntries(tickets.map((id, n) => [`ticket-${n + 1}`, id])),
  };
  return { workspace, projectId, tickets, ids };
}
