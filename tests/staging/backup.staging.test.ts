/** @module-tag slow */
// The restore drill of 15 "Backup and restore" (15-8, M9): a backup of both
// databases and the bot identity, restored, then a Connect that holds 50 newer
// operations reconnects; and the same restore under a new keypair. The Connect
// is a client peer signing as the test account, so the drill needs a Renown
// credential for a test signer: a rehearsal has one, a staging run gets it
// with B7.
import {
  createAttachmentClient,
  createRemoteAttachmentService,
} from "@powerhousedao/reactor-attachments/client";
import { Issue } from "../../document-models/issue/index.ts";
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

// PostgreSQL allocates a separate schema per processor. Read the actual
// tables, including failures that do not affect the readiness endpoint.
async function checkProcessors(ids: string[]) {
  // Other tests may have left unrelated organizations on this owner.
  if (!ids.length || ids.some((id) => !/^[A-Za-z0-9_-]+$/.test(id)))
    throw new Error("Invalid rehearsal issue IDs");
  const documents = ids.map((id) => `'${id}'`).join(",");
  const check = async (database: string, statement: string) => {
    const result = await compose!([
      "exec",
      "-T",
      "postgres",
      "psql",
      "-X",
      "-U",
      "issueyard",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      statement,
    ]);
    expect(result.code, result.output).toBe(0);
  };
  await check(
    "reactor",
    `DO $$
  DECLARE kind text; n int; ids int; failures int;
  BEGIN
    FOREACH kind IN ARRAY ARRAY['INIT_ISSUE','ASSIGN_NUMBER'] LOOP
      SELECT count(*),count(distinct "documentId"),count(error)+count("deniedReason")
        INTO n,ids,failures FROM reactor."Operation" WHERE action->>'type'=kind AND "documentId" IN (${documents});
      IF n<>${ids.length} OR ids<>n OR failures<>0 THEN
        RAISE EXCEPTION '% has % operations for % IDs with % failures',kind,n,ids,failures;
      END IF;
    END LOOP;
  END $$`,
  );
  await check(
    "readmodel",
    `DO $$
  DECLARE item record; n int; checked int:=0;
  BEGIN
    FOR item IN SELECT schemaname,tablename FROM pg_tables WHERE tablename IN
      ('index_errors','notifier_errors','allocator_errors','automation_errors') LOOP
      EXECUTE format('SELECT count(*) FROM %I.%I',item.schemaname,item.tablename) INTO n;
      IF n<>0 THEN RAISE EXCEPTION '% has % errors',item.tablename,n; END IF;
      checked:=checked+1;
    END LOOP;
    IF checked<>4 THEN RAISE EXCEPTION 'Only % processor tables found',checked; END IF;
  END $$`,
  );
}

