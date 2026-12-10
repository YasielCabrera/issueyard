// Working offline after one online sign-in (04 "Offline and credential
// expiry"; docs/spikes/q23): the desktop restarts with Renown unreachable, the
// real Connect makes an edit with no online edit before it, the local
// Switchboard accepts it from the credential it kept online, and the two
// converge with no dead letter once Renown is back. A key the Switchboard
// never verified online is still refused offline.
import { t } from "../../../ui/strings/index.js";
import { switchboardGraphql } from "../../desktop/switchboard-client.js";
import {
  addFolderInConnect,
  attachDrive,
  connectKey,
  createDriveInConnect,
  driveInConnect,
  mailboxesInConnect,
  syncStatusInConnect,
} from "./connect-reactor.js";
import { expect, finishFirstRun, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: true, name: "offline-start" } });

/** What the desktop Switchboard's read model answers for one key. */
async function readModelRows(
  switchboardUrl: string,
  token: string,
  address: string,
  appKey: string,
) {
  const response = await fetch(`${switchboardUrl}/graphql/renown-read-model`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      query: `query ($input: RenownCredentialsInput!) {
        renownCredentials(input: $input) { credentialSubjectId }
      }`,
      variables: {
        input: {
          driveId: `renown-${address}`,
          ethAddress: address,
          did: appKey,
        },
      },
    }),
  });
  const body = (await response.json()) as {
    data?: { renownCredentials: { credentialSubjectId: string }[] };
  };
  return body.data?.renownCredentials;
}

const deadLetterLines = (log: string) =>
  log.split("\n").filter((line) => line.includes("Dead letter"));

test.describe.serial("a restart without a network", () => {
  // AC 04-2
  test(
    "Connect's offline edit reaches the local Switchboard, survives a reload, and converges when Renown returns",
    { tag: "@slow" },
    async ({ page, desktop }) => {
      test.setTimeout(300_000);
      await finishFirstRun(page, "owner");
      const switchboardUrl = desktop.stack.switchboardUrl;
      // The test reads the Switchboard as the owner with a key of its own,
      // which the Switchboard verifies, and keeps, while online.
      const reader = await desktop.renown.identity("owner");
      const switchboard = switchboardGraphql(
        switchboardUrl,
        await reader.bearerToken(),
      );

      const driveId = await createDriveInConnect(page, "offline");
      await attachDrive(page, switchboardUrl, driveId);
      await expect
        .poll(() => switchboard.state(driveId), { timeout: 30_000 })
        .toContain('"offline"');
      // Connect keeps a remote it added across a reload only once the
      // Switchboard acknowledged it; a reload before that drops the remote
      // (docs/spikes/q23, "Also observed").
      await expect
        .poll(() => syncStatusInConnect(page, driveId), { timeout: 30_000 })
        .toBe("SYNCED");
      const connectSigner = {
        address: desktop.address.owner,
        key: await connectKey(page),
      };

      await desktop.renown.goOffline();
      await desktop.restart();
      await page.reload();
      await expect(page.getByText(t("onboarding.workspace.title"))).toBeVisible(
        {
          timeout: 30_000,
        },
      );
      await expect(page.getByText(t("onboarding.offline.title"))).toHaveCount(
        0,
      );

      // The first edit of this session, made offline.
      await addFolderInConnect(page, driveId, "written-offline");
      await expect
        .poll(async () => (await driveInConnect(page, driveId))?.folders)
        .toContain("written-offline");
      await expect
        .poll(() => switchboard.state(driveId), { timeout: 30_000 })
        .toContain('"written-offline"');
      expect(await switchboard.signers(driveId)).toContainEqual(connectSigner);
      expect(desktop.stack.log()).toContain(
        "renown_unreachable_kept_credentials",
      );
      await expect
        .poll(() => syncStatusInConnect(page, driveId), { timeout: 30_000 })
        .toBe("SYNCED");
      await page.reload();
      await expect
        .poll(async () => (await driveInConnect(page, driveId))?.folders, {
          timeout: 30_000,
        })
        .toContain("written-offline");

      // Renown returns: one more edit, and both sides hold both folders.
      await desktop.renown.goOnline();
      await addFolderInConnect(page, driveId, "written-online");
      await expect
        .poll(() => switchboard.state(driveId), { timeout: 30_000 })
        .toContain('"written-online"');
      expect((await driveInConnect(page, driveId))?.folders.toSorted()).toEqual(
        ["written-offline", "written-online"],
      );
      await expect
        .poll(() => mailboxesInConnect(page, driveId), { timeout: 30_000 })
        .toEqual({ inbox: 0, outbox: 0, deadLetter: 0 });
      expect(deadLetterLines(desktop.stack.log())).toEqual([]);
    },
  );

  // AC 04-20
  test(
    "a key the Switchboard never verified online is refused offline",
    { tag: "@slow" },
    async ({ desktop }) => {
      test.setTimeout(180_000);
      const switchboardUrl = desktop.stack.switchboardUrl;
      const reader = await desktop.renown.identity("owner");
      expect(
        await readModelRows(
          switchboardUrl,
          await reader.bearerToken(),
          reader.address,
          reader.appKey,
        ),
      ).toEqual([{ credentialSubjectId: reader.appKey }]);
      // Renown holds a credential for this key, for the same address, but the
      // Switchboard never met the key before Renown went away.
      const unseen = await desktop.renown.identity("owner");

      await desktop.renown.goOffline();
      await desktop.restart();
      const response = await fetch(`${switchboardUrl}/graphql/r`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await unseen.bearerToken()}`,
        },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      expect(response.status).toBe(401);
      // The trust policy reads the same read model, which has nothing for it.
      expect(
        await readModelRows(
          switchboardUrl,
          await reader.bearerToken(),
          unseen.address,
          unseen.appKey,
        ),
      ).toEqual([]);
      await desktop.renown.goOnline();
    },
  );
});
