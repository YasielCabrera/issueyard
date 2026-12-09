// The reactor subgraph's write mutations under the hosted and desktop auth
// settings of spec 14 §3, with and without the reactor-writes plugin of
// hosts/switchboard/plugins/. Without it, a member with table WRITE has the
// Switchboard sign her write (spikes/q38); with it, only ADMINS write there,
// and the member's writes still reach the Switchboard by sync.
import { setDriveName } from "@powerhousedao/shared/document-drive";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import reactorWrites, {
  REFUSAL,
} from "../../hosts/switchboard/plugins/reactor-writes.js";
import { RenownDouble } from "../harness/renown/index.ts";
import { startTestSwitchboard } from "../harness/switchboard/index.ts";
import { startClientPeer } from "../harness/two-reactors/index.ts";

/** @typedef {import("../harness/renown/index.ts").TestIdentity} TestIdentity */
/** @typedef {import("../harness/switchboard/index.ts").TestSwitchboard} TestSwitchboard */

const PLUGIN = {
  "./hosts/switchboard/plugins/reactor-writes.js": reactorWrites,
};

/** @param {string} admin */
const hostedAuth = (admin) => ({
  enabled: true,
  resolveIdentity: true,
  requireAuthenticatedCaller: true,
  documentPermissions: { enabled: true },
  defaultProtection: false,
  admins: [admin],
});

const EXECUTE = `mutation ($id: String!, $actions: [ActionInput!]!) {
  execute(documentIdOrSlug: $id, actions: $actions) { id }
}`;
const DELETE = `mutation ($id: String) { deleteDocument(idOrSlug: $id) }`;
const CREATE = `mutation ($parent: String) {
  createEmptyDocument(documentType: "powerhouse/document-drive", parentIdOrSlug: $parent) { id }
}`;

