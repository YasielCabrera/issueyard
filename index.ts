/**
 * WARNING: DO NOT EDIT
 * This file is auto-generated and updated by codegen
 */
import type { Manifest } from "document-model";
import manifestJson from "./powerhouse.manifest.json" with { type: "json" };
// Not codegen's: it writes document-models.js here, which lacks the older
// versions. tests/sync/connect-models fails when it does.
export { documentModels } from "./document-models/versions.js";
export { upgradeManifests } from "./document-models/upgrade-manifests.js";
export { editors } from "./editors/editors.js";
export { processorFactory } from "./processors/factory.js";
export const manifest = manifestJson as Manifest;
