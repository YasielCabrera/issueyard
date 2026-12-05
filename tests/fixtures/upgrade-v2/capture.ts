/**
 * A v2 for every shipped model is derived from the v1 source, not copied. The
 * models keep their `defineDocumentModel` configuration private, so a test
 * file mocks `document-model` with `captureDefinitions` and each model
 * registers itself here as it loads. Only the first definition of a document
 * type is kept: the derived v2 defines the same type again.
 */
import type {
  DocumentModelVersionDefinition,
  ModelModuleToken,
} from "document-model";
import type * as DocumentModel from "document-model";

export type ModelConfig = {
  id: string;
  scopes: {
    global: {
      schema: { name: string; fields: Record<string, unknown> };
      initialValue: Record<string, unknown>;
    };
  };
} & Record<string, unknown>;

export type ModelContext = {
  module(key: string, config: unknown): ModelModuleToken;
  version(config: {
    modules: readonly ModelModuleToken[];
  }): DocumentModelVersionDefinition;
};

export type CapturedModel = {
  config: ModelConfig;
  /** In the order the v1 lists them. */
  modules: { key: string; config: unknown; token: ModelModuleToken }[];
  v1: DocumentModelVersionDefinition | undefined;
};

export const captured = new Map<string, CapturedModel>();

export function captureDefinitions(
  actual: typeof DocumentModel,
): Record<string, unknown> {
  const define = actual.defineDocumentModel as unknown as (
    config: ModelConfig,
  ) => ModelContext;
  return {
    ...actual,
    defineDocumentModel(config: ModelConfig): ModelContext {
      const context = define(config);
      if (captured.has(config.id)) return context;
      const entry: CapturedModel = { config, modules: [], v1: undefined };
      captured.set(config.id, entry);
      return {
        module(key, moduleConfig) {
          const token = context.module(key, moduleConfig);
          entry.modules.push({ key, config: moduleConfig, token });
          return token;
        },
        version(versionConfig) {
          const version = context.version(versionConfig);
          entry.modules = versionConfig.modules.map((token) =>
            entry.modules.find((m) => m.token === token)!,
          );
          entry.v1 = version;
          return version;
        },
      };
    },
  };
}
