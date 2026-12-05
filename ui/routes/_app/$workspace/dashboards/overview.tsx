import { createFileRoute } from "@tanstack/react-router";
import { DashboardsPage } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute("/_app/$workspace/dashboards/overview")({
  component: () => <DashboardsPage dashboardId="overview" />,
});
