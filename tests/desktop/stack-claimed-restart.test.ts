// ci: needs the build
// The next start of a claimed install. The desktop host in CI mode, started
// for real; stack-helpers.ts says how to run it.
import { rmSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { freshDataDir, startDesktopStack } from "./stack.ts";
import { hostKeyRoute, switchboardGraphql } from "./switchboard-client.ts";
import {
  ports,
  START,
  systemDriveStatus,
  claim,
  delegateHostKey,
  stackTests,
  useDoubles,
  type Doubles,
} from "./stack-helpers.ts";

describe.skipIf(!stackTests)("the desktop host in CI mode", () => {
  const doubles = useDoubles();
  let renown: Doubles["renown"];
  let owner: Doubles["owner"];
  let other: Doubles["other"];
  beforeAll(() => {
    ({ renown, owner, other } = doubles());
  });

  // AC 15-3
  it(
    "sets the claimed address as the only admin, and keeps the host key's delegation, at the next start",
    async () => {
      const dataDir = freshDataDir("claimed");
      const first = await startDesktopStack({
        ...ports,
        dataDir,
        renownUrl: renown.url,
      });
      let hostKey = "";
      try {
        expect((await claim(first, await owner.bearerToken())).status).toBe(
          200,
        );
        hostKey = (await delegateHostKey(first, renown, owner)).did ?? "";
      } finally {
        await first.stop();
      }
      const second = await startDesktopStack({
        ...ports,
        dataDir,
        renownUrl: renown.url,
      });
      try {
        expect(second.log()).toContain(
          '"event":"admin_from_install_record","admins":1',
        );
        const url = second.switchboardUrl;
        await expect(
          systemDriveStatus(url, await owner.bearerToken()),
        ).resolves.toBe(200);
        await expect(
          systemDriveStatus(url, await other.bearerToken()),
        ).resolves.toBe(404);
        // The Switchboard loads the stored credential at start.
        expect(
          (await hostKeyRoute(url, await owner.bearerToken(), "status")).body,
        ).toMatchObject({ state: "delegated", did: hostKey });
        const bot = switchboardGraphql(url, await owner.bearerToken());
        await expect(
          bot.signers(await bot.botDrive(owner.address)),
        ).resolves.toContainEqual({ address: owner.address, key: hostKey });
      } finally {
        await second.stop();
        rmSync(dataDir, { recursive: true, force: true });
      }
    },
    2 * START,
  );
});
