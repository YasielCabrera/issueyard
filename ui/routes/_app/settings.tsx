import { options } from "@powerhousedao/connect/routes/_app/settings";
import { createFileRoute, redirect } from "@tanstack/react-router";

// Connect's settings and its tabs lead to our settings: the last workspace's
// (from M1), else home. The dev host keeps Connect's own tabs.
export const Route = createFileRoute("/_app/settings")({
  ...options,
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
});
