/**
 * The Project document model. Each version is a named export, and
 * `Project` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { projectUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { projectV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [projectV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const ProjectV1 = family.at(1);

export const Project = ProjectV1;

export const projectUpgradeManifest = family.upgradeManifest;
