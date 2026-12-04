/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import * as codeFirstSource0 from "./account/index.js";
import * as codeFirstSource1 from "./plan/index.js";
import * as codeFirstSource2 from "./project/index.js";
import * as codeFirstSource3 from "./ticket/index.js";
import * as codeFirstSource4 from "./view/index.js";
import * as codeFirstSource5 from "./workspace/index.js";

export { upgradeManifests } from "./upgrade-manifests.js";

export const AccountV1 = codeFirstSource0.Account;
export const PlanV1 = codeFirstSource1.Plan;
export const ProjectV1 = codeFirstSource2.Project;
export const TicketV1 = codeFirstSource3.Ticket;
export const ViewV1 = codeFirstSource4.View;
export const WorkspaceV1 = codeFirstSource5.Workspace;

// Not codegen's: keep this export when codegen rewrites the file. Connect's
// reactor on 6.3.0-dev.17 registers the reactor-drive model but not the
// group model every Switchboard loads, and a workspace's rosters and the
// grants that name them need it. Connect's worker registers every model this
// module exports, so the group model ships here; tests/sync/connect-models
// fails when it goes missing.
export { ReactorGroupV1 } from "@powerhousedao/reactor-group";
