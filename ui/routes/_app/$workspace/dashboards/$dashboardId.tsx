import { createFileRoute } from "@tanstack/react-router";
import { DashboardsPage } from "../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/dashboards/$dashboardId",
)({
  component: DashboardRoute,
});

function DashboardRoute() {
  const { dashboardId } = Route.useParams();
  return <DashboardsPage dashboardId={dashboardId} />;
}
