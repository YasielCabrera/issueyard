// A write the local Switchboard signs as the bot while Renown is unreachable
// (04 "Offline and credential expiry"; docs/spikes/q23): after an offline
// restart, the real Connect applies it while still offline, with no dead
// letter, and the two converge once Renown is back. From M1 the bot numbers
// every issue created offline this way.
import { t } from "../../../ui/strings/index.js";
import {
  hostKeyRoute,
  switchboardGraphql,
} from "../../desktop/switchboard-client.js";
import {
  addFolderInConnect,
  attachDrive,
  createDriveInConnect,
  driveInConnect,
  mailboxesInConnect,
  syncStatusInConnect,
  workerConsole,
} from "./connect-reactor.js";
import { expect, finishFirstRun, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: true, name: "offline-bot-write" } });

const deadLetterLines = (log: string) =>
  log.split("\n").filter((line) => line.includes("Dead letter"));

// AC 04-21
test(
  "a write the Switchboard signs as the bot while Renown is unreachable is applied in Connect while offline",
  { tag: "@slow" },
  async ({ page, desktop }) => {
    test.setTimeout(300_000);
    await finishFirstRun(page, "owner");
    const switchboardUrl = desktop.stack.switchboardUrl;
    const reader = await desktop.renown.identity("owner");
    const switchboard = switchboardGraphql(
      switchboardUrl,
      await reader.bearerToken(),
    );
    const hostKey =
      (await hostKeyRoute(switchboardUrl, await reader.bearerToken(), "status"))
        .body.did ?? "";

    // A drive Connect creates, as an issue is. Connect never sees a write of
    // the bot's while Renown answers.
    const driveId = await createDriveInConnect(page, "created in Connect");
    await attachDrive(page, switchboardUrl, driveId);
    await expect
      .poll(() => switchboard.state(driveId), { timeout: 30_000 })
      .toContain('"created in Connect"');
    await expect
      .poll(() => syncStatusInConnect(page, driveId), { timeout: 30_000 })
      .toBe("SYNCED");

    await desktop.renown.goOffline();
    await desktop.restart();
    await page.reload();
    await expect(page.getByText(t("onboarding.workspace.title"))).toBeVisible({
      timeout: 30_000,
    });
    const worker = await workerConsole(page);

    // The bot writes, offline, as ASSIGN_NUMBER will.
    await switchboard.nameDrive(driveId, "named offline by the bot");
    expect(await switchboard.signers(driveId)).toContainEqual({
      address: desktop.address.owner,
      key: hostKey,
    });
    await expect
      .poll(
        async () => ({
          name: (await driveInConnect(page, driveId))?.name,
          deadLetters: deadLetterLines(worker.lines.join("\n")),
        }),
        { timeout: 30_000 },
      )
      .toEqual({ name: "named offline by the bot", deadLetters: [] });
    await expect
      .poll(() => mailboxesInConnect(page, driveId), { timeout: 30_000 })
      .toEqual({ inbox: 0, outbox: 0, deadLetter: 0 });

    // Renown returns: one more edit in Connect, and both sides agree.
    await desktop.renown.goOnline();
    await addFolderInConnect(page, driveId, "written-online");
    await expect
      .poll(() => switchboard.state(driveId), { timeout: 30_000 })
      .toContain('"written-online"');
    expect(await switchboard.state(driveId)).toContain(
      '"named offline by the bot"',
    );
    expect((await driveInConnect(page, driveId))?.name).toBe(
      "named offline by the bot",
    );
    await expect
      .poll(() => mailboxesInConnect(page, driveId), { timeout: 30_000 })
      .toEqual({ inbox: 0, outbox: 0, deadLetter: 0 });
    expect(deadLetterLines(desktop.stack.log())).toEqual([]);
    expect(deadLetterLines(worker.lines.join("\n"))).toEqual([]);
    await worker.detach();
  },
);
