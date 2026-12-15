/**
 * The Issue document model. Each version is a named export, and
 * `Issue` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { issueUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { issueV1 } from "./v1/index.js";
import { issueV2 } from "./v2/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [issueV1, issueV2],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const IssueV1 = family.at(1);

export const IssueV2 = family.at(2);

export const Issue = IssueV2;

export const issueUpgradeManifest = family.upgradeManifest;
