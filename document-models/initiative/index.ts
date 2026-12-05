/**
 * The Initiative document model. Each version is a named export, and
 * `Initiative` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { initiativeUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { initiativeV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [initiativeV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const InitiativeV1 = family.at(1);

export const Initiative = InitiativeV1;

export const initiativeUpgradeManifest = family.upgradeManifest;
