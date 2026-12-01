// Helpers shared by spikes Q26 and Q27.
import type { IReactorClient } from "@powerhousedao/reactor";
import type { initializeAuth, Operation } from "document-model";
import type {
  RenownDouble,
  TestIdentity,
} from "../../tests/harness/renown/index.js";
import type { TestSwitchboard } from "../../tests/harness/switchboard/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import { Spike } from "../q18/model/index.js";
import { waitFor } from "../q03/lib.js";

export const SCOPES = ["global", "auth", "document"] as const;

export const ADD_REMOTE = `mutation($name: String!, $driveId: String!, $url: String!) {
  q26AddRemote(name: $name, driveId: $driveId, graphqlUrl: $url) { name collection channelType channelClass url }
}`;
export const LIST_REMOTES = `{ q26Remotes { name collection channelType channelClass url } }`;

type Grant = Parameters<typeof initializeAuth>[0]["grants"][number];

export function grant(
  id: string,
  address: string,
  can: "read" | "execute",
): Grant {
  return {
    id,
    description: id,
    effect: "allow",
    principal: { address },
    capability: { can },
  };
}

/** Grants read and execute to each address. */
export function policyFor(addresses: Record<string, string>): Grant[] {
  return Object.entries(addresses).flatMap(([name, address]) => [
    grant(`${name}-r`, address, "read"),
    grant(`${name}-x`, address, "execute"),
  ]);
}

export async function run(
  client: IReactorClient,
  documentId: string,
  actions: object[],
) {
  const handle = await client.write.execute(
    documentId,
    "main",
    actions as never,
  );
  const { job } = await handle.readable;
  return job.status;
}

/** Creates a spike document in the drive, as the client's own signer. */
export async function createSpikeDocument(
  client: IReactorClient,
  driveId: string,
  name: string,
): Promise<string> {
  const write = await client.write.drives.addFile(
    driveId,
    await client.read.newDocument(Spike.documentModel.global.id, { name }),
  );
  await write.readable;
  return write.documentId;
}

export type SignedOperation = {
  scope: string;
  index: number;
  skip: number;
  type: string;
  actionId: string;
  address: string | null;
  appKey: string | null;
  appName: string | null;
  signatures: unknown;
  error: string | null;
  deniedReason: string | null;
};

export async function signedOperations(
  client: IReactorClient,
  documentId: string,
  scopes: readonly string[] = SCOPES,
): Promise<SignedOperation[]> {
  const result: SignedOperation[] = [];
  for (const scope of scopes) {
    const page = await client.read
      .getOperations(documentId, { scopes: [scope] }, undefined, {
        cursor: "",
        limit: 1000,
      })
      .catch(() => ({ results: [] as Operation[] }));
    for (const operation of page.results) {
      const signer = operation.action.context?.signer;
      result.push({
        scope,
        index: operation.index,
        skip: operation.skip,
        type: operation.action.type,
        actionId: operation.action.id,
        address: signer?.user?.address?.toLowerCase() ?? null,
        appKey: signer?.app?.key ?? null,
        appName: signer?.app?.name ?? null,
        signatures: signer?.signatures ?? null,
        error: operation.error ?? null,
        deniedReason:
          (operation as Operation & { deniedReason?: string }).deniedReason ??
          null,
      });
    }
  }
  return result;
}

/** Operation count per scope, or null when the side lacks the document. */
export async function countsOf(client: IReactorClient, documentId: string) {
  const document = await client.read.get(documentId).catch(() => undefined);
  if (!document) return null;
  const operations = await signedOperations(client, documentId);
  return Object.fromEntries(
    SCOPES.map((scope) => [
      scope,
      operations.filter((operation) => operation.scope === scope).length,
    ]),
  );
}

export async function counterOf(
  client: IReactorClient,
  documentId: string,
): Promise<number | null> {
  const document = await client.read.get(documentId).catch(() => undefined);
  const state = document?.state as { global?: { counter?: number } };
  return state?.global?.counter ?? null;
}

/** Waits until the probe returns a value, else answers null after the timeout. */
export async function until<T>(
  probe: () => Promise<T | undefined | null | false>,
  timeoutMs = 20_000,
): Promise<T | null> {
  const value = await waitFor(async () => {
    const result = await probe();
    return result === null || result === false ? undefined : result;
  }, timeoutMs);
  return (value as T | undefined) ?? null;
}

/** A Connect-built peer attached to any Switchboard-shaped GraphQL endpoint. */
export async function connectTo(options: {
  name: string;
  identity: TestIdentity;
  renown: RenownDouble;
  graphqlUrl: string;
}): Promise<ClientPeer> {
  return startClientPeer({
    name: options.name,
    identity: options.identity,
    renown: options.renown,
    switchboard: { graphqlUrl: options.graphqlUrl } as TestSwitchboard,
    documentModels: [Spike],
  });
}

/** Pulls on the peer until the probe passes. */
export async function pullUntil<T>(
  peer: ClientPeer,
  probe: () => Promise<T | undefined | null | false>,
  timeoutMs = 20_000,
): Promise<T | null> {
  return until(async () => {
    for (const remote of peer.syncManager.list()) {
      peer.syncManager.triggerPull(remote.meta.name);
    }
    return probe();
  }, timeoutMs);
}

/**
 * Takes requests to one origin offline by failing `fetch`, as a lost
 * connection does. The gql channel calls the global `fetch` when its remote
 * has no `fetchFn`, which is the case for a remote added through a subgraph.
 */
export class OriginGate {
  #original = globalThis.fetch;
  #blocked = new Set<string>();
  blockedRequests = 0;

  constructor() {
    const original = this.#original;
    globalThis.fetch = (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if ([...this.#blocked].some((origin) => url.startsWith(origin))) {
        this.blockedRequests += 1;
        return Promise.reject(new TypeError("fetch failed: origin is offline"));
      }
      return original(input, init);
    };
  }

  block(origin: string) {
    this.#blocked.add(origin);
  }

  unblock(origin: string) {
    this.#blocked.delete(origin);
  }

  restore() {
    globalThis.fetch = this.#original;
  }
}

export function sameSignature(a?: SignedOperation, b?: SignedOperation) {
  if (!a || !b) return false;
  return (
    a.address === b.address &&
    a.appKey === b.appKey &&
    JSON.stringify(a.signatures) === JSON.stringify(b.signatures)
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
