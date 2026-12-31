import { fail } from "./errors.js";

/** Shared by a subscription's iterator and its loop, so return() can stop the loop. */
export type Control = { stopped: boolean; wake?: () => void };

/** Runs a subscription's loop, one per connection (14 §9); `open` holds the connections with one open. */
export function oncePerConnection(
  open: WeakSet<object>,
  request: unknown,
  name: string,
  loop: (control: Control) => AsyncGenerator<unknown, void>,
): AsyncIterableIterator<unknown> {
  // The headers object belongs to the connection: graphql-ws builds it
  // once from the connection's params, and every subscription on that
  // connection receives the same one (14 §9: one per connection).
  const connection =
    (request as { headers?: object } | undefined)?.headers ??
    (request as object);
  const control: Control = { stopped: false };
  let owned = false;
  const free = () => {
    if (owned) open.delete(connection);
    owned = false;
  };
  // A client's complete calls return() while the generator waits for the
  // next wake-up, and a generator's return() waits for that await to end,
  // up to five seconds. Freeing the slot and waking the loop here lets the
  // connection open its next subscription at once.
  const release = () => {
    control.stopped = true;
    free();
    control.wake?.();
  };
  const inner = (async function* () {
    if (open.has(connection))
      fail(
        "LIMIT_EXCEEDED",
        `This connection already has an ${name} subscription.`,
        { argument: name, limit: 1 },
      );
    open.add(connection);
    owned = true;
    try {
      yield* loop(control);
    } finally {
      control.wake = undefined;
      free();
    }
  })();
  return {
    next: () => inner.next(),
    return: () => {
      release();
      return inner.return(undefined);
    },
    throw: (error?: unknown) => {
      release();
      return inner.throw(error);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}
