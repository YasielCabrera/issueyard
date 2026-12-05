// 14 §3 "What trusted-team mode sets": the trusted-team variant of the
// desktop build, started as a Switchboard with the desktop bootstrap reading
// an install record. The bootstrap here is the plugin's own `bootstrap`
// function with a file secret store, so the test never writes to the OS
// keychain of the machine it runs on.
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HostPlugin } from "@powerhousedao/host-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { trustedTeam, type FeatureFlags } from "../../scripts/trusted-team.ts";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";

type DesktopAuth = Record<string, unknown> & {
  attachmentReadsFollowDocumentPolicy?: boolean;
};

type BootstrapInput = {
  dir: string;
  env: Record<string, string>;
  keychain: null;
  config: { auth: { admins: string[] } };
  options: object;
  logger: { info(line: string): void; warn(line: string): void };
};

// The hosts are plain JavaScript without declarations, so they load by URL.
const { default: desktop } = (await import(
  `${REPO_ROOT}/hosts/desktop/host.js`
)) as {
  default: {
    children: Record<
      string,
      { config: { switchboard: { auth: DesktopAuth } } }
    >;
  };
};
const { bootstrap } = (await import(
  `${REPO_ROOT}/hosts/desktop/plugins/bootstrap.js`
)) as { bootstrap: (input: BootstrapInput) => unknown };
const projectConfig = JSON.parse(
  readFileSync(join(REPO_ROOT, "powerhouse.config.json"), "utf8"),
) as { connect: { reactor: { featureFlags: FeatureFlags } } };

const desktopAuth =
  desktop.children["desktop-switchboard"].config.switchboard.auth;

const build = trustedTeam({
  featureFlags: projectConfig.connect.reactor.featureFlags,
  auth: desktopAuth,
});

type SeenConfig = {
  auth: {
    admins: string[];
    attachmentReadsFollowDocumentPolicy?: boolean;
  };
  protocol?: { featureFlags?: Partial<FeatureFlags> };
};

let renown: RenownDouble;
let switchboard: TestSwitchboard;
let owner: TestIdentity;
let member: TestIdentity;
let seen: SeenConfig | undefined;
const installDir = mkdtempSync(join(tmpdir(), "trusted-team-install-"));

beforeAll(async () => {
  renown = await RenownDouble.start();
  owner = await renown.identity("alice", "user");
  member = await renown.identity("bob", "user");
  mkdirSync(installDir, { recursive: true });
  writeFileSync(
    join(installDir, "install.json"),
    JSON.stringify({
      address: owner.address,
      claimedAt: "2026-12-02T00:00:00.000Z",
    }),
  );
  const desktopBootstrap = {
    name: "ticket-landia-bootstrap",
    appliesTo: "switchboard",
    enforce: "pre",
    hooks: {
      transformServerOptions: (
        options: unknown,
        ctx: {
          config: SeenConfig;
          options: object;
          logger: BootstrapInput["logger"];
        },
      ) => {
        bootstrap({
          dir: installDir,
          env: {},
          keychain: null,
          config: ctx.config,
          options: ctx.options,
          logger: ctx.logger,
        });
        seen = ctx.config;
        return Promise.resolve(options);
      },
    },
  } as unknown as HostPlugin;
  switchboard = await startTestSwitchboard({
    renown,
    signInAs: "bot",
    featureFlags: build.featureFlags,
    auth: {
      ...(build.auth as Record<string, unknown>),
      // The test's Renown double replaces the desktop's own read model.
      renown: { url: renown.url },
      admins: [],
    },
    package: {
      documentModels: `${REPO_ROOT}/document-models/index.ts`,
      processors: `${REPO_ROOT}/processors/index.ts`,
      subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
    },
    plugins: { "./hosts/desktop/plugins/bootstrap.js": desktopBootstrap },
  });
}, 120_000);

afterAll(async () => {
  await switchboard?.stop();
  await renown?.stop();
  rmSync(installDir, { recursive: true, force: true });
});

const CLEAR = `mutation { clearDeadLetter(remoteName: "none", id: "none") }`;

async function clearAs(caller: TestIdentity) {
  const response = await fetch(`${switchboard.url}/graphql/ticket-landia`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query: CLEAR }),
  });
  const body = (await response.json()) as {
    errors?: { extensions?: { code?: string } }[];
  };
  return body.errors?.[0]?.extensions?.code;
}

describe("trusted-team build", () => {
  // AC 14-5
  it("turns the four flags off and leaves ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY unset, changing nothing else", () => {
    expect(build.featureFlags).toEqual({
      documentDecisions: false,
      authEnforcement: false,
      authGroups: false,
      authConditions: false,
    });
    expect(desktopAuth.attachmentReadsFollowDocumentPolicy).toBe(true);
    expect("attachmentReadsFollowDocumentPolicy" in build.auth).toBe(false);
    const { attachmentReadsFollowDocumentPolicy: _desktopOnly, ...rest } =
      desktopAuth;
    expect(build.auth).toEqual(rest);
  });

  // AC 14-5
  it("starts the Switchboard with the install's one address as the only entry in ADMINS", async () => {
    const health = await fetch(`${switchboard.url}/health`);
    expect(health.status).toBe(200);
    expect(seen?.auth.admins).toEqual([owner.address.toLowerCase()]);
    expect(seen?.auth.attachmentReadsFollowDocumentPolicy).not.toBe(true);
    expect(seen?.protocol?.featureFlags).toMatchObject(build.featureFlags);
    // ADMINS as the Switchboard enforces it: the install's address passes
    // the admin check and reaches the missing dead letter; a member and the
    // bot are refused.
    expect(await clearAs(owner)).toBe("DEAD_LETTER_NOT_FOUND");
    expect(await clearAs(member)).toBe("FORBIDDEN");
    expect(switchboard.identity.address).not.toBe(owner.address.toLowerCase());
  }, 30_000);
});
