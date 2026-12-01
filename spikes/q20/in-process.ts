// Q20 parts (a) and (b): with document permissions and authEnforcement on, a
// processor writes with `module.dispatch` and a mutation writes with
// `request.clients.write`, into documents whose in-document policy does or
// doesn't grant the Switchboard's signer, before and after a permission-table
// grant to the signer's address on the drive.
import { initializeAuth } from "@powerhousedao/shared/document-model";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { startClientPeer } from "../../tests/harness/two-reactors/index.js";
import {
  enforcedAuth,
  globalOperationCount,
  graphql,
  outcome,
  pullAndReport,
  storedOperations,
  waitFor,
  type StoredOperation,
} from "../q03/lib.js";
import { Spike } from "../q18/model/index.js";
import { q20Log, TRIGGER_PREFIX } from "./processor.js";

const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
const PROCESSOR = join(REPO_ROOT, "spikes/q20/processor.ts");
const SUBGRAPHS = join(REPO_ROOT, "spikes/q20/subgraphs.ts");

const GRANT = `mutation ($id: String!, $user: String!, $level: DocumentPermissionLevel!) {
  grantDocumentPermission(documentIdOrSlug: $id, userAddress: $user, permission: $level) { permission }
}`;
const WRITE = `mutation ($id: String!, $tag: String!) { q20Write(documentId: $id, tag: $tag) }`;

type Target = { name: string; policy: string; documentId: string };

export type WriteResult = {
  path: "processor (module.dispatch)" | "mutation (request.clients.write)";
  result: unknown;
  stored: StoredOperation | null;
};

