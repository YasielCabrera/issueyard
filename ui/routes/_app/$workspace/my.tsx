import { createFileRoute } from "@tanstack/react-router";
import { MyIssuesScreen } from "../../../screens/views/screens.js";
import { MyIssuesCrumbs } from "../../../shell/route-crumbs.js";

export const Route = createFileRoute("/_app/$workspace/my")({
  staticData: { breadcrumb: MyIssuesCrumbs },
  component: MyIssuesScreen,
});
