// @ts-check
// Static projection of powerhouse.config.json — only that import is allowed;
// runtime behavior lives in the runner module named below.
import config from "../../powerhouse.config.json" with { type: "json" };

/**
 * The reactor of a Connect that is a client of a compound's switchboard
 * member. Every URL is that member's output (what it actually bound), so the
 * compound starts it first.
 */
export const remoteReactor = {
  protocol: config.connect?.reactor ?? {},
  backends: {
    // The switchboard, by the address of its system drive.
    sb: {
      kind: /** @type {const} */ ("remote"),
      remote: {
        url: {
          $output: { host: "switchboard", path: ["drives", "system", "url"] },
        },
      },
    },
  },
  // Every drive the switchboard member serves, by the URL it reports, in
  // key-sorted order.
  drives: {
    $map: {
      over: { $output: { host: "switchboard", path: ["drives"] } },
      to: {
        slug: { $key: /** @type {const} */ (true) },
        remote: { url: { $item: ["url"] } },
      },
    },
  },
};

/** @satisfies {PHHost} */
export default {
  name: "issueyard-connect",

  // `ph run connect` (sugar: `ph connect` once hosts are active) imports
  // and calls this module. Options here are consumed by the runner and never
  // emitted into the runtime config.
  runner: {
    module: "@powerhousedao/ph-cli/runners/connect",
    port: config.studio?.port ?? 3000, // referenced — the value stays in powerhouse.config.json

    // Our routes, with the _app.tsx shell; the theme is ui/style.css,
    // beside the folder. hosts/connect/routes/ stays empty, because `ph build`
    // offers every file in it to other Connects.
    routes: "ui/routes",
    // No Connect plugins. Without this key the host would serve Connect's
    // default composition, generic plugin included; leaving the generic
    // plugin out drops its drive chrome and its UI.
    plugins: [],
  },

  // handed to the runtime whole: the connect.* block, projected unchanged
  config: config.connect ?? {},

  profile: {
    appId: "inc.powerhouse.connect.issueyard",
    name: "issueyard",
  },

  // Standalone Connect runs its OWN reactor (reactorClient derived from the
  // backends below — a lone `worker` backend → the worker reactor, PGlite in
  // a SharedWorker). The default drive lives in the tab's reactor. The
  // dev/desktop compounds replace the backends with one `remote` backend, so
  // Connect there is a client of their switchboard — see those hosts. `protocol` is single-sourced from the connect.reactor
  // block both this host and the switchboard read, so they cannot diverge.
  reactor: {
    protocol: config.connect?.reactor ?? {},
    backends: {
      main: { kind: "worker" },
    },
    drives: [{ slug: "powerhouse", name: "issueyard" }],
  },
};
