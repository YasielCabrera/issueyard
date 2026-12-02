// The protect-drives plugin of hosts/switchboard/plugins/ under the settings
// of spec 14 §3, DEFAULT_PROTECTION off: a drive whose id it protects before
// the drive exists is closed to a signed-in caller outside ADMINS, and a drive
// it doesn't name is open, which is why every drive needs it.
import { ensureDrive } from "@powerhousedao/switchboard/utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import protectDrives from "../../hosts/switchboard/plugins/protect-drives.js";
import { RenownDouble } from "../harness/renown/index.ts";
import { startTestSwitchboard } from "../harness/switchboard/index.ts";

/** @typedef {import("../harness/renown/index.ts").TestIdentity} TestIdentity */
/** @typedef {import("../harness/switchboard/index.ts").TestSwitchboard} TestSwitchboard */

const DECLARED = "protect-drives-declared";

/** @param {TestSwitchboard} sb @param {string} slug @param {TestIdentity} caller */
async function driveStatus(sb, slug, caller) {
  const response = await fetch(sb.driveUrl(slug), {
    headers: { authorization: `Bearer ${await caller.bearerToken()}` },
  });
  return response.status;
}

/**
 * Creates a drive the way the switchboard runner seeds a declared one.
 * @param {TestSwitchboard} sb
 * @param {{ id?: string, slug: string }} drive
 */
async function createDrive(sb, drive) {
  await ensureDrive(
    sb.client,
    { ...drive, global: { name: drive.slug } },
    sb.port,
  );
}

describe("protect-drives", () => {
  /** @type {RenownDouble} */
  let renown;
  /** @type {TestIdentity} */
  let operator;
  /** @type {TestIdentity} */
  let mia;
  /** @type {TestSwitchboard} */
  let sb;

  beforeAll(async () => {
    renown = await RenownDouble.start();
    operator = await renown.identity("protect-drives-operator");
    mia = await renown.identity("protect-drives-mia");
    sb = await startTestSwitchboard({
      renown,
      signInAs: "protect-drives-bot",
      auth: {
        enabled: true,
        resolveIdentity: true,
        requireAuthenticatedCaller: true,
        documentPermissions: { enabled: true },
        defaultProtection: false,
        admins: [operator.address],
      },
      plugins: {
        "./hosts/switchboard/plugins/protect-drives.js": protectDrives({
          driveIds: [DECLARED],
        }),
      },
    });
  }, 120_000);

  afterAll(async () => {
    await sb?.stop();
    await renown?.stop();
  });

  // AC 14-25
  it("closes a drive it protected before the drive existed to everyone but ADMINS", async () => {
    await createDrive(sb, { id: DECLARED, slug: "declared" });
    await expect(driveStatus(sb, "declared", mia)).resolves.toBe(404);
    await expect(driveStatus(sb, "declared", operator)).resolves.toBe(200);
  });

  // AC 14-25
  it("leaves a drive nobody protected open to any signed-in caller", async () => {
    await createDrive(sb, { slug: "unprotected" });
    await expect(driveStatus(sb, "unprotected", mia)).resolves.toBe(200);
  });
});
