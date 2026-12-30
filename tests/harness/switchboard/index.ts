import type { IReactorClient } from "@powerhousedao/reactor";
import {
  startSwitchboard,
  type SwitchboardReactor,
} from "@powerhousedao/switchboard/server";
import type { SwitchboardConfigInput } from "@powerhousedao/switchboard/config";
import type { HostPlugin } from "@powerhousedao/host-core";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { enableNativeTs } from "../native-ts.js";
import { testWallet, type RenownDouble } from "../renown/index.js";

export const REPO_ROOT = resolve(import.meta.dirname, "../../..");
export const TEST_DATA_ROOT = join(REPO_ROOT, "tests/.data");

export type FeatureFlags = {
  documentDecisions: boolean;
  authEnforcement: boolean;
  authGroups: boolean;
  authConditions: boolean;
};

/** The flags of `connect.reactor` in powerhouse.config.json, which both hosts read. */
export function projectFeatureFlags(): FeatureFlags {
  const config = JSON.parse(
    readFileSync(join(REPO_ROOT, "powerhouse.config.json"), "utf8"),
  ) as { connect?: { reactor?: { featureFlags?: Partial<FeatureFlags> } } };
  const flags = config.connect?.reactor?.featureFlags ?? {};
  return {
    documentDecisions: flags.documentDecisions ?? false,
    authEnforcement: flags.authEnforcement ?? false,
    authGroups: flags.authGroups ?? false,
    authConditions: flags.authConditions ?? false,
  };
}

/** Absolute paths of modules shaped like a package's entries. */
export type TestPackage = {
  /** Exports document model modules, e.g. `tests/harness/spike-model/index.ts`. */
  documentModels?: string;
  /** Exports `processorFactory(module) => (driveHeader) => records`. */
  processors?: string;
  /** Exports subgraph classes. */
  subgraphs?: string;
};

export type TestSwitchboardOptions = {
  /** Answers Switchboard's credential lookups. Required when authEnforcement is on. */
  renown?: RenownDouble;
  /** Signs the Switchboard in as this wallet name, as `ph login` would. */
  signInAs?: string;
  /** Defaults to the project's flags (all four on). */
  featureFlags?: Partial<FeatureFlags>;
  /** Merged over `{ enabled: false }`; `renown` is set from `options.renown`. */
  auth?: SwitchboardConfigInput["auth"];
  package?: TestPackage;
  /** Rebind the original loopback address when exercising owner restart. */
  port?: number;
  /** Opt-in disposable PostgreSQL databases for hosted benchmarks. */
  postgres?: { reactor: string; readModel: string };
  /** Created under tests/.data/ when omitted; removed on stop unless `keepData`. */
  dataDir?: string;
  keepData?: boolean;
  /**
   * Switchboard plugins to boot, by their module path, as a host file's
   * `runner.plugins` lists them. Only these run: no built-in plugin.
   */
  plugins?: Record<string, HostPlugin>;
  /** The Switchboard's own key, as a Renown keypair file; a new key otherwise. */
  keypairPath?: string;
};

/** The auth settings of a hosted Switchboard, without its admins. */
export const HOSTED_AUTH = {
  enabled: true,
  resolveIdentity: true,
  requireAuthenticatedCaller: true,
  requireAuthenticatedCallerExemptPaths: [
    "/health",
    "/ready",
    "/graphql/issueyard-public",
  ],
  documentPermissions: { enabled: true },
  defaultProtection: false,
} satisfies TestSwitchboardOptions["auth"];

/** The project's own package. */
export const PROJECT_PACKAGE = {
  documentModels: `${REPO_ROOT}/document-models/index.ts`,
  processors: `${REPO_ROOT}/processors/index.ts`,
  subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
} satisfies TestPackage;

export type TestSwitchboard = {
  url: string;
  graphqlUrl: string;
  port: number;
  dataDir: string;
  client: IReactorClient;
  handle: SwitchboardReactor;
  /** The Switchboard's own app key and, after `signInAs`, its address. */
  identity: { appKey: string; address: string | null };
  driveUrl(slugOrId: string): string;
  stop(): Promise<void>;
};

