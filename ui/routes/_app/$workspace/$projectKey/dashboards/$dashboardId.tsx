import { createFileRoute } from "@tanstack/react-router";
import { DashboardsPage } from "../../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/$dashboardId",
)({
  component: ProjectDashboard,
});

function ProjectDashboard() {
  const { projectKey, dashboardId } = Route.useParams();
  return <DashboardsPage projectKey={projectKey} dashboardId={dashboardId} />;
}
