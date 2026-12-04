/**
 * The Plan document model. Each version is a named export, and
 * `Plan` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { planUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { planV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [planV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const PlanV1 = family.at(1);

export const Plan = PlanV1;

export const planUpgradeManifest = family.upgradeManifest;
