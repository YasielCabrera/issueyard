// A desktop stack seeded as its owner: a claimed install with a delegated
// host key, and a numbered issue with a comment and an attachment. Shared by
// the stack tests that restart or restore a desktop (15 criteria 14 and 21).
import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import { seedTracker } from "../../scripts/seed/tracker.js";
import type { RenownDouble, TestIdentity } from "../harness/renown/index.ts";
import type { DesktopStack } from "./stack.ts";
import { hostKeyRoute } from "./switchboard-client.ts";

export const BYTES = new TextEncoder().encode(
  `the attachment that must survive the upgrade ${randomUUID()}`,
);
export const hash = createHash("sha256").update(BYTES).digest("hex");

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
    const response = await fetch(`${stack.switchboardUrl}/graphql/r`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await people.owner().bearerToken()}`,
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
    const token = await people.owner().bearerToken();
    const claimed = await fetch(
      `${stack.switchboardUrl}/api/issueyard/bootstrap/claim`,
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
    await people
      .renown()
      .approveConsole(started.body.approveUrl ?? "", people.owner().name);
    await waitFor(
      async () =>
        (await hostKeyRoute(stack.switchboardUrl, token, "status")).body
          .state === "delegated"
          ? true
          : undefined,
      "the host key delegation",
    );
  }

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
      Issue.actions.addComment({
        id: randomUUID(),
        body: comment,
        internal: false,
        at,
      }),
    );
    await execute(
      Issue.actions.addAttachment({
        id: randomUUID(),
        ref: `attachment://v1:${hash}`,
        name: "survivor.txt",
        mimeType: "text/plain",
        sizeBytes: BYTES.length,
        at,
      } as never),
    );
    const headers = {
      authorization: `Bearer ${await people.owner().bearerToken()}`,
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
        body: BYTES,
      },
    );
    expect(uploaded.status).toBe(200);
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
    const response = await fetch(`${stack.switchboardUrl}/graphql/issueyard`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${await people.owner().bearerToken()}`,
      },
      body: JSON.stringify({
        query: `query ($w: PHID!, $p: PHID) {
            listIssues(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }, first: 10) {
              rows { id key }
            }
          }`,
        variables: { w: workspaceId, p: projectId },
      }),
    });
    const body = (await response.json()) as {
      data?: { listIssues: { rows: { id: string; key: string | null }[] } };
    };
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
    const download = await fetch(
      `${stack.switchboardUrl}/attachments/${hash}?documentId=${seeded.issueId}`,
      {
        headers: {
          authorization: `Bearer ${await people.owner().bearerToken()}`,
        },
      },
    );
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(BYTES);
  }

  return { reactor, claimAndDelegate, seed, listIssues, expectDataIntact };
}
