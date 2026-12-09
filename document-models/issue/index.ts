/**
 * The Issue document model. Each version is a named export, and
 * `Issue` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { issueUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { issueV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [issueV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const IssueV1 = family.at(1);

export const Issue = IssueV1;

export const issueUpgradeManifest = family.upgradeManifest;
