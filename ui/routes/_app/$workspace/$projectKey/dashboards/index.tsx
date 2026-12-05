import { createFileRoute } from "@tanstack/react-router";
import { DashboardsIndex } from "../../../../../screens/dashboards/page.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/dashboards/",
)({
  component: ProjectDashboardsIndex,
});

function ProjectDashboardsIndex() {
  const { projectKey } = Route.useParams();
  return <DashboardsIndex projectKey={projectKey} />;
}
