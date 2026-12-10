// iy_issue_create_many of 10 through the agent client the bridge runs,
// against an in-process Switchboard with the hosted auth settings. Its own
// file so tests/api/agent-tools.test.ts stays inside its CI shard's budget.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import type { TestIdentity } from "../harness/renown/index.js";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { DB as GatewayDB } from "../../processors/agent-gateway/schema.js";
import {
  errorOf,
  pairAgent,
  structured,
  useRenownDouble,
  type PairedAgent,
} from "../harness/agents/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

type Summary = {
  id: string;
  ref: string;
  title: string;
  status: { id: string; name: string; category: string };
  agent?: { label: string };
  linkCount: number;
};
type WriteResult = {
  issue: Summary;
  applied: { operation: string; documentId: string }[];
  failed: {
    operation: string;
    documentId: string;
    code: string;
    message: string;
  }[];
};

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
const agents: PairedAgent[] = [];

async function paired(
  member: TestIdentity,
  options: Parameters<typeof pairAgent>[3] = {},
) {
  const made = await pairAgent(tracker, workspace, member, options);
  agents.push(made);
  return made;
}

async function globalState<T>(id: string): Promise<T> {
  const document = await tracker.switchboard.client.read.get(id);
  return (document.state as unknown as { global: T }).global;
}

beforeAll(async () => {
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
}, 240_000);

afterAll(async () => {
  for (const made of agents) made.dispose();
  restore?.();
  await tracker?.stop();
}, 30_000);

