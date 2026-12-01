import { options } from "@powerhousedao/connect/routes/_app/index";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { ContentSkeleton } from "../../shell/content-skeleton.js";

// M0 has no workspaces, so home is onboarding (12 §4.2). The build's
// prerender of `/` must not redirect: it renders the pending shell.
export const Route = createFileRoute("/_app/")({
  ...options,
  beforeLoad: ({ context }) => {
    if (!context.shell) throw redirect({ to: "/onboarding" });
  },
  component: ContentSkeleton,
});
