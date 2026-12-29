// Moving a workspace from a desktop to the cloud home, across processes (02
// "Moving a workspace to a cloud home", 04): the phases of `moveWorkspace` on
// the hosted Switchboard and on desktop A, whose `FREEZE` carries the drive to
// the cloud. Afterwards the cloud is the bot, the
// desktop is a replica that signs nothing as the bot, and the next issue is
// numbered by the cloud.
import { describe, expect, it } from "vitest";
import { topologyEnabled } from "./enabled.ts";
import { REPLICATION_MS } from "./replica-steps.ts";

// Both tests are `it.fails`. On the platform of 2026-12-06 (6.3.0-dev.17) the
// carried push of a desktop's drive reaches the cloud's Postgres store, but
// the cloud applies the creation of the workspace document and of each project
// document twice: the document stream holds CREATE_DOCUMENT and UPGRADE_DOCUMENT
// at indexes 0 and 1 and again at 2 and 3 (skip 2), with the same action ids,
// written 57 ms apart by one push, and a third delivery is refused with
// DocumentAlreadyExistsError ("create requested revision 0 but the document
// stream is at revision 3"). The second creation resets the global scope, so
// the snapshot of both documents is the empty initial state (name "", key "",
// workspaceId ""), the issue index skips them, and every issue then fails
// with "The project ... isn't indexed yet". At the same instant the
// read-model coordinator logs "Pre-ready read model indexing failed ...
// duplicate key value violates unique constraint unique_doc_scope_branch" (two
// jobs insert the document's first header snapshot). Only documents with
// auth-scope operations (workspace, project) double; issues arrive once. Ours
// and fixed: the issue index's concurrent instances inserted a project's
// statuses twice (statuses_pk), see processors/issue-index/processor.ts. A
// second remote on a drive the cloud doesn't hold also holds every document
// until the remote knows the peer's manifest, which the desktop's `FREEZE`
// passes in. When
// the push is applied once, these tests fail as `it.fails` and the marker
// comes off; they then prove 02-11 and 04-16 across processes. The desktop's
// half of the move runs in tests/api/move-freeze.test.ts and the screens in
// ui/screens/settings/move-workspace-section.test.tsx.
describe.skipIf(!topologyEnabled)("moving a workspace to the cloud", () => {
  it.fails(
    "hands a seeded workspace to the cloud: equal counts, the cloud as bot, the desktop as a replica, and the next number from the cloud",
    { tags: ["slow"], timeout: 1_500_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const move = await import("./move-steps.ts");
      const { Workspace } =
        await import("../../document-models/workspace/index.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const slug = move.newSlug("mv");
      await steps.callIndex(
        world.homeUrl,
        alice,
        "mutation { createAccount { address } }",
      );
      const local = await move.desktopWorkspace(a, slug);
      const { workspaceId, driveId, projectId } = local;
      const keyOf = async (url: string, id: string) =>
        (await steps.rowsAt(url, alice, workspaceId)).find((r) => r.id === id)
          ?.key;

      const owner = await steps.connect(
        world,
        "mover-connect",
        `${a.url}/graphql`,
        driveId,
      );
      const peers: Awaited<ReturnType<typeof steps.connect>>["peer"][] = [];
      try {
        const write = await steps.issueWriter(owner, local);
        const seeded: string[] = [];
        for (let n = 1; n <= 5; n += 1) seeded.push(await write(`seed ${n}`));
        for (const id of seeded)
          await eventually(`${id} numbered on A`, () => keyOf(a.url, id));
        const appKeyA = await steps.appKeyOf(a);

        // 1. PREPARE on the cloud, 2. FREEZE on the desktop.
        const prepared = await move.phase(
          world,
          world.homeUrl,
          workspaceId,
          "PREPARE",
          a.url,
        );
        expect(prepared.errors).toBeUndefined();
        const cloud = prepared.data!.moveWorkspace.switchboard!;
        expect(cloud.appKey).toBe(world.hostedBotKey);
        expect(
          (await move.phase(world, a.url, workspaceId, "FREEZE", world.homeUrl))
            .errors,
        ).toBeUndefined();

        // An issue made during the freeze keeps its provisional key.
        const waiting = await write("made during the freeze");
        await new Promise((resolve) => setTimeout(resolve, 8_000));
        expect(await keyOf(a.url, waiting)).toBeFalsy();

        // 3. The desktop's FREEZE carries the drive to the cloud.
        const arrived = await eventually(
          "the workspace's issues on the cloud",
          async () => {
            move.pullAll(owner.peer);
            if (!(await move.arrivedAtOwner(world, workspaceId))) return;
            const rows = await steps.rowsAt(world.homeUrl, alice, workspaceId);
            return rows.length === 6 ? rows : undefined;
          },
          REPLICATION_MS,
        );
        expect(arrived).toHaveLength(6);
        expect(
          (
            await move.phase(
              world,
              world.homeUrl,
              workspaceId,
              "PREPARE",
              a.url,
            )
          ).errors,
        ).toBeUndefined();

        // The copies hold the same documents and operations.
        const workspaceState = await steps.readGlobal<{
          rosters: Record<string, string>;
        }>(owner, workspaceId);
        const ids = [
          workspaceId,
          projectId,
          ...Object.values(workspaceState!.rosters),
          ...seeded,
          waiting,
        ];
        const countA = await eventually("the desktop's counts", async () => {
          const counts = await move.operationCount(owner.peer, ids);
          return counts.documents === ids.length ? counts : undefined;
        });
        const hostedPeer = await steps.connect(
          world,
          "count-hosted",
          `${world.homeUrl}/graphql`,
          driveId,
        );
        peers.push(hostedPeer.peer);
        const countHosted = await eventually(
          "the cloud's counts equal the desktop's",
          async () => {
            hostedPeer.pull();
            const counts = await move.operationCount(hostedPeer.peer, ids);
            return counts.operations >= countA.operations ? counts : undefined;
          },
          REPLICATION_MS,
        );
        expect(countHosted).toEqual(countA);

        // 6. The owner signs SET_SWITCHBOARD; the desktop admits the cloud's bot and becomes its replica.
        const handedAt = Date.now();
        await (
          await owner.peer.client.write.execute(workspaceId, "main", [
            Workspace.actions.setSwitchboard({
              switchboard: cloud,
              at: new Date(handedAt).toISOString(),
            }),
          ])
        ).readable;
        await eventually(
          "the desktop's FINALIZE",
          async () => {
            move.pullAll(owner.peer);
            const finalized = await move.phase(
              world,
              a.url,
              workspaceId,
              "FINALIZE",
              world.homeUrl,
            );
            return finalized.errors === undefined ? finalized : undefined;
          },
          120_000,
        );
        // 7. FINALIZE on the cloud, once the change of bot has reached it.
        await eventually(
          "the cloud's FINALIZE",
          async () => {
            move.pullAll(owner.peer);
            const finalized = await move.phase(
              world,
              world.homeUrl,
              workspaceId,
              "FINALIZE",
              a.url,
            );
            return finalized.errors === undefined ? finalized : undefined;
          },
          REPLICATION_MS,
        );

        const after = await steps.readGlobal<{
          switchboard: { appKey: string };
          formerSwitchboards: { appKey: string; replacedAt: string }[];
        }>(owner, workspaceId);
        expect(after!.switchboard.appKey).toBe(world.hostedBotKey);
        expect(after!.formerSwitchboards.map((f) => f.appKey)).toContain(
          appKeyA,
        );

        // Issues that waited get their numbers from the cloud.
        const waitingKey = await eventually(
          "the waiting issue numbered by the cloud",
          () => keyOf(world.homeUrl, waiting),
          REPLICATION_MS,
        );
        expect(waitingKey).toBe("MV-6");
        await eventually(
          "the same number on the desktop",
          async () =>
            (await keyOf(a.url, waiting)) === "MV-6" ? true : undefined,
          REPLICATION_MS,
        );

        // The next issue is numbered by the cloud, and the desktop signs nothing as the bot.
        const next = await write("after the move");
        const nextKey = await eventually(
          "the next number from the cloud",
          async () => {
            move.pullAll(owner.peer);
            return keyOf(world.homeUrl, next);
          },
          REPLICATION_MS,
        );
        expect(nextKey).toBe("MV-7");
        await eventually(
          "the desktop's index follows the cloud",
          async () =>
            (await keyOf(a.url, next)) === "MV-7" ? true : undefined,
          REPLICATION_MS,
        );
        move.pullAll(owner.peer);
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        expect(
          await move.signedSince(owner.peer, [...ids, next], appKeyA, handedAt),
        ).toBe(0);
        expect(
          await move.signedSince(
            owner.peer,
            [waiting, next],
            world.hostedBotKey,
            handedAt,
          ),
        ).toBeGreaterThan(0);

        // The move is final.
        const late = await move.phase(
          world,
          world.homeUrl,
          workspaceId,
          "CANCEL",
          a.url,
        );
        expect(late.errors?.[0]?.extensions?.code).toBe("MOVE_FINAL");
      } finally {
        for (const peer of peers) await peer.stop();
        await owner.peer.stop();
      }
    },
  );

  it.fails(
    "leaves the desktop as owner with its jobs running when the move stops before SET_SWITCHBOARD",
    { tags: ["slow"], timeout: 1_500_000 },
    async () => {
      const { topologyWorld, eventually } = await import("./world.ts");
      const steps = await import("./replica-steps.ts");
      const move = await import("./move-steps.ts");
      const world = await topologyWorld();
      const { a } = world.desktops;
      const alice = a.owner;
      const slug = move.newSlug("stay");
      await steps.callIndex(
        world.homeUrl,
        alice,
        "mutation { createAccount { address } }",
      );
      const local = await move.desktopWorkspace(a, slug);
      const { workspaceId, driveId } = local;
      const keyOf = async (url: string, id: string) =>
        (await steps.rowsAt(url, alice, workspaceId)).find((r) => r.id === id)
          ?.key;
      const owner = await steps.connect(
        world,
        "stayer-connect",
        `${a.url}/graphql`,
        driveId,
      );
      try {
        const write = await steps.issueWriter(owner, local);
        const first = await write("before");
        await eventually("numbered", () => keyOf(a.url, first));
        await move.phase(world, world.homeUrl, workspaceId, "PREPARE", a.url);
        await move.phase(world, a.url, workspaceId, "FREEZE", world.homeUrl);
        const waiting = await write("during the freeze");
        await eventually(
          "the copy on the cloud",
          async () => {
            move.pullAll(owner.peer);
            if (!(await move.arrivedAtOwner(world, workspaceId))) return;
            return (await steps.rowsAt(world.homeUrl, alice, workspaceId))
              .length === 2
              ? true
              : undefined;
          },
          REPLICATION_MS,
        );

        // The desktop first: its CANCEL removes the carrying remotes, so the cloud's deletion of its copy stays there.
        const cancelled = await move.phase(
          world,
          a.url,
          workspaceId,
          "CANCEL",
          world.homeUrl,
        );
        expect(cancelled.errors).toBeUndefined();
        const cancelledCloud = await move.phase(
          world,
          world.homeUrl,
          workspaceId,
          "CANCEL",
          a.url,
        );
        expect(cancelledCloud.errors).toBeUndefined();

        const info = await steps.appKeyOf(a);
        const state = await steps.readGlobal<{
          switchboard: { appKey: string };
        }>(owner, workspaceId);
        expect(state!.switchboard.appKey).toBe(info);
        expect(await keyOf(world.homeUrl, first)).toBeFalsy();
        expect(
          await eventually("the waiting issue numbered", () =>
            keyOf(a.url, waiting),
          ),
        ).toBe("MV-2");
        const again = await write("resumed");
        expect(
          await eventually("the next number", () => keyOf(a.url, again)),
        ).toBe("MV-3");
        const reused = await steps.callIndex<{
          createWorkspace: { workspaceId: string };
        }>(
          world.homeUrl,
          alice,
          `mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId } }`,
          { slug },
        );
        expect(reused.errors).toBeUndefined();
      } finally {
        await owner.peer.stop();
      }
    },
  );
});
