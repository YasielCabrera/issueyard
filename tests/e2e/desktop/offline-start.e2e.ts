// Working offline after one online sign-in (04 "Offline and credential
// expiry"), within what Q23 recorded (spikes/q23): the local Switchboard
// accepts an edit offline from a key it verified online since it started,
// and an offline restart starts with Connect still signed in.
import { t } from "../../../ui/strings/index.js";
import { startClientPeer } from "../../harness/two-reactors/index.js";
import { expect, signIn, test } from "./fixture.js";

async function switchboardHolds(
  graphqlUrl: string,
  token: string,
  driveId: string,
  text: string,
) {
  const response = await fetch(`${graphqlUrl}/r`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      query: `{ document(idOrSlug: "${driveId}") { document { state } } }`,
    }),
  });
  return (await response.text()).includes(text);
}

// AC 04-2
test("after one online sign-in, an edit reaches the Switchboard offline, and the stack starts offline signed in", async ({
  page,
  desktop,
}) => {
  await signIn(page, "owner");
  await expect(page.getByText(t("onboarding.noWorkspace.title"))).toBeVisible();

  // A Connect-shaped reactor signed as the same account makes the edit;
  // M0's Connect has no workspace drive to edit yet. Base-reducer 2 matches
  // the desktop Switchboard (spikes/q23, "Also observed").
  const owner = await desktop.renown.identity("owner");
  const graphqlUrl = `${desktop.stack.switchboardUrl}/graphql`;
  const peer = await startClientPeer({
    name: "connect",
    identity: owner,
    renown: desktop.renown,
    switchboard: { graphqlUrl },
    documentModels: [],
    featureFlags: { undoV3: false } as object,
  });
  try {
    const drive = await peer.client.write.drives.create({
      global: { name: "offline" },
    });
    await drive.readable;
    await peer.attachDrive(drive.documentId);
    const token = await owner.bearerToken();
    await expect
      .poll(() =>
        switchboardHolds(graphqlUrl, token, drive.documentId, drive.documentId),
      )
      .toBe(true);

    // The Switchboard keeps the signer verdicts it got online in memory; a
    // key it first meets offline is refused (spikes/q23).
    await peer.client.write.drives.addFolder(drive.documentId, "online");
    await expect
      .poll(() =>
        switchboardHolds(graphqlUrl, token, drive.documentId, '"online"'),
      )
      .toBe(true);

    await desktop.renown.goOffline();
    await peer.client.write.drives.addFolder(
      drive.documentId,
      "written-offline",
    );
    await expect
      .poll(
        () =>
          switchboardHolds(
            graphqlUrl,
            token,
            drive.documentId,
            "written-offline",
          ),
        { timeout: 30_000 },
      )
      .toBe(true);
  } finally {
    await peer.stop();
  }

  await desktop.restart();
  await page.reload();
  await expect(page.getByText(t("onboarding.noWorkspace.title"))).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(t("onboarding.offline.title"))).toHaveCount(0);
  await desktop.renown.goOnline();
});
