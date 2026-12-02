// Q20 part (c): a Switchboard started with `ph run switchboard` from the files
// `ph login` writes. The real `ph-cli login` runs; the Renown double stands in
// for Renown, and a stub browser stands in for the person who opens the
// console page and signs with the bot's wallet. Nothing else is replaced.
import { spawn, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { RenownDouble, testWallet } from "../../tests/harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
} from "../../tests/harness/switchboard/index.js";
import { graphql, outcome, waitFor } from "../q03/lib.js";

const PH_CLI = join(REPO_ROOT, "node_modules/.bin/ph-cli");
export const HOSTED_BOT_WALLET = "q20-hosted-bot";

/**
 * Renown's console as `ph login` uses it: `/console?session&connect` is the
 * page the browser opens, where the person signs a credential for the CLI's
 * key; `/api/console/session/:id` is what the CLI polls. Credential lookups
 * go to the double.
 */
async function startConsole(renown: RenownDouble, walletName: string) {
  const sessions = new Map<string, string>();
  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://console.test");
      response.setHeader("content-type", "application/json");
      response.setHeader("connection", "close");
      if (url.pathname === "/console") {
        const session = url.searchParams.get("session") ?? "";
        const cliDid = url.searchParams.get("connect") ?? "";
        const wallet = testWallet(walletName);
        await renown.issue(wallet, cliDid, "ph-cli");
        sessions.set(
          session,
          `did:pkh:eip155:1:${wallet.address.toLowerCase()}`,
        );
        response.writeHead(200).end(JSON.stringify({ signed: true }));
        return;
      }
      const poll = /^\/api\/console\/session\/(.+)$/.exec(url.pathname);
      if (poll) {
        const did = sessions.get(poll[1]);
        response
          .writeHead(200)
          .end(
            JSON.stringify(
              did ? { status: "ready", did } : { status: "pending" },
            ),
          );
        return;
      }
      const upstream = await fetch(`${renown.url}${url.pathname}${url.search}`);
      response.writeHead(upstream.status).end(await upstream.text());
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    stop: () =>
      new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

function run(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(PH_CLI, args, { cwd: options.cwd, env: options.env });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  return port;
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolve) =>
    child.once("exit", () => {
      resolve();
    }),
  );
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);
  await exited;
  clearTimeout(timer);
}

const SIGNERS = `query ($id: String!) {
  documentOperations(filter: { documentIdOrSlug: $id, scopes: ["document", "global"] }, paging: { limit: 20 }) {
    items { index action { type context { signer { user { address } app { name key } } } } }
  }
}`;

type SignerItem = {
  index: number;
  action: {
    type: string;
    context: {
      signer: {
        user: { address: string } | null;
        app: { name: string; key: string } | null;
      } | null;
    } | null;
  };
};

