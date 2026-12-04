// The host key's delegation in the first run (15 "Desktop bootstrap", step
// 8) on the desktop host in CI mode, and what it is for: before it, Connect
// refuses what the local Switchboard signs as the bot; after it, the bot's
// documents reach Connect, and Connect's reach the Switchboard. This file
// needs a fresh install, so it runs on a stack of its own.
import { t } from "../../../ui/strings/index.js";
import {
  hostKeyRoute,
  switchboardGraphql,
} from "../../desktop/switchboard-client.js";
import {
  addFolderInConnect,
  attachDrive,
  connectKey,
  createDriveInConnect,
  driveInConnect,
  workerConsole,
} from "./connect-reactor.js";
import { approveHostKey, expect, signIn, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: true, name: "host-key" } });

// AC 15-16
test(
  "the first run delegates the Switchboard's key, and the bot's writes then reach Connect both ways",
  { tag: "@slow" },
  async ({ page, desktop }, testInfo) => {
    test.setTimeout(240_000);
    const switchboardUrl = desktop.stack.switchboardUrl;
    const owner = await desktop.renown.identity("owner");
    const switchboard = switchboardGraphql(
      switchboardUrl,
      await owner.bearerToken(),
    );

    await signIn(page, "owner");
    const approve = page.getByRole("link", {
      name: t("onboarding.hostKey.approve"),
    });
    await expect(approve).toBeVisible();
    await expect(page.getByText(t("onboarding.hostKey.waiting"))).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("host-key-step.png") });
    const pending = await hostKeyRoute(
      switchboardUrl,
      await owner.bearerToken(),
      "status",
    );
    expect(pending.body.state).toBe("pending");
    const hostKey = pending.body.did ?? "";
    expect(await approve.getAttribute("href")).toBe(pending.body.approveUrl);
    expect(pending.body.approveUrl).toContain(
      `${desktop.renown.url}/console?session=`,
    );
    const worker = await workerConsole(page);

    // Before: the bot signs with its key and no user, and Connect refuses it.
    const refused = await switchboard.botDrive(desktop.address.owner);
    expect(await switchboard.signers(refused)).toContainEqual({
      address: "",
      key: hostKey,
    });
    // Nor may it write under the policy it wrote for the owner.
    await expect(
      switchboard.nameDrive(refused, "before the delegation"),
    ).rejects.toThrow(
      /Authorization denied: {2}may not execute SET_DRIVE_NAME/,
    );
    await attachDrive(page, switchboardUrl, refused);
    await expect
      .poll(() => worker.refusals(refused).join("\n"), { timeout: 30_000 })
      .toContain(`SIGNER_UNAUTHORIZED`);
    expect(worker.refusals(refused).join("\n")).toContain(
      `key ${hostKey} may not sign as `,
    );
    expect(await driveInConnect(page, refused)).toBeNull();

    // The approval: the console page the link opens, with the owner's wallet.
    await approveHostKey(page, "owner");
    await expect(page.getByText(t("onboarding.workspace.title"))).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("host-key-done.png") });
    expect(desktop.renown.consoleApprovals).toEqual([
      expect.objectContaining({
        name: "owner",
        address: desktop.address.owner,
        appKey: hostKey,
      }),
    ]);
    expect(
      (await hostKeyRoute(switchboardUrl, await owner.bearerToken(), "status"))
        .body,
    ).toMatchObject({ state: "delegated", address: desktop.address.owner });

    // After, with no restart: the bot signs as the owner with its own key,
    // and Connect accepts the drive.
    const accepted = await switchboard.botDrive(desktop.address.owner);
    await switchboard.nameDrive(accepted, "written by the bot");
    const botSigner = { address: desktop.address.owner, key: hostKey };
    expect(await switchboard.signers(accepted)).toEqual(
      expect.arrayContaining([botSigner]),
    );
    expect(
      (await switchboard.signers(accepted)).every(
        (signer) => signer.address === botSigner.address,
      ),
    ).toBe(true);
    await attachDrive(page, switchboardUrl, accepted);
    await expect
      .poll(async () => (await driveInConnect(page, accepted))?.name, {
        timeout: 30_000,
      })
      .toBe("written by the bot");
    const inConnect = await driveInConnect(page, accepted);
    expect(inConnect?.signers.length).toBeGreaterThan(0);
    for (const signer of inConnect?.signers ?? []) {
      expect({ ...signer, address: signer.address.toLowerCase() }).toEqual(
        botSigner,
      );
    }
    expect(worker.refusals(accepted)).toEqual([]);

    // Connect's writes reach the Switchboard: a folder in the bot's drive, and
    // a drive Connect creates.
    const connectSigner = {
      address: desktop.address.owner,
      key: await connectKey(page),
    };
    expect(connectSigner.key).not.toBe(hostKey);
    await addFolderInConnect(page, accepted, "added in Connect");
    await expect
      .poll(() => switchboard.state(accepted), { timeout: 30_000 })
      .toContain('"added in Connect"');
    expect(await switchboard.signers(accepted)).toContainEqual(connectSigner);

    const created = await createDriveInConnect(page, "created in Connect");
    await attachDrive(page, switchboardUrl, created);
    await expect
      .poll(() => switchboard.state(created), { timeout: 30_000 })
      .toContain('"created in Connect"');
    expect(await switchboard.signers(created)).toContainEqual(connectSigner);

    // Q23's question: both sides create base-reducer 3 documents, and each
    // reached the other above.
    expect((await driveInConnect(page, accepted))?.baseReducer).toBe(3);
    expect((await driveInConnect(page, created))?.baseReducer).toBe(3);
    await worker.detach();
  },
);
