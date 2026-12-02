// Helpers shared by spikes Q3 and Q20: GraphQL calls with a caller's bearer
// token, the Switchboard settings of 14 §3, and a sync wait that reports a
// refusal instead of throwing.
import type { IReactorClient } from "@powerhousedao/reactor";
import type { Operation } from "document-model";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";

export const POWERHOUSE_VERSION = (
  JSON.parse(
    readFileSync(
      join(REPO_ROOT, "node_modules/@powerhousedao/reactor/package.json"),
      "utf8",
    ),
  ) as { version: string }
).version;

/** The Switchboard auth settings of 14 §3, with the given operator addresses. */
export function enforcedAuth(admins: string[]) {
  return {
    enabled: true,
    resolveIdentity: true,
    documentPermissions: { enabled: true },
    defaultProtection: true,
    requireAuthenticatedCaller: true,
    admins,
  };
}

export type GraphqlResult = {
  status: number;
  data: unknown;
  errors: string[];
};

/** POSTs a GraphQL request as `caller` (a bearer token), or anonymously. */
export async function graphql(
  url: string,
  query: string,
  variables: Record<string, unknown>,
  caller?: TestIdentity,
): Promise<GraphqlResult> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (caller) {
    headers.authorization = `Bearer ${await caller.bearerToken()}`;
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let body: { data?: unknown; errors?: { message: string }[]; error?: string };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    body = { error: text.slice(0, 200) };
  }
  const errors = [
    ...(body.errors ?? []).map((error) => error.message),
    ...(body.error ? [body.error] : []),
  ];
  return { status: response.status, data: body.data ?? null, errors };
}

/** The first GraphQL error message in a sync error, without the stack trace. */
export function firstMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const quoted = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(raw)?.[1];
  if (quoted === undefined) {
    return raw.slice(0, 200);
  }
  let message = quoted;
  // The message can sit in JSON inside JSON; unescape until it is plain.
  while (message.includes("\\")) {
    try {
      message = JSON.parse(`"${message}"`) as string;
    } catch {
      break;
    }
  }
  return message;
}

/** One line per GraphQL outcome, for the report. */
export function outcome(result: GraphqlResult): string {
  if (result.errors.length > 0) {
    return `refused (HTTP ${result.status}): ${result.errors.join("; ")}`;
  }
  return `allowed (HTTP ${result.status})`;
}

export type StoredOperation = {
  index: number;
  type: string;
  input: unknown;
  error: string | null;
  deniedReason: string | null;
  signerAddress: string | null;
  signerAppKey: string | null;
};

/** Every stored operation of a scope, with its signer and any denial. */
export async function storedOperations(
  client: IReactorClient,
  documentId: string,
  scope = "global",
): Promise<StoredOperation[]> {
  const page = await client.read
    .getOperations(documentId, { scopes: [scope] }, undefined, {
      cursor: "",
      limit: 500,
    })
    .catch(() => ({ results: [] as Operation[] }));
  return page.results.map((operation) => {
    const signer = operation.action.context?.signer;
    const denied = (operation as { deniedReason?: string }).deniedReason;
    return {
      index: operation.index,
      type: operation.action.type,
      input: operation.action.input,
      error: operation.error ?? null,
      deniedReason: denied ?? null,
      signerAddress: signer?.user.address.toLowerCase() ?? null,
      signerAppKey: signer?.app.key ?? null,
    };
  });
}

export async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  timeoutMs: number,
): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      return undefined;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export type PeerSyncView = {
  remote: string;
  /** Global operations of each document on the peer; null when it lacks the document. */
  globalOperations: Record<string, number | null>;
  syncStatus: Record<string, string | undefined>;
  deadLetters: {
    documentId: string;
    errorType: string;
    errorMessage: string;
  }[];
  remoteError: string | null;
};

/**
 * Pulls on the peer's remotes until the documents hold the wanted number of
 * global operations
 * or `timeoutMs` passes, then reports what the peer has. A refusal shows as
 * missing documents, dead letters or a remote error, not as an exception.
 */
export async function pullAndReport(
  peer: ClientPeer,
  remote: string,
  want: Record<string, number>,
  timeoutMs = 8000,
): Promise<PeerSyncView> {
  const read = async () => {
    const counts: Record<string, number | null> = {};
    for (const id of Object.keys(want)) {
      const document = await peer.client.read.get(id).catch(() => undefined);
      counts[id] = document
        ? (await storedOperations(peer.client, id)).length
        : null;
    }
    return counts;
  };
  await waitFor(async () => {
    for (const entry of peer.syncManager.list()) {
      peer.syncManager.triggerPull(entry.meta.name);
    }
    const counts = await read();
    return Object.entries(want).every(
      ([id, count]) => (counts[id] ?? -1) >= count,
    )
      ? true
      : undefined;
  }, timeoutMs);
  const deadLetters: PeerSyncView["deadLetters"] = [];
  let remoteError: string | null = null;
  try {
    const page = await peer.syncManager.listDeadLetters(remote, undefined, 100);
    for (const letter of page.results) {
      deadLetters.push({
        documentId: letter.documentId,
        errorType: String(letter.errorType),
        errorMessage: firstMessage(letter.errorMessage),
      });
    }
  } catch (error) {
    remoteError = error instanceof Error ? error.message : String(error);
  }
  const syncStatus: Record<string, string | undefined> = {};
  for (const id of Object.keys(want)) {
    syncStatus[id] = peer.syncManager.getSyncStatus(id);
  }
  return {
    remote,
    globalOperations: await read(),
    syncStatus,
    deadLetters,
    remoteError,
  };
}

/** How many global operations the client holds for a document. */
export async function globalOperationCount(
  client: IReactorClient,
  documentId: string,
): Promise<number> {
  return (await storedOperations(client, documentId)).length;
}

/** Shortens long hex and signature strings so the report stays readable. */
export function shorten(report: unknown): string {
  return JSON.stringify(
    report,
    (_key, value: unknown) =>
      typeof value === "string" && /^(0x[0-9a-f]{100,}|v2:.{40,})$/.test(value)
        ? `${value.slice(0, 20)}…`
        : value,
    2,
  );
}

/**
 * A member's Connect creates a document in a drive and pushes it. Reports
 * whether the Switchboard stored it and what the peer's dead letters say.
 */
export async function createViaSync(
  peer: ClientPeer,
  remote: string,
  driveId: string,
  switchboardClient: IReactorClient,
  documentType: string,
  name: string,
) {
  const write = await peer.client.write.drives.addFile(
    driveId,
    await peer.client.read.newDocument(documentType, { name }),
  );
  await write.readable;
  const stored = await waitFor(
    async () =>
      (await switchboardClient.read
        .get(write.documentId)
        .catch(() => undefined))
        ? true
        : undefined,
    8000,
  );
  const view = await pullAndReport(peer, remote, {}, 1000);
  return {
    documentId: write.documentId,
    storedOnSwitchboard: stored ?? false,
    peerDeadLetters: view.deadLetters.filter(
      (letter) => letter.documentId === write.documentId,
    ),
    peerSyncStatus: peer.syncManager.getSyncStatus(write.documentId) ?? null,
  };
}

/** Writes the report next to the spike, formatted as the repository's oxfmt formats it. */
export function writeReport(relativePath: string, report: unknown): string {
  const text = shorten(report);
  const file = join(REPO_ROOT, relativePath);
  writeFileSync(file, `${text}\n`);
  spawnSync(join(REPO_ROOT, "node_modules/.bin/oxfmt"), [file], {
    cwd: REPO_ROOT,
  });
  return text;
}
