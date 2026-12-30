import { createFileRoute } from "@tanstack/react-router";
import {
  CycleDetailRoute,
  parseCycleSearch,
} from "../../../../../screens/cycles/detail.js";

export const Route = createFileRoute(
  "/_app/$workspace/$projectKey/cycles/$cycleId",
)({
  validateSearch: parseCycleSearch,
  component: CycleScreen,
});

function CycleScreen() {
  const { cycleId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CycleDetailRoute
      cycleId={cycleId}
      tab={tab ?? "issues"}
      onTab={(next) => void navigate({ search: { tab: next }, replace: true })}
    />
  );
}
