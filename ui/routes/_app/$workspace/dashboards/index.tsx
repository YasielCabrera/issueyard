import { createFileRoute } from "@tanstack/react-router";
import { DashboardsIndex } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute("/_app/$workspace/dashboards/")({
  component: () => <DashboardsIndex />,
});
