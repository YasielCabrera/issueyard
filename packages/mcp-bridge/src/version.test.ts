// Where the bridge reports its version, it reports CLIENT_VERSION, so a build
// that scripts/stamp-version.ts stamped with X sends X (10 "The bridge").
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentClient,
  CLIENT_VERSION_HEADER,
  agentCrypto,
  updateRequired,
} from "../../agent-client/src/index.js";
import type * as Version from "../../agent-client/src/version.js";
import { openPairing } from "./flow.js";
import { serveStdio } from "./serve.js";

const STAMPED = "9.8.7";

vi.mock("../../agent-client/src/version.js", async (original) => ({
  ...(await original<typeof Version>()),
  CLIENT_VERSION: "9.8.7",
}));

afterEach(() => vi.unstubAllGlobals());

/** Answers every request with `body`, and records them. */
function stubFetch(body: unknown) {
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body)),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const headerOf = (init: RequestInit | undefined) =>
  (init?.headers as Record<string, string> | undefined)?.[
    CLIENT_VERSION_HEADER
  ];

describe("a bridge stamped with a release version", () => {
  // AC 10-59
  it("names it as its serverInfo.version", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let text = "";
    output.on("data", (chunk: Buffer) => (text += chunk.toString()));
    const served = serveStdio(
      { listTools: () => Promise.resolve([]), callTool: vi.fn() },
      { input, output },
    );
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`,
    );
    await vi.waitFor(() => expect(text).toContain("\n"));
    const answer = JSON.parse(text.split("\n")[0]) as {
      result: { serverInfo: { version: string } };
    };
    expect(answer.result.serverInfo.version).toBe(STAMPED);
    input.end();
    await served;
  });

  // AC 10-59
  it("sends it when it pairs, and names it when the server needs a newer one", async () => {
    const fetch = stubFetch({
      pairingId: "p1",
      data: { publicServerInfo: { minimumClientVersion: "9.8.8" } },
    });
    const opened = await openPairing("https://example.test", {
      code: "abcd",
      label: "Agent",
    });
    expect(opened).toMatchObject({ pairingId: "p1" });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://example.test/api/issueyard/agents/pair");
    expect(headerOf(init)).toBe(STAMPED);
    expect(JSON.parse(init?.body as string)).toMatchObject({
      clientVersion: STAMPED,
    });
    expect(await updateRequired("https://example.test")).toContain(
      `needs issueyard-mcp 9.8.8 or newer and this is ${STAMPED}.`,
    );
  });

  // AC 10-59
  it("sends it in the version header of every tool call", async () => {
    const fetch = stubFetch({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [], structuredContent: { slug: "acme" } },
    });
    const { keys } = await agentCrypto();
    const workspace = {
      id: "w1",
      name: "Acme",
      slug: "acme",
      access: "issues" as const,
      projects: [],
    };
    const client = await AgentClient.open(
      { configDir: "unused" },
      {
        serverUrl: "https://example.test",
        agentId: "a1",
        address: "0xabc",
        workspaces: [workspace],
        key: keys,
        keyAccount: "https://example.test#agent",
        pairedAt: "2026-12-10T00:00:00.000Z",
        path: "unused",
      },
      workspace,
    );
    await client.callTool("iy_workspace_get", {});
    const calls = fetch.mock.calls.filter(([url]) => url.endsWith("/mcp"));
    expect(calls.length).toBeGreaterThan(0);
    for (const [, init] of calls) expect(headerOf(init)).toBe(STAMPED);
  });
});
