import { createFileRoute } from "@tanstack/react-router";
import { DashboardsPage } from "../../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/overview",
)({
  component: ProjectOverview,
});

function ProjectOverview() {
  const { projectKey } = Route.useParams();
  return <DashboardsPage projectKey={projectKey} dashboardId="overview" />;
}
