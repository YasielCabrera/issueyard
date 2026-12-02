// Q20 part (d): `ph run vetra` with the four flags of powerhouse.config.json
// on. A document is created through `reactor-mcp` at the Switchboard's /mcp,
// and Vetra Studio is opened in headless Chromium.
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
} from "../../tests/harness/switchboard/index.js";
import { graphql, waitFor } from "../q03/lib.js";

const PH_CLI = join(REPO_ROOT, "node_modules/.bin/ph-cli");
// Not the defaults: another agent runs 17879 and 16879 on this machine.
export const VETRA_SWITCHBOARD_PORT = 27_879;
export const VETRA_STUDIO_PORT = 22_879;
const SCREENSHOT = join(REPO_ROOT, "spikes/q20/vetra-studio.png");

async function portInUse(port: number): Promise<boolean> {
  const response = await fetch(`http://127.0.0.1:${port}/`).catch(() => null);
  return response !== null;
}

/** One JSON-RPC call to reactor-mcp over streamable HTTP. */
async function mcp(url: string, id: number, method: string, params: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await response.text();
  const json = /^data: (.*)$/m.exec(text)?.[1] ?? text;
  return JSON.parse(json) as {
    result?: {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: { text: string }[];
    };
    error?: unknown;
  };
}

/** What Vetra Studio's own reactor holds of the reactor-mcp document. */
type StudioSighting = {
  revision: number | null;
  operations: { type: string; address: string | null; key: string | null }[];
  error: string | null;
};

type PageOperation = {
  action: {
    type: string;
    context?: {
      signer?: { user?: { address?: string }; app?: { key?: string } };
    };
  };
};

/** The part of Connect's `window.ph.reactorClient` the spike reads. */
type PageReactor = {
  read: {
    get(
      id: string,
    ): Promise<{ header: { revision: Record<string, number | undefined> } }>;
    getOperations(
      id: string,
      view: object,
      filter: undefined,
      paging: object,
    ): Promise<{ results: PageOperation[] }>;
  };
};

const SIGNERS = `query ($id: String!) {
  documentOperations(filter: { documentIdOrSlug: $id, scopes: ["document", "global"] }, paging: { limit: 20 }) {
    items { index action { type context { signer { user { address } app { name key } } } } }
  }
}`;

