/** @module-tag slow */
// The restore drill of 15 "Backup and restore" (15-8, M9): a backup of both
// databases and the bot identity, restored, then a Connect that holds 50 newer
// operations reconnects; and the same restore under a new keypair. The Connect
// is a client peer signing as the test account, so the drill needs a Renown
// credential for a test signer: a rehearsal has one, a staging run gets it
// with B7.
import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  ReactorGroupV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.ts";
import { Workspace } from "../../document-models/workspace/index.ts";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.ts";
import {
  callIndex,
  rowsAt,
  issueWriter,
  type Connected,
  type Hosted,
} from "../topology/replica-steps.ts";
import { operatorCompose, rehearsal, stagingEnabled } from "./env.ts";
import { stagingWorld, type StagingWorld } from "./world.ts";

const compose = operatorCompose();
const MODELS = [
  reactorDriveDocumentModelModule,
  ReactorGroupV1,
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
];
const NEWER = 25;

async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined | null | false>,
  ms = 120_000,
  detail: () => string = () => "",
): Promise<T> {
  const deadline = Date.now() + ms;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      last = (error as Error).message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${what} did not happen in ${ms} ms ${last} ${detail()}`);
}

const ready = (world: StagingWorld) => () =>
  eventually(
    "the Switchboard ready",
    async () => (await fetch(`${world.homeUrl}/ready`)).ok,
    180_000,
  );

describe.skipIf(!stagingEnabled || !rehearsal)(
  "restore from backup (15 Backup and restore)",
  () => {
    let world: StagingWorld;
    let peer: ClientPeer;
    let connected: Connected;
    let hosted: Hosted;
    let remote: string;
    let write: (title: string) => Promise<string>;
    const titles: string[] = [];
    let seen = 0;
    const signer = () => world.caller("allowed").signer!;

    const rows = () => rowsAt(world.homeUrl, signer(), hosted.workspaceId);

    const restore = async (extra: string[] = []) => {
      expect((await compose!(["stop", "switchboard"])).code).toBe(0);
      const restored = await compose!([
        "run",
        "--rm",
        "restore",
        "latest",
        ...extra,
      ]);
      expect(restored.code, restored.output).toBe(0);
    };

    async function reconnect() {
      await peer.syncManager.remove(remote);
      remote = await peer.attachDrive(hosted.driveId);
      connected.pull = () => peer.syncManager.triggerPull(remote);
      connected.pull();
    }

    beforeAll(async () => {
      world = await stagingWorld();
      const owner = world.caller("allowed");
      expect(
        (await world.index(owner, "mutation { createAccount { address } }"))
          .errors,
      ).toEqual([]);
      const slug = `drill-${Date.now().toString(36)}`;
      const created = await world.index<{
        createWorkspace: { workspaceId: string; driveId: string };
      }>(
        owner,
        "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }",
        { slug },
      );
      expect(created.errors).toEqual([]);
      const project = await world.index<{
        createProject: { projectId: string };
      }>(
        owner,
        'mutation ($workspaceId: PHID!) { createProject(input: { workspaceId: $workspaceId, key: "DR", name: "DR" }) { projectId } }',
        { workspaceId: created.data!.createWorkspace.workspaceId },
      );
      expect(project.errors).toEqual([]);
      hosted = {
        ...created.data!.createWorkspace,
        projectId: project.data!.createProject.projectId,
      };
      peer = await startClientPeer({
        name: "drill-connect",
        identity: signer(),
        renown: world.renown!,
        switchboard: { graphqlUrl: `${world.homeUrl}/graphql` },
        documentModels: MODELS,
      });
      remote = await peer.attachDrive(hosted.driveId);
      connected = { peer, pull: () => peer.syncManager.triggerPull(remote) };
      write = await issueWriter(connected, hosted);
    }, 600_000);

    afterAll(async () => {
      await peer.stop();
    });

    // AC 15-8
    it("applies the operations a Connect holds that the backup lacks, and rebuilds the index, when the identity files come back too", async () => {
      titles.push("before the backup");
      await write(titles[0]);
      await eventually("the first issue numbered in the index", async () =>
        (await rows()).find((row) => row.title === titles[0] && row.key),
      );

      const backup = await compose!([
        "run",
        "--rm",
        "-e",
        "BACKUP_ONCE=1",
        "backup",
      ]);
      expect(backup.code, backup.output).toBe(0);

      for (let n = 0; n < NEWER; n++) {
        titles.push(`after the backup ${n}`);
        await write(titles.at(-1)!);
      }
      await eventually(
        "all issues in the index",
        async () => (seen = (await rows()).length) === titles.length,
        300_000,
        () => `(${seen} of ${titles.length} rows)`,
      );

      await restore();
      expect((await compose!(["start", "switchboard"])).code).toBe(0);
      await ready(world)();
      expect((await rows()).map((row) => row.title)).toEqual([titles[0]]);

      await reconnect();
      await eventually(
        "the newer operations applied and the index rebuilt",
        async () => (seen = (await rows()).length) === titles.length,
        300_000,
        () => `(${seen} of ${titles.length} rows)`,
      );
      expect((await rows()).map((row) => row.title).sort()).toEqual(
        [...titles].sort(),
      );
      const info = await callIndex<{ serverInfo: { appKey: string } }>(
        world.homeUrl,
        signer(),
        "{ serverInfo { appKey } }",
      );
      expect(info.data!.serverInfo.appKey).toBe(world.botKey);
    }, 900_000);

    // Fails in the rehearsal of deploy/rehearsal/RESULTS.md (finding 3); kept so the next run shows it.
    // AC 15-8
    it("leaves the workspace without numbers under a new keypair until an owner confirms the new key", async () => {
      expect((await compose!(["stop", "switchboard"])).code).toBe(0);
      const bot = await world.signInNewBot!();
      await restore(["--without-identity"]);
      expect((await compose!(["start", "switchboard"])).code).toBe(0);
      await ready(world)();
      expect(
        (
          await callIndex<{ serverInfo: { appKey: string } }>(
            world.homeUrl,
            signer(),
            "{ serverInfo { appKey } }",
          )
        ).data!.serverInfo.appKey,
      ).toBe(bot.appKey);
      await reconnect();
      await eventually(
        "the issues back in the index",
        async () => (seen = (await rows()).length) >= titles.length,
        300_000,
        () => `(${seen} of ${titles.length} rows)`,
      );

      const unnumbered = "after the new key";
      await write(unnumbered);
      await eventually("the new issue in the index", async () =>
        (await rows()).find((row) => row.title === unnumbered),
      );
      await new Promise((resolve) => setTimeout(resolve, 30_000));
      expect(
        (await rows()).find((row) => row.title === unnumbered)?.key,
      ).toBeNull();

      const { client } = peer;
      // The new keypair belongs to the same wallet, so the bots roster and
      // every roster's own policy already name the bot's address; only the
      // key changes (15 "A lost or changed key").
      await (
        await client.write.execute(hosted.workspaceId, "main", [
          Workspace.actions.setSwitchboard({
            switchboard: {
              address: bot.address,
              appKey: bot.appKey,
              url: world.homeUrl,
            },
            at: new Date().toISOString(),
          }),
        ])
      ).readable;

      const numbered = await eventually(
        "the new key assigning numbers after the owner confirmed it",
        async () =>
          (await rows()).find((row) => row.title === unnumbered && row.key),
        240_000,
      );
      expect(numbered.key).toMatch(/^DR-\d+$/);
    }, 900_000);
  },
);
