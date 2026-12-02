import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { localSwitchboardOrigin } from "./first-run.js";
import { graphqlIndexApi, type IndexApi } from "./index-api.js";

const IndexApiContext = createContext<IndexApi | null>(null);

/** Puts `api` in place of the Switchboard's index subgraph, for tests. */
export function IndexApiProvider(props: {
  api: IndexApi;
  children: ReactNode;
}) {
  return (
    <IndexApiContext.Provider value={props.api}>
      {props.children}
    </IndexApiContext.Provider>
  );
}

/**
 * The Switchboard Connect talks to: on a desktop the local one on loopback,
 * else the origin of the first remote default drive (the owner of a hosted
 * workspace, 18 "Endpoint routing").
 */
export function switchboardOrigin(defaultDrivesUrl: string | undefined) {
  const local = localSwitchboardOrigin(defaultDrivesUrl);
  if (local || !defaultDrivesUrl) return local;
  try {
    return new URL(defaultDrivesUrl).origin;
  } catch {
    return undefined;
  }
}

/** The index subgraph client, or undefined while Connect has no Switchboard. */
export function useIndexApi(): IndexApi | undefined {
  const provided = useContext(IndexApiContext);
  const origin = switchboardOrigin(useDefaultDrivesUrl());
  return useMemo(
    () =>
      provided ??
      (origin
        ? graphqlIndexApi({ origin, token: ambientRenownTokenProvider })
        : undefined),
    [provided, origin],
  );
}
