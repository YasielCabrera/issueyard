// A Switchboard whose reactor the caller builds, as a host plugin could hand
// it over through `transformServerOptions` (`options.reactor`). The stock
// Switchboard builds its reactor with the `switchboard` channel scheme, whose
// only channel factory makes passive `polling` channels, and gives it no JWT
// handler, so a remote it adds never calls the other side. This reactor uses
// the `connect` scheme (an active `gql` channel that sends a bearer token, as
// Connect's does) plus the `polling` factory, so it can pull from an owner and
// still serve its own Connect.
import {
  ChannelScheme,
  GqlResponseChannelFactory,
  POLLING_CHANNEL_TYPE,
  ReactorBuilder,
  ReactorClientBuilder,
} from "@powerhousedao/reactor";
import type { SwitchboardConfigInput } from "@powerhousedao/switchboard/config";
import {
  applySwitchboardReactorDefaults,
  createReactorKysely,
  startSwitchboard,
  type SwitchboardReactor,
} from "@powerhousedao/switchboard/server";
import {
  NodeKeyStorage,
  RenownCryptoBuilder,
  RenownCryptoSigner,
  createRenownTrustPolicy,
  type RenownCrypto,
} from "@renown/sdk/node";
import type { DocumentModelModule } from "document-model";
import { ConsoleLogger } from "document-model";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enableNativeTs } from "../../tests/harness/native-ts.js";
import {
  TEST_CHAIN_ID,
  TEST_NETWORK_ID,
  type RenownDouble,
} from "../../tests/harness/renown/index.js";
import { testWallet } from "../../tests/harness/renown/index.js";
import {
  projectFeatureFlags,
  type TestPackage,
} from "../../tests/harness/switchboard/index.js";

export type CustomSwitchboard = {
  url: string;
  graphqlUrl: string;
  dataDir: string;
  handle: SwitchboardReactor;
  client: SwitchboardReactor["reactor"];
  /** The Switchboard's own key, delegated to `delegatedTo`. */
  appKey: string;
  delegatedTo: string;
  /** Bearer tokens the gql channel asked for, by URL. */
  tokenRequests: string[];
  stop(): Promise<void>;
};

function writePackage(dir: string, pkg: TestPackage): string {
  const root = join(dir, "test-package");
  for (const [key, sub] of [
    ["documentModels", "document-models"],
    ["processors", "processors"],
    ["subgraphs", "subgraphs"],
  ] as const) {
    const source = pkg[key];
    if (!source) {
      continue;
    }
    mkdirSync(join(root, "dist/node", sub), { recursive: true });
    writeFileSync(
      join(root, "dist/node", sub, "index.mjs"),
      `export * from ${JSON.stringify(pathToFileURL(source).href)};\n`,
    );
  }
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "ticket-landia-test-package", type: "module" }),
  );
  return root;
}

/** The Switchboard's key file: the one `startSwitchboard` loads from `<dataDir>/.ph`. */
export async function deviceKey(dataDir: string): Promise<RenownCrypto> {
  return new RenownCryptoBuilder()
    .withKeyPairStorage(
      new NodeKeyStorage(join(dataDir, ".ph", ".keypair.json")),
    )
    .build();
}

/**
 * Starts a Switchboard on a caller-built reactor with an active `gql` channel.
 * Its key is delegated to the wallet `delegateTo` through the Renown double
 * (a credential of kind "device"), and it signs in as that address.
 */
export async function startCustomSwitchboard(options: {
  renown: RenownDouble;
  dataDir: string;
  delegateTo: string;
  documentModels: object[];
  package: TestPackage;
  auth: NonNullable<SwitchboardConfigInput["auth"]>;
}): Promise<CustomSwitchboard> {
  enableNativeTs();
  const { dataDir, renown } = options;
  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dataDir, "powerhouse.config.json");
  writeFileSync(configFile, "{}\n");
  const flags = projectFeatureFlags();
  const logger = new ConsoleLogger(["q26-replica"]);
  logger.level = "error";

  const crypto = await deviceKey(dataDir);
  const wallet = testWallet(options.delegateTo);
  const address = wallet.address.toLowerCase();
  await renown.issue(wallet, crypto.did, "ticket-landia-device");
  const signer = new RenownCryptoSigner(crypto, "switchboard", {
    address,
    networkId: TEST_NETWORK_ID,
    chainId: TEST_CHAIN_ID,
  });
  const trustPolicy = createRenownTrustPolicy({
    renownUrl: renown.url,
    ownSigner: signer,
  });
  const tokenRequests: string[] = [];

  const storage = await createReactorKysely({
    reactorDbUrl: undefined,
    reactorPgliteDir: join(dataDir, "reactor-store"),
    reactorPgliteMajor: 17,
    inMemory: false,
    hostPoolSize: () => 1,
    pgliteWorkers: false,
    logger,
  });
  const reactorBuilder = new ReactorBuilder()
    .withKysely(storage.kysely)
    .withStorageFacts(storage.storageFacts)
    .withJwtHandler(async (url) => {
      tokenRequests.push(url);
      return crypto.getBearerToken(address, {});
    })
    .withAdditionalChannelFactory(
      POLLING_CHANNEL_TYPE,
      new GqlResponseChannelFactory(logger),
    );
  if (storage.storeMaintenance) {
    reactorBuilder.withStoreMaintenance(storage.storeMaintenance);
  }
  const clientBuilder = new ReactorClientBuilder().withReactorBuilder(
    reactorBuilder,
  );
  applySwitchboardReactorDefaults(reactorBuilder, clientBuilder, {
    documentModels: options.documentModels as DocumentModelModule[],
    channelScheme: ChannelScheme.CONNECT,
    signalHandlers: false,
    executorConfig: { featureFlags: flags },
    signer: { signer, trustPolicy },
  });
  const module = await clientBuilder.buildModule();

  const config: SwitchboardConfigInput = {
    logLevel: "error",
    configFile,
    server: { port: 0, host: "127.0.0.1" },
    storage: { userDataDir: dataDir, pglite: { workers: false } },
    protocol: { featureFlags: flags },
    auth: { ...options.auth, renown: { url: renown.url } },
    packages: {
      disableLocal: true,
      list: [writePackage(dataDir, options.package)],
    },
    features: { mcp: false, workflows: false },
    inspection: { enabled: true },
  };
  const handle = await startSwitchboard(config, {
    reactor: module,
    signalHandlers: false,
  });
  if (handle.renown && handle.renown.did === crypto.did) {
    await handle.renown.login(`did:pkh:eip155:1:${address}`);
  }
  const url = `http://127.0.0.1:${handle.port}`;
  let stopped = false;
  return {
    url,
    graphqlUrl: `${url}/graphql`,
    dataDir,
    handle,
    client: handle.reactor,
    appKey: crypto.did,
    delegatedTo: address,
    tokenRequests,
    async stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      await handle.shutdown();
      const reactorModule = module.reactorModule as
        | { shutdown?: () => Promise<void> }
        | undefined;
      await reactorModule?.shutdown?.().catch(() => undefined);
      await storage.kysely.destroy().catch(() => undefined);
    },
  };
}

export function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true });
}
