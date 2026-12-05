/** @module-tag slow */
// 15 criterion 14 on the desktop host in CI mode: a seeded desktop is
// started by a release that finds the stores of another one. No previous
// build exists to install over (this is 1.0.0), so the "previous release" is
// the same build with `version.json` rewritten to 0.9.0. That proves the
// copy, the migration start and the data's survival across the starts, not
// that two different builds read each other's stores: the nightly test that
// builds the last `v*` tag starts once a second release exists, and
// installer-over-installer is on the release checklist. Five stack starts, so
// it runs locally and in the nightly `slow` job. Opt-in like stack.test.ts:
// `pnpm test:desktop` sets TICKET_LANDIA_STACK_TESTS=1.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ticket } from "../../document-models/ticket/index.js";
import { seedTracker } from "../../scripts/seed/tracker.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import {
  buildDesktopStack,
  freshDataDir,
  projectRoot,
  startDesktopStack,
  startPhRun,
  type DesktopStack,
} from "./stack.ts";
import { hostKeyRoute } from "./switchboard-client.ts";

const switchboardPort = Number(
  process.env.TICKET_LANDIA_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(
  process.env.TICKET_LANDIA_TEST_CONNECT_PORT ?? 16879,
);
const START = 180_000;

const running = (
  JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8")) as {
    version: string;
  }
).version;
const PREVIOUS = "0.9.0";
const BYTES = new TextEncoder().encode(
  `the attachment that must survive the upgrade ${randomUUID()}`,
);
const hash = createHash("sha256").update(BYTES).digest("hex");

type Seeded = {
  workspaceId: string;
  projectId: string;
  ticketId: string;
  key: string;
  comment: string;
};

