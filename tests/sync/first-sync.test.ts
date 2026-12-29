// A member's first sync of an organization, with the owner's patched poll and
// a stock client. Without the patch the owner loses the operations below an
// acknowledged one, and a new document can end up with an empty state.
import { randomUUID } from "node:crypto";
import type { IReactorClient } from "@powerhousedao/reactor";
import { DriveCollectionId } from "@powerhousedao/reactor";
import { reactorDriveDocumentModelModule } from "@powerhousedao/reactor-drive";
import type { DocumentOf } from "document-model";
import { expect, it } from "vitest";
import * as models from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
import { startTracker, until } from "../harness/tracker/index.js";
import {
  startClientPeer,
  switchboardSyncManager,
} from "../harness/two-reactors/index.js";

const documentModels = [
  reactorDriveDocumentModelModule,
  ...Object.entries(models).flatMap(([name, model]) =>
    /V\d+$/.test(name) ? [model] : [],
  ),
];
const ISSUES = 12;
type Poll = {
  data?: { pollSyncEnvelopes?: { envelopes: unknown[] } | null };
};

async function titleOf(client: IReactorClient, id: string) {
  const issue = await client.read
    .get<DocumentOf<typeof Issue>>(id)
    .catch(() => undefined);
  // The creation can land before the first operation with a global state.
  const state = issue?.state as { global?: { title: string } } | undefined;
  return state?.global?.title;
}

it.each([
  { name: "responses are lost on the way", lost: 2 },
  { name: "the owner's queue is cut and others edit meanwhile", limit: 100 },
])(
  "gives a new member every issue when $name",
  async ({ lost = 0, limit }) => {
    const tracker = await startTracker();
    try {
      if (limit)
        (
          Reflect.get(
            switchboardSyncManager(tracker.switchboard),
            "config",
          ) as {
            maxHeldOperationsPerRemote: number;
          }
        ).maxHeldOperationsPerRemote = limit;
      const alice = await tracker.identity("alice");
      const bob = await tracker.identity("bob");
      const workspace = await tracker.createWorkspace(alice, "south");
      const project = await tracker.createProject(alice, workspace, "APP");
      const titles = Array.from({ length: ISSUES }, (_, i) => `Issue ${i}`);
      const ids: string[] = [];
      for (const title of titles)
        ids.push(await tracker.createIssue(workspace, project, title));
      await tracker.addMember(workspace, bob);

      let pages = 0;
      const fetchFn: typeof fetch = async (input, init) => {
        const response = await fetch(input, init);
        if (
          typeof init?.body !== "string" ||
          !init.body.includes("PollSyncEnvelopes")
        )
          return response;
        const { data } = (await response.clone().json()) as Poll;
        if (data?.pollSyncEnvelopes?.envelopes.length && ++pages <= lost)
          throw new TypeError("The response was lost");
        return response;
      };
      const peer = await startClientPeer({
        name: "bob",
        identity: bob,
        renown: tracker.renown,
        switchboard: tracker.switchboard,
        documentModels,
      });
      try {
        await peer.syncManager.add(
          "owner",
          DriveCollectionId.forDrive(workspace.driveId),
          {
            type: "gql",
            parameters: {
              url: tracker.switchboard.graphqlUrl,
              fetchFn,
              retryBaseDelayMs: 50,
              retryMaxDelayMs: 250,
            },
          },
        );
        const received = await until(
          async () => {
            if (limit)
              await tracker.switchboard.client.write.execute(ids[0], "main", [
                Issue.actions.addComment({
                  id: randomUUID(),
                  body: "Still here",
                  parentId: null,
                  internal: false,
                  at: new Date().toISOString(),
                }),
              ]);
            return Promise.all(ids.map((id) => titleOf(peer.client, id)));
          },
          (found) => found.every((title, i) => title === titles[i]),
          40_000,
        );
        expect(received).toEqual(titles);
        expect(pages).toBeGreaterThan(2);
        for (const id of ids) {
          const { results } = await peer.client.read.getOperations(id);
          const created = results.filter(
            (operation) => operation.action.type === "CREATE_DOCUMENT",
          );
          expect(created).toHaveLength(1);
        }
      } finally {
        // peer.stop() removes only the connections it made itself.
        await peer.syncManager.remove("owner").catch(() => undefined);
        await peer.stop();
      }
    } finally {
      await tracker.stop();
    }
  },
  90_000,
);
