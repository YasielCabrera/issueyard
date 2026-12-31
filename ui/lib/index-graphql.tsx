// A bare transport for the index subgraph (18), for screens whose operations
// live with the screen: a lane writes its documents in its own
// `operations.ts` (validated by tests/ui/index-api.test.ts) and a typed
// client over `useIndexGraphql()`. Errors map as in `graphqlIndexApi`.
import { useDriveSession } from "./drive-context.js";
import { ownerToken } from "./owner-authorization.js";
import { useMemo } from "react";
import { sendOperation } from "./index-api.js";
import { useServiceOrigin } from "./use-index-api.js";

/** Sends one operation and returns its `data` object. */
export type IndexGraphql = <T>(
  query: string,
  variables?: Record<string, unknown>,
) => Promise<T>;

/** The transport for the Switchboard Connect talks to, or undefined while it has none. */
export function useIndexGraphql(): IndexGraphql | undefined {
  const origin = useServiceOrigin();
  const primaryDriveId = useDriveSession()?.owner.driveId;
  return useMemo(() => {
    if (!origin) return undefined;
    const options = { origin, primaryDriveId, token: ownerToken(origin) };
    return (query, variables) => sendOperation(options, query, variables);
  }, [origin, primaryDriveId]);
}
