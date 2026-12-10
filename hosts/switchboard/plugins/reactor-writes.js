// @ts-check
// Closes the reactor subgraph's write mutations to callers outside ADMINS
// (spec 14 §3). They check only the permission tables and sign an unsigned
// action as the Switchboard, which every document policy grants, so any caller
// with table WRITE could have the bot sign anything (docs/spikes/q38).
//
// The gate wraps the write checks on `ReactorSubgraph.prototype` in
// `transformServerOptions`, before the Switchboard mounts `/graphql/r` and
// listens. The resolvers call these checks on the instance at run time, so one
// wrapper covers `/graphql/r`, the `/graphql` supergraph, WebSocket operations
// and in-process queries. `pushSyncEnvelopes` calls `assertCanWriteCanonical`
// too, for the target of a new child edge, so each wrapper asks which field is
// running and lets the sync mutations through.
import { ForbiddenError, ReactorSubgraph } from "@powerhousedao/reactor-api";

/** The checks every write mutation of the reactor subgraph calls. */
export const REACTOR_WRITE_CHECKS = /** @type {const} */ ([
  "assertCanWrite",
  "assertCanWriteCanonical",
  "assertCanApplyActions",
  "assertCanCreate",
]);

/** The mutations members sync through, which stay open to them. */
export const SYNC_MUTATIONS = /** @type {const} */ ([
  "Mutation.touchChannel",
  "Mutation.pushSyncEnvelopes",
]);

export const REFUSAL =
  "to write through the reactor subgraph: only the Switchboard's ADMINS may, and members write through sync";

const CLOSED = Symbol.for("issueyard.reactor-writes-closed");

/**
 * The fields of the reactor subgraph the gate reads.
 * @typedef {object} ReactorSubgraphLike
 * @property {{ config: { policy: string } }} authorizationService
 * @property {(ctx: unknown) => boolean} isListedAdmin
 * @property {(ctx: unknown) => { write: unknown }} clientsOf
 */

/**
 * The GraphQL field whose resolver is running, as `Type.field`. The reactor
 * keeps it for its own refusals: the clients it hands a context it never saw
 * refuse `write` with a `WriteClientUnavailableError` that names the field.
 * @param {ReactorSubgraphLike} reactor
 * @returns {string | undefined | null} undefined outside any resolver, null
 *   when the reactor no longer names it
 */
export function runningField(reactor) {
  try {
    void reactor.clientsOf(undefined).write;
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "WriteClientUnavailableError"
    ) {
      const field = Reflect.get(error, "field");
      return typeof field === "string" ? field : undefined;
    }
  }
  return null;
}

/**
 * Makes every write check on `target` (`ReactorSubgraph.prototype`, or one
 * instance) refuse a caller outside ADMINS first, unless a sync mutation is
 * running or the Switchboard runs without authorization (`OPEN`, as in vetra).
 * Throws when a check is missing, so a Powerhouse version that renames one
 * fails the start instead of serving the writes open.
 * @param {object} target
 */
export function closeReactorWrites(target) {
  if (Object.hasOwn(target, CLOSED)) return;
  /** @type {readonly string[]} */
  const sync = SYNC_MUTATIONS;
  for (const name of REACTOR_WRITE_CHECKS) {
    const check = Reflect.get(target, name);
    if (typeof check !== "function") {
      throw new Error(
        `The reactor subgraph has no ${name}, so its write mutations can't be closed to callers outside ADMINS`,
      );
    }
    /**
     * @this {ReactorSubgraphLike}
     * @param {unknown[]} args
     */
    function gated(...args) {
      const ctx = args.at(-1);
      const field = runningField(this);
      if (
        this.authorizationService.config.policy !== "OPEN" &&
        !(typeof field === "string" && sync.includes(field)) &&
        !this.isListedAdmin(ctx)
      ) {
        throw new ForbiddenError(REFUSAL);
      }
      return Reflect.apply(check, this, args);
    }
    Object.defineProperty(target, name, {
      value: gated,
      writable: true,
      configurable: true,
    });
  }
  Object.defineProperty(target, CLOSED, { value: true });
}

/**
 * Throws unless `reactor` runs the gated checks and names the running field,
 * so the Switchboard fails its start instead of serving the writes open or
 * refusing sync.
 * @param {unknown} reactor
 */
export function assertReactorWritesClosed(reactor) {
  if (!(reactor instanceof ReactorSubgraph)) {
    throw new Error(
      "The reactor subgraph `r` isn't the ReactorSubgraph this plugin closed, so its write mutations can't be closed",
    );
  }
  for (const name of REACTOR_WRITE_CHECKS) {
    if (Object.hasOwn(reactor, name)) {
      throw new Error(
        `The reactor subgraph sets its own ${name}, past the gate on its class`,
      );
    }
  }
  if (!Object.hasOwn(ReactorSubgraph.prototype, CLOSED)) {
    throw new Error("The reactor subgraph's write checks aren't gated");
  }
  if (
    runningField(/** @type {ReactorSubgraphLike} */ (reactor)) !== undefined
  ) {
    throw new Error(
      "The reactor subgraph doesn't name the running field, so its write mutations can't be told from sync",
    );
  }
}

/**
 * The context fields this plugin reads.
 * @typedef {object} ReactorWritesContext
 * @property {{ getSubgraphByName: (name: string) => unknown }} graphqlManager
 * @property {{ info: (message: string) => void }} logger
 */

/** @type {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown) => unknown, onReactorReady: (ctx: ReactorWritesContext) => Promise<void> }>} */
export default {
  name: "issueyard-reactor-writes",
  appliesTo: "switchboard",
  hooks: {
    transformServerOptions: (options) => {
      closeReactorWrites(ReactorSubgraph.prototype);
      return options;
    },
    onReactorReady: async (ctx) => {
      const reactor = ctx.graphqlManager.getSubgraphByName("r");
      if (!reactor) {
        throw new Error(
          "No reactor subgraph `r` is registered, so its write mutations can't be closed",
        );
      }
      assertReactorWritesClosed(reactor);
      ctx.logger.info(
        "Reactor subgraph write mutations are refused to callers outside ADMINS",
      );
    },
  },
};
