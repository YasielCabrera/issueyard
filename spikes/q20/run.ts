// Spike Q20: under document permissions and authEnforcement, do a processor's
// `module.dispatch` and a mutation's `request.clients.write` write as the
// Switchboard's signer when it is granted, and are both refused without the
// grant? Does `ph run switchboard` sign with the `ph login` identity? Does
// `ph run vetra` work with the four flags on?
// Run: pnpm spike:q20   (see README.md)
import {
  POWERHOUSE_VERSION,
  writeReport,
  type StoredOperation,
} from "../q03/lib.js";
import { runHosted } from "./hosted.js";
import { runInProcess, type WriteResult } from "./in-process.js";
import { runVetra } from "./vetra.js";

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.message : reason,
  );
});

const failure = (error: unknown) => ({
  error:
    error instanceof Error ? (error.stack ?? error.message) : String(error),
});

const inProcess = await runInProcess().catch(failure);
const hosted = await runHosted().catch(failure);
const vetra = await runVetra().catch(failure);

const same = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a) && Boolean(b) && a?.toLowerCase() === b?.toLowerCase();

let partA: Record<string, boolean> | string = "not run";
let partB: Record<string, boolean> | string = "not run";
if (!("error" in inProcess)) {
  const bot = inProcess.identities.switchboard;
  const byBot = (stored: StoredOperation | null) =>
    stored !== null &&
    stored.error === null &&
    stored.signerAppKey === bot.appKey &&
    same(stored.signerAddress, bot.address);
  const both = (results: WriteResult[], test: (r: WriteResult) => boolean) =>
    results.length === 2 && results.every(test);
  const phases = [inProcess.withoutTableGrant, inProcess.withTableGrant];
  partA = {
    grantedBothStoredUnderSwitchboardKey: phases.every((phase) =>
      both(phase.P2, (r) => byBot(r.stored)),
    ),
    noPolicyBothStoredUnderSwitchboardKey: phases.every((phase) =>
      both(phase.P0, (r) => byBot(r.stored)),
    ),
  };
  partB = {
    notGrantedBothRefused: phases.every((phase) =>
      both(phase.P1, (r) => r.stored === null),
    ),
    permissionTableGrantChangesNothing:
      JSON.stringify(
        Object.values(inProcess.withoutTableGrant).map((rs) =>
          rs.map((r) => r.stored !== null),
        ),
      ) ===
      JSON.stringify(
        Object.values(inProcess.withTableGrant).map((rs) =>
          rs.map((r) => r.stored !== null),
        ),
      ),
  };
}

let partC: Record<string, boolean> | string = "not run";
if (!("error" in hosted)) {
  const first = (
    hosted.write as {
      operations?: {
        signerAddress: string | null;
        signerAppKey: string | null;
      }[];
    }
  ).operations?.[0];
  partC = {
    loginWroteBothFiles: hosted.files.keypair && hosted.files.hasCredential,
    switchboardKeyIsTheLoginKey: hosted.switchboard.identityMatchesShowDid,
    writeSignedByLoginIdentity:
      same(first?.signerAddress, hosted.botWallet) &&
      first?.signerAppKey === hosted.showDid,
  };
}

let partD: Record<string, boolean> | string = "not run";
if ("studio" in vetra && vetra.stored) {
  partD = {
    fourFlagsOn:
      vetra.flagsInLog ===
      "documentDecisions, authEnforcement, authGroups, authConditions",
    mcpWriteStored: vetra.stored.length > 0,
    studioOpens: vetra.studio.home.shown,
    mcpWriteReachesStudio:
      (vetra.studio.mcpDocumentInStudiosReactor?.revision ?? null) !== null,
  };
}

const report = {
  question: "Q20",
  verdict: { a: partA, b: partB, c: partC, d: partD },
  powerhouse: POWERHOUSE_VERSION,
  flags:
    "documentDecisions, authEnforcement, authGroups, authConditions all on (powerhouse.config.json), every reactor",
  a_b_inProcess: inProcess,
  c_phRunSwitchboard: hosted,
  d_phRunVetra: vetra,
};
console.log(writeReport("spikes/q20/last-run.json", report));
// PGlite and the HTTP agents keep handles open after shutdown; the run is over.
process.exit(0);
