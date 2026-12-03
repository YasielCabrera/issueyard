// Spike Q7: can a Switchboard route submit an action signed by a key other
// than the Switchboard's under createSignaturePolicy v2-required, also when
// other operations landed on the document between prepare and submit?
// Run: pnpm spike:q07   (see README.md)
import type { HostPlugin } from "@powerhousedao/host-core";
import type { IReactorClient } from "@powerhousedao/reactor";
import {
  actionSignerIdentity,
  actionSigningTarget,
  signaturePolicyOf,
} from "@powerhousedao/shared/document-model";
import type { Action, Operation, PHDocument } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { waitFor } from "../q03/lib.js";
import { Spike, spikeDocumentType } from "../q18/model/index.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q07/processor.ts");
const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
const PACKAGE = "ticket-landia-test-package";
const REACTOR_WRITES = "./hosts/switchboard/plugins/reactor-writes.js";
const reactorWrites = (
  (await import(join(REPO_ROOT, REACTOR_WRITES))) as { default: HostPlugin }
).default;

type Signer = TestIdentity["signer"];

/** What the agent's bridge does: signs the prepared action with its own key. */
async function sign(action: Action, signer: Signer, documentId: string) {
  const target = actionSigningTarget(action, documentId, "main");
  const signature = await signer.signAction(action, target);
  return {
    ...action,
    context: {
      ...action.context,
      signer: { ...actionSignerIdentity(signer), signatures: [signature] },
    },
  } as Action;
}

async function call(
  sb: TestSwitchboard,
  path: string,
  body: unknown,
  token?: string,
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${sb.url}/api/${PACKAGE}/${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) as unknown };
  } catch {
    return { status: res.status, body: text };
  }
}

async function globalOps(client: IReactorClient, documentId: string) {
  const page = await client.read.getOperations(
    documentId,
    { scopes: ["global"] },
    undefined,
    { cursor: "", limit: 500 },
  );
  return page.results;
}

const view = (op: Operation) => ({
  index: op.index,
  skip: op.skip,
  operationId: op.id,
  type: op.action.type,
  actionId: op.action.id,
  timestamp: op.action.timestampUtcMs,
  signerAddress: op.action.context?.signer?.user.address ?? null,
  signerKey: op.action.context?.signer?.app.key ?? null,
  signatureScheme: String(
    op.action.context?.signer?.signatures.at(-1)?.[2] ?? "",
  ).startsWith("v2:")
    ? "v2"
    : "other",
  error: op.error ?? null,
});

type Case = {
  name: string;
  /** Who signs between prepare and submit; null sends the action unsigned. */
  signer: Signer | null;
  /** Operations the bot lands on the document between prepare and submit. */
  between: number;
  /** Change the input after signing, so the signature no longer covers it. */
  tamper?: boolean;
};

async function runCase(
  sb: TestSwitchboard,
  documentId: string,
  c: Case,
  token: string | undefined,
) {
  const out: Record<string, unknown> = { case: c.name };
  const prepared = await call(sb, "q07/prepare", { by: 5 }, token);
  out.prepare = prepared.status;
  let action = (prepared.body as { action: Action }).action;
  const landedIds: string[] = [];
  for (let i = 0; i < c.between; i++) {
    const between = Spike.actions.increment({ by: 100 });
    landedIds.push(between.id);
    const landed = await sb.client.write.execute(documentId, "main", [between]);
    await landed.readable;
  }
  if (c.signer) action = await sign(action, c.signer, documentId);
  if (c.tamper) action = { ...action, input: { by: 6 } };
  const submitted = await call(sb, "q07/submit", { documentId, action }, token);
  out.submit = submitted;
  const jobId = (submitted.body as { job?: { id: string } }).job?.id;
  if (jobId) {
    const job = await waitFor(async () => {
      const status = await sb.client.read
        .getJobStatus(jobId)
        .catch(() => undefined);
      return status && ["READ_READY", "FAILED"].includes(String(status.status))
        ? status
        : undefined;
    }, 15_000);
    out.job = job
      ? {
          status: job.status,
          error:
            (job as { error?: { message?: string } }).error?.message ?? null,
        }
      : "no final status in 15 s";
  }
  const ops = await globalOps(sb.client, documentId);
  const stored = ops.find((op) => op.action.id === action.id);
  out.stored = stored ? view(stored) : null;
  // The operations that landed between prepare and submit, as stored.
  out.landedBetween = c.between
    ? ops.filter((op) => landedIds.includes(op.action.id)).map(view)
    : undefined;
  return out;
}

async function runVariant(
  renown: RenownDouble,
  variant: "flags-only" | "hosted",
) {
  const operator = await renown.identity("q07-operator", "user");
  const agent = await renown.identity("q07-agent", "agent");
  const stranger = await renown.identity("q07-stranger", "agent", {
    issue: false,
  });
  const sb = await startTestSwitchboard({
    renown,
    signInAs: "q07-bot",
    package: { documentModels: MODEL, processors: PROCESSOR },
    ...(variant === "hosted"
      ? {
          auth: {
            enabled: true,
            resolveIdentity: true,
            admins: [operator.address],
            documentPermissions: { enabled: true },
            defaultProtection: false,
            requireAuthenticatedCaller: true,
          },
          plugins: {
            [REACTOR_WRITES]: reactorWrites,
          },
        }
      : {}),
  });
  const out: Record<string, unknown> = {
    variant,
    bot: { address: sb.identity.address, key: sb.identity.appKey },
    agent: { address: agent.address, key: agent.appKey },
    stranger: { address: stranger.address, key: stranger.appKey },
  };
  try {
    const token = variant === "hosted" ? await agent.bearerToken() : undefined;
    const drive = await sb.client.write.drives.create({
      global: { name: "q07" },
    });
    await drive.readable;
    const added = await sb.client.write.drives.addFile(
      drive.documentId,
      await sb.client.read.newDocument(spikeDocumentType, { name: "q07" }),
    );
    await added.readable;
    const documentId = added.documentId;
    const doc = await sb.client.read.get<PHDocument>(documentId);
    out.documentSignaturePolicy = signaturePolicyOf(doc.header);
    out.documentProtocolVersions = (
      doc.header as { protocolVersions?: unknown }
    ).protocolVersions;
    const cases: Case[] = [
      {
        name: "agent-signed, nothing between",
        signer: agent.signer,
        between: 0,
      },
      {
        name: "agent-signed, 2 bot operations between prepare and submit",
        signer: agent.signer,
        between: 2,
      },
      {
        name: "control: agent-signed, input changed after signing",
        signer: agent.signer,
        between: 0,
        tamper: true,
      },
      {
        name: "control: signed by a key Renown has no credential for",
        signer: stranger.signer,
        between: 0,
      },
      {
        name: "control: unsigned, the Switchboard signs",
        signer: null,
        between: 0,
      },
    ];
    out.cases = [];
    for (const c of cases)
      (out.cases as unknown[]).push(await runCase(sb, documentId, c, token));
    const final = await sb.client.read.get<PHDocument>(documentId);
    out.finalCounter = (
      final.state as unknown as { global: { counter: number } }
    ).global.counter;
  } catch (error) {
    out.error =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
  } finally {
    await sb.stop().catch(() => undefined);
  }
  return out;
}

const report: Record<string, unknown> = {
  question: "Q7",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  settings:
    "PGlite; four flags on; createSignaturePolicy default; signed in as q07-bot; routes on module.http, writes through module.dispatch",
};
const renown = await RenownDouble.start();
try {
  report.flagsOnly = await runVariant(renown, "flags-only");
  report.hosted = await runVariant(renown, "hosted");
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q07/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
