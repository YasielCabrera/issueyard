import { createFileRoute } from "@tanstack/react-router";
import { CyclesRoute } from "../../../../../screens/cycles/list.js";
import { ProjectScope } from "../../../../../lib/workspace-context.js";

export const Route = createFileRoute("/_app/$workspace/$projectKey/cycles/")({
  component: CyclesScreen,
});

function CyclesScreen() {
  const { projectKey } = Route.useParams();
  return (
    <ProjectScope projectKey={projectKey}>
      <CyclesRoute />
    </ProjectScope>
  );
}
