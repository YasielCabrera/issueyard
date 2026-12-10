import { options } from "@powerhousedao/connect/routes/_app/index";
import { createFileRoute, redirect } from "@tanstack/react-router";
import {
  myAgentsHref,
  pairArrivalFromSearch,
} from "../../lib/desktop-agents.js";
import { lastWorkspace } from "../../lib/links.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";

// Home is the last workspace opened on this device, else onboarding, which
// opens the account's workspace or creates the first one (12 §6). The
// build's prerender of `/` must not redirect: it renders the pending shell.
// `/?pairAgent=` (a terminal's or an agent's pairing link to a hosted
// Connect) opens that workspace's Your agents with the code.
export const Route = createFileRoute("/_app/")({
  ...options,
  beforeLoad: ({ context, location }) => {
    if (context.shell) return;
    const slug = lastWorkspace();
    const pair = pairArrivalFromSearch(
      location.search as Record<string, unknown>,
    );
    if (slug && pair) throw redirect({ href: myAgentsHref(slug, pair) });
    if (slug)
      throw redirect({ to: "/$workspace", params: { workspace: slug } });
    throw redirect({ to: "/onboarding" });
  },
  component: ContentSkeleton,
});
