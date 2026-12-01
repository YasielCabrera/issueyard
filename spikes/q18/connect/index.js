// The package this spike Connect serves: only the throwaway model.
import { Spike, spikeUpgradeManifest } from "../model/index.ts";

export const documentModels = [Spike];
export const upgradeManifests = [spikeUpgradeManifest];
export const editors = [];
export const manifest = {
  name: "ticket-landia-q18-spike",
  description: "Q18 spike",
  category: "spike",
  publisher: { name: "ticket-landia", url: "" },
  documentModels: [{ id: "ticket-landia/spike", name: "Spike" }],
  editors: [],
  apps: [],
  subgraphs: [],
  importScripts: [],
};
