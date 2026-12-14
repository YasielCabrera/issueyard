import { useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import {
  listenForDeepLinks,
  myAgentsHref,
  pairArrivalFromDeepLink,
  pairArrivalFromSearch,
  type PairArrival,
} from "../lib/desktop-agents.js";
import { lastWorkspace, useGo } from "../lib/links.js";
import { appPathFromDeepLink } from "../lib/open-in-app.js";

const MY_AGENTS = /^\/[^/]+\/settings\/my-agents\/?$/;

/**
 * Opens Settings → Your agents claiming a pairing a terminal or an agent
 * started (10 "Pairing"): from `?pairAgent=` on any app URL, and from the
 * desktop shell's `issueyard://pair` links. It opens the workspace on
 * screen, else the last one opened on this device. The shell takes one
 * deep-link handler, so this one also opens the page an `issueyard://open`
 * link names (15 "Links open in the app").
 */
export function PairAgentArrival() {
  const go = useGo();
  const location = useRouterState({ select: (state) => state.location });
  const slug = useRouterState({
    select: (state) =>
      (
        state.matches.find((match) => match.routeId === "/_app/$workspace")
          ?.params as { workspace?: string } | undefined
      )?.workspace,
  });
  const open = useCallback(
    (pair: PairArrival) => {
      const target = slug ?? lastWorkspace();
      if (target) go(myAgentsHref(target, pair));
    },
    [go, slug],
  );

  const search = location.search as Record<string, unknown>;
  const fromQuery = MY_AGENTS.test(location.pathname)
    ? undefined
    : pairArrivalFromSearch(search);
  const queryKey = fromQuery ? JSON.stringify(fromQuery) : undefined;
  useEffect(() => {
    if (queryKey) open(JSON.parse(queryKey) as PairArrival);
  }, [queryKey, open]);

  useEffect(
    () =>
      listenForDeepLinks((url) => {
        const pair = pairArrivalFromDeepLink(url);
        if (pair) return open(pair);
        const path = appPathFromDeepLink(url);
        if (path) go(path);
      }),
    [open, go],
  );
  return null;
}
