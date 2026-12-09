import { createFileRoute } from "@tanstack/react-router";
import { useOptionalWorkspace } from "../../../../../lib/workspace-context.js";
import { IssuePage } from "../../../../../screens/issue/issue-panel.js";
import { ScreenPlaceholder } from "../../../../../shell/screen-placeholder.js";
import { IssueCrumbs } from "../../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/issue/$issueKey/")({
  staticData: { breadcrumb: IssueCrumbs },
  component: IssueRoute,
});

function IssueRoute() {
  const { issueKey } = Route.useParams();
  if (!useOptionalWorkspace())
    return <ScreenPlaceholder screen="screen.issue" />;
  return <IssuePage issueKey={issueKey} />;
}
