// Spike Q29: can a subgraph mutation create a `powerhouse/reactor-drive` at
// runtime, can Connect attach it and create a document in it without a
// restart, and does a runtime drive appear in the Switchboard's `drives`
// output after a restart?
// Run: pnpm spike:q29   (see README.md)
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import type { TestIdentity } from "../../tests/harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import {
  enforcedAuth,
  gql,
  groupModule,
  powerhouseVersion,
  settle,
  shorten,
  SPIKE_MODEL,
} from "../q02/enforced.js";
import { Spike, spikeDocumentType } from "../q18/model/index.js";
import { startSpikeConnect } from "./connect/start.js";
import { runnerOutputsAcrossRestart } from "./runner-outputs.js";

const SUBGRAPH = join(REPO_ROOT, "spikes/q29/subgraph.ts");
const CONNECT_PORT = 37_291;
const RUNNER_PORT = 37_292;

const report: Record<string, unknown> = {
  question: "Q29",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};

const CREATE = `mutation($name: String!, $slug: String!) {
  q29CreateDrive(name: $name, slug: $slug) { id documentType slug name preferredEditor }
}`;
const CREATE_REACTOR = `mutation($name: String!, $slug: String!) {
  q29CreateReactorDrive(name: $name, slug: $slug) { id documentType slug name preferredEditor }
}`;
const ADD_FILE = `mutation($driveId: String!, $type: String!, $name: String!) {
  q29AddFile(driveId: $driveId, documentType: $type, name: $name) { documentId nodeIds }
}`;

type Created = { id: string; documentType: string; slug: string | null };

function dataOf<T>(result: { body: unknown }, field: string): T | undefined {
  const body = result.body as { data?: Record<string, T> | null };
  return body.data?.[field] ?? undefined;
}

function errorsOf(result: { status: number; body: unknown }) {
  const body = result.body as { errors?: { message: string }[] };
  return body.errors?.map((error) => error.message) ?? null;
}

async function call(
  switchboard: TestSwitchboard,
  who: TestIdentity | null,
  query: string,
  variables: Record<string, unknown>,
) {
  const result = await gql(switchboard, who, query, variables);
  return { status: result.status, body: result.body, errors: errorsOf(result) };
}

async function driveFacts(
  switchboard: TestSwitchboard,
  id: string,
  who: TestIdentity | null,
) {
  const document = await switchboard.client.read.get(id).catch(() => null);
  const nodes = await switchboard.client.read.drives
    .listNodes(id)
    .then((page) => page.results.map((node) => node.id))
    .catch((error: Error) => `listNodes failed: ${error.message}`);
  const headers: Record<string, string> = {};
  if (who) {
    headers.authorization = `Bearer ${await who.bearerToken()}`;
  }
  const served = await fetch(switchboard.driveUrl(id), { headers })
    .then(async (response) => ({
      status: response.status,
      body: (await response.text()).slice(0, 300),
    }))
    .catch((error: Error) => ({ status: 0, body: error.message }));
  return {
    present: Boolean(document),
    documentType: document?.header.documentType ?? null,
    slug: document?.header.slug ?? null,
    nodes,
    driveInfo: served,
  };
}

/**
 * Part 1, under the Switchboard settings of 14 §3: the two creation paths as
 * the operator (in ADMINS) and as a member outside ADMINS; a document created
 * in each drive from a mutation and from a Connect-style peer; a restart.
 */
