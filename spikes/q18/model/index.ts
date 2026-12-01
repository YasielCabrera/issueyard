import {
  defineDocumentModelFamily,
  latestVersionOf,
  materialize,
  type UpgradeManifest,
} from "document-model";
import { spikeModel } from "./definition.js";
import { spikeOperations } from "./operations.js";

const supportedVersions = [1] as const;

const spikeV1Declaration = spikeModel.version({ modules: [spikeOperations] });

const family = materialize(
  defineDocumentModelFamily({
    versions: [spikeV1Declaration],
    upgradeManifest: {
      documentType: "ticket-landia/spike",
      latestVersion: latestVersionOf(supportedVersions),
      supportedVersions,
      upgrades: {},
    } satisfies UpgradeManifest<typeof supportedVersions>,
  }),
);

export const SpikeV1 = family.at(1);
export const Spike = SpikeV1;
export const spikeUpgradeManifest = family.upgradeManifest;
export const spikeDocumentType = "ticket-landia/spike";
