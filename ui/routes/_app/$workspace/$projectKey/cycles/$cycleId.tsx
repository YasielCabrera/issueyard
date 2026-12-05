import { createFileRoute } from "@tanstack/react-router";
import {
  CycleDetailRoute,
  parseCycleSearch,
} from "../../../../../screens/cycles/detail.js";
import { ProjectScope } from "../../../../../lib/workspace-context.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/cycles/$cycleId",
)({
  validateSearch: parseCycleSearch,
  component: CycleScreen,
});

function CycleScreen() {
  const { projectKey, cycleId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ProjectScope projectKey={projectKey}>
      <CycleDetailRoute
        cycleId={cycleId}
        tab={tab ?? "tickets"}
        onTab={(next) =>
          void navigate({ search: { tab: next }, replace: true })
        }
      />
    </ProjectScope>
  );
}
