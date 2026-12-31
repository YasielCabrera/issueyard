/**
 * A hosted owner that runs the revocation plugin, and a desktop Switchboard
 * a device owns: its reactor is the one `replica-reactor.js` builds, and its
 * own key is delegated to Alice's address. The device replicates the owner's
 * drives through `harnessAddRemote`, as `attachReplica` will.
 */
import type { HostPlugin } from "@powerhousedao/host-core";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { postGraphql, type GraphQLBody } from "../graphql.js";
import type { TestIdentity } from "../renown/index.js";
import {
  freshDataDir,
  HOSTED_AUTH,
  PROJECT_PACKAGE,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../switchboard/index.js";
import { startTracker, type Tracker } from "../tracker/index.js";

export const REVOCATION_PLUGIN =
  "./hosts/switchboard/plugins/agent-revocation.js";
export const REPLICA_PLUGIN = "./hosts/desktop/plugins/replica-reactor.js";

const PACKAGE = {
  ...PROJECT_PACKAGE,
  subgraphs: `${REPO_ROOT}/tests/harness/device/subgraphs.ts`,
};

async function plugin<T>(file: string): Promise<T> {
  const module = (await import(pathToFileURL(join(REPO_ROOT, file)).href)) as {
    default: T;
  };
  return module.default;
}

export const replicaPlugin = async () =>
  (await plugin<() => HostPlugin>(REPLICA_PLUGIN))();

/** A hosted Switchboard with the project's package, the harness's subgraphs and the revocation plugin. */
export async function startOwner(): Promise<Tracker> {
  return startTracker({
    package: { subgraphs: PACKAGE.subgraphs },
    plugins: {
      [REVOCATION_PLUGIN]: await plugin<HostPlugin>(REVOCATION_PLUGIN),
    },
  });
}

export type Device = TestSwitchboard & { owner: TestIdentity };

/** A desktop Switchboard under the desktop settings of 14 §3, signed in as `signInAs`. */
export async function startDevice(
  renown: Tracker["renown"],
  signInAs = "alice",
  options: {
    dataDir?: string;
    /** Wraps the replica plugin, for a test that watches its hooks. */
    wrap?: (plugin: HostPlugin) => HostPlugin;
  } = {},
): Promise<Device> {
  const owner = await renown.identity(signInAs, "user");
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs,
    dataDir: options.dataDir ?? freshDataDir("device"),
    package: PACKAGE,
    auth: {
      ...HOSTED_AUTH,
      admins: [owner.address],
    },
    plugins: {
      [REPLICA_PLUGIN]: (options.wrap ?? ((plugin) => plugin))(
        await replicaPlugin(),
      ),
    },
  });
  return Object.assign(switchboard, { owner });
}

/** One GraphQL request to `url`, signed in as `who`, or without a token. */
export async function post(
  url: string,
  who: TestIdentity | null,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<{ status: number; body: GraphQLBody }> {
  return postGraphql(url, query, variables, {
    token: await who?.bearerToken(),
  });
}

export const REGISTER_DEVICE = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;
export const REVOKE_DEVICE = `mutation ($key: String!) { revokeDevice(switchboardKey: $key) }`;

export const registerDevice = (
  tracker: Tracker,
  who: TestIdentity,
  device: { id: string; label: string; key: string; version: string },
) =>
  tracker.call(
    REGISTER_DEVICE,
    {
      input: {
        id: device.id,
        label: device.label,
        switchboardKey: device.key,
        clientVersion: device.version,
      },
    },
    who,
  );

/** Makes `device` replicate the owner's drive, as `attachReplica` will. */
export async function attachDrive(
  device: Device,
  owner: Tracker,
  driveId: string,
): Promise<void> {
  const { body } = await post(
    device.graphqlUrl,
    device.owner,
    `mutation($name: String!, $driveId: String!, $url: String!) { harnessAddRemote(name: $name, driveId: $driveId, graphqlUrl: $url) }`,
    {
      name: `owner-${driveId}`,
      driveId,
      url: owner.switchboard.graphqlUrl,
    },
  );
  if (body.errors?.length)
    throw new Error(`add remote: ${body.errors[0]?.message}`);
}

/** The HTTP status the owner gives a bearer token. */
export async function ownerStatusForToken(
  owner: Tracker,
  token: string | Promise<string>,
): Promise<number> {
  const { status } = await postGraphql(
    owner.switchboard.graphqlUrl,
    "{ __typename }",
    {},
    { token: await token },
  );
  return status;
}

/** The HTTP status the owner gives the device's own bearer token. */
export async function ownerStatusFor(
  device: Device,
  owner: Tracker,
): Promise<number> {
  const token = await (
    device.handle.renown as {
      getBearerToken(options: object): Promise<string>;
    }
  ).getBearerToken({});
  return ownerStatusForToken(owner, token);
}

/**
 * Forgets that `address` signed out `deviceKey`, as an owner in a process of
 * its own that hasn't heard yet would. The refused set is per process, and a
 * test process holds several Switchboards.
 */
export function forgetRefusal(address: string, deviceKey: string): void {
  const holder = globalThis as Record<symbol, Set<string> | undefined>;
  holder[Symbol.for("issueyard.refused-device-keys")]?.delete(
    `${address.toLowerCase()}|${deviceKey}`,
  );
}
