// The package this spike Connect serves: only the throwaway model of Q18.
import { Spike, spikeUpgradeManifest } from "../../q18/model/index.ts";

export const documentModels = [Spike];
export const upgradeManifests = [spikeUpgradeManifest];
export const editors = [];
export const manifest = {
  name: "issueyard-q29-spike",
  description: "Q29 spike",
  category: "spike",
  publisher: { name: "issueyard", url: "" },
  documentModels: [{ id: "issueyard/spike", name: "Spike" }],
  editors: [],
  apps: [],
  subgraphs: [],
  importScripts: [],
};
