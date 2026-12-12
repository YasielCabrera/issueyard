import type { Action, DocumentOf, UpgradeTransition } from "document-model";
import type { AccountV2, AccountV3 } from "../index.js";

/**
 * Version 3 adds `displayName`. A stored document gets null, in its state
 * and in the initial state replay starts from, until the account chooses one.
 */
function upgradeReducer(
  document: DocumentOf<typeof AccountV2>,
  _action: Action,
): DocumentOf<typeof AccountV3> {
  return {
    ...document,
    state: {
      ...document.state,
      global: { ...document.state.global, displayName: null },
    },
    initialState: {
      ...document.initialState,
      global: { ...document.initialState.global, displayName: null },
    },
  };
}

export const v3: UpgradeTransition = {
  toVersion: 3,
  upgradeReducer,
  description: "Add the account's display name.",
};
