// @ts-check
// Builds the Switchboard's reactor so it can replicate a drive from another
// Switchboard (spike Q26, S1). The stock reactor uses the `switchboard`
// channel scheme, whose only channel is a passive `polling` one, and has no
// JWT handler: a remote added with `syncManager.add` never calls its owner.
// This reactor uses the `connect` scheme (an active `gql` channel that sends a
// bearer token) plus the `polling` factory, so it also serves its own Connect.
// `transformServerOptions` runs before the Switchboard reads `options.reactor`
// (`server-B4yaG3ob.mjs`), so handing the reactor over there is enough.
//
// The Switchboard skips this wiring for a caller-built reactor, so it is
// repeated here: the package models and upgrade manifests, the signer and the
// trust policy, the store. It stays off: worker pools and the projection
// worker (the caller's reactor owns its executor), the reactor-drive node
// view, keyframes, catch-up priority and processor timing.

import {
  ChannelScheme,
  GqlResponseChannelFactory,
  POLLING_CHANNEL_TYPE,
  ReactorBuilder,
  ReactorClientBuilder,
} from "@powerhousedao/reactor";
import { ImportPackageLoader } from "@powerhousedao/reactor-api";
import { defaultStoreDirs } from "@powerhousedao/shared/clis/ph-dir";
import {
  applySwitchboardReactorDefaults,
  createReactorKysely,
} from "@powerhousedao/switchboard/server";
import { createRenownTrustPolicy } from "@renown/sdk/node";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const POSTGRES = /^postgres(ql)?:\/\//;

/**
 * The context fields this plugin reads.
 * @typedef {object} ReplicaContext
 * @property {any} config The parsed Switchboard config.
 * @property {import("document-model").ILogger} logger
 * @property {any} [renown] The Switchboard's Renown instance, null when its identity failed to load.
 */

/**
 * The PGlite major an existing data dir holds, 17 for a new one.
 * @param {string} dir
 */
function pgliteMajor(dir) {
  const file = join(dir, "PG_VERSION");
  if (!existsSync(file)) return 17;
  const major = Number.parseInt(readFileSync(file, "utf8"), 10);
  return major === 16 ? 16 : 17;
}

/** @param {any} config */
async function loadProject(config) {
  const loader = new ImportPackageLoader();
  const identifiers = [
    ...(config.packages.disableLocal ? [] : [process.cwd()]),
    ...(config.packages.list ?? []),
  ];
  /** @type {any[]} */
  const documentModels = [];
  /** @type {any[]} */
  const upgradeManifests = [];
  for (const identifier of identifiers) {
    documentModels.push(...(await loader.loadDocumentModels(identifier)));
    upgradeManifests.push(...(await loader.loadUpgradeManifests(identifier)));
  }
  return { documentModels, upgradeManifests };
}

/** @param {ReplicaContext} ctx */
function trustPolicyOf(ctx) {
  const { config, renown } = ctx;
  const ownSigner = renown?.signer;
  if (!config.protocol.featureFlags.authEnforcement) {
    return createRenownTrustPolicy({ delegationOnly: true, ownSigner });
  }
  const auth = config.auth.renown;
  if (auth.source === "self") {
    const port = config.server.port;
    return createRenownTrustPolicy({
      switchboard: `http://127.0.0.1:${port}/graphql/renown-read-model`,
      ownSigner,
    });
  }
  return createRenownTrustPolicy({
    ...(auth.switchboardUrl ? { switchboard: auth.switchboardUrl } : {}),
    ...(auth.url ? { renownUrl: auth.url } : {}),
    ownSigner,
  });
}

/** @returns {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: any, ctx: ReplicaContext) => Promise<any>, onShutdown: (ctx: ReplicaContext) => Promise<void> }>} */
export default () => {
  /** @type {(() => Promise<void>) | undefined} */
  let close;
  return {
    name: "ticket-landia-replica-reactor",
    appliesTo: "switchboard",
    hooks: {
      transformServerOptions: async (options, ctx) => {
        const { config, renown, logger } = ctx;
        if (options.reactor) return options;
        if (config.storage.inMemory) return options;
        const dirs = defaultStoreDirs(
          { PH_USER_DATA_DIR: config.storage.userDataDir },
          undefined,
        );
        const reactorPath = config.storage.reactor.url || dirs.reactor;
        const postgres = POSTGRES.test(reactorPath);
        const { documentModels, upgradeManifests } = await loadProject(config);

        const storage = await createReactorKysely({
          reactorDbUrl: postgres ? reactorPath : undefined,
          reactorPgliteDir: postgres ? undefined : reactorPath,
          reactorPgliteMajor: postgres ? 17 : pgliteMajor(reactorPath),
          inMemory: false,
          hostPoolSize: () => config.workers.hostPoolSize,
          pgliteWorkers: config.storage.pglite.workers,
          pgliteSettings: {
            fsync: config.storage.pglite.fsync,
            ...(config.storage.pglite.workerMemoryMb
              ? { workerMemoryMb: config.storage.pglite.workerMemoryMb }
              : {}),
          },
          logger,
        });
        const reactorBuilder = new ReactorBuilder()
          .withKysely(storage.kysely)
          .withStorageFacts(storage.storageFacts)
          .withFeatures({
            legacyProcessorIds: config.protocol.legacyProcessorIds,
          })
          .withUnsupportedStoredDocuments(
            config.protocol.unsupportedStoredDocuments,
          )
          .withJwtHandler(async () =>
            renown?.user ? renown.getBearerToken({}) : undefined,
          )
          .withAdditionalChannelFactory(
            POLLING_CHANNEL_TYPE,
            new GqlResponseChannelFactory(logger),
          );
        if (storage.storeMaintenance) {
          reactorBuilder.withStoreMaintenance(storage.storeMaintenance);
        }
        if (storage.poolInstrumentation) {
          reactorBuilder.withInstrumentedPool(storage.poolInstrumentation);
        }
        const clientBuilder = new ReactorClientBuilder().withReactorBuilder(
          reactorBuilder,
        );
        applySwitchboardReactorDefaults(reactorBuilder, clientBuilder, {
          documentModels,
          upgradeManifests,
          channelScheme: ChannelScheme.CONNECT,
          signalHandlers: options.signalHandlers,
          executorConfig: { featureFlags: config.protocol.featureFlags },
          logger,
          ...(renown ? { signer: { signer: renown.signer } } : {}),
          trustPolicy: { trustPolicy: trustPolicyOf(ctx) },
        });
        const module = await clientBuilder.buildModule();
        close = async () => {
          const reactorModule = /** @type {any} */ (module).reactorModule;
          await reactorModule?.shutdown?.().catch(() => undefined);
          await storage.kysely.destroy().catch(() => undefined);
        };
        logger.info(
          `Replica reactor built over ${reactorPath} (${documentModels.length} document models)`,
        );
        return { ...options, reactor: module };
      },
      onShutdown: async () => {
        await close?.();
        close = undefined;
      },
    },
  };
};