export async function runVetra() {
  for (const port of [VETRA_SWITCHBOARD_PORT, VETRA_STUDIO_PORT]) {
    if (await portInUse(port)) {
      return { status: `not run: port ${port} is in use` };
    }
  }
  const renown = await RenownDouble.start();
  const userData = freshDataDir("q20-vetra");
  const env = {
    ...process.env,
    PH_USER_DATA_DIR: userData,
    RENOWN_URL: renown.url,
  };
  const command = [
    "run",
    "vetra",
    "--switchboard-port",
    String(VETRA_SWITCHBOARD_PORT),
    "--connect-port",
    String(VETRA_STUDIO_PORT),
  ];
  let log = "";
  const vetra: ChildProcess = spawn(PH_CLI, command, { cwd: REPO_ROOT, env });
  vetra.stdout?.on("data", (chunk: Buffer) => (log += chunk.toString()));
  vetra.stderr?.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const switchboardUrl = `http://127.0.0.1:${VETRA_SWITCHBOARD_PORT}`;
  const studioUrl = `http://127.0.0.1:${VETRA_STUDIO_PORT}/`;
  const browser = await chromium.launch({ headless: true });
  try {
    const ready = await waitFor(async () => {
      if (vetra.exitCode !== null) {
        return "exited";
      }
      const health = await fetch(`${switchboardUrl}/health`).catch(() => null);
      const studio = await fetch(studioUrl).catch(() => null);
      return health?.ok && studio?.ok ? "ready" : undefined;
    }, 180_000);
    if (ready !== "ready") {
      return { status: `Vetra ${ready ?? "timed out"}`, log: log.slice(-3000) };
    }

    // reactor-mcp: create a document in the Vetra drive, the one drive Vetra
    // Studio syncs. A group document, because a document model there runs codegen.
    const mcpUrl = `${switchboardUrl}/mcp`;
    const initialize = await mcp(mcpUrl, 1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "q20-spike", version: "0" },
    });
    const drives = await mcp(mcpUrl, 2, "tools/call", {
      name: "getDrives",
      arguments: {},
    });
    const vetraDrive = (
      (drives.result?.structuredContent?.drives ?? []) as {
        id: string;
        name: string;
      }[]
    ).find((entry) => entry.name === "Vetra");
    const created = await mcp(mcpUrl, 3, "tools/call", {
      name: "createDocument",
      arguments: {
        documentType: "powerhouse/reactor-group",
        name: "q20-mcp-write",
        driveId: vetraDrive?.id ?? "vetra",
      },
    });
    const documentId = created.result?.structuredContent?.documentId as
      | string
      | undefined;
    const operations = documentId
      ? await graphql(`${switchboardUrl}/graphql`, SIGNERS, { id: documentId })
      : null;
    type Item = {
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
    const items =
      (operations?.data as { documentOperations?: { items: Item[] } } | null)
        ?.documentOperations?.items ?? [];
    const switchboardKey =
      /Switchboard identity initialized: (did:key:\S+)/.exec(log)?.[1] ?? null;

    // Vetra Studio in a browser.
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (error) =>
      pageErrors.push(String(error).slice(0, 300)),
    );
    page.on("console", (message) => {
      if (
        /refus|signer|denied|trust|credential|unauthori/i.test(message.text())
      ) {
        pageErrors.push(
          `console ${message.type()}: ${message.text().slice(0, 300)}`,
        );
      }
    });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        pageErrors.push(`${response.status()} ${response.url().slice(0, 200)}`);
      }
    });
    const open = async (url: string, expected: RegExp) => {
      let text = "";
      // Vite optimizes dependencies on the first visit; a reload loads them.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt === 0) {
          await page.goto(url, { waitUntil: "domcontentloaded" });
        } else {
          await page.reload({ waitUntil: "domcontentloaded" });
        }
        const shown = await page
          .waitForFunction(
            (source) => new RegExp(source).test(document.body.innerText),
            expected.source,
            { timeout: 60_000 },
          )
          .then(() => true)
          .catch(() => false);
        text = await page.evaluate(() => document.body.innerText);
        if (shown) {
          return { url, shown, text: text.slice(0, 300) };
        }
      }
      return { url, shown: false, text: text.slice(0, 300) };
    };
    const home = await open(studioUrl, /ticket-landia/);
    // The project's own /d route is NotFound in M0, so the document is read
    // from the page's reactor, which Connect exposes as window.ph.
    const readInStudio = () =>
      page.evaluate(async (id): Promise<StudioSighting> => {
        const ph = (
          window as unknown as { ph?: { reactorClient?: PageReactor } }
        ).ph;
        if (!ph?.reactorClient) {
          return {
            revision: null,
            operations: [],
            error: "no window.ph.reactorClient",
          };
        }
        try {
          const document = await ph.reactorClient.read.get(id);
          const page = await ph.reactorClient.read.getOperations(
            id,
            { scopes: ["document"] },
            undefined,
            { cursor: "", limit: 20 },
          );
          return {
            revision: document.header.revision.document ?? null,
            operations: page.results.map((operation) => ({
              type: operation.action.type,
              address: operation.action.context?.signer?.user?.address ?? null,
              key: operation.action.context?.signer?.app?.key ?? null,
            })),
            error: null,
          };
        } catch (error) {
          return {
            revision: null,
            operations: [],
            error: String(error).slice(0, 300),
          };
        }
      }, documentId ?? "");
    const inStudio = documentId
      ? ((await waitFor(async () => {
          const seen = await readInStudio();
          return seen.revision === null ? undefined : seen;
        }, 60_000)) ?? (await readInStudio()))
      : null;
    await page.screenshot({ path: SCREENSHOT });

    return {
      status: "ran",
      command: `ph-cli ${command.join(" ")}`,
      env: {
        PH_USER_DATA_DIR: "a fresh directory under tests/.data",
        RENOWN_URL: "the Renown double",
      },
      flagsInLog:
        /Reactor feature flags enabled: ([^\n]+)/.exec(log)?.[1] ?? null,
      authorizationPolicy:
        /Authorization service initialized \(policy: (\w+)\)/.exec(log)?.[1] ??
        null,
      mcp: {
        url: mcpUrl,
        server:
          (initialize.result as { serverInfo?: { name?: string } } | undefined)
            ?.serverInfo?.name ?? null,
        createDocument: created.result?.isError
          ? { error: created.result.content?.[0]?.text ?? null }
          : (created.result?.structuredContent ?? created.error ?? null),
      },
      stored: items.map((item) => ({
        index: item.index,
        type: item.action.type,
        signerAddress: item.action.context?.signer?.user?.address ?? null,
        signerAppName: item.action.context?.signer?.app?.name ?? null,
        signerAppKey: item.action.context?.signer?.app?.key ?? null,
      })),
      switchboardKeyInLog: switchboardKey,
      studio: {
        home,
        mcpDocumentInStudiosReactor: inStudio,
        pageErrors: pageErrors.slice(0, 10),
        screenshot: "spikes/q20/vetra-studio.png",
      },
      renownLookupsFromBrowser: renown.lookups.filter(
        (l) => l.client === "browser",
      ).length,
      renownLookupsFromNode: renown.lookups.filter((l) => l.client === "node")
        .length,
    };
  } finally {
    await browser.close();
    const stop = await new Promise<string>((resolve) => {
      const child = spawn(PH_CLI, ["run", "vetra", "--stop"], {
        cwd: REPO_ROOT,
        env,
      });
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
      child.on("close", () => {
        resolve(out.trim());
      });
    });
    if (vetra.exitCode === null) {
      const exited = new Promise<void>((resolve) =>
        vetra.once("exit", () => {
          resolve();
        }),
      );
      vetra.kill("SIGTERM");
      const timer = setTimeout(() => vetra.kill("SIGKILL"), 15_000);
      await exited;
      clearTimeout(timer);
    }
    const stillUp = [];
    for (const port of [VETRA_SWITCHBOARD_PORT, VETRA_STUDIO_PORT]) {
      if (await portInUse(port)) {
        stillUp.push(port);
      }
    }
    if (stillUp.length > 0) {
      console.error(`vetra ports still open: ${stillUp.join(", ")} (${stop})`);
    }
    await renown.stop();
    rmSync(userData, { recursive: true, force: true });
  }
}
