import { options } from "@powerhousedao/connect/routes/_app/index";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { lastWorkspace } from "../../lib/links.js";
import { ContentSkeleton } from "../../shell/content-skeleton.js";

// Home is the last workspace opened on this device, else onboarding, which
// opens the account's workspace or creates the first one (12 §6). The
// build's prerender of `/` must not redirect: it renders the pending shell.
export const Route = createFileRoute("/_app/")({
  ...options,
  beforeLoad: ({ context }) => {
    if (context.shell) return;
    const slug = lastWorkspace();
    if (slug)
      throw redirect({ to: "/$workspace", params: { workspace: slug } });
    throw redirect({ to: "/onboarding" });
  },
  component: ContentSkeleton,
});