describe("many issues in one call", () => {
  type Many = {
    results: {
      index: number;
      issue?: Summary & { externalRef?: string };
      existing?: boolean;
      error?: {
        code: string;
        message: string;
        details: Record<string, unknown>;
      };
    }[];
    applied: { index: number; operation: string; documentId: string }[];
    failed: { index: number; code: string; message: string }[];
  };
  // Each its own write bucket: `limited` spends all of its own.
  let importer: PairedAgent;
  let mixed: PairedAgent;
  let limited: PairedAgent;
  const gatewayDb = async () => {
    const { api } = tracker.switchboard.handle as unknown as {
      api: { relationalDb: IRelationalDb };
    };
    return api.relationalDb.createNamespace<GatewayDB>("AgentGateway");
  };
  const prepared = async () =>
    (
      await (
        await gatewayDb()
      )
        .selectFrom("prepared_writes")
        .select("prepare_id")
        .execute()
    ).length;
  const operationCount = async (id: string) =>
    (
      await tracker.switchboard.client.read.getOperations(id, {
        branch: "main",
        scopes: ["global"],
      })
    ).results.length;

  beforeAll(async () => {
    await tracker.createProject(alice, workspace, "MN");
    importer = await paired(alice, { label: "Importer" });
    mixed = await paired(alice);
    limited = await paired(alice);
  }, 60_000);

  // AC 10-54
  it("create 25 issues, and the same call again finds them and writes nothing", async () => {
    const items = Array.from({ length: 25 }, (_, index) => ({
      title: `Finding ${index}`,
      project: "MN",
      description: `Body of finding ${index}.`,
      externalRef: `audit:F-${index}`,
    }));
    const first = structured<Many>(
      await importer.client.callTool("iy_issue_create_many", { items }),
    );
    expect(first.failed).toEqual([]);
    expect(first.results.map((entry) => entry.index)).toEqual(
      items.map((_, index) => index),
    );
    expect(
      first.results.map((entry) => [
        entry.existing,
        entry.issue?.title,
        entry.issue?.externalRef,
      ]),
    ).toEqual(items.map((item) => [false, item.title, item.externalRef]));
    expect(new Set(first.applied.map((entry) => entry.index)).size).toBe(25);
    const ids = first.results.map((entry) => entry.issue!.id);
    expect(new Set(ids).size).toBe(25);
    // The results don't wait for numbers, so count operations once they landed.
    await until(
      () =>
        Promise.all(
          ids.map((id) => globalState<{ number: number | null }>(id)),
        ),
      (states) => states.every((state) => state.number != null),
      10_000,
    );

    const batches = await prepared();
    const operations = await Promise.all(ids.map(operationCount));
    const again = structured<Many>(
      await importer.client.callTool("iy_issue_create_many", { items }),
    );
    expect(again).toMatchObject({ applied: [], failed: [] });
    expect(
      again.results.map((entry) => [entry.existing, entry.issue?.id]),
    ).toEqual(ids.map((id) => [true, id]));
    expect(await prepared()).toBe(batches);
    expect(await Promise.all(ids.map(operationCount))).toEqual(operations);
  }, 60_000);

  // AC 10-55
  it("fail an item alone, and give each item its own files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "iy-many-"));
    const files = ["one", "two"].map((name, at) => {
      const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, at + 1]);
      const path = join(dir, `${name}.png`);
      writeFileSync(path, bytes);
      return { path, hash: createHash("sha256").update(bytes).digest("hex") };
    });
    const many = structured<Many>(
      await mixed.client.callTool("iy_issue_create_many", {
        items: [
          {
            title: "First file",
            project: "MN",
            description: "![](attachment-alias://shot)",
            attachments: [{ path: files[0].path, alias: "shot" }],
          },
          { title: "Bad label", project: "MN", labels: ["No such label"] },
          {
            title: "Second file",
            project: "MN",
            description: "![](attachment-alias://shot)",
            attachments: [{ path: files[1].path, alias: "shot" }],
            externalRef: "audit:dup",
          },
          { title: "Same ref", project: "MN", externalRef: "audit:dup" },
          {
            title: "Outside",
            project: "MN",
            attachments: [{ path: "/etc/hosts" }],
          },
        ],
      }),
    );
    expect(many.results.map((entry) => entry.error?.code ?? "ok")).toEqual([
      "ok",
      "invalid_input",
      "ok",
      "invalid_input",
      "invalid_input",
    ]);
    expect(many.results[1].error?.details).toMatchObject({ field: "labels" });
    expect(many.results[3].error?.details).toEqual({ field: "externalRef" });
    expect(many.results[4].error?.details).toMatchObject({
      field: "attachments",
    });
    expect(many.failed.map((entry) => entry.index)).toEqual([1, 3, 4]);
    for (const [at, index] of [0, 2].entries()) {
      const state = await globalState<{ description: string }>(
        many.results[index].issue!.id,
      );
      expect(state.description).toBe(`![](attachment://v1:${files[at].hash})`);
    }

    // Nothing to sign: the route answers, and the bridge adds the item it failed.
    const again = structured<Many>(
      await mixed.client.callTool("iy_issue_create_many", {
        items: [
          {
            title: "Outside",
            project: "MN",
            attachments: [{ path: "/etc/hosts" }],
          },
          { title: "Same ref", project: "MN", externalRef: "audit:dup" },
        ],
      }),
    );
    expect(
      again.results.map((entry) => [
        entry.index,
        entry.error?.code,
        entry.existing,
        entry.issue?.id,
      ]),
    ).toEqual([
      [0, "invalid_input", undefined, undefined],
      [1, undefined, true, many.results[2].issue!.id],
    ]);
    expect(again.failed.map((entry) => entry.index)).toEqual([0]);
  }, 60_000);

  // AC 10-56
  it("refuse a request over 1 MiB and create nothing", async () => {
    const batches = await prepared();
    const items = Array.from({ length: 5 }, (_, index) => ({
      title: `Huge ${index}`,
      project: "MN",
      description: "x".repeat(220_000),
    }));
    const refused = errorOf(
      await mixed.client.callTool("iy_issue_create_many", { items }),
    );
    expect(refused).toMatchObject({
      code: "invalid_input",
      details: { field: "items" },
    });
    expect(refused.message).toContain("Split it");
    const raw = await mixed.rpc("tools/call", {
      name: "iy_issue_create_many",
      arguments: { items },
    });
    expect(raw.status).toBe(413);
    // Any other call the bridge finds too large gets the same message.
    expect(
      errorOf(
        await mixed.client.callTool("iy_issue_create", {
          title: "Huge",
          project: "MN",
          description: "x".repeat(1_100_000),
        }),
      ),
    ).toEqual({
      code: "invalid_input",
      message: refused.message,
      details: { field: "arguments" },
    });
    expect(await prepared()).toBe(batches);
  }, 30_000);

  // AC 10-56
  it("refuse a call of the wrong shape in the bridge, before any upload", async () => {
    const dir = mkdtempSync(join(tmpdir(), "iy-many-shape-"));
    const path = join(dir, "shot.png");
    writeFileSync(path, Uint8Array.from([0x89, 0x50, 0x4e, 0x47]));
    const withFile = {
      title: "With file",
      project: "MN",
      attachments: [{ path }],
    };
    const sent = vi.spyOn(globalThis, "fetch");
    try {
      for (const items of [
        [],
        Array.from({ length: 26 }, () => withFile),
        [withFile, "not an object"],
      ])
        expect(
          errorOf(
            await mixed.client.callTool("iy_issue_create_many", { items }),
          ),
        ).toMatchObject({ code: "invalid_input" });
      expect(sent).not.toHaveBeenCalled();
    } finally {
      sent.mockRestore();
    }
  });

  // AC 10-57
  it("refuse a call from a bridge that can't sign its batches", async () => {
    const old = await paired(alice);
    const batches = await prepared();
    const items = Array.from({ length: 25 }, (_, index) => ({
      title: `Unsigned ${index}`,
      project: "MN",
      labels: ["No such label"],
    }));
    for (let call = 0; call < 3; call++) {
      const raw = await old.rpc("tools/call", {
        name: "iy_issue_create_many",
        arguments: { items },
      });
      const result = (raw.body.result ?? {}) as {
        isError?: boolean;
        structuredContent?: { code: string; message: string };
      };
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        code: "invalid_input",
      });
      expect(result.structuredContent?.message).toContain("Update Issueyard");
    }
    expect(await prepared()).toBe(batches);
    // 75 refused items took no writes: the bridge's call of 25 still fits.
    expect(
      errorOf(await old.client.callTool("iy_issue_create_many", { items })),
    ).toMatchObject({
      code: "invalid_input",
      details: { results: expect.any(Array) as unknown },
    });
  }, 30_000);

  // AC 10-57
  it("take one write per item, all or none", async () => {
    const issue = structured<WriteResult>(
      await limited.client.callTool("iy_issue_create", {
        title: "Spender",
        project: "MN",
      }),
    ).issue;
    for (let call = 2; call <= 50; call++)
      await limited.rpc("tools/call", {
        name: "iy_issue_set_agent",
        arguments: { issue: issue.id, working: true },
      });
    const batches = await prepared();
    const unlabeled = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        title: `Over ${index}`,
        project: "MN",
        labels: ["No such label"],
      }));
    expect(
      errorOf(
        await limited.client.callTool("iy_issue_create_many", {
          items: unlabeled(11),
        }),
      ),
    ).toMatchObject({ code: "rate_limited", details: { bucket: "writes" } });
    expect(await prepared()).toBe(batches);
    // Ten fit; each fails on its label and still counts.
    expect(
      errorOf(
        await limited.client.callTool("iy_issue_create_many", {
          items: unlabeled(10),
        }),
      ),
    ).toMatchObject({
      code: "invalid_input",
      details: { results: expect.any(Array) as unknown },
    });
    expect(
      errorOf(
        await limited.client.callTool("iy_issue_set_agent", {
          issue: issue.id,
          working: false,
        }),
      ),
    ).toMatchObject({ code: "rate_limited" });
  }, 60_000);
});
