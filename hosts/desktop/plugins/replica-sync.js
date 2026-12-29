// @ts-check
import {
  CompositeChannelFactory,
  GqlRequestChannelFactory,
  GqlResponseChannelFactory,
  KyselySyncRemoteStorage,
  POLLING_CHANNEL_TYPE,
  SyncBuilder,
} from "@powerhousedao/reactor";
import { CompiledQuery } from "kysely";

/** @typedef {{ authorize:()=>Promise<string>,signal:AbortSignal }} Access */
/** @typedef {(access:Access, expected?:string)=>Promise<string>} Verify */
/** @typedef {{ controller:AbortController,endpoint:string,ownerKey:string,until:number,verify:Verify,checking?:Promise<void> }} Session */
const CONTROL = Symbol.for("issueyard.replica-transport");
const prefix = "replica:";

/**
 * PGlite has no autovacuum worker. With stale statistics a single outbox
 * page can scan the ordinal index once per document. Refresh the join and
 * filter columns on first use and during large imports (about 1,000 issues
 * per 16K operations). Share one job across channels on this store.
 * @param {import("kysely").Kysely<any>} db
 * @param {Pick<import("document-model").ILogger, "warn">} logger
 */
export function replicaStatistics(db, logger) {
  const interval = 16_384;
  let received = interval;
  let closed = false;
  /** @type {Promise<void> | undefined} */
  let pending;
  async function refresh() {
    try {
      await db.executeQuery(
        CompiledQuery.raw(`
        ANALYZE reactor.document_collections ("documentId", "collectionId", "joinedOrdinal", "leftOrdinal"),
                reactor.operation_index_operations ("documentId", ordinal, "sourceRemote", branch, scope)
      `),
      );
    } catch {
      // The planner can still use its previous estimates.
      logger.warn("Could not refresh desktop sync statistics");
    }
  }
  return {
    /** @param {number} count */
    received(count) {
      if (closed) return;
      received += count;
      if (received >= interval && !pending) {
        received = 0;
        pending = refresh().finally(() => {
          pending = undefined;
        });
      }
      return pending;
    },
    async close() {
      closed = true;
      await pending;
    },
  };
}

/**
 * Dev.20 automatically reopens every stored remote during construction. Delay
 * only Issueyard's outgoing replicas until the local graph and owner can be
 * verified. Keep Reactor's own channel IDs, holds, cursors and dead letters.
 */
export class ReplicaSync extends SyncBuilder {
  /**
   * @param {import("@powerhousedao/reactor").JwtHandler} token
   * @param {ReturnType<typeof replicaStatistics>} [statistics]
   */
  constructor(token, statistics) {
    super();
    this.token = token;
    this.statistics = statistics;
  }

  /** @param {Parameters<SyncBuilder["buildModule"]>} args */
  buildModule(...args) {
    const [reactor, logger, , , db] = args;
    // The pinned Reactor keeps its queue on the instance. Use the same queue
    // for backpressure as ChannelScheme.CONNECT. Fail before opening channels
    // if a future version moves it.
    const queue = Reflect.get(reactor, "queue");
    if (!queue) throw new Error("Cannot connect the desktop sync queue.");
    const stored = new KyselySyncRemoteStorage(db);
    const pending = new Map();
    this.withRemoteStorage({
      async list(signal) {
        const all = await stored.list(signal);
        return all.filter((record) => {
          if (!record.name.startsWith(prefix)) return true;
          pending.set(record.name, record);
          return false;
        });
      },
      get: (name, signal) => stored.get(name, signal),
      upsert: (record, signal) => stored.upsert(record, signal),
      remove: (name, signal) => stored.remove(name, signal),
    });
    /** @type {Map<string,Session>} */
    const active = new Map();
    const token = this.token;
    /** @param {string} endpoint */
    const authorize = async (endpoint) => {
      const credential = await token(endpoint);
      if (!credential)
        throw new Error("Sign in again before connecting to this drive.");
      return "Bearer " + credential;
    };
    /** @param {string} name */
    const pause = (name) => {
      active.get(name)?.controller.abort();
      active.delete(name);
    };
    const request = new GqlRequestChannelFactory(logger, this.token, queue);
    const statistics = this.statistics;
    /** @type {import("@powerhousedao/reactor").IChannelFactory} */
    const outgoing = {
      instance(id, name, config, ...rest) {
        if (!name.startsWith(prefix))
          return request.instance(id, name, config, ...rest);
        /** @type {typeof fetch} */
        const send = async (url, init) => {
          const session = active.get(name);
          if (!session || url !== session.endpoint)
            throw new TypeError("Replica disconnected");
          const controller = session.controller.signal;
          const signal = init?.signal
            ? AbortSignal.any([controller, init.signal])
            : controller;
          const headers = new Headers(init?.headers);
          if (!headers.has("authorization"))
            throw new TypeError("Sign in again to resume sync.");
          if (Date.now() >= session.until) {
            session.checking ??= session
              .verify(
                {
                  authorize: () => authorize(session.endpoint),
                  signal: controller,
                },
                session.ownerKey,
              )
              .then(() => {
                session.until = Date.now() + 30000;
              })
              .finally(() => {
                delete session.checking;
              });
            await session.checking;
            // A slow identity check can outlast the channel's short-lived
            // bearer. Sign each waiting request after verification finishes.
            signal.throwIfAborted();
            headers.set("authorization", await authorize(session.endpoint));
          }
          signal.throwIfAborted();
          try {
            const response = await fetch(url, {
              ...init,
              headers,
              redirect: "error",
              credentials: "omit",
              signal,
            });
            if (!response.ok) session.until = 0;
            return response;
          } catch (error) {
            session.until = 0;
            throw error;
          }
        };
        const channel = request.instance(
          id,
          name,
          { ...config, parameters: { ...config.parameters, fetchFn: send } },
          ...rest,
        );
        if (statistics) {
          void statistics.received(0);
          channel.inbox.onRemoved((batch) => {
            void statistics.received(
              batch.reduce((sum, item) => sum + item.operations.length, 0),
            );
          });
        }
        return channel;
      },
    };
    this.withChannelFactory(
      new CompositeChannelFactory([
        ["gql", outgoing],
        [POLLING_CHANNEL_TYPE, new GqlResponseChannelFactory(logger)],
      ]),
    );
    const module = super.buildModule(...args);
    Object.defineProperty(module.syncManager, CONTROL, {
      value: {
        pending,
        /** @param {string} name @param {string} endpoint @param {Verify} verify @param {AbortSignal} [signal] */
        async resume(name, endpoint, verify, signal) {
          const controller = new AbortController();
          const authSignal = signal
            ? AbortSignal.any([signal, controller.signal])
            : controller.signal;
          const ownerKey = await verify(
            { authorize: () => authorize(endpoint), signal: authSignal },
            active.get(name)?.ownerKey,
          );
          authSignal.throwIfAborted();
          pause(name);
          active.set(name, {
            endpoint,
            controller,
            verify,
            ownerKey,
            until: Date.now() + 30000,
          });
          return ownerKey;
        },
        /** @param {string} name */
        active: (name) => active.has(name),
        pause,
        close() {
          for (const name of active.keys()) pause(name);
        },
      },
    });
    return module;
  }
}
