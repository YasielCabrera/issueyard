// @ts-check
// Closes the reactor subgraph's write mutations to callers outside ADMINS
// (spec 14 §3). They check only the permission tables and sign an unsigned
// action as the Switchboard, which every document policy grants, so any caller
// with table WRITE could have the bot sign anything (spikes/q38).
//
// The gate wraps the write checks of the live `r` subgraph instance. Its
// resolvers call these checks on the instance at run time, so one wrapper
// covers `/graphql/r`, the `/graphql` supergraph, WebSocket operations and
// in-process queries. The sync mutations (`touchChannel`, `pushSyncEnvelopes`,
// `pollSyncEnvelopes`) use `assertCanExecuteOperationCanonical` and
// `assertCanReadCanonical`, which stay untouched.
import { ForbiddenError } from "@powerhousedao/reactor-api";

/** The checks only the reactor subgraph's write mutations call. */
export const REACTOR_WRITE_CHECKS = /** @type {const} */ ([
  "assertCanWrite",
  "assertCanWriteCanonical",
  "assertCanExecuteOperations",
  "assertCanCreate",
]);

export const REFUSAL =
  "to write through the reactor subgraph: only the Switchboard's ADMINS may, and members write through sync";

const CLOSED = Symbol.for("ticket-landia.reactor-writes-closed");

/**
 * The fields of the reactor subgraph the gate reads.
 * @typedef {object} ReactorSubgraphLike
 * @property {{ config: { policy: string } }} authorizationService
 * @property {(ctx: unknown) => boolean} isListedAdmin
 */

/**
 * Makes every write check of `reactor` refuse a caller outside ADMINS first,
 * unless the Switchboard runs without authorization (`OPEN`, as in vetra).
 * Throws when a check is missing, so a Powerhouse version that renames one
 * fails the start instead of serving the writes open.
 * @param {ReactorSubgraphLike} reactor
 */
export function closeReactorWrites(reactor) {
  if (Reflect.get(reactor, CLOSED)) {
    return;
  }
  for (const name of REACTOR_WRITE_CHECKS) {
    const check = Reflect.get(reactor, name);
    if (typeof check !== "function") {
      throw new Error(
        `The reactor subgraph has no ${name}, so its write mutations can't be closed to callers outside ADMINS`,
      );
    }
    /** @param {unknown[]} args */
    const gated = (...args) => {
      const ctx = args.at(-1);
      if (
        reactor.authorizationService.config.policy !== "OPEN" &&
        !reactor.isListedAdmin(ctx)
      ) {
        throw new ForbiddenError(REFUSAL);
      }
      return Reflect.apply(check, reactor, args);
    };
    Reflect.set(reactor, name, gated);
  }
  Reflect.set(reactor, CLOSED, true);
}

/**
 * The context fields this plugin reads.
 * @typedef {object} ReactorWritesContext
 * @property {{ getSubgraphByName: (name: string) => unknown }} graphqlManager
 * @property {{ info: (message: string) => void }} logger
 */

/** @type {import("@powerhousedao/host-core").HostPlugin<{ onReactorReady: (ctx: ReactorWritesContext) => Promise<void> }>} */
export default {
  name: "ticket-landia-reactor-writes",
  appliesTo: "switchboard",
  hooks: {
    onReactorReady: async (ctx) => {
      const reactor = ctx.graphqlManager.getSubgraphByName("r");
      if (!reactor) {
        throw new Error(
          "No reactor subgraph `r` is registered, so its write mutations can't be closed",
        );
      }
      closeReactorWrites(/** @type {ReactorSubgraphLike} */ (reactor));
      ctx.logger.info(
        "Reactor subgraph write mutations are refused to callers outside ADMINS",
      );
    },
  },
};
