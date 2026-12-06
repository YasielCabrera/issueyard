// @ts-check
import config from "../../powerhouse.config.json" with { type: "json" };

// The one declared drive. Its id is fixed so protect-drives can protect it in
// the permission tables before the runner creates it (spec 14 §3).
const SYSTEM_DRIVE = {
  id: "ticket-landia-system",
  slug: "system",
  name: "ticket-landia system",
};

const HOSTED_GUARD = "./hosts/switchboard/plugins/hosted-guard.js";

/**
 * The composition for a host that is not hosted (desktop, dev, vetra): the
 * hosted start guard is taken out.
 * @param {readonly (string | { module: string })[]} plugins
 */
export function withoutHostedGuard(plugins) {
  return plugins.filter(
    (plugin) =>
      (typeof plugin === "string" ? plugin : plugin.module) !== HOSTED_GUARD,
  );
}

/** @satisfies {PHHost} */
export default {
  name: "ticket-landia-switchboard",

  runner: {
    module: "@powerhousedao/ph-cli/runners/switchboard",
    port: config.reactor?.port ?? 4001, // referenced — single value store

    // THE COMPOSITION — the switchboard defaults, each line removable (a
    // curated API deletes what it does not serve). Presence is activation.
    // No `mcp`: the stock reactor-mcp signs writes as the Switchboard and has
    // no domain rules (vetra adds it back for development). No `workflows`:
    // unused, and it creates a public Workflows drive. `privacy` stays inert
    // until PH_PRIVACY_ENABLED and its secret are set. `reactor-writes`
    // refuses the reactor subgraph's write mutations to callers outside
    // ADMINS (spec 14 §3); it is inert when auth is off, as in vetra and dev.
    // `protect-drives` protects the declared drives, because the Switchboard
    // runs DEFAULT_PROTECTION off.
    plugins: [
      // Fails the start without the variables a hosted start needs (15).
      HOSTED_GUARD,
      // Before `attachments`: it wraps the routes that plugin mounts (14 §8).
      "./hosts/switchboard/plugins/attachment-guard.js",
      "@powerhousedao/switchboard/plugins/attachments",
      "@powerhousedao/switchboard/plugins/privacy",
      "./hosts/switchboard/plugins/reactor-writes.js",
      // Refuses pages outside the accepted origins (14 §2).
      "./hosts/switchboard/plugins/origin-check.js",
      // Refuses a revoked agent key's bearer token (10, 04 criterion 7).
      "./hosts/switchboard/plugins/agent-revocation.js",
      {
        module: "./hosts/switchboard/plugins/protect-drives.js",
        config: { driveIds: [SYSTEM_DRIVE.id] },
      },
    ],
  },

  // `auth` is read from powerhouse.config.json by the server itself.
  // `protocol` is SINGLE-SOURCED: this references the same connect.reactor
  // block of powerhouse.config.json that the connect host receives via its
  // config — one store for the replay/admission consensus, projected here
  // onto the server's REACTOR_* / CREATE_SIGNATURE_POLICY env. A pre-set env
  // var contradicting it fails boot by name.
  reactor: {
    protocol: config.connect?.reactor ?? {},
    // One declared drive keeps the default drive away: with none declared,
    // Switchboard creates its own. `system` holds no documents; ticket-landia
    // creates its workspace drives at runtime.
    drives: [SYSTEM_DRIVE],
  },
};
