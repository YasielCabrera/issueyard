/** @module-tag slow */
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { fakeClient } from "../harness/agents/fake-client.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.ts";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import {
  buildDesktopStack,
  freshDataDir,
  startDesktopStack,
  type DesktopStack,
} from "./stack.ts";
import { hostKeyRoute } from "./switchboard-client.ts";

const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
const connectPort = Number(process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879);
const DEVICE_IP = "100.64.0.7";

type BridgeEvent = { event: string; [key: string]: unknown };
type Incoming = {
  pairingId: string;
  code: string;
  label: string;
  fingerprint: string;
  device: { name: string; os: string; dnsName: string };
};

function fakeTailscale(dir: string): string {
  const file = path.join(dir, "tailscale");
  const answers = {
    status: {
      BackendState: "Running",
      Self: { DNSName: "desk.tail1234.ts.net.", UserID: 42 },
    },
    whois: {
      Node: {
        Name: "remote-box.tail1234.ts.net.",
        ComputedName: "remote-box",
        User: 42,
        Hostinfo: { OS: "linux" },
      },
    },
  };
  writeFileSync(
    file,
    `#!/usr/bin/env node
const a = process.argv.slice(2);
const answers = ${JSON.stringify(answers)};
const out = a[0] === "status" ? answers.status
  : a[0] === "whois" && a[2] === ${JSON.stringify(DEVICE_IP)} ? answers.whois
  : a[0] === "serve" ? {} : undefined;
if (out === undefined) process.exit(1);
console.log(JSON.stringify(out));
`,
  );
  chmodSync(file, 0o755);
  return file;
}

function serveProxy(target: number): Promise<Server> {
  const server = createServer((req, res) => {
    const upstream = request(
      {
        host: "127.0.0.1",
        port: target,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, "x-forwarded-for": DEVICE_IP },
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(server)),
  );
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
  "an agent on another machine of the tailnet",
  () => {
    let renown: RenownDouble;
    let owner: TestIdentity;
    let stack: DesktopStack | undefined;
    let proxy: Server | undefined;
    const dataDir = freshDataDir("tailnet-pairing");
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "iy-tailnet-")));
    const bundle = path.join(dir, "remote", "issueyard-mcp.mjs");
    const bin = path.join(dir, "bin");

    beforeAll(async () => {
      buildDesktopStack();
      mkdirSync(path.dirname(bundle), { recursive: true });
      mkdirSync(bin, { recursive: true });
      const built = spawnSync(
        process.execPath,
        [path.join(REPO_ROOT, "scripts/build-bridge.mjs"), bundle],
        { encoding: "utf8" },
      );
      if (built.status !== 0) throw new Error(`bridge:build: ${built.stderr}`);
      renown = await RenownDouble.start();
      owner = await renown.identity("owner");
      renown.account("owner");
      stack = await startDesktopStack({
        switchboardPort,
        connectPort,
        dataDir,
        renownUrl: renown.url,
        env: { ISSUEYARD_TAILSCALE_BIN: fakeTailscale(dir) },
      });
      proxy = await serveProxy(switchboardPort);
    }, 600_000);

    afterAll(async () => {
      proxy?.close();
      await stack?.stop();
      await renown?.stop();
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    });

    // AC 10-63
    it("pairs with one approval on the desktop and no code", async () => {
      if (!stack || !proxy) throw new Error("no stack");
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
      await renown.approveConsole(started.body.approveUrl ?? "", owner.name);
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

      const claude = fakeClient(bin, "claude");
      const server = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
      const child = spawn(
        process.execPath,
        [
          bundle,
          "pair",
          server,
          "--install",
          "claude",
          "--json",
          "--no-open",
          "--poll-ms",
          "200",
          "--config-dir",
          path.join(dir, "config"),
        ],
        {
          cwd: path.dirname(bundle),
          stdio: "pipe",
          env: {
            ...process.env,
            PATH: bin,
            ISSUEYARD_MCP_BIN_DIRS: "",
            HOME: dir,
          },
        },
      );
      let out = "";
      let err = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
      const exited = new Promise<number>((resolve) =>
        child.on("exit", (code) => resolve(code ?? -1)),
      );
      const events = () =>
        out
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => JSON.parse(line) as BridgeEvent);
      const event = async (name: string) => {
        for (let i = 0; i < 300; i++) {
          const found = events().find((entry) => entry.event === name);
          if (found) return found;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(`no ${name} event:\n${out}\n${err}`);
      };

      try {
        expect(await event("started")).toMatchObject({ approval: "device" });
        const shown = (await event("fingerprint")).fingerprint as string;
        expect(err).toContain("Approve the request in Issueyard on 127.0.0.1.");
        expect(err).not.toContain("Pairing code:");

        const routes = `${stack.switchboardUrl}/api/issueyard`;
        const headers = {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
        };
        const incoming = (await (
          await fetch(`${routes}/agents/incoming-pairings`, { headers })
        ).json()) as Incoming[];
        expect(incoming).toHaveLength(1);
        const [listed] = incoming;
        expect(listed.fingerprint).toBe(shown);
        expect(listed.device).toEqual({
          name: "remote-box",
          os: "linux",
          dnsName: "remote-box.tail1234.ts.net",
        });

        const claim = await fetch(`${routes}/agents/pairings/claim`, {
          method: "POST",
          headers,
          body: JSON.stringify({ code: listed.code, label: listed.label }),
        });
        expect(claim.status).toBe(200);
        const { pairingId } = (await claim.json()) as { pairingId: string };
        const state = (await (
          await fetch(`${routes}/agents/pairings/${pairingId}`, { headers })
        ).json()) as { did: string };
        await renown.issue(owner.wallet, state.did, "issueyard-mcp");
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
              fingerprint: listed.fingerprint,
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

        expect(await exited).toBe(0);
        expect(events().map((entry) => entry.event)).toEqual([
          "started",
          "fingerprint",
          "paired",
          "installed",
        ]);
        expect(claude().at(-1)?.slice(0, 6)).toEqual([
          "mcp",
          "add",
          "--scope",
          "user",
          "issueyard",
          "--",
        ]);
      } finally {
        child.kill();
      }
    }, 120_000);
  },
);
