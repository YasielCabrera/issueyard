/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type { UpgradeManifest } from "document-model";
import * as codeFirstSource0 from "./account/index.js";
import * as codeFirstSource1 from "./project/index.js";
import * as codeFirstSource2 from "./ticket/index.js";
import * as codeFirstSource3 from "./view/index.js";
import * as codeFirstSource4 from "./workspace/index.js";

export const upgradeManifests: UpgradeManifest<readonly number[]>[] = [
  codeFirstSource0.accountUpgradeManifest,
  codeFirstSource1.projectUpgradeManifest,
  codeFirstSource2.ticketUpgradeManifest,
  codeFirstSource3.viewUpgradeManifest,
  codeFirstSource4.workspaceUpgradeManifest,
];
