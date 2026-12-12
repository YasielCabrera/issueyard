/**
 * The Account document model. Each version is a named export, and
 * `Account` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { accountUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { accountV1 } from "./v1/index.js";
import { accountV2 } from "./v2/index.js";
import { accountV3 } from "./v3/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [accountV1, accountV2, accountV3],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const AccountV1 = family.at(1);

export const AccountV2 = family.at(2);

export const AccountV3 = family.at(3);

export const Account = AccountV3;

export const accountUpgradeManifest = family.upgradeManifest;
