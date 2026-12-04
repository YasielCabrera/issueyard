import { useEffect, useRef, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";

const COALESCE_MS = 250;
/** How often, and how many times, a read that is behind the local plan loads again. */
const CATCH_UP_MS = 1000;
const CATCH_UP_TRIES = 30;

/**
 * A plan read from the index subgraph (18 `planRevisions`, `planActivity`),
 * loaded again when `key` changes or the index reports a plan change. It
 * keeps the last data it loaded while the Switchboard can't be reached (18
 * "Offline": side data shows the last data it loaded).
 *
 * The index trails the local reactor, and a change it indexes before the
 * change feed has a cursor raises no batch. A read that can tell, through
 * `caughtUp`, that it is behind the plan on screen loads again each second
 * for a while instead.
 */
export function usePlanRead<T>(
  api: IndexApi | undefined,
  workspaceId: string,
  key: string,
  load: (api: IndexApi) => Promise<T>,
  caughtUp: (data: T) => boolean = () => true,
): T | undefined {
  const [data, setData] = useState<T>();
  const [changed, setChanged] = useState(0);
  const loader = useRef({ load, caughtUp });
  useEffect(() => {
    loader.current = { load, caughtUp };
  });
  useEffect(() => {
    if (!api) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (tries: number) =>
      loader.current.load(api).then(
        (value) => {
          if (!live) return;
          setData(value);
          if (tries > 0 && !loader.current.caughtUp(value))
            timer = setTimeout(() => void run(tries - 1), CATCH_UP_MS);
        },
        () => undefined,
      );
    void run(CATCH_UP_TRIES);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [api, key, changed]);
  // One subscription for the read's lifetime: a new one starts at the newest
  // change, so opening it again with every key would miss the indexing of
  // the very change that moved the key.
  useEffect(() => {
    if (!api) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = api.watchChanges({ workspaceId }, (batch) => {
      if (!batch.reset && !batch.changes.some((c) => c.kind === "PLAN")) return;
      clearTimeout(timer);
      timer = setTimeout(() => setChanged((n) => n + 1), COALESCE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [api, workspaceId]);
  return data;
}