export async function runInProcess() {
  const renown = await RenownDouble.start();
  const operator = await renown.identity("q20-operator", "user");
  const alice = await renown.identity("q20-alice", "user");
  const auth = enforcedAuth([operator.address]);
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs: "q20-bot",
    auth,
    package: {
      documentModels: MODEL,
      processors: PROCESSOR,
      subgraphs: SUBGRAPHS,
    },
  });
  const bot = switchboard.identity;
  const gql = (
    query: string,
    variables: Record<string, unknown>,
    caller?: TestIdentity,
  ) => graphql(switchboard.graphqlUrl, query, variables, caller);
  const peerOf = (identity: TestIdentity) =>
    startClientPeer({
      name: identity.name,
      identity,
      renown,
      switchboard,
      documentModels: [Spike],
    });
  // A member can't push a new document while defaultProtection is on (see
  // Q3), so the operator's Connect creates the documents and sets policies.
  const ownerPeer = await peerOf(operator);
  const peer = await peerOf(alice);

  try {
    const drive = await switchboard.client.write.drives.create({
      global: { name: "q20" },
      slug: "q20",
    });
    await drive.readable;
    const driveId = drive.documentId;
    const aliceGrant = outcome(
      await gql(
        GRANT,
        { id: driveId, user: alice.address, level: "WRITE" },
        operator,
      ),
    );
    const attach = async (client: typeof peer) => {
      const remote = await client.attachDrive(driveId);
      const view = await pullAndReport(client, remote, {
        [driveId]: await globalOperationCount(switchboard.client, driveId),
      });
      if (view.globalOperations[driveId] === null) {
        throw new Error(
          `${client.name} never got the drive: ${JSON.stringify(view)}`,
        );
      }
    };
    await attach(ownerPeer);

    const create = async (name: string) => {
      const write = await ownerPeer.client.write.drives.addFile(
        driveId,
        await ownerPeer.client.read.newDocument(Spike.documentModel.global.id, {
          name,
        }),
      );
      await write.readable;
      return write.documentId;
    };
    const anyoneReads = {
      id: "anyone-reads",
      description: "anyone may read",
      effect: "allow" as const,
      principal: { anyone: true as const },
      capability: { can: "read" as const },
    };
    const aliceExecutes = {
      id: "alice-executes",
      description: "alice may run every operation",
      effect: "allow" as const,
      principal: { address: alice.address },
      capability: { can: "execute" as const },
    };
    const botExecutes = {
      id: "bot-executes",
      description: "the Switchboard's signer may run every operation",
      effect: "allow" as const,
      principal: { address: bot.address ?? "" },
      capability: { can: "execute" as const },
    };
    const trigger = await create("trigger");
    const targets: Target[] = [
      {
        name: "P0",
        policy: "none (auth scope uninitialized)",
        documentId: await create("P0"),
      },
      {
        name: "P1",
        policy: "anyone reads; alice executes; no grant to the bot",
        documentId: await create("P1"),
      },
      {
        name: "P2",
        policy: "anyone reads; alice executes; the bot's address executes",
        documentId: await create("P2"),
      },
    ];
    const policies: Record<string, unknown> = {};
    for (const [target, grants] of [
      [targets[1], [anyoneReads, aliceExecutes]],
      [targets[2], [anyoneReads, aliceExecutes, botExecutes]],
    ] as const) {
      const write = await ownerPeer.client.write.execute(
        target.documentId,
        "main",
        [initializeAuth({ version: 1, grants: [...grants] })],
      );
      await write.readable;
      policies[target.name] = await waitFor(async () => {
        const document = await switchboard.client.read
          .get(target.documentId)
          .catch(() => undefined);
        const authState = document
          ? (document.state as { auth?: { version: number } }).auth
          : undefined;
        return authState && authState.version > 0 ? authState : undefined;
      }, 15_000);
    }
    await attach(peer);
    const created = {
      trigger: await storedOperations(switchboard.client, trigger),
      onSwitchboard: Object.fromEntries(
        await Promise.all(
          targets.map(
            async (target) =>
              [
                target.name,
                Boolean(
                  await switchboard.client.read
                    .get(target.documentId)
                    .catch(() => undefined),
                ),
              ] as const,
          ),
        ),
      ),
    };

    const writeAll = async (phase: string) => {
      const results: Record<string, WriteResult[]> = {};
      for (const target of targets) {
        const tag = `${phase}-${target.name}`;
        // The processor path: Alice adds a trigger item in her Connect.
        const triggerWrite = await peer.client.write.execute(trigger, "main", [
          Spike.actions.addItem({
            id: tag,
            label: `${TRIGGER_PREFIX}${target.documentId}`,
          }),
        ]);
        await triggerWrite.readable;
        const dispatched = await waitFor(
          () =>
            Promise.resolve(
              q20Log().dispatches.find((entry) => entry.tag === tag),
            ),
          15_000,
        );
        const job =
          dispatched?.jobId &&
          (await waitFor(async () => {
            const status = await switchboard.client.read
              .getJobStatus(dispatched.jobId ?? "")
              .catch(() => undefined);
            return status &&
              ["READ_READY", "FAILED", "WRITE_READY"].includes(
                String(status.status),
              )
              ? status
              : undefined;
          }, 10_000));
        const findStored = (id: string) =>
          waitFor(async () => {
            const ops = await storedOperations(
              switchboard.client,
              target.documentId,
            );
            return ops.find(
              (op) =>
                op.type === "ADD_ITEM" &&
                (op.input as { id: string }).id === id,
            );
          }, 3_000);
        const processorStored = await findStored(`processor-${tag}`);

        // The mutation path: Alice calls the project's mutation with her token.
        const mutation = await gql(
          WRITE,
          { id: target.documentId, tag },
          alice,
        );
        const mutationStored = await findStored(`mutation-${tag}`);
        results[target.name] = [
          {
            path: "processor (module.dispatch)",
            result: dispatched
              ? {
                  dispatch: dispatched,
                  job: job
                    ? {
                        status: job.status,
                        actions: (job as { result?: { actions?: unknown } })
                          .result?.actions,
                        error: (() => {
                          const error = (
                            job as {
                              error?: { name?: string; message?: string };
                            }
                          ).error;
                          return error
                            ? { name: error.name, message: error.message }
                            : null;
                        })(),
                      }
                    : null,
                }
              : "the processor never dispatched",
            stored: processorStored ?? null,
          },
          {
            path: "mutation (request.clients.write)",
            result:
              mutation.errors.length > 0
                ? { errors: mutation.errors }
                : JSON.parse((mutation.data as { q20Write: string }).q20Write),
            stored: mutationStored ?? null,
          },
        ];
      }
      return results;
    };

    const withoutTableGrant = await writeAll("no-table-grant");
    const botTableGrant = outcome(
      await gql(
        GRANT,
        { id: driveId, user: bot.address, level: "WRITE" },
        operator,
      ),
    );
    const withTableGrant = await writeAll("table-grant");

    return {
      switchboardAuth: auth,
      identities: {
        operator: operator.address,
        alice: { address: alice.address, appKey: alice.appKey },
        switchboard: bot,
      },
      processorSawHost: q20Log().host,
      aliceGrantOnDrive: aliceGrant,
      botTableGrantOnDrive: botTableGrant,
      targets,
      policies,
      created,
      withoutTableGrant,
      withTableGrant,
    };
  } finally {
    await peer.stop().catch(() => undefined);
    await ownerPeer.stop().catch(() => undefined);
    await switchboard.stop();
    await renown.stop();
  }
}
