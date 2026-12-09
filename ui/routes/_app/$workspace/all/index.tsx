import { createFileRoute } from "@tanstack/react-router";
import { AllIssuesScreen } from "../../../../screens/views/screens.js";
import { AllIssuesCrumbs } from "../../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/all/")({
  staticData: { breadcrumb: AllIssuesCrumbs },
  component: () => <AllIssuesScreen />,
});