/** @param {string} name */
const renameAction = (name) => ({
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
async function graphql(url, query, variables, caller) {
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
async function graphqlOverWebSocket(sb, query, variables, caller) {
  const token = await caller.bearerToken();
  const socket = new WebSocket(
    `${sb.url.replace("http", "ws")}/graphql/subscriptions`,
    "graphql-transport-ws",
  );
  return new Promise((resolve, reject) => {
    /** @type {string[]} */
    const errors = [];
    const timer = setTimeout(() => reject(new Error("no answer")), 10_000);
    socket.onopen = () =>
      socket.send(
        JSON.stringify({
          type: "connection_init",
          payload: { authorization: `Bearer ${token}` },
        }),
      );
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
        for (const error of message.payload) errors.push(error.message);
      }
      if (message.type === "complete" || message.type === "error") {
        clearTimeout(timer);
        socket.close();
        resolve(errors);
      }
    };
    socket.onerror = () => reject(new Error("WebSocket failed"));
  });
}

/**
 * @param {() => Promise<boolean>} condition
 * @param {string} what
 */
async function eventually(condition, what, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** @param {TestSwitchboard} sb */
function permissionService(sb) {
  const api = /** @type {{ api?: { documentPermissionService?: {
    grantPermission(id: string, address: string, level: string, by: string): Promise<unknown>,
    setDocumentProtection(id: string, on: boolean): Promise<unknown>,
  } } }} */ (/** @type {unknown} */ (sb.handle)).api;
  const service = api?.documentPermissionService;
  if (!service) throw new Error("No documentPermissionService on the API");
  return service;
}

/**
 * A protected drive the Switchboard creates, with the member admitted with
 * WRITE in the tables, as createWorkspace leaves a workspace drive.
 * @param {TestSwitchboard} sb
 * @param {string} member
 */
async function workspaceDrive(sb, member) {
  const drive = await sb.client.write.drives.create({
    global: { name: "workspace" },
    slug: "workspace",
  });
  await drive.readable;
  const tables = permissionService(sb);
  await tables.setDocumentProtection(drive.documentId, true);
  await tables.grantPermission(drive.documentId, member, "WRITE", "test");
  return drive.documentId;
}

/** @param {TestSwitchboard} sb @param {string} id */
async function driveName(sb, id) {
  const drive = /** @type {{ state: { global: { name: string } } }} */ (
    await sb.client.read.get(id)
  );
  return drive.state.global.name;
}

describe("reactor subgraph writes", () => {
  /** @type {RenownDouble} */
  let renown;
  /** @type {TestIdentity} */
  let operator;
  /** @type {TestIdentity} */
  let mia;

  beforeAll(async () => {
    renown = await RenownDouble.start();
    operator = await renown.identity("reactor-writes-operator");
    mia = await renown.identity("reactor-writes-mia");
  });
  afterAll(() => renown?.stop());

  it("without the plugin, a member's execute is stored, signed by the Switchboard", async () => {
    const sb = await startTestSwitchboard({
      renown,
      signInAs: "reactor-writes-bot",
      auth: hostedAuth(operator.address),
    });
    try {
      const id = await workspaceDrive(sb, mia.address);
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id, actions: [renameAction("renamed by mia")] },
        mia,
      );
      expect(result.errors).toEqual([]);
      expect(await driveName(sb, id)).toBe("renamed by mia");
    } finally {
      await sb.stop();
    }
  }, 120_000);

  // AC 14-24
  it("refuses a member's write while the Switchboard starts, before onReactorReady", async () => {
    /** @type {{ id?: string, errors?: string[] }} */
    const boot = {};
    const early = {
      name: "reactor-writes-early-caller",
      appliesTo: "switchboard",
      hooks: {
        /** @param {{ api: { write: { drives: { create(input: unknown): Promise<{ documentId: string, readable: Promise<unknown> }> } }, documentPermissionService: { setDocumentProtection(id: string, on: boolean): Promise<unknown>, grantPermission(id: string, address: string, level: string, by: string): Promise<unknown> } }, serverPort: number }} ctx */
        onHttpMounting: async (ctx) => {
          const drive = await ctx.api.write.drives.create({
            global: { name: "workspace" },
            slug: "workspace",
          });
          await drive.readable;
          const tables = ctx.api.documentPermissionService;
          await tables.setDocumentProtection(drive.documentId, true);
          await tables.grantPermission(
            drive.documentId,
            mia.address,
            "WRITE",
            "test",
          );
          boot.id = drive.documentId;
          const result = await graphql(
            `http://127.0.0.1:${ctx.serverPort}/graphql/r`,
            EXECUTE,
            {
              id: drive.documentId,
              actions: [renameAction("renamed at start")],
            },
            mia,
          );
          boot.errors = result.errors;
        },
      },
    };
    const sb = await startTestSwitchboard({
      renown,
      signInAs: "reactor-writes-bot",
      auth: hostedAuth(operator.address),
      plugins: { "./early-caller.js": early, ...PLUGIN },
    });
    try {
      expect(boot.errors).toEqual([
        `Forbidden: insufficient permissions ${REFUSAL}`,
      ]);
      expect(await driveName(sb, /** @type {string} */ (boot.id))).toBe(
        "workspace",
      );
    } finally {
      await sb.stop();
    }
  }, 120_000);

  it("with the plugin and auth off, as vetra and dev run, any caller still writes", async () => {
    const sb = await startTestSwitchboard({
      renown,
      signInAs: "reactor-writes-bot",
      plugins: PLUGIN,
    });
    try {
      const drive = await sb.client.write.drives.create({
        global: { name: "vetra" },
        slug: "vetra",
      });
      await drive.readable;
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id: drive.documentId, actions: [renameAction("renamed by mia")] },
        mia,
      );
      expect(result.errors).toEqual([]);
      expect(await driveName(sb, drive.documentId)).toBe("renamed by mia");
    } finally {
      await sb.stop();
    }
  }, 120_000);

  describe("with the plugin", () => {
    /** @type {TestSwitchboard} */
    let sb;
    /** @type {string} */
    let id;

    beforeAll(async () => {
      sb = await startTestSwitchboard({
        renown,
        signInAs: "reactor-writes-bot",
        auth: hostedAuth(operator.address),
        plugins: PLUGIN,
      });
      id = await workspaceDrive(sb, mia.address);
    }, 120_000);
    afterAll(() => sb?.stop());

    // AC 14-24
    it("refuses a member's write mutations on /graphql/r, the supergraph and the WebSocket", async () => {
      const refusal = `Forbidden: insufficient permissions ${REFUSAL}`;
      const variables = { id, actions: [renameAction("renamed by mia")] };
      for (const path of ["/graphql/r", "/graphql"]) {
        const url = sb.url + path;
        const result = await graphql(url, EXECUTE, variables, mia);
        expect(result.errors, path).toEqual([refusal]);
      }
      expect(await graphqlOverWebSocket(sb, EXECUTE, variables, mia)).toEqual([
        refusal,
      ]);
      const deleted = await graphql(`${sb.url}/graphql/r`, DELETE, { id }, mia);
      expect(deleted.errors).toEqual([refusal]);
      const created = await graphql(
        `${sb.url}/graphql/r`,
        CREATE,
        { parent: id },
        mia,
      );
      expect(created.errors).toEqual([refusal]);
      expect(await driveName(sb, id)).toBe("workspace");
    });

    // AC 14-24
    it("lets an admin write through /graphql/r", async () => {
      const result = await graphql(
        `${sb.url}/graphql/r`,
        EXECUTE,
        { id, actions: [renameAction("renamed by the operator")] },
        operator,
      );
      expect(result.errors).toEqual([]);
      expect(await driveName(sb, id)).toBe("renamed by the operator");
    });

    // AC 14-24
    it("still stores a member's write that arrives by sync", async () => {
      const peer = await startClientPeer({
        name: "mia",
        identity: mia,
        renown,
        switchboard: sb,
        documentModels: [],
      });
      try {
        const remote = await peer.attachDrive(id);
        await eventually(async () => {
          peer.syncManager.triggerPull(remote);
          return (await peer.client.read.get(id).catch(() => null)) !== null;
        }, "the drive reaches mia's peer");
        const write = await peer.client.write.execute(id, "main", [
          setDriveName({ name: "renamed by mia through sync" }),
        ]);
        await write.readable;
        await eventually(
          async () =>
            (await driveName(sb, id)) === "renamed by mia through sync",
          "mia's synced write reaches the Switchboard",
        );

        // The push carries a new child edge, which the Switchboard checks
        // with assertCanWriteCanonical, one of the gated checks.
        const child = await peer.client.read.newDocument(
          "powerhouse/document-drive",
          { name: "created by mia through sync" },
        );
        await (
          await peer.client.write.create(child, id)
        ).readable;
        await eventually(async () => {
          const children = await sb.client.read
            .getOutgoingRelationships(id, "child")
            .catch(() => null);
          return (
            children?.results.some(
              (document) => document.header.id === child.header.id,
            ) ?? false
          );
        }, "mia's synced child document reaches the Switchboard under the drive");
      } finally {
        await peer.stop();
      }
    }, 60_000);
  });
});
