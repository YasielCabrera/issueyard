/** @module-tag slow */
// The hosted-deployment criteria of 15 that need a running deployment: the
// start (15-1), the allowlist (15-6) and a replaced container (15-7). They
// run against TICKET_LANDIA_STAGING_URL, or against the rehearsal of
// deploy/rehearsal when TICKET_LANDIA_STAGING_REHEARSAL=1; a rehearsal pass is
// recorded as one, never as the staging pass.
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { operatorCompose, stagingEnabled } from "./env.ts";
import { stagingWorld, type StagingWorld } from "./world.ts";

const compose = operatorCompose();
const HOST_FILE = path.resolve(
  import.meta.dirname,
  "../../hosts/switchboard/host.js",
);

/** The ids of the drives `hosts/switchboard/host.js` declares, read from the file as written. */
const declaredDriveIds = () =>
  [...readFileSync(HOST_FILE, "utf8").matchAll(/^\s+id:\s*"([^"]+)"/gm)].map(
    (match) => match[1],
  );
const READY_BUDGET_MS = 60_000;

async function until<T>(
  read: () => Promise<T | false | undefined>,
  ms: number,
) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return undefined;
}

const ready = (world: StagingWorld) => async () =>
  (await fetch(`${world.homeUrl}/ready`)).ok;

async function appKey(world: StagingWorld) {
  const answer = await world.index<{ serverInfo: { appKey: string } }>(
    world.caller("operator"),
    "{ serverInfo { appKey } }",
  );
  expect(answer.errors).toEqual([]);
  return answer.data!.serverInfo.appKey;
}

describe.skipIf(!stagingEnabled)("the hosted deployment (15)", () => {
  let world: StagingWorld;
  beforeAll(async () => {
    world = await stagingWorld();
  }, 900_000);

  // AC 15-1
  it.skipIf(!compose)(
    "serves /ready within 60 s of a start from the environment table",
    async () => {
      expect((await compose!(["stop", "switchboard"])).code).toBe(0);
      const started = Date.now();
      expect(
        (await compose!(["up", "-d", "--no-deps", "switchboard"])).code,
      ).toBe(0);
      await until(ready(world), 4 * READY_BUDGET_MS);
      const elapsed = Date.now() - started;
      console.log(`15-1: /ready answered ${elapsed} ms after the start`);
      expect(elapsed).toBeLessThanOrEqual(READY_BUDGET_MS);
    },
    180_000,
  );

  // AC 15-1
  it.skipIf(!compose)(
    "`ph run switchboard --explain drives` names the drives the host file declares",
    async () => {
      const declared = declaredDriveIds();
      expect(declared.length).toBeGreaterThan(0);
      const explained = await compose!([
        "run",
        "--rm",
        "--no-deps",
        "--entrypoint",
        "node_modules/.bin/ph-cli",
        "switchboard",
        "run",
        "switchboard",
        "--explain",
        "drives",
      ]);
      expect(explained.code, explained.output).toBe(0);
      for (const id of declared) expect(explained.output).toContain(id);
    },
    180_000,
  );

  // AC 15-1
  it
    .skipIf(!compose)
    .each([
      "PH_REACTOR_DATABASE_URL",
      "DATABASE_URL",
      "PH_ATTACHMENT_S3_ENDPOINT",
      "PH_ATTACHMENT_S3_REGION",
      "PH_ATTACHMENT_S3_BUCKET",
      "PH_ATTACHMENT_S3_ACCESS_KEY_ID",
      "PH_ATTACHMENT_S3_SECRET_ACCESS_KEY",
      "TICKET_LANDIA_ALLOWED_ORIGINS",
    ])(
    "refuses to start without %s, and says which variable is missing",
    async (variable) => {
      const result = await compose!(
        [
          "run",
          "--rm",
          "--no-deps",
          "--entrypoint",
          "sh",
          "-v",
          "ticket-landia-scratch-data:/data",
          "switchboard",
          "-c",
          `unset ${variable}; exec timeout 75 /usr/local/bin/switchboard-entrypoint`,
        ],
        150_000,
      );
      expect(
        result.code,
        "the start must fail, not run until the timeout",
      ).not.toBe(0);
      expect(result.code).not.toBe(124);
      expect(result.output).toContain(variable);
    },
    180_000,
  );

  // AC 15-6
  it("admits one address, refuses another's account and workspace, and still lets it accept an invite", async () => {
    const allowed = world.caller("allowed");
    const other = world.caller("other");
    const slug = `allow-${Date.now().toString(36)}`;

    const account = await world.index(
      other,
      "mutation { createAccount { address } }",
    );
    expect(account.errors.map((error) => error.extensions?.code)).toContain(
      "ACCOUNT_NOT_ALLOWED",
    );
    const refused = await world.index(
      other,
      "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId } }",
      { slug: `${slug}-other` },
    );
    expect(refused.errors.map((error) => error.extensions?.code)).toContain(
      "ACCOUNT_NOT_ALLOWED",
    );

    expect(
      (await world.index(allowed, "mutation { createAccount { address } }"))
        .errors,
    ).toEqual([]);
    const created = await world.index<{
      createWorkspace: { workspaceId: string };
    }>(
      allowed,
      "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId } }",
      { slug },
    );
    expect(created.errors).toEqual([]);
    const workspaceId = created.data!.createWorkspace.workspaceId;
    const invite = await world.index<{ createInvite: { url: string } }>(
      allowed,
      "mutation ($workspaceId: PHID!) { createInvite(input: { workspaceId: $workspaceId, role: MEMBER }) { url } }",
      { workspaceId },
    );
    expect(invite.errors).toEqual([]);
    const token = invite.data!.createInvite.url.split("/invite/")[1];

    const accepted = await world.index<{
      acceptInvite: { workspaceId: string };
    }>(
      other,
      "mutation ($token: String!) { acceptInvite(token: $token) { workspaceId } }",
      { token },
    );
    expect(accepted.errors).toEqual([]);
    expect(accepted.data!.acceptInvite.workspaceId).toBe(workspaceId);
  }, 120_000);

  // AC 15-7
  it.skipIf(!compose)(
    "keeps serverInfo.appKey when the container is replaced",
    async () => {
      const before = await appKey(world);
      const oldContainer = (
        await compose!(["ps", "-q", "switchboard"])
      ).output.trim();
      expect(oldContainer).not.toBe("");
      expect(
        (
          await compose!([
            "up",
            "-d",
            "--no-deps",
            "--force-recreate",
            "switchboard",
          ])
        ).code,
      ).toBe(0);
      expect(
        (await compose!(["ps", "-q", "switchboard"])).output.trim(),
      ).not.toBe(oldContainer);
      expect(await until(ready(world), 120_000)).toBe(true);
      expect(await appKey(world)).toBe(before);
      if (world.botKey) expect(before).toBe(world.botKey);
    },
    300_000,
  );
});
