/**
 * The View document model. Each version is a named export, and
 * `View` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { viewUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { viewV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [viewV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const ViewV1 = family.at(1);

export const View = ViewV1;

export const viewUpgradeManifest = family.upgradeManifest;
