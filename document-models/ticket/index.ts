/**
 * The Ticket document model. Each version is a named export, and
 * `Ticket` is the latest one.
 */
import { defineDocumentModelFamily, materialize } from "document-model";
import { ticketUpgradeManifest as declaredUpgradeManifest } from "./upgrades/index.js";
import { ticketV1 } from "./v1/index.js";

const family = materialize(
  defineDocumentModelFamily({
    versions: [ticketV1],
    upgradeManifest: declaredUpgradeManifest,
  }),
);

export const TicketV1 = family.at(1);

export const Ticket = TicketV1;

export const ticketUpgradeManifest = family.upgradeManifest;
