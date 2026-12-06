import type { UpgradeTransition } from "document-model";

/**
 * Version 2 changes no state field: it adds the device operations. The
 * stored document keeps its state and its operations.
 */
export const v2: UpgradeTransition = {
  toVersion: 2,
  upgradeReducer: (document) => document,
  description: "Add the device operations.",
};
