import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { isLayoutUrl } from "../../../shell/layout-outlet.js";

export const Route = createFileRoute("/_app/$workspace/settings")({
  beforeLoad: ({ location, params }) => {
    if (isLayoutUrl(location.pathname, `/${params.workspace}/settings`)) {
      throw redirect({ to: "/$workspace/settings/general", params });
    }
  },
  component: Outlet,
});
