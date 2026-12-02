// The claim handler below the auth layer: the Switchboard verifies the bearer
// token before the handler runs (`auth: "renown"`), so these tests pass the
// caller the way `ctx.user` would. The token-carrying test, a real Renown
// token against the running desktop stack, belongs with the Renown double
// (tests/desktop/stack-*.test.ts, the `it.todo` for spec 15 criterion 3).
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimInstall,
  handleClaim,
  type ClaimDeps,
} from "./bootstrap-claim.ts";

const ORIGIN = "http://127.0.0.1:6879";
const OWNER = "0x00000000000000000000000000000000000000Aa";
const OTHER = "0x00000000000000000000000000000000000000bb";

let root: string;
let warnings: string[];

beforeEach(() => {
  mkdirSync(path.join(process.cwd(), ".ph"), { recursive: true });
  root = mkdtempSync(path.join(process.cwd(), ".ph", "claim-test-"));
  warnings = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function deps(admins: string[] = []): ClaimDeps {
  return {
    dir: path.join(root, "ticket-landia"),
    allowedOrigin: ORIGIN,
    admins,
    now: () => new Date("2026-12-01T12:00:00Z"),
    warn: (line) => warnings.push(line),
  };
}

type ClaimBody = {
  restart?: boolean;
  error?: { code: string; message: string; owner?: string };
};

async function body(response: Response) {
  return {
    status: response.status,
    json: (await response.json()) as ClaimBody,
  };
}

describe("POST /api/ticket-landia/bootstrap/claim", () => {
  it("refuses a request without a caller", async () => {
    const result = await body(handleClaim(ORIGIN, undefined, deps()));
    expect(result.status).toBe(401);
    expect(result.json.error?.code).toBe("UNAUTHENTICATED");
  });

  it("refuses another origin and writes no record", async () => {
    const d = deps();
    const result = await body(
      handleClaim("http://evil.example", { address: OWNER }, d),
    );
    expect(result.status).toBe(403);
    expect(result.json.error?.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(() => statSync(path.join(d.dir, "install.json"))).toThrow();
    expect(warnings.join("\n")).toContain(
      '"actor":"0x00000000000000000000000000000000000000aa"',
    );
  });

  it("claims an unclaimed install, writes the record 0600, and applies the admin at once", async () => {
    const admins: string[] = [];
    const d = deps(admins);
    await expect(
      body(handleClaim(ORIGIN, { address: OWNER }, d)),
    ).resolves.toEqual({
      status: 200,
      json: { restart: false },
    });
    const file = path.join(d.dir, "install.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      address: OWNER.toLowerCase(),
      claimedAt: "2026-12-01T12:00:00.000Z",
    });
    expect(admins).toEqual([OWNER.toLowerCase()]);
  });

  it("asks for a restart when it can't reach the live admin list", async () => {
    expect(
      (
        await body(
          handleClaim(
            ORIGIN,
            { address: OWNER },
            { ...deps(), admins: undefined },
          ),
        )
      ).json,
    ).toEqual({
      restart: true,
    });
  });

  it("accepts a program's request, which carries no Origin", async () => {
    expect(
      (await body(handleClaim(null, { address: OWNER }, deps()))).status,
    ).toBe(200);
  });

  it("answers the claiming address again without a restart", async () => {
    const d = deps();
    handleClaim(ORIGIN, { address: OWNER }, d);
    await expect(
      body(handleClaim(ORIGIN, { address: OWNER.toLowerCase() }, d)),
    ).resolves.toEqual({
      status: 200,
      json: { restart: false },
    });
  });

  it("refuses any other address with INSTALL_CLAIMED", async () => {
    const d = deps();
    handleClaim(ORIGIN, { address: OWNER }, d);
    const result = await body(handleClaim(ORIGIN, { address: OTHER }, d));
    expect(result.status).toBe(403);
    expect(result.json.error?.code).toBe("INSTALL_CLAIMED");
    expect(result.json.error?.owner).toBe(OWNER.toLowerCase());
    expect(warnings.join("\n")).toContain("claim_refused_claimed");
  });

  it("lets exactly one of two racing claims win", () => {
    const dir = path.join(root, "ticket-landia");
    const outcomes = [
      claimInstall(dir, OWNER, new Date()),
      claimInstall(dir, OTHER, new Date()),
    ].map((o) => o.kind);
    expect(outcomes).toEqual(["claimed", "other"]);
  });
});
