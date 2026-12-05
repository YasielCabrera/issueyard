/**
 * The Dashboard document model. Each version is a named export, and
 * `Dashboard` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { dashboardUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { dashboardV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [dashboardV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const DashboardV1 = family.at(1);

export const Dashboard = DashboardV1;

export const dashboardUpgradeManifest = family.upgradeManifest;
