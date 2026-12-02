// ci: needs the build
// A fresh install, which every test here shares. The desktop host in CI mode,
// started for real; stack-helpers.ts says how to run it.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DesktopStack, startDesktopStack } from "./stack.ts";
import { hostKeyRoute, switchboardGraphql } from "./switchboard-client.ts";
import {
  switchboardPort,
  connectPort,
  ports,
  START,
  listeners,
  reachable,
  lanAddresses,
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

  describe("a fresh install", () => {
    let stack: DesktopStack | undefined;
    const running = (): DesktopStack => {
      if (!stack) {
        throw new Error("the stack did not start");
      }
      return stack;
    };
    beforeAll(async () => {
      stack = await startDesktopStack({ ...ports, renownUrl: renown.url });
    }, START);

    afterAll(async () => {
      if (!stack) {
        return;
      }
      await running().stop();
      expect(running().log()).toContain(
        "[switchboard][reactor] Shutdown complete",
      );
    }, 60_000);

    // AC 02-1, AC 14-1, AC 15-2
    it.runIf(process.platform === "linux")(
      "listens on 127.0.0.1 only, on the pinned ports",
      () => {
        expect(listeners(switchboardPort)).toEqual(["127.0.0.1"]);
        expect(listeners(connectPort)).toEqual(["127.0.0.1"]);
      },
    );

    // AC 14-1
    it("can't be reached on the machine's network addresses", async () => {
      for (const address of lanAddresses()) {
        await expect(reachable(address, switchboardPort)).resolves.toBe(false);
        await expect(reachable(address, connectPort)).resolves.toBe(false);
      }
    });

    // AC 14-1, AC 16-8
    it("answers /health without a token and refuses GraphQL without one", async () => {
      expect((await fetch(`${running().switchboardUrl}/health`)).status).toBe(
        200,
      );
      const graphql = await fetch(`${running().switchboardUrl}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      expect(graphql.status).toBe(401);
    });

    // AC 02-1, AC 16-8
    it("runs the enforcement flags and the settings of 14 §3", () => {
      const log = running().log();
      expect(log).toContain(
        "Reactor feature flags enabled: documentDecisions, authEnforcement, authGroups, authConditions",
      );
      expect(log).toContain("policy: DOCUMENT_PERMISSIONS");
      expect(log).toContain(
        "anonymous callers are rejected with a 401 before any subgraph, except on /health, /ready, /graphql/ticket-landia-public",
      );
      expect(log).toMatch(
        /composition: 5 plugin\(s\) in order — ticket-landia-bootstrap, switchboard-attachments, switchboard-privacy, ticket-landia-reactor-writes, ticket-landia-protect-drives/,
      );
    });

    // AC 02-1
    it("serves a Connect attached to the Switchboard's drives", async () => {
      const config = (await (
        await fetch(`${running().connectUrl}/powerhouse.config.json`)
      ).json()) as {
        connect: { drives: { defaultDrives: { url: string }[] } };
      };
      expect(config.connect.drives.defaultDrives.map((d) => d.url)).toEqual([
        `http://localhost:${switchboardPort}/d/system`,
      ]);
    });

    // AC 15-2
    it("keeps its stores and both secrets under the user data dir, in the fallback file", () => {
      const ph = path.join(running().dataDir, ".ph");
      expect(existsSync(path.join(ph, "reactor-storage"))).toBe(true);
      expect(existsSync(path.join(ph, "read-storage"))).toBe(true);
      const secrets = path.join(ph, "ticket-landia", "secrets.json");
      expect(statSync(secrets).mode & 0o777).toBe(0o600);
      expect(
        Object.keys(
          JSON.parse(readFileSync(secrets, "utf8")) as Record<string, string>,
        ).sort(),
      ).toEqual([
        "ticket-landia/attachment-signing",
        "ticket-landia/token-key",
      ]);
      expect(running().log()).toContain(
        '"event":"secrets_ready","store":"file","fresh":true',
      );
      expect(running().log()).not.toContain(
        "PH_ATTACHMENT_URL_SIGNING_SECRET is not set",
      );
      for (const identity of [".keypair.json", ".renown.json"]) {
        expect(statSync(path.join(ph, identity)).mode & 0o777).toBe(0o600);
      }
    });

    it("serves the claim route, which needs a token", async () => {
      const claim = await fetch(
        `${running().switchboardUrl}/api/ticket-landia/bootstrap/claim`,
        {
          method: "POST",
          headers: { origin: running().connectUrl },
        },
      );
      expect(claim.status).toBe(401);
      expect(running().log()).toContain('"event":"unclaimed"');
    });

    // AC 16-8
    it("accepts a test identity from the Renown double", async () => {
      // The Switchboard verifies through its own read model, which asks
      // the double (04 "Offline and credential expiry").
      expect(running().log()).toContain(
        "Renown credentials will be verified against this switchboard's own renown read model",
      );
      const graphql = await fetch(`${running().switchboardUrl}/graphql`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${await owner.bearerToken()}`,
        },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      expect(graphql.status).toBe(200);
      expect(renown.lookups).toContainEqual(
        expect.objectContaining({
          appKey: owner.appKey,
          found: true,
          client: "node",
        }),
      );
    });

    // AC 15-3, AC 14-25
    it("claims the install with a double token: the address is the only admin at once", async () => {
      const ownerToken = await owner.bearerToken();
      const otherToken = await other.bearerToken();
      const url = running().switchboardUrl;
      await expect(systemDriveStatus(url, ownerToken)).resolves.toBe(404);

      const foreign = await claim(running(), ownerToken, "http://evil.example");
      expect(foreign.status).toBe(403);
      expect(
        ((await foreign.json()) as { error: { code: string } }).error.code,
      ).toBe("ORIGIN_NOT_ALLOWED");

      const claimed = await claim(running(), ownerToken);
      expect(claimed.status).toBe(200);
      await expect(claimed.json()).resolves.toEqual({ restart: false });
      const record = JSON.parse(
        readFileSync(
          path.join(running().dataDir, ".ph", "ticket-landia", "install.json"),
          "utf8",
        ),
      ) as { address: string };
      expect(record.address).toBe(owner.address);

      // No restart: the admin list the services read changed in place.
      await expect(systemDriveStatus(url, ownerToken)).resolves.toBe(200);
      await expect(systemDriveStatus(url, otherToken)).resolves.toBe(404);

      const second = await claim(running(), otherToken);
      expect(second.status).toBe(403);
      await expect(second.json()).resolves.toMatchObject({
        error: { code: "INSTALL_CLAIMED", owner: owner.address },
      });
      await expect(systemDriveStatus(url, otherToken)).resolves.toBe(404);
      const again = await claim(running(), ownerToken);
      await expect(again.json()).resolves.toEqual({ restart: false });
    });

    // AC 14-24
    it("refuses a write mutation on /graphql/r to a signed-in caller who isn't the admin", async () => {
      expect(running().log()).toContain(
        "Reactor subgraph write mutations are refused to callers outside ADMINS",
      );
      const outsider = switchboardGraphql(
        running().switchboardUrl,
        await other.bearerToken(),
      );
      await expect(outsider.nameDrive("system", "renamed")).rejects.toThrow(
        "Forbidden: insufficient permissions to write through the reactor subgraph: only the Switchboard's ADMINS may",
      );
    });

    // AC 15-16
    it("delegates its own key to the owner through Renown's console, without a restart", async () => {
      const url = running().switchboardUrl;
      const connect = running().connectUrl;
      const ownerToken = await owner.bearerToken();
      const bot = switchboardGraphql(url, ownerToken);

      expect(
        (await hostKeyRoute(url, undefined, "start", connect)).status,
      ).toBe(401);
      await expect(
        hostKeyRoute(url, ownerToken, "start", "http://evil.example"),
      ).resolves.toMatchObject({
        status: 403,
        body: { error: { code: "ORIGIN_NOT_ALLOWED" } },
      });
      await expect(
        hostKeyRoute(url, await other.bearerToken(), "start", connect),
      ).resolves.toMatchObject({
        status: 403,
        body: { error: { code: "NOT_OWNER" } },
      });

      const before = await hostKeyRoute(url, ownerToken, "status");
      expect(before.body.state).toBe("none");
      const hostKey = before.body.did ?? "";
      expect(running().log()).toContain(
        `Switchboard identity initialized: ${hostKey}`,
      );
      const unsigned = await bot.botDrive(owner.address);
      await expect(bot.signers(unsigned)).resolves.toContainEqual({
        address: "",
        key: hostKey,
      });

      const delegated = await delegateHostKey(running(), renown, owner);
      expect(delegated).toMatchObject({
        state: "delegated",
        did: hostKey,
        address: owner.address,
      });
      expect(Date.parse(delegated.expiresAt ?? "")).toBeGreaterThan(Date.now());
      // Idempotent: a valid delegation starts no second approval.
      expect(
        (await hostKeyRoute(url, ownerToken, "start", connect)).body.state,
      ).toBe("delegated");
      expect(
        running().log().split('"event":"host_key_approval_started"'),
      ).toHaveLength(2);
      expect(renown.consoleApprovals.map((a) => a.appKey)).toEqual([hostKey]);

      const signed = await bot.botDrive(owner.address);
      await expect(bot.signers(signed)).resolves.toContainEqual({
        address: owner.address,
        key: hostKey,
      });
      const credential = path.join(running().dataDir, ".ph", ".renown.json");
      expect(statSync(credential).mode & 0o777).toBe(0o600);
    });
  });
});
