/**
 * The Workspace document model. Each version is a named export, and
 * `Workspace` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { workspaceUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { workspaceV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [workspaceV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const WorkspaceV1 = family.at(1);

export const Workspace = WorkspaceV1;

export const workspaceUpgradeManifest = family.upgradeManifest;