async function waitFor<T>(
  read: () => Promise<T | undefined>,
  what: string,
  ms = 60_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

describe.skipIf(!process.env.TICKET_LANDIA_STACK_TESTS)(
  "installing a release over the previous one",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    const dataDir = freshDataDir("upgrade-install");
    const ticketLandia = path.join(dataDir, ".ph", "ticket-landia");
    const copy = path.join(ticketLandia, "previous", PREVIOUS);
    const options = () => ({
      switchboardPort,
      connectPort,
      dataDir,
      keepDataDir: true,
      renownUrl: renown.url,
    });
    const versionFile = path.join(ticketLandia, "version.json");
    const record = () =>
      JSON.parse(readFileSync(versionFile, "utf8")) as Record<string, unknown>;

    beforeAll(async () => {
      buildDesktopStack();
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      renown.account("owner");
    }, 600_000);
    afterAll(async () => {
      await renown?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }, 60_000);

    const reactor = async <T>(
      stack: DesktopStack,
      query: string,
      variables: Record<string, unknown> = {},
    ): Promise<T> => {
      const response = await fetch(`${stack.switchboardUrl}/graphql/r`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await owner.bearerToken()}`,
        },
        body: JSON.stringify({ query, variables }),
      });
      const body = (await response.json()) as {
        data?: T;
        errors?: unknown[];
      };
      if (!body.data || body.errors?.length)
        throw new Error(JSON.stringify(body.errors));
      return body.data;
    };

    async function claimAndDelegate(stack: DesktopStack) {
      const token = await owner.bearerToken();
      const claimed = await fetch(
        `${stack.switchboardUrl}/api/ticket-landia/bootstrap/claim`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            origin: stack.connectUrl,
          },
        },
      );
      expect(claimed.status).toBe(200);
      const started = await hostKeyRoute(
        stack.switchboardUrl,
        token,
        "start",
        stack.connectUrl,
      );
      await renown.approveConsole(started.body.approveUrl ?? "", owner.name);
      await waitFor(
        async () =>
          (await hostKeyRoute(stack.switchboardUrl, token, "status")).body
            .state === "delegated"
            ? true
            : undefined,
        "the host key delegation",
      );
    }

    /** A numbered ticket with a comment and an attachment, as the owner. */
    async function seed(stack: DesktopStack): Promise<Seeded> {
      await claimAndDelegate(stack);
      const { workspaceId, projectIds } = await seedTracker(
        { url: stack.switchboardUrl, owner, renown },
        { seed: 1514, tickets: 1, projects: 1, members: 0 },
      );
      const projectId = projectIds[0]!;
      const listed = await waitFor(async () => {
        const rows = await listTickets(stack, workspaceId, projectId);
        return rows[0]?.key ? rows[0] : undefined;
      }, "the numbered ticket");
      const comment = `a comment that must survive ${randomUUID()}`;
      const at = new Date().toISOString();
      const execute = (action: {
        id: string;
        type: string;
        timestampUtcMs: string;
        input: unknown;
        scope: string;
      }) =>
        reactor(
          stack,
          `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
          {
            id: listed.id,
            actions: [
              {
                id: action.id,
                type: action.type,
                timestampUtcMs: action.timestampUtcMs,
                input: action.input,
                scope: action.scope,
              },
            ],
          },
        );
      await execute(
        Ticket.actions.addComment({
          id: randomUUID(),
          body: comment,
          internal: false,
          at,
        } as never),
      );
      await execute(
        Ticket.actions.addAttachment({
          id: randomUUID(),
          ref: `attachment://v1:${hash}`,
          name: "survivor.txt",
          mimeType: "text/plain",
          sizeBytes: BYTES.length,
          at,
        } as never),
      );
      const headers = {
        authorization: `Bearer ${await owner.bearerToken()}`,
      };
      const reserved = await fetch(
        `${stack.switchboardUrl}/attachments/reservations`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({
            mimeType: "text/plain",
            fileName: "survivor.txt",
            clientHash: hash,
            sizeBytes: BYTES.length,
          }),
        },
      );
      expect(reserved.status).toBe(201);
      const { reservationId } = (await reserved.json()) as {
        reservationId: string;
      };
      const uploaded = await fetch(
        `${stack.switchboardUrl}/attachments/reservations/${reservationId}`,
        {
          method: "PUT",
          headers: { "content-type": "application/octet-stream", ...headers },
          body: BYTES as Uint8Array<ArrayBuffer>,
        },
      );
      expect(uploaded.status).toBe(200);
      return {
        workspaceId,
        projectId,
        ticketId: listed.id,
        key: listed.key!,
        comment,
      };
    }

    async function listTickets(
      stack: DesktopStack,
      workspaceId: string,
      projectId: string,
    ) {
      const response = await fetch(
        `${stack.switchboardUrl}/graphql/ticket-landia`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${await owner.bearerToken()}`,
          },
          body: JSON.stringify({
            query: `query ($w: PHID!, $p: PHID) {
              listTickets(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }, first: 10) {
                rows { id key }
              }
            }`,
            variables: { w: workspaceId, p: projectId },
          }),
        },
      );
      const body = (await response.json()) as {
        data?: { listTickets: { rows: { id: string; key: string | null }[] } };
      };
      return body.data?.listTickets.rows ?? [];
    }

    /** Asserts the ticket, its comment, and the attachment's bytes read back. */
    async function expectDataIntact(stack: DesktopStack, seeded: Seeded) {
      const rows = await waitFor(async () => {
        const found = await listTickets(
          stack,
          seeded.workspaceId,
          seeded.projectId,
        );
        return found.length > 0 ? found : undefined;
      }, "the ticket in the read model");
      expect(rows).toEqual([{ id: seeded.ticketId, key: seeded.key }]);
      const { document } = await reactor<{
        document: {
          document: {
            state: {
              global: {
                comments: { body: string }[];
                attachments: { ref: string }[];
              };
            };
          };
        };
      }>(
        stack,
        `query ($id: String!) { document(identifier: $id) { document { state } } }`,
        { id: seeded.ticketId },
      );
      const { comments, attachments } = document.document.state.global;
      expect(comments.map((c) => c.body)).toEqual([seeded.comment]);
      expect(attachments.map((a) => a.ref)).toEqual([
        `attachment://v1:${hash}`,
      ]);
      const download = await fetch(
        `${stack.switchboardUrl}/attachments/${hash}?documentId=${seeded.ticketId}`,
        { headers: { authorization: `Bearer ${await owner.bearerToken()}` } },
      );
      expect(download.status).toBe(200);
      expect(new Uint8Array(await download.arrayBuffer())).toEqual(BYTES);
    }

    // AC 15-14
    it(
      "keeps every ticket, comment and attachment, migrates at the first start and keeps a copy until the next successful one",
      async () => {
        let seeded: Seeded;
        let stack = await startDesktopStack(options());
        try {
          seeded = await seed(stack);
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
        expect(record()).toEqual({
          version: running,
          lastGoodVersion: running,
        });
        expect(existsSync(path.join(ticketLandia, "previous"))).toBe(false);

        // The previous release's last start.
        writeFileSync(
          versionFile,
          JSON.stringify({ version: PREVIOUS, lastGoodVersion: PREVIOUS }),
        );

        // A start that dies after the copy and before it is ready keeps it.
        const dying = await startPhRun({
          args: [
            "desktop",
            "--switchboard-port",
            String(switchboardPort),
            "--connect-port",
            String(connectPort),
          ],
          readyUrls: [],
          dataDir,
          env: {
            TICKET_LANDIA_CONNECT_PORT: String(connectPort),
            RENOWN_URL: renown.url,
          },
        });
        await waitFor(
          async () =>
            dying.log().includes('"event":"stores_copied"') ? true : undefined,
          "the copy of the stores",
          START,
        );
        await dying.stop();
        expect(dying.log()).not.toContain('"event":"upgrade_succeeded"');
        expect(record()).toMatchObject({
          version: PREVIOUS,
          pendingUpgrade: { from: PREVIOUS, to: running },
        });
        expect(existsSync(path.join(copy, "reactor-storage"))).toBe(true);
        expect(existsSync(path.join(copy, "read-storage"))).toBe(true);
        writeFileSync(path.join(copy, "marker"), "made before the crash");

        // The first complete start of the new release: data intact, copy kept.
        stack = await startDesktopStack(options());
        try {
          expect(stack.log()).not.toContain('"event":"stores_copied"');
          expect(stack.log()).toContain('"event":"upgrade_succeeded"');
          expect(readFileSync(path.join(copy, "marker"), "utf8")).toBe(
            "made before the crash",
          );
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
        expect(record()).toEqual({
          version: running,
          lastGoodVersion: running,
        });
        expect(existsSync(copy)).toBe(true);

        // The next start removes the copy; the data is still there.
        stack = await startDesktopStack(options());
        try {
          expect(stack.log()).toContain('"event":"previous_stores_removed"');
          expect(existsSync(path.join(ticketLandia, "previous"))).toBe(false);
          await expectDataIntact(stack, seeded);
        } finally {
          await stack.stop();
        }
      },
      6 * START,
    );
  },
);
