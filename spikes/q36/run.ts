// Spike Q36: does the revocation plugin cut a device off at once, on the
// push and the pull, when its key joins the refused set (plan of chunk 6, SP)?
// The device is the plugin-built replica of spike S1, whose key is delegated
// to Alice's address. The owner runs `agent-revocation.js` as the hosted
// Switchboard does. Also records what `invalidateCredential` does alone.
// Run: node --import ./tests/harness/register-native-ts.mjs spikes/q36/run.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Ticket } from "../../document-models/ticket/index.js";
import { revokedAgentKeys } from "../../processors/agent-gateway/revoked.js";
import {
  REPO_ROOT,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { gql, powerhouseVersion } from "../q02/enforced.js";
import {
  addRemote,
  countsFor,
  revocationPlugin,
  REVOCATION_PLUGIN,
  seed,
  startOwner,
  startReplica,
  until,
  type Replica,
} from "../s1-replica-plugin/lib.js";

const report: Record<string, unknown> = {
  spike: "Q36",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};
const failures: string[] = [];
const checks: Record<string, unknown> = {};
report.checks = checks;
function check(name: string, ok: boolean, detail?: unknown) {
  checks[name] = { ok, detail };
  if (!ok) failures.push(name);
}
const recorded: Record<string, unknown> = {};
report.recorded = recorded;
const seconds = (from: number) =>
  Number(((Date.now() - from) / 1000).toFixed(1));

async function titleOf(side: TestSwitchboard, id: string) {
  const document = await side.client.read.get(id).catch(() => null);
  return (document?.state as { global?: { title?: string } } | undefined)
    ?.global?.title;
}

async function rename(side: TestSwitchboard, id: string, title: string) {
  const job = await side.client.write.execute(id, "main", [
    Ticket.actions.setTitle({ title, at: new Date().toISOString() }),
  ]);
  await job.readable;
}

const owner = await startOwner({
  [REVOCATION_PLUGIN]: await revocationPlugin(),
});
let replica: Replica | undefined;
try {
  const alice = await owner.identity("alice");
  const { workspace, ids, tickets } = await seed(owner, alice, 2);
  replica = await startReplica(owner);
  const device = replica;
  const deviceKey = device.identity.appKey;
  await addRemote(device, owner, workspace.driveId);
  const converged = await until(
    async () =>
      JSON.stringify(await countsFor(device, ids)) ===
        JSON.stringify(await countsFor(owner.switchboard, ids)) || undefined,
    (done) => done === true,
    90_000,
  );
  check("the device replicates before the revocation", converged === true);

  const status = async () => {
    const token = await (
      device.handle.renown as {
        getBearerToken(options: object): Promise<string>;
      }
    ).getBearerToken({});
    const response = await fetch(owner.switchboard.graphqlUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query: "{ __typename }" }),
    });
    return response.status;
  };
  const [first, second] = tickets as [string, string];

  // Control: push and pull work.
  const pushAt = Date.now();
  await rename(device, first, "pushed before");
  const pushed = await until(
    async () =>
      (await titleOf(owner.switchboard, first)) === "pushed before" ||
      undefined,
    (done) => done === true,
    60_000,
  );
  const pushSeconds = seconds(pushAt);
  const pullAt = Date.now();
  await rename(owner.switchboard, second, "pulled before");
  const pulled = await until(
    async () =>
      (await titleOf(device, second)) === "pulled before" || undefined,
    (done) => done === true,
    60_000,
  );
  const pullSeconds = seconds(pullAt);
  const before = await status();
  check(
    "control: the device's push and pull work",
    pushed === true && pulled === true && before === 200,
    {
      pushSeconds,
      pullSeconds,
      ownerAnswersTheDevicesToken: before,
    },
  );

  // The device key joins the refused set.
  const revokedAt = Date.now();
  revokedAgentKeys().add(deviceKey);
  const after = await status();
  const refusedMs = Date.now() - revokedAt;
  await rename(device, first, "pushed after");
  await rename(owner.switchboard, second, "pulled after");
  await new Promise((resolve) =>
    setTimeout(
      resolve,
      Math.max(15_000, pushSeconds * 1000 * 3, pullSeconds * 1000 * 3),
    ),
  );
  const ownerFirst = await titleOf(owner.switchboard, first);
  const deviceSecond = await titleOf(device, second);
  check(
    "after the key joins the set: the owner refuses the token at once, the push and the pull stop",
    after === 401 &&
      ownerFirst === "pushed before" &&
      deviceSecond === "pulled before",
    {
      statusRightAfter: after,
      msFromAddingToRefusal: refusedMs,
      ownerTitleOfPushedTicket: ownerFirst,
      deviceTitleOfPulledTicket: deviceSecond,
      waitedSeconds: Math.max(15, pushSeconds * 3, pullSeconds * 3),
    },
  );

  // Not a pass criterion: whether the device syncs again once the key is out
  // of the set (a revocation is final in the product).
  revokedAgentKeys().delete(deviceKey);
  const resumedAt = Date.now();
  const resumed = await until(
    async () =>
      ((await titleOf(owner.switchboard, first)) === "pushed after" &&
        (await titleOf(device, second)) === "pulled after") ||
      undefined,
    (done) => done === true,
    45_000,
  );
  recorded.syncAfterTheKeyLeavesTheSet = {
    resumedWithin45Seconds: resumed === true,
    seconds: resumed ? seconds(resumedAt) : null,
  };

  // invalidateCredential alone, key out of the set.
  const invalidate = `mutation($a: String!, $k: String!) { q36Invalidate(address: $a, appKey: $k) }`;
  const call = async () => {
    const { body } = await gql(owner.switchboard, alice, invalidate, {
      a: alice.address,
      k: deviceKey,
    });
    return JSON.stringify(body);
  };
  const alone = { answer: await call(), statusAfter: await status() };
  owner.renown.revoke(alice.address, deviceKey);
  const delegationGoneCached = await status();
  await call();
  const delegationGoneInvalidated = await status();
  recorded.invalidateCredential = {
    aloneWhileRenownHoldsTheDelegation: alone,
    afterRenownForgetsTheDelegation_beforeInvalidate: delegationGoneCached,
    afterRenownForgetsTheDelegation_afterInvalidate: delegationGoneInvalidated,
  };
} catch (error) {
  failures.push(
    `threw: ${error instanceof Error ? error.stack : String(error)}`,
  );
} finally {
  revokedAgentKeys().clear();
  await replica?.stop().catch(() => undefined);
  await owner.stop().catch(() => undefined);
}

report.failures = failures;
report.passed = failures.length === 0;
const text = JSON.stringify(report, null, 2);
writeFileSync(join(REPO_ROOT, "spikes/q36/last-run.json"), `${text}\n`);
console.log(text);
process.exit(failures.length === 0 ? 0 : 1);
