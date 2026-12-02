/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type { UpgradeManifest } from "document-model";
import * as codeFirstSource0 from "./project/index.js";
import * as codeFirstSource1 from "./ticket/index.js";
import * as codeFirstSource2 from "./workspace/index.js";

export const upgradeManifests: UpgradeManifest<readonly number[]>[] = [
  codeFirstSource0.projectUpgradeManifest,
  codeFirstSource1.ticketUpgradeManifest,
  codeFirstSource2.workspaceUpgradeManifest,
];
