import { useDispatch } from "../../../../../../lib/reactor.js";
import { createFileRoute } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useOptionalWorkspace } from "../../../../../../lib/workspace-context.js";
import {
  findIssue,
  type PlanDocument,
} from "../../../../../../lib/workspace.js";
import {
  planBySegment,
  plansOfIssue,
} from "../../../../../../screens/plan/documents.js";
import { PlanScreen } from "../../../../../../screens/plan/page.js";
import { useIssueOperations } from "../../../../../../screens/issue/activity-view.js";
import { useIssueScope } from "../../../../../../screens/issue/issue-panel.js";
import { EmptyState } from "../../../../../../shell/empty-state.js";
import { PlanCrumbs } from "../../../../../../shell/route-crumbs.js";
import { ScreenPlaceholder } from "../../../../../../shell/screen-placeholder.js";
import { t } from "../../../../../../strings/index.js";

export const Route = createFileRoute(
  "/_app/$workspace/issue/$issueKey/plans/$planNumber",
)({
  staticData: { breadcrumb: PlanCrumbs },
  component: PlanRoute,
});

function PlanRoute() {
  const data = useOptionalWorkspace();
  const { issueKey, planNumber } = Route.useParams();
  if (!data) return <ScreenPlaceholder screen="screen.plan" />;
  const issue = findIssue(issueKey, data.issues, data.projects);
  const plan = issue
    ? planBySegment(plansOfIssue(data.plans, issue.header.id), planNumber)
    : undefined;
  if (!issue || !plan)
    return (
      <EmptyState
        icon={SearchX}
        title={t("plan.notFound")}
        description={t("plan.notFound.body")}
      />
    );
  return <Ready key={plan.header.id} issue={issue} plan={plan} />;
}

function Ready(props: {
  issue: NonNullable<ReturnType<typeof findIssue>>;
  plan: PlanDocument;
}) {
  const scope = useIssueScope(props.issue);
  const [live, dispatch] = useDispatch(props.plan);
  const operations = useIssueOperations(props.plan.header.id);
  return (
    <PlanScreen
      scope={scope}
      plan={(live as PlanDocument | undefined) ?? props.plan}
      dispatch={dispatch as never}
      operations={operations}
      initialEditing={
        new URLSearchParams(window.location.search).get("edit") === "1"
      }
    />
  );
}