// This test only runs against the throw-away S3Mock in deploy/rehearsal.
// Remove exactly the freshly uploaded object so a metadata-only backup fails.
async function loseRehearsalObject(hash: string) {
  if (!rehearsal || !/^[0-9a-f]{64}$/.test(hash))
    throw new Error("Expected a rehearsal object");
  const result = await compose!([
    "run",
    "--rm",
    "--workdir",
    "/app/deploy/backup",
    "--entrypoint",
    "node",
    "backup",
    "--input-type=module",
    "-e",
    `
    import {parseAttachmentStorageConfig,deriveS3AttachmentKey} from "@powerhousedao/reactor-attachments";
    import {S3Client,DeleteObjectCommand,HeadObjectCommand} from "@aws-sdk/client-s3";
    const {s3}=parseAttachmentStorageConfig(process.env);
    if(s3.endpoint!=="https://s3.rehearsal.test"||s3.bucket!=="issueyard"||s3.accessKeyId!=="rehearsal")throw new Error("Expected the isolated rehearsal bucket");
    const client=new S3Client({...s3,credentials:{accessKeyId:s3.accessKeyId,secretAccessKey:s3.secretAccessKey}});
    const target={Bucket:s3.bucket,Key:deriveS3AttachmentKey("${hash}",s3.prefix)};
    await client.send(new HeadObjectCommand(target));
    await client.send(new DeleteObjectCommand(target));
    const present=await client.send(new HeadObjectCommand(target)).catch(e=>{if(e.$metadata.httpStatusCode!==404)throw e;});
    if(present)throw new Error("Object still exists");
  `,
  ]);
  expect(result.code, result.output).toBe(0);
}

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
    let stopPeer: (() => Promise<void>) | undefined;
    let connected: Connected;
    let hosted: Hosted;
    let remote: string;
    let snapshot: string;
    let write: (title: string) => Promise<string>;
    const titles: string[] = [];
    let seen = 0;
    const issued = new Map<string, string>();
    const bytes = "Rehearsal attachment " + crypto.randomUUID();
    let checkFile: () => Promise<void>;
    async function checkNumbers() {
      const indexed = await eventually(
        "all issue numbers restored",
        async () => {
          const result = await rows();
          if (result.length === issued.size && result.every((row) => row.key))
            return result;
        },
      );
      expect(new Map(indexed.map((row) => [row.id, row.title]))).toEqual(
        issued,
      );
      expect(new Set(indexed.map((row) => row.key))).toEqual(
        new Set(Array.from({ length: issued.size }, (_, i) => "DR-" + (i + 1))),
      );
      expect(indexed.find((row) => row.title === titles[0])?.key).toBe("DR-1");
    }
    const signer = () => world.caller("allowed").signer!;

    const rows = () => rowsAt(world.homeUrl, signer(), hosted.workspaceId);

    const restore = async (extra: string[] = []) => {
      // Keep the signed client log offline until we have verified the
      // exact contents of the restored backup on the owner.
      await peer.syncManager.remove(remote);
      expect((await compose!(["stop", "switchboard"])).code).toBe(0);
      const restored = await compose!([
        "run",
        "--rm",
        "restore",
        snapshot,
        ...extra,
      ]);
      expect(restored.code, restored.output).toBe(0);
    };

    async function reconnect() {
      remote = await peer.attachDrive(hosted.driveId);
      connected.pull = () => peer.syncManager.triggerPull(remote);
      connected.pull();
    }

    beforeAll(async () => {
      world = await stagingWorld();
      // A scheduled retry on the empty rehearsal may otherwise compete
      // with this test for the backup lock while we create our snapshot.
      expect((await compose!(["stop", "backup"])).code).toBe(0);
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
      stopPeer = () => peer.stop();
      remote = await peer.attachDrive(hosted.driveId);
      connected = { peer, pull: () => peer.syncManager.triggerPull(remote) };
      write = await issueWriter(connected, hosted);
    }, 600_000);

    afterAll(async () => {
      await stopPeer?.();
      expect((await compose!(["start", "backup"])).code).toBe(0);
    });

    // AC 15-8
    it("applies the operations a Connect holds that the backup lacks, and rebuilds the index, when the identity files come back too", async () => {
      titles.push("before the backup");
      const documentId = await write(titles[0]);
      issued.set(documentId, titles[0]);
      await eventually("the first issue numbered in the index", async () =>
        (await rows()).find((row) => row.title === titles[0] && row.key),
      );

      const files = createAttachmentClient(
        createRemoteAttachmentService({
          remoteUrl: world.homeUrl,
          jwtHandler: () => world.caller("allowed").token(),
        }),
      );
      const file = new File([bytes], "restore.txt", { type: "text/plain" });
      const preprocessed = await files.preprocess(file, { documentId });
      const { ref } = preprocessed;
      await (
        await peer.client.write.execute(documentId, "main", [
          Issue.actions.addAttachment({
            id: crypto.randomUUID(),
            ref,
            name: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            at: new Date().toISOString(),
          }),
        ])
      ).readable;
      await files.upload({ preprocessed });
      checkFile = async () => {
        const restored = await eventually("downloadable attachment", () =>
          files.downloadBlob({ documentId, ref }),
        );
        expect(await restored.blob.text()).toEqual(bytes);
      };
      await checkFile();
      const backup = await compose!([
        "run",
        "--rm",
        "-e",
        "BACKUP_ONCE=1",
        "backup",
      ]);
      expect(backup.code, backup.output).toBe(0);
      const stamp = /backup: (20\d{6}T\d{9}Z)\b/.exec(backup.output);
      expect(stamp, backup.output).not.toBeNull();
      snapshot = stamp![1];

      for (let n = 0; n < NEWER; n++) {
        titles.push(`after the backup ${n}`);
        issued.set(await write(titles.at(-1)!), titles.at(-1)!);
      }
      await eventually(
        "all issues in the index",
        async () => (seen = (await rows()).length) === titles.length,
        300_000,
        () => `(${seen} of ${titles.length} rows)`,
      );

      await checkNumbers();
      await loseRehearsalObject(ref.split(":").at(-1)!);
      await restore();
      expect((await compose!(["start", "switchboard"])).code).toBe(0);
      await ready(world)();
      expect((await rows()).map((row) => row.title)).toEqual([titles[0]]);
      await checkFile();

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
      await checkNumbers();
      const info = await callIndex<{ serverInfo: { appKey: string } }>(
        world.homeUrl,
        signer(),
        "{ serverInfo { appKey } }",
      );
      expect(info.data!.serverInfo.appKey).toBe(world.botKey);
    }, 900_000);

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
      issued.set(await write(unnumbered), unnumbered);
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
      await checkNumbers();
      await checkFile();
      await checkProcessors([...issued.keys()]);
      expect(numbered.key).toMatch(/^DR-\d+$/);
    }, 900_000);
  },
);
