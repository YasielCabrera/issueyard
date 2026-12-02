/**
 * The Account document model. Each version is a named export, and
 * `Account` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { accountUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { accountV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [accountV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const AccountV1 = family.at(1);

export const Account = AccountV1;

export const accountUpgradeManifest = family.upgradeManifest;