export function freshDataDir(label: string): string {
  const dir = join(
    TEST_DATA_ROOT,
    `${label}-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeTestPackage(dir: string, pkg: TestPackage): string {
  const root = join(dir, "test-package");
  const entries: [keyof TestPackage, string][] = [
    ["documentModels", "document-models"],
    ["processors", "processors"],
    ["subgraphs", "subgraphs"],
  ];
  for (const [key, subPath] of entries) {
    const source = pkg[key];
    if (!source) continue;
    const target = join(root, "dist/node", subPath);
    mkdirSync(target, { recursive: true });
    writeFileSync(
      join(target, "index.mjs"),
      `export * from ${JSON.stringify(pathToFileURL(source).href)};\n`,
    );
  }
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "issueyard-test-package", type: "module" }),
  );
  return root;
}

/**
 * Starts a Switchboard in this process: disposable PGlite stores by default,
 * an OS-picked port on 127.0.0.1, the project's enforcement flags unless the
 * test overrides them, and the test's own package of models, processors and
 * subgraphs, loaded by Switchboard's own package loader.
 */
export async function startTestSwitchboard(
  options: TestSwitchboardOptions = {},
): Promise<TestSwitchboard> {
  enableNativeTs();
  const flags = { ...projectFeatureFlags(), ...options.featureFlags };
  if (flags.authEnforcement && !options.renown) {
    throw new Error("authEnforcement is on: pass a RenownDouble as `renown`");
  }
  const dataDir = options.dataDir ?? freshDataDir("switchboard");
  const configFile = join(dataDir, "powerhouse.config.json");
  writeFileSync(configFile, "{}\n");
  const packages = options.package
    ? [writeTestPackage(dataDir, options.package)]
    : [];

  const config: SwitchboardConfigInput = {
    logLevel:
      (process.env
        .ISSUEYARD_SWITCHBOARD_LOG_LEVEL as SwitchboardConfigInput["logLevel"]) ??
      "error",
    configFile,
    server: { port: options.port ?? 0, host: "127.0.0.1" },
    storage: {
      userDataDir: dataDir,
      // Only callers that keep or reopen a store need durable PGlite.
      inMemory: !options.dataDir && !options.keepData && !options.postgres,
      pglite: { workers: false },
      ...(options.postgres && {
        reactor: { url: options.postgres.reactor },
        readModel: { url: options.postgres.readModel },
      }),
    },
    protocol: { featureFlags: flags },
    auth: {
      enabled: false,
      ...options.auth,
      renown: { url: options.renown?.url, ...options.auth?.renown },
    },
    packages: { disableLocal: true, list: packages },
    features: {
      mcp: false,
      workflows: false,
      ...(options.plugins ? { pluginHost: true } : {}),
    },
    inspection: { enabled: true },
    ...(options.keypairPath
      ? { identity: { keypairPath: options.keypairPath } }
      : {}),
  };
  const pluginComposition = Object.entries(options.plugins ?? {}).map(
    ([module, plugin]) => ({
      entry: { module, enabled: true, verbs: "*" as const, config: {} },
      plugin,
      provenance: "local" as const,
    }),
  );
  const handle = await startSwitchboard(config, {
    signalHandlers: false,
    ...(options.plugins ? { pluginComposition } : {}),
  });
  const renown = handle.renown;
  if (options.signInAs) {
    if (!renown || !options.renown) {
      throw new Error(
        "signInAs needs a RenownDouble and a Switchboard identity",
      );
    }
    const wallet = testWallet(options.signInAs);
    await options.renown.issue(wallet, renown.did, "switchboard");
    await renown.login(`did:pkh:eip155:1:${wallet.address.toLowerCase()}`);
  }
  const url = `http://127.0.0.1:${handle.port}`;
  let stopped = false;
  return {
    url,
    graphqlUrl: `${url}/graphql`,
    port: handle.port,
    dataDir,
    client: handle.reactor,
    handle,
    identity: {
      appKey: renown?.did ?? "",
      address: renown?.user?.address?.toLowerCase() ?? null,
    },
    driveUrl: (slugOrId) => `${url}/d/${slugOrId}`,
    async stop() {
      if (stopped) return;
      stopped = true;
      await handle.shutdown();
      if (!options.keepData && !options.dataDir) {
        rmSync(dataDir, { recursive: true, force: true });
      }
    },
  };
}
