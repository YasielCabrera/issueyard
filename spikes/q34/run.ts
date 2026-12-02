// Spike Q34: do package routes meant for unauthenticated callers (the two
// pairing calls and /webhooks/*) stay reachable under
// REQUIRE_AUTHENTICATED_CALLER, before and after they are added to the
// exempt paths, while every other path still refuses?
// Run: pnpm spike:q34   (see README.md)
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { waitFor } from "../q03/lib.js";
import { permissionService } from "../q38/lib.js";
import { forgetWebhookUrl, webhookUrl } from "./processor.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q34/processor.ts");
const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
const API = "/api/ticket-landia-test-package";
const PAIRING_ID = "3f9c2a7d1e8b4c6a9d0e5f7a2b1c4d8e";

type Probe = { name: string; method: "GET" | "POST"; path: string };

function probes(
  webhookPath: string,
  drives: { open: string; protectedId: string },
): Probe[] {
  return [
    { name: "pair", method: "POST", path: `${API}/agents/pair` },
    {
      name: "pair poll, id in the path",
      method: "GET",
      path: `${API}/agents/pair/${PAIRING_ID}`,
    },
    {
      name: "pair poll, another id",
      method: "GET",
      path: `${API}/agents/pair/another-pairing-id`,
    },
    {
      name: "pair poll, id in the body",
      method: "POST",
      path: `${API}/agents/pair/status`,
    },
    { name: "webhook endpoint", method: "POST", path: webhookPath },
    {
      name: "webhook, unknown token",
      method: "POST",
      path: "/webhooks/not-a-token",
    },
    {
      name: "pairings (renown route)",
      method: "POST",
      path: `${API}/agents/pairings`,
    },
    {
      name: "whoami (renown-optional route)",
      method: "GET",
      path: `${API}/agents/whoami`,
    },
    { name: "health", method: "GET", path: "/health" },
    { name: "ready", method: "GET", path: "/ready" },
    { name: "graphql", method: "POST", path: "/graphql" },
    {
      name: "drive endpoint, unprotected drive",
      method: "POST",
      path: `/d/${drives.open}`,
    },
    {
      name: "drive endpoint, protected drive",
      method: "POST",
      path: `/d/${drives.protectedId}`,
    },
    { name: "graphql/r", method: "POST", path: "/graphql/r" },
  ];
}

async function hit(sb: TestSwitchboard, probe: Probe, token?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const body =
    probe.method === "POST"
      ? JSON.stringify(
          probe.path.includes("graphql") || probe.path.startsWith("/d/")
            ? { query: "{ __typename }" }
            : { pairingId: PAIRING_ID, code: "ABCDE12345" },
        )
      : undefined;
  const res = await fetch(`${sb.url}${probe.path}`, {
    method: probe.method,
    headers,
    body,
  });
  const text = await res.text();
  return `${res.status} ${text.slice(0, 90)}`;
}

async function round(
  renown: RenownDouble,
  operator: TestIdentity,
  dataDir: string,
  exempt: string[],
  knownWebhookPath?: string,
) {
  forgetWebhookUrl();
  const sb = await startTestSwitchboard({
    renown,
    signInAs: "q34-bot",
    dataDir,
    package: { documentModels: MODEL, processors: PROCESSOR },
    auth: {
      enabled: true,
      resolveIdentity: true,
      admins: [operator.address],
      documentPermissions: { enabled: true },
      defaultProtection: false,
      requireAuthenticatedCaller: true,
      ...(exempt.length
        ? { requireAuthenticatedCallerExemptPaths: exempt }
        : {}),
    },
  });
  try {
    const drive = await sb.client.write.drives.create({
      global: { name: "q34" },
    });
    await drive.readable;
    // A workspace drive is protected in the tables (Q38's recipe).
    const guarded = await sb.client.write.drives.create({
      global: { name: "q34-protected" },
    });
    await guarded.readable;
    await permissionService(sb).setDocumentProtection(guarded.documentId, true);
    const url = await waitFor(() => Promise.resolve(webhookUrl()), 10_000);
    const webhookPath = url ? new URL(url).pathname : "(no webhook url)";
    const token = await operator.bearerToken();
    const rows: Record<string, unknown>[] = [];
    for (const probe of probes(knownWebhookPath ?? webhookPath, {
      open: drive.documentId,
      protectedId: guarded.documentId,
    })) {
      rows.push({
        probe: probe.name,
        path: probe.path,
        anonymous: await hit(sb, probe),
        withToken: await hit(sb, probe, token),
      });
    }
    return { exempt, webhookPath, rows };
  } finally {
    await sb.stop().catch(() => undefined);
  }
}

const report: Record<string, unknown> = {
  question: "Q34",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  settings:
    "PGlite; four flags on; AUTH_ENABLED, RESOLVE_CALLER_IDENTITY, DOCUMENT_PERMISSIONS_ENABLED, DEFAULT_PROTECTION off, REQUIRE_AUTHENTICATED_CALLER; one operator in ADMINS",
};
const renown = await RenownDouble.start();
const dataDir = freshDataDir("q34");
try {
  const operator = await renown.identity("q34-operator", "user");
  const before = await round(renown, operator, dataDir, []);
  report.withoutExemptions = before;
  // The same data directory keeps the webhook token, so its path can be listed.
  const exempt = [
    `${API}/agents/pair`,
    `${API}/agents/pair/${PAIRING_ID}`,
    `${API}/agents/pair/status`,
    before.webhookPath,
  ];
  report.withExactExemptions = await round(
    renown,
    operator,
    dataDir,
    exempt,
    before.webhookPath,
  );
  report.withPrefixExemptions = await round(
    renown,
    operator,
    dataDir,
    [`${API}/agents/pair/`, "/webhooks"],
    before.webhookPath,
  );
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  rmSync(dataDir, { recursive: true, force: true });
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q34/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
