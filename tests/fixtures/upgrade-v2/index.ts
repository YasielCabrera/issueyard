import {
  defineDocumentModel,
  defineDocumentModelFamily,
  materialize,
  ph,
  type Action,
  type PHDocument,
  type UpgradeManifest,
  type UpgradeTransition,
} from "document-model";
import { captured, type ModelConfig, type ModelContext } from "./capture.js";

/** The field version 2 adds to every model's global state. */
export const PROBE = "upgradeProbe";

type Scoped = { global: Record<string, unknown> };

function withProbe<T extends Scoped>(state: T): T {
  return { ...state, global: { ...state.global, [PROBE]: null } };
}

const upgradeReducer: UpgradeTransition["upgradeReducer"] = (
  document: PHDocument,
  _action: Action,
) => ({
  ...document,
  state: withProbe(document.state as unknown as Scoped),
  initialState: withProbe(document.initialState as unknown as Scoped),
});

/**
 * Version 2 of a shipped model: its v1 with one optional global field,
 * `upgradeProbe`, and the transition that adds it (02 "Versioning", 03
 * "Schema evolution"). Call it after the model has loaded under
 * `captureDefinitions`.
 */
export function deriveV2Family(documentType: string) {
  const model = captured.get(documentType);
  if (!model?.v1) throw new Error(`${documentType} was not captured`);
  const { global } = model.config.scopes;
  const define = defineDocumentModel as unknown as (
    config: ModelConfig,
  ) => ModelContext;
  const v2 = define({
    ...model.config,
    version: 2,
    scopes: {
      ...model.config.scopes,
      global: {
        schema: ph.object(global.schema.name, {
          fields: { ...global.schema.fields, [PROBE]: ph.String() },
        }),
        initialValue: { ...global.initialValue, [PROBE]: null },
      },
    },
  });
  const v2Modules = model.modules.map(({ key, config }) =>
    v2.module(key, config),
  );
  const transition: UpgradeTransition = {
    toVersion: 2,
    upgradeReducer,
    description: "Add the optional upgradeProbe field.",
  };
  const upgradeManifest: UpgradeManifest<readonly [1, 2]> = {
    documentType,
    latestVersion: 2,
    supportedVersions: [1, 2],
    upgrades: { v2: transition },
  };
  const family = materialize(
    defineDocumentModelFamily({
      versions: [model.v1, v2.version({ modules: v2Modules })],
      upgradeManifest,
    }),
  );
  return {
    modules: family.modules as unknown as object[],
    upgradeManifest: family.upgradeManifest,
  };
}