export async function runHosted() {
  const renown = await RenownDouble.start();
  const console_ = await startConsole(renown, HOSTED_BOT_WALLET);
  const operator = await renown.identity("q20-hosted-operator", "user");
  const dir = freshDataDir("q20-hosted");
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  // The stub browser: opening the console page is the person signing.
  writeFileSync(
    join(bin, "xdg-open"),
    `#!/bin/sh\nexec node -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1))' "$1"\n`,
  );
  chmodSync(join(bin, "xdg-open"), 0o755);
  const loginEnv = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` };
  let switchboard: ChildProcess | undefined;
  let switchboardLog = "";
  try {
    const login = await run(
      ["login", "--renown-url", console_.url, "--timeout", "30"],
      { cwd: dir, env: loginEnv, timeoutMs: 60_000 },
    );
    const renownFile = join(dir, ".ph/.renown.json");
    const readStored = () =>
      existsSync(renownFile)
        ? (JSON.parse(readFileSync(renownFile, "utf8")) as Record<
            string,
            unknown
          >)
        : null;
    const afterLogin = readStored();
    // `--show-did` builds the CLI's Renown and revalidates the stored user
    // against `--renown-url`, so it gets the same URL as the login.
    const showDid = await run(
      ["login", "--show-did", "--renown-url", console_.url],
      { cwd: dir, env: loginEnv, timeoutMs: 30_000 },
    );
    const cliDid = /did:key:\S+/.exec(showDid.output)?.[0] ?? null;
    const stored = readStored();
    const storedUser = stored?.user as
      | { address?: string; did?: string; credential?: { issuer?: unknown } }
      | undefined;
    const files = {
      keypair: existsSync(join(dir, ".ph/.keypair.json")),
      renown: Boolean(stored),
      renownKeysAfterLogin: afterLogin ? Object.keys(afterLogin) : [],
      renownKeysAfterShowDid: stored ? Object.keys(stored) : [],
      userAddress: storedUser?.address ?? null,
      userDid: storedUser?.did ?? null,
      hasCredential: Boolean(storedUser?.credential),
    };

    // `ph run switchboard`, its .ph folder pointed at the files `ph login` wrote.
    const port = await freePort();
    const settings = {
      PH_USER_DATA_DIR: dir,
      RENOWN_URL: renown.url,
      AUTH_ENABLED: "true",
      RESOLVE_CALLER_IDENTITY: "true",
      DOCUMENT_PERMISSIONS_ENABLED: "true",
      DEFAULT_PROTECTION: "true",
      REQUIRE_AUTHENTICATED_CALLER: "true",
      ADMINS: operator.address,
      LOG_LEVEL: "info",
    };
    switchboard = spawn(
      PH_CLI,
      ["run", "switchboard", "--port", String(port), "--strictPort"],
      { cwd: REPO_ROOT, env: { ...process.env, ...settings } },
    );
    switchboard.stdout?.on(
      "data",
      (chunk: Buffer) => (switchboardLog += chunk.toString()),
    );
    switchboard.stderr?.on(
      "data",
      (chunk: Buffer) => (switchboardLog += chunk.toString()),
    );
    const base = `http://127.0.0.1:${port}`;
    const ready = await waitFor(async () => {
      if (switchboard?.exitCode !== null) {
        return "exited";
      }
      const response = await fetch(`${base}/health`).catch(() => undefined);
      return response?.ok ? "ready" : undefined;
    }, 120_000);

    let write: Record<string, unknown> = {
      skipped: `Switchboard ${ready ?? "timed out"}`,
    };
    if (ready === "ready") {
      const created = await graphql(
        `${base}/graphql`,
        `
          mutation {
            createEmptyDocument(documentType: "powerhouse/document-drive") {
              id
            }
          }
        `,
        {},
        operator,
      );
      const id = (
        created.data as { createEmptyDocument?: { id: string } } | null
      )?.createEmptyDocument?.id;
      const signers = id
        ? await graphql(`${base}/graphql`, SIGNERS, { id }, operator)
        : null;
      const items =
        (
          signers?.data as {
            documentOperations?: { items: SignerItem[] };
          } | null
        )?.documentOperations?.items ?? [];
      write = {
        createdBy:
          "the operator's createEmptyDocument mutation, written by the Switchboard",
        create: outcome(created),
        documentId: id ?? null,
        operations: items.map((item) => ({
          index: item.index,
          type: item.action.type,
          signerAddress: item.action.context?.signer?.user?.address ?? null,
          signerAppName: item.action.context?.signer?.app?.name ?? null,
          signerAppKey: item.action.context?.signer?.app?.key ?? null,
        })),
        readErrors: signers?.errors ?? [],
      };
    }
    const identityLine =
      /Switchboard identity initialized: (did:key:\S+)/.exec(
        switchboardLog,
      )?.[1] ?? null;
    return {
      renownDouble:
        "the Renown double, not renown.id; the stub browser signed with the test wallet",
      botWallet: testWallet(HOSTED_BOT_WALLET).address,
      login: {
        exitCode: login.code,
        output: login.output
          .split("\n")
          .filter((line) =>
            /CLI DID|Successfully|ETH Address|User DID|Failed|Error|timed out/i.test(
              line,
            ),
          )
          .map((line) => line.trim()),
      },
      showDid: cliDid,
      files,
      switchboard: {
        command: `ph-cli run switchboard --port ${port} --strictPort`,
        env: settings,
        status: ready ?? "timed out",
        identityInLog: identityLine,
        identityMatchesShowDid:
          identityLine !== null && identityLine === cliDid,
        logLines: switchboardLog
          .split("\n")
          .filter((line) =>
            /identity|keypair|renown|error|Error|refus|Listening|listening/i.test(
              line,
            ),
          )
          .slice(0, 25)
          .map((line) => line.trim().slice(0, 300)),
      },
      write,
    };
  } finally {
    if (switchboard) {
      await stopChild(switchboard);
    }
    await console_.stop();
    await renown.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}
