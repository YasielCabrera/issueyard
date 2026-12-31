// A desktop stack seeded as its owner: a claimed install with a delegated
// host key, and a numbered issue with a comment and an attachment. Shared by
// the stack tests that restart or restore a desktop (15 criteria 14 and 21).
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { seedTracker } from "../../scripts/seed/tracker.js";
import { download, hashOf, uploadBytes } from "../harness/attachments.ts";
import { postGraphql } from "../harness/graphql.ts";
import type { RenownDouble, TestIdentity } from "../harness/renown/index.ts";
import type { DesktopStack } from "./stack.ts";
import {
  claimAndDelegate as claimAsOwner,
  switchboardGraphql,
} from "./switchboard-client.ts";

export const BYTES = new TextEncoder().encode(
  `the attachment that must survive the upgrade ${randomUUID()}`,
);
export const hash = hashOf(BYTES);

export type Seeded = {
  workspaceId: string;
  driveId: string;
  projectId: string;
  issueId: string;
  key: string;
  comment: string;
};

export async function waitFor<T>(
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

/** The seeding and checks, as `owner` with `renown`'s double, both read when called. */
export function seededDesktop(people: {
  renown: () => RenownDouble;
  owner: () => TestIdentity;
}) {
  const reactor = async <T>(
    stack: DesktopStack,
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> => {
    const token = await people.owner().bearerToken();
    return switchboardGraphql(stack.switchboardUrl, token).query<T>(
      query,
      variables,
    );
  };

  const claimAndDelegate = (stack: DesktopStack) =>
    claimAsOwner(stack, people.renown(), people.owner());

  /** A numbered issue with a comment and an attachment, as the owner. */
  async function seed(stack: DesktopStack): Promise<Seeded> {
    await claimAndDelegate(stack);
    const { workspaceId, driveId, projectIds } = await seedTracker(
      {
        url: stack.switchboardUrl,
        owner: people.owner(),
        renown: people.renown(),
      },
      { seed: 1514, issues: 1, projects: 1, members: 0 },
    );
    const projectId = projectIds[0];
    const listed = await waitFor(async () => {
      const rows = await listIssues(stack, workspaceId, projectId);
      return rows[0]?.key ? rows[0] : undefined;
    }, "the numbered issue");
    const comment = `a comment that must survive ${randomUUID()}`;
    const at = new Date().toISOString();
    const { execute } = switchboardGraphql(
      stack.switchboardUrl,
      await people.owner().bearerToken(),
    );
    await execute(
      listed.id,
      Issue.actions.addComment({
        id: randomUUID(),
        body: comment,
        internal: false,
        at,
      }),
    );
    await execute(
      listed.id,
      Issue.actions.addAttachment({
        id: randomUUID(),
        ref: `attachment://v1:${hash}`,
        name: "survivor.txt",
        mimeType: "text/plain",
        sizeBytes: BYTES.length,
        at,
      } as never),
    );
    await uploadBytes(stack.switchboardUrl, people.owner(), BYTES, {
      mimeType: "text/plain",
      fileName: "survivor.txt",
    });
    return {
      workspaceId,
      driveId,
      projectId,
      issueId: listed.id,
      key: listed.key!,
      comment,
    };
  }

  async function listIssues(
    stack: DesktopStack,
    workspaceId: string,
    projectId: string,
  ) {
    const { body } = await postGraphql<{
      listIssues: { rows: { id: string; key: string | null }[] };
    }>(
      `${stack.switchboardUrl}/graphql/issueyard`,
      `query ($w: PHID!, $p: PHID) {
        listIssues(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }, first: 10) {
          rows { id key }
        }
      }`,
      { w: workspaceId, p: projectId },
      { token: await people.owner().bearerToken() },
    );
    return body.data?.listIssues.rows ?? [];
  }

  /** Asserts the issue, its comment, and the attachment's bytes read back. */
  async function expectDataIntact(stack: DesktopStack, seeded: Seeded) {
    const rows = await waitFor(async () => {
      const found = await listIssues(
        stack,
        seeded.workspaceId,
        seeded.projectId,
      );
      return found.length > 0 ? found : undefined;
    }, "the issue in the read model");
    expect(rows).toEqual([{ id: seeded.issueId, key: seeded.key }]);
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
      { id: seeded.issueId },
    );
    const { comments, attachments } = document.document.state.global;
    expect(comments.map((c) => c.body)).toEqual([seeded.comment]);
    expect(attachments.map((a) => a.ref)).toEqual([`attachment://v1:${hash}`]);
    const downloaded = await download(
      stack.switchboardUrl,
      people.owner(),
      BYTES,
      seeded.issueId,
    );
    expect(downloaded.status).toBe(200);
    expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(BYTES);
  }

  return { reactor, claimAndDelegate, seed, listIssues, expectDataIntact };
}
