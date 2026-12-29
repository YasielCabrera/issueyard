// A bare transport for the index subgraph (18), for screens whose operations
// live with the screen: a lane writes its documents in its own
// `operations.ts` (validated by tests/ui/index-api.test.ts) and a typed
// client over `useIndexGraphql()`. Errors map as in `graphqlIndexApi`.
import { useDriveSession } from "./drive-context.js";
import { ownerToken } from "./owner-authorization.js";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { clientVersionHeaders } from "./client-gate.js";
import { IndexApiError, refuseWhenOutdated } from "./index-api.js";
import { useServiceOrigin } from "./use-index-api.js";

/** Sends one operation and returns its `data` object. */
export type IndexGraphql = <T>(
  query: string,
  variables?: Record<string, unknown>,
) => Promise<T>;

type GraphQLResponse = {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: Record<string, unknown> }[];
};

export function indexGraphql(options: {
  origin: string;
  primaryDriveId?: string;
  token: () => Promise<string | undefined>;
  fetch?: typeof fetch;
}): IndexGraphql {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  return async <T,>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> => {
    refuseWhenOutdated(query);
    const token = await options.token();
    let response: Response;
    try {
      response = await fetchFn(`${options.origin}/graphql/issueyard`, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          ...clientVersionHeaders,
          ...(options.primaryDriveId
            ? { "x-issueyard-drive-id": options.primaryDriveId }
            : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
      });
    } catch (error) {
      throw new IndexApiError("NETWORK", String(error));
    }
    const body = (await response.json().catch(() => ({}))) as GraphQLResponse;
    const first = body.errors?.[0];
    if (first) {
      const code = first.extensions?.code;
      throw new IndexApiError(
        typeof code === "string" ? code : "UNKNOWN",
        first.message,
        first.extensions,
      );
    }
    if (!response.ok || !body.data) {
      throw new IndexApiError(
        response.status === 401 ? "UNAUTHENTICATED" : "UNKNOWN",
        `HTTP ${response.status}`,
      );
    }
    return body.data as T;
  };
}

const IndexGraphqlContext = createContext<IndexGraphql | null>(null);

/** Puts `send` in place of the Switchboard's index subgraph, for tests. */
export function IndexGraphqlProvider(props: {
  send: IndexGraphql;
  children: ReactNode;
}) {
  return (
    <IndexGraphqlContext.Provider value={props.send}>
      {props.children}
    </IndexGraphqlContext.Provider>
  );
}

/** The transport for the Switchboard Connect talks to, or undefined while it has none. */
export function useIndexGraphql(): IndexGraphql | undefined {
  const provided = useContext(IndexGraphqlContext);
  const origin = useServiceOrigin();
  const primaryDriveId = useDriveSession()?.owner.driveId;
  return useMemo(
    () =>
      provided ??
      (origin
        ? indexGraphql({ origin, primaryDriveId, token: ownerToken(origin) })
        : undefined),
    [provided, origin, primaryDriveId],
  );
}
