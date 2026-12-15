/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import * as codeFirstSource0 from "./account/index.js";
import * as codeFirstSource1 from "./dashboard/index.js";
import * as codeFirstSource2 from "./initiative/index.js";
import * as codeFirstSource3 from "./plan/index.js";
import * as codeFirstSource4 from "./project/index.js";
import * as codeFirstSource5 from "./issue/index.js";
import * as codeFirstSource6 from "./view/index.js";
import * as codeFirstSource7 from "./workspace/index.js";

export { upgradeManifests } from "./upgrade-manifests.js";

export const AccountV1 = codeFirstSource0.AccountV1;
export const AccountV2 = codeFirstSource0.AccountV2;
export const AccountV3 = codeFirstSource0.AccountV3;
export const DashboardV1 = codeFirstSource1.Dashboard;
export const InitiativeV1 = codeFirstSource2.Initiative;
export const PlanV1 = codeFirstSource3.Plan;
export const ProjectV1 = codeFirstSource4.Project;
export const IssueV1 = codeFirstSource5.IssueV1;
export const IssueV2 = codeFirstSource5.IssueV2;
export const ViewV1 = codeFirstSource6.View;
export const WorkspaceV1 = codeFirstSource7.Workspace;

// Not codegen's: keep this export when codegen rewrites the file. Connect's
// reactor on 6.3.0-dev.17 registers the reactor-drive model but not the
// group model every Switchboard loads, and a workspace's rosters and the
// grants that name them need it. Connect's worker registers every model this
// module exports, so the group model ships here; tests/sync/connect-models
// fails when it goes missing.
export { ReactorGroupV1 } from "@powerhousedao/reactor-group";
