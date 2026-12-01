import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { isLayoutUrl } from "../../../../shell/layout-outlet.js";

export const Route = createFileRoute("/_app/$workspace/$projectKey/settings")({
  beforeLoad: ({ location, params }) => {
    if (
      isLayoutUrl(
        location.pathname,
        `/${params.workspace}/${params.projectKey}/settings`,
      )
    ) {
      throw redirect({
        to: "/$workspace/$projectKey/settings/general",
        params,
      });
    }
  },
  component: Outlet,
});
