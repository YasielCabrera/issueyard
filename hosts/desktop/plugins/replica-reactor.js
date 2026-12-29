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

import { ReactorBuilder, ReactorClientBuilder } from "@powerhousedao/reactor";
import { ReplicaSync, replicaStatistics } from "./replica-sync.js";
import { ImportPackageLoader } from "@powerhousedao/reactor-api";
import { defaultStoreDirs } from "@powerhousedao/shared/clis/ph-dir";
import {
  applySwitchboardReactorDefaults,
  createReactorKysely,
} from "@powerhousedao/switchboard/server";
import { createRenownTrustPolicy } from "@renown/sdk/node";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const POSTGRES = /^postgres(ql)?:\/\//;

/**
 * The context fields this plugin reads.
 * @typedef {object} ReplicaContext
 * @property {any} config The parsed Switchboard config.
 * @property {import("document-model").ILogger} logger
 * @property {any} [renown] The Switchboard's Renown instance, null when its identity failed to load.
 * @property {{ dispose: () => Promise<void> | void }} [api] The running API, set once the HTTP stack is mounted.
 */

/** Store dirs this process holds, so a second plugin instance on one dir fails here. */
const held = new Set();

/**
 * The exclusive lock the Switchboard takes on each PGlite store it opens
 * itself (`<dir>.lock`, the owner's pid), taken here because this plugin
 * opens the reactor store before the Switchboard would. Throws when another
 * live process, or another instance in this one, holds the store.
 * @param {string} dir
 * @returns {() => void} Releases the lock.
 */
function lockStore(dir) {
  const store = resolve(dir);
  const file = `${store}.lock`;
  if (held.has(store)) throw new Error(inUse(store, process.pid));
  mkdirSync(dirname(file), { recursive: true });
  try {
    const owner = JSON.parse(readFileSync(file, "utf8")).pid;
    if (owner !== process.pid && isAlive(owner))
      throw new Error(inUse(store, owner));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("The PGlite store"))
      throw error;
  }
  writeFileSync(
    file,
    `${JSON.stringify({
      pid: process.pid,
      startedAt: new Date().toISOString(),
      command: process.argv.slice(1).join(" ").slice(0, 200),
    })}
`,
  );
  held.add(store);
  const release = () => {
    if (!held.delete(store)) return;
    try {
      if (JSON.parse(readFileSync(file, "utf8")).pid === process.pid)
        rmSync(file);
    } catch {}
  };
  process.once("exit", release);
  return release;
}

/** @param {string} store @param {number} pid */
const inUse = (store, pid) =>
  `The PGlite store ${store} is in use by another process (pid ${pid}). Two processes on one PGlite store corrupt it. Stop that process first, or point this one at a different store.`;

/** @param {number} pid */
function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM";
  }
}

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
  /** @type {ReplicaContext | undefined} */
  let host;
  /** @type {Promise<void> | undefined} */
  let apiDrained;
  /** Drains the HTTP stack, GraphQL, processors and read-model DB: always before the reactor's. */
  const drainApi = async () => {
    const api = host?.api;
    if (api) await (apiDrained ??= Promise.resolve(api.dispose()));
  };
  return {
    name: "issueyard-replica-reactor",
    appliesTo: "switchboard",
    hooks: {
      transformServerOptions: async (options, ctx) => {
        const { config, renown, logger } = ctx;
        if (options.reactor) return options;
        if (config.storage.inMemory) return options;
        host = ctx;
        const dirs = defaultStoreDirs(
          { PH_USER_DATA_DIR: config.storage.userDataDir },
          undefined,
        );
        const reactorPath = config.storage.reactor.url || dirs.reactor;
        const postgres = POSTGRES.test(reactorPath);
        const unlock = postgres ? () => {} : lockStore(reactorPath);
        /** @type {Awaited<ReturnType<typeof createReactorKysely>> | undefined} */
        let storage;
        /** @type {ReturnType<typeof replicaStatistics> | undefined} */
        let statistics;
        try {
          const { documentModels, upgradeManifests } =
            await loadProject(config);

          storage = await createReactorKysely({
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
          const opened = storage;
          if (!postgres) statistics = replicaStatistics(opened.kysely, logger);
          const reactorBuilder = new ReactorBuilder()
            .withKysely(opened.kysely)
            .withStorageFacts(opened.storageFacts)
            .withFeatures({
              legacyProcessorIds: config.protocol.legacyProcessorIds,
            })
            .withUnsupportedStoredDocuments(
              config.protocol.unsupportedStoredDocuments,
            )
            .withSync(
              new ReplicaSync(
                async () =>
                  renown?.user ? renown.getBearerToken({}) : undefined,
                statistics,
              ),
            )
            .withShutdownHook(drainApi)
            .withShutdownHook(async () => {
              await statistics?.close();
              await opened.kysely.destroy().catch(() => undefined);
              unlock();
            });
          if (opened.storeMaintenance) {
            reactorBuilder.withStoreMaintenance(opened.storeMaintenance);
          }
          if (opened.poolInstrumentation) {
            reactorBuilder.withInstrumentedPool(opened.poolInstrumentation);
          }
          const clientBuilder = new ReactorClientBuilder().withReactorBuilder(
            reactorBuilder,
          );
          applySwitchboardReactorDefaults(reactorBuilder, clientBuilder, {
            documentModels,
            upgradeManifests,
            channelScheme: false,
            signalHandlers: options.signalHandlers,
            executorConfig: { featureFlags: config.protocol.featureFlags },
            logger,
            ...(renown ? { signer: { signer: renown.signer } } : {}),
            trustPolicy: { trustPolicy: trustPolicyOf(ctx) },
          });
          const module = await clientBuilder.buildModule();
          close = async () => {
            await drainApi();
            const reactorModule = /** @type {any} */ (module).reactorModule;
            await reactorModule?.shutdown?.().catch(() => undefined);
            await statistics?.close();
            await opened.kysely.destroy().catch(() => undefined);
            unlock();
          };
          // The platform logs this line when it builds the reactor; it no
          // longer does, so this plugin states the flags it applied.
          const enabledFlags = Object.entries(config.protocol.featureFlags)
            .filter(([, on]) => on)
            .map(([name]) => name);
          logger.info(
            `Reactor feature flags enabled: ${enabledFlags.join(", ")}`,
          );
          logger.info(
            `Replica reactor built over ${reactorPath} (${documentModels.length} document models)`,
          );
          return { ...options, reactor: module };
        } catch (error) {
          await statistics?.close();
          await storage?.kysely.destroy().catch(() => undefined);
          unlock();
          throw error;
        }
      },
      onShutdown: async () => {
        await close?.();
        close = undefined;
      },
    },
  };
};
