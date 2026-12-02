// Shared by tests/access/reactor-writes-*.test.js: the reactor subgraph's
// write mutations under the hosted and desktop auth settings of spec 14 §3,
// with and without the reactor-writes plugin of hosts/switchboard/plugins/.
// Without it, a member with table WRITE has the Switchboard sign her write
// (spikes/q38); with it, only ADMINS write there, and the member's writes
// still reach the Switchboard by sync. Each file starts its own Switchboard.
import { afterAll, beforeAll } from "vitest";
import reactorWrites from "../../hosts/switchboard/plugins/reactor-writes.js";
import { RenownDouble } from "../harness/renown/index.ts";

/** @typedef {import("../harness/renown/index.ts").TestIdentity} TestIdentity */
/** @typedef {import("../harness/switchboard/index.ts").TestSwitchboard} TestSwitchboard */

export const PLUGIN = {
  "./hosts/switchboard/plugins/reactor-writes.js": reactorWrites,
};

/** @param {string} admin */
export const hostedAuth = (admin) => ({
  enabled: true,
  resolveIdentity: true,
  requireAuthenticatedCaller: true,
  documentPermissions: { enabled: true },
  defaultProtection: false,
  admins: [admin],
});

export const EXECUTE = `mutation ($id: String!, $actions: [ActionInput!]!) {
  execute(documentIdOrSlug: $id, actions: $actions) { id }
}`;
export const DELETE = `mutation ($id: String) { deleteDocument(idOrSlug: $id) }`;
export const CREATE = `mutation ($parent: String) {
  createEmptyDocument(documentType: "powerhouse/document-drive", parentIdOrSlug: $parent) { id }
}`;

/** @param {string} name */
export const renameAction = (name) => ({
  id: crypto.randomUUID(),
  type: "SET_DRIVE_NAME",
  timestampUtcMs: new Date().toISOString(),
  input: { name },
  scope: "global",
});

/**
 * @param {string} url
 * @param {string} query
 * @param {Record<string, unknown>} variables
 * @param {TestIdentity} caller
 * @returns {Promise<{ data: unknown, errors: string[] }>}
 */
export async function graphql(url, query, variables, caller) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body =
    /** @type {{ data?: unknown, errors?: { message: string }[] }} */ (
      await response.json()
    );
  return {
    data: body.data ?? null,
    errors: (body.errors ?? []).map((error) => error.message),
  };
}

/**
 * One operation over the Switchboard's WebSocket, as graphql-ws runs it.
 * @param {TestSwitchboard} sb
 * @param {string} query
 * @param {Record<string, unknown>} variables
 * @param {TestIdentity} caller
 * @returns {Promise<string[]>} the error messages
 */
export async function graphqlOverWebSocket(sb, query, variables, caller) {
  const token = await caller.bearerToken();
  const socket = new WebSocket(
    `${sb.url.replace("http", "ws")}/graphql/subscriptions`,
    "graphql-transport-ws",
  );
  return new Promise((resolve, reject) => {
    /** @type {string[]} */
    const errors = [];
    const timer = setTimeout(() => {
      reject(new Error("no answer"));
    }, 10_000);
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "connection_init",
          payload: { authorization: `Bearer ${token}` },
        }),
      );
    };
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "connection_ack") {
        socket.send(
          JSON.stringify({
            id: "1",
            type: "subscribe",
            payload: { query, variables },
          }),
        );
      } else if (message.type === "next") {
        for (const error of message.payload.errors ?? []) {
          errors.push(error.message);
        }
      } else if (message.type === "error") {
        for (const error of message.payload) {
          errors.push(error.message);
        }
      }
      if (message.type === "complete" || message.type === "error") {
        clearTimeout(timer);
        socket.close();
        resolve(errors);
      }
    };
    socket.onerror = () => {
      reject(new Error("WebSocket failed"));
    };
  });
}

/**
 * @param {() => Promise<boolean>} condition
 * @param {string} what
 */
export async function eventually(condition, what, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out: ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** @param {TestSwitchboard} sb */
export function permissionService(sb) {
  const api = /** @type {{ api?: { documentPermissionService?: {
    grantPermission(id: string, address: string, level: string, by: string): Promise<unknown>,
    setDocumentProtection(id: string, on: boolean): Promise<unknown>,
  } } }} */ (/** @type {unknown} */ (sb.handle)).api;
  const service = api?.documentPermissionService;
  if (!service) {
    throw new Error("No documentPermissionService on the API");
  }
  return service;
}

let drives = 0;

/**
 * A protected drive the Switchboard creates, a new one on each call so each
 * test owns its drive, with the member admitted with
 * WRITE in the tables, as createWorkspace leaves a workspace drive.
 * @param {TestSwitchboard} sb
 * @param {string} member
 */
export async function workspaceDrive(sb, member) {
  drives += 1;
  const drive = await sb.client.write.drives.create({
    global: { name: "workspace" },
    slug: `workspace-${drives}`,
  });
  await drive.readable;
  const tables = permissionService(sb);
  await tables.setDocumentProtection(drive.documentId, true);
  await tables.grantPermission(drive.documentId, member, "WRITE", "test");
  return drive.documentId;
}

/** @param {TestSwitchboard} sb @param {string} id */
export async function driveName(sb, id) {
  const drive = /** @type {{ state: { global: { name: string } } }} */ (
    await sb.client.read.get(id)
  );
  return drive.state.global.name;
}

/**
 * Starts the Renown double with the operator and the member mia before the
 * file's tests, and stops it after.
 * @returns {() => { renown: RenownDouble, operator: TestIdentity, mia: TestIdentity }}
 */
export function useIdentities() {
  /** @type {{ renown: RenownDouble, operator: TestIdentity, mia: TestIdentity } | undefined} */
  let ids;
  beforeAll(async () => {
    const renown = await RenownDouble.start();
    ids = {
      renown,
      operator: await renown.identity("reactor-writes-operator"),
      mia: await renown.identity("reactor-writes-mia"),
    };
  });

  afterAll(() => ids?.renown.stop());
  return () => {
    if (!ids) {
      throw new Error("the Renown double did not start");
    }
    return ids;
  };
}