async function enforcedPart(renown: RenownDouble) {
  const operator = await renown.identity("q29-operator", "user");
  const alice = await renown.identity("alice", "user");
  const dataDir = freshDataDir("q29-enforced");
  const start = () =>
    startTestSwitchboard({
      renown,
      signInAs: "q29-bot",
      package: { documentModels: SPIKE_MODEL, subgraphs: SUBGRAPH },
      auth: enforcedAuth(operator),
      dataDir,
      keepData: true,
    });
  const part: Record<string, unknown> = {
    switchboardAuth: enforcedAuth(operator),
    callers: {
      operator: `${operator.address} (in ADMINS)`,
      alice: `${alice.address} (signed in, not in ADMINS, no grant)`,
    },
  };
  let switchboard = await start();
  const peers: ClientPeer[] = [];
  try {
    const created: Record<string, unknown> = {};
    const asOperatorDefault = await call(switchboard, operator, CREATE, {
      name: "Q29 default",
      slug: "q29-default",
    });
    const asOperatorReactor = await call(
      switchboard,
      operator,
      CREATE_REACTOR,
      { name: "Q29 reactor", slug: "q29-reactor" },
    );
    created.operator = {
      "write.drives.create": asOperatorDefault,
      "newDocument + write.create": asOperatorReactor,
    };
    created.alice = {
      "write.drives.create": await call(switchboard, alice, CREATE, {
        name: "Alice default",
        slug: "alice-default",
      }),
      "newDocument + write.create": await call(
        switchboard,
        alice,
        CREATE_REACTOR,
        { name: "Alice reactor", slug: "alice-reactor" },
      ),
    };
    created.anonymous = {
      "write.drives.create": await call(switchboard, null, CREATE, {
        name: "Anon",
        slug: "anon-default",
      }),
    };
    part.created = created;

    const defaultDrive = dataOf<Created>(asOperatorDefault, "q29CreateDrive");
    const reactorDrive = dataOf<Created>(
      asOperatorReactor,
      "q29CreateReactorDrive",
    );
    const drives = { default: defaultDrive, reactor: reactorDrive };
    const fromMutation: Record<string, unknown> = {};
    const fromPeer: Record<string, unknown> = {};
    // Connect registers the reactor-drive and reactor-group models through
    // @powerhousedao/powerhouse-vetra-packages; the peer registers both.
    const peer = await startClientPeer({
      name: "operator",
      identity: operator,
      renown,
      switchboard,
      documentModels: [
        Spike,
        await groupModule(switchboard),
        await switchboard.client.read.getDocumentModelModule(
          "powerhouse/reactor-drive",
        ),
      ],
    });
    peers.push(peer);
    for (const [label, drive] of Object.entries(drives)) {
      if (!drive) {
        continue;
      }
      fromMutation[label] = await call(switchboard, operator, ADD_FILE, {
        driveId: drive.id,
        type: spikeDocumentType,
        name: `${label} from a mutation`,
      });
      try {
        await peer.attachDrive(drive.id);
        await settle(switchboard, peers, [drive.id]);
        const added = await peer.client.write.drives.addFile(
          drive.id,
          await peer.client.read.newDocument(spikeDocumentType, {
            name: `${label} from the peer`,
          }),
        );
        await added.readable;
        await settle(switchboard, peers, [drive.id, added.documentId]);
        fromPeer[label] = {
          documentId: added.documentId,
          peerNodes: await peer.client.read.drives
            .listNodes(drive.id)
            .then((page) => page.results.map((node) => node.id))
            .catch((error: Error) => `listNodes failed: ${error.message}`),
          onSwitchboard: Boolean(
            await switchboard.client.read
              .get(added.documentId)
              .catch(() => null),
          ),
          peerDocumentTypeOfDrive: (await peer.client.read.get(drive.id)).header
            .documentType,
        };
      } catch (error) {
        fromPeer[label] = {
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
    part.addFileFromMutation = fromMutation;
    part.addFileFromConnectStylePeer = fromPeer;
    const before: Record<string, unknown> = {};
    for (const [label, drive] of Object.entries(drives)) {
      if (drive) {
        before[label] = await driveFacts(switchboard, drive.id, operator);
      }
    }
    part.beforeRestart = before;

    for (const p of peers.splice(0)) {
      await p.stop();
    }
    await switchboard.stop();
    switchboard = await start();
    const after: Record<string, unknown> = {};
    for (const [label, drive] of Object.entries(drives)) {
      if (drive) {
        after[label] = await driveFacts(switchboard, drive.id, operator);
      }
    }
    part.afterRestart = after;
    part.reactorDrivesFoundByType = (
      await switchboard.client.read.find({ type: "powerhouse/reactor-drive" })
    ).results.map((document) => document.header.id);
    return { part, drives };
  } finally {
    for (const p of peers) {
      await p.stop().catch(() => undefined);
    }
    await switchboard.stop().catch(() => undefined);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

/**
 * Part 2, Connect in a browser: the Switchboard with the four flags on and
 * auth off, as in Q18. Connect boots with no drive; the mutation then
 * creates the drives, and Connect attaches each one and creates a document
 * in it, without a restart of either side.
 */
async function connectPart(
  renown: RenownDouble,
  backend: "worker" | "in-process",
  auth: "open" | "enforced",
) {
  const user = await renown.identity(
    auth === "enforced" ? "q29-operator" : "q29-connect-user",
    "user",
  );
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs: "q29-bot",
    package: { documentModels: SPIKE_MODEL, subgraphs: SUBGRAPH },
    ...(auth === "enforced" ? { auth: enforcedAuth(user) } : {}),
  });
  const caller = auth === "enforced" ? user : null;
  const part: Record<string, unknown> = {
    backend,
    switchboardAuth:
      auth === "enforced"
        ? enforcedAuth(user)
        : "auth.enabled false (OPEN policy); four flags on",
    mutationCaller:
      auth === "enforced"
        ? `${user.address} (in ADMINS), bearer token`
        : "anonymous (the OPEN policy lets every caller create)",
    connectUser: `${user.address}, signed in on the page`,
  };
  let connect: Awaited<ReturnType<typeof startSpikeConnect>> | undefined;
  try {
    connect = await startSpikeConnect({
      port: CONNECT_PORT,
      renownUrl: renown.url,
      backend,
    });
    part.connectBooted = true;
    const page = connect.page;
    // The last step of Renown's redirect sign-in: Renown has bound Connect's
    // app key to the wallet, and Connect logs in with the user's DID.
    const appKey = await page.evaluate(
      () =>
        (window as unknown as { ph?: { renown?: { did?: string } } }).ph?.renown
          ?.did ?? null,
    );
    if (!appKey) {
      throw new Error("Connect has no Renown app key");
    }
    await renown.issue(user.wallet, appKey, "connect");
    part.signIn = await page.evaluate(async (did) => {
      const ph = (
        window as unknown as {
          ph: { renown: { login(did: string): Promise<{ address: string }> } };
        }
      ).ph;
      try {
        const loggedIn = await ph.renown.login(did);
        return { ok: true, address: loggedIn.address };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    }, user.did);
    const results: Record<string, unknown> = {};
    for (const [label, query, field] of [
      ["default", CREATE, "q29CreateDrive"],
      ["reactor", CREATE_REACTOR, "q29CreateReactorDrive"],
    ] as const) {
      const created = await call(switchboard, caller, query, {
        name: `Connect ${label}`,
        slug: `connect-${label}`,
      });
      const drive = dataOf<Created>(created, field);
      if (!drive) {
        results[label] = { created };
        continue;
      }
      const attach = await page.evaluate(
        (url) =>
          (
            window as unknown as {
              __q29: { attach(url: string): Promise<unknown> };
            }
          ).__q29.attach(url),
        switchboard.driveUrl(drive.id),
      );
      const added = (await page.evaluate(
        ([driveId, type]) =>
          (
            window as unknown as {
              __q29: {
                addDocument(d: string, n: string, t: string): Promise<unknown>;
              };
            }
          ).__q29.addDocument(driveId, "from Connect", type),
        [drive.id, spikeDocumentType] as const,
      )) as { ok: boolean; node?: { id: string } };
      const documentId = added.node?.id;
      let onSwitchboard = false;
      const deadline = Date.now() + 30_000;
      while (documentId && !onSwitchboard && Date.now() < deadline) {
        const nodes = await switchboard.client.read.drives
          .listNodes(drive.id)
          .then((p) => p.results.map((node) => node.id))
          .catch(() => [] as string[]);
        onSwitchboard =
          nodes.includes(documentId) &&
          Boolean(
            await switchboard.client.read.get(documentId).catch(() => null),
          );
        if (!onSwitchboard) {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
      results[label] = {
        drive,
        attach,
        addDocument: added,
        connectSync: await page.evaluate(
          (ids) =>
            (
              window as unknown as {
                __q29: { sync(ids: string[]): Promise<unknown> };
              }
            ).__q29.sync(ids),
          [drive.id, documentId ?? ""],
        ),
        connectNodes: await page.evaluate(
          (driveId) =>
            (
              window as unknown as {
                __q29: { nodes(d: string): Promise<unknown> };
              }
            ).__q29.nodes(driveId),
          drive.id,
        ),
        documentAndNodeOnSwitchboard: onSwitchboard,
        switchboard: await driveFacts(switchboard, drive.id, caller),
      };
    }
    part.drives = results;
    part.consoleErrors = connect.consoleErrors.slice(-12);
  } catch (error) {
    part.error =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    if (connect) {
      part.consoleErrors = connect.consoleErrors.slice(-12);
    }
  } finally {
    await connect?.stop();
    await switchboard.stop().catch(() => undefined);
  }
  return part;
}

const renown = await RenownDouble.start();
try {
  // Q29_PARTS=connect (for example) runs a subset while iterating.
  const parts = (
    process.env.Q29_PARTS ?? "enforced,worker,inprocess,runner"
  ).split(",");
  if (parts.includes("enforced")) {
    report.enforced = (await enforcedPart(renown)).part;
  }
  if (parts.includes("worker")) {
    report.connectWorker = await connectPart(renown, "worker", "open");
  }
  if (parts.includes("inprocess")) {
    report.connectInProcessOpen = await connectPart(
      renown,
      "in-process",
      "open",
    );
    report.connectInProcessEnforced = await connectPart(
      renown,
      "in-process",
      "enforced",
    );
  }
  if (parts.includes("runner")) {
    report.runnerOutputs = await runnerOutputsAcrossRestart(RUNNER_PORT);
  }
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q29/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);
