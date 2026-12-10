/** @module-tag slow */
// 10 criterion 18 on the desktop host in CI mode: a paired bridge keeps its
// stored URL because the Switchboard never moves off its pinned port. Three
// stack starts, so it runs locally and in the nightly `slow` job. Opt-in like
// stack.test.ts: `pnpm test:desktop` sets ISSUEYARD_STACK_TESTS=1.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agentCrypto,
  AgentClient,
  claimPairing,
  fingerprint,
  loadConnections,
  pollPairing,
  saveConnection,
  type Connection,
} from "../../packages/agent-client/src/index.ts";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import {
  buildDesktopStack,
  freshDataDir,
  StackStartError,
  startDesktopStack,
  type DesktopStack,
} from "./stack.ts";
import { hostKeyRoute } from "./switchboard-client.ts";

const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879);
const START = 180_000;

/** Whether a TCP connection to `127.0.0.1:port` succeeds. */
function reachable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port, timeout: 2000 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function graphql<T>(
  stack: DesktopStack,
  token: string,
  query: string,
  variables = {},
) {
  const response = await fetch(`${stack.switchboardUrl}/graphql/issueyard`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T; errors?: unknown[] };
  if (!body.data || body.errors?.length)
    throw new Error(JSON.stringify(body.errors));
  return body.data;
}

describe.skipIf(!process.env.ISSUEYARD_STACK_TESTS)(
  "a paired bridge on the desktop",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    const dataDir = freshDataDir("agent-port");
    const configDir = mkdtempSync(path.join(tmpdir(), "iy-agent-port-"));

    beforeAll(async () => {
      buildDesktopStack();
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      renown.account("owner");
    }, 600_000);

    afterAll(async () => {
      await renown?.stop();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(configDir, { recursive: true, force: true });
    });

    // AC 10-18
    it(
      "reaches the MCP route at its stored URL after the stack restarts on the freed pinned port",
      async () => {
        const ports = {
          switchboardPort,
          connectPort,
          dataDir,
          keepDataDir: true,
          renownUrl: renown.url,
        };
        let stack = await startDesktopStack(ports);
        let connection: Connection | undefined;
        let keys;
        try {
          const token = await owner.bearerToken();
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
          await renown.approveConsole(
            started.body.approveUrl ?? "",
            owner.name,
          );
          for (let i = 0; i < 60; i++) {
            if (
              (await hostKeyRoute(stack.switchboardUrl, token, "status")).body
                .state === "delegated"
            )
              break;
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          await graphql(stack, token, "mutation { createAccount { address } }");
          const { createWorkspace } = await graphql<{
            createWorkspace: { workspaceId: string };
          }>(
            stack,
            token,
            `
              mutation {
                createWorkspace(input: { name: "Acme", slug: "acme" }) {
                  workspaceId
                }
              }
            `,
          );
          const pairings = await fetch(
            `${stack.switchboardUrl}/api/issueyard/agents/pairings`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
                authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ label: "Claude Code on desk" }),
            },
          );
          expect(pairings.status).toBe(201);
          const { pairingId, code } = (await pairings.json()) as {
            pairingId: string;
            code: string;
          };
          const generated = await agentCrypto();
          keys = generated.keys;
          // The bridge stores the bare server URL it paired with.
          const claim = await claimPairing(stack.switchboardUrl, {
            code,
            did: generated.crypto.did,
            client: "issueyard-mcp",
            clientVersion: "test",
          });
          expect("pairingId" in claim).toBe(true);
          await renown.issue(
            owner.wallet,
            generated.crypto.did,
            "issueyard-mcp",
          );
          await graphql(
            stack,
            token,
            `
              mutation ($input: ApproveAgentInput!) {
                approveAgent(input: $input) {
                  id
                }
              }
            `,
            {
              input: {
                pairingId,
                fingerprint: fingerprint(generated.crypto.did),
                grants: [
                  {
                    workspaceId: createWorkspace.workspaceId,
                    access: "ISSUES",
                    mayPostToGitHub: false,
                  },
                ],
              },
            },
          );
          const poll = await pollPairing(stack.switchboardUrl, pairingId);
          if (poll.status !== "approved") throw new Error(poll.status);
          await saveConnection(
            { configDir },
            {
              serverUrl: stack.switchboardUrl,
              agentId: poll.agentId,
              address: poll.address,
              workspaces: poll.workspaces,
              pairedAt: new Date().toISOString(),
            },
            keys,
          );
          [connection] = loadConnections({ configDir });
        } finally {
          await stack.stop();
        }

        // With the port held, the stack fails rather than moving to another
        // port (15 criterion 4 checks the message on a fresh install).
        const held = new Set<Socket>();
        const squatter: Server = createServer((socket) => held.add(socket));
        await new Promise<void>((resolve) =>
          squatter.listen(switchboardPort, "127.0.0.1", resolve),
        );
        try {
          const failed = await startDesktopStack(ports).then(
            (running) => running.stop().then(() => undefined),
            (error: unknown) => error,
          );
          expect(failed).toBeInstanceOf(StackStartError);
          expect(await reachable(switchboardPort + 1)).toBe(false);
        } finally {
          for (const socket of held) socket.destroy();
          await new Promise((resolve) => squatter.close(resolve));
        }

        stack = await startDesktopStack(ports);
        try {
          expect(stack.switchboardUrl).toBe(connection.serverUrl);
          const client = await AgentClient.open(
            { configDir },
            connection,
            connection.workspaces[0],
          );
          const answer = await client.callTool("iy_workspace_get", {});
          expect(answer.isError).toBeFalsy();
          expect(answer.structuredContent).toMatchObject({ slug: "acme" });
        } finally {
          await stack.stop();
        }
      },
      3 * START,
    );
  },
);
