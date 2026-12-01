// @ts-check
// `ph run dev` is the debugging stack: the switchboard on loopback, and
// Connect's own generic UI as a pure REMOTE CLIENT of it (a lone remote
// backend makes reactorClient "remote", so this Connect builds no local
// reactor). Developers use it to inspect drives, documents and operation
// history; it is never installed or deployed.
import config from "../../powerhouse.config.json" with { type: "json" };
import connect from "../connect/host.js";

/** @satisfies {PHHost} */
export default {
  name: "dev",

  // run → each member starts at "run": switchboard = server, Connect = studio
  // (no build step needed).
  runner: {
    module: "@powerhousedao/host-core/runners/compound",
  },
  // No startOrder: the dev-connect member's output tokens start the
  // switchboard first (`ph run dev --explain outputs` prints the order).

  children: {
    // The switchboard host, bound to loopback.
    "dev-switchboard": {
      host: "switchboard",
      config: { switchboard: { server: { host: "127.0.0.1" } } },
    },

    // Connect's own routes and the generic plugin, not our ui/routes: this
    // host shows drives and documents as Connect does.
    "dev-connect": {
      host: "connect",
      runner: {
        routes: false,
        plugins: [
          {
            module: "@powerhousedao/connect/plugins/generic",
            // A key only for what powerhouse.config.json sets (a host value
            // is never undefined); the plugin has a default for the rest.
            config: {
              ...(config.connect?.drives?.allowAddDrive !== undefined
                ? { allowAddDrive: config.connect?.drives?.allowAddDrive }
                : {}),
              ...(config.connect?.drives?.sections !== undefined
                ? { sections: config.connect?.drives?.sections }
                : {}),
              ...(config.connect?.drives?.icons !== undefined
                ? { icons: config.connect?.drives?.icons }
                : {}),
              ...(config.connect?.home?.background !== undefined
                ? { homeBackground: config.connect?.home?.background }
                : {}),
            },
          },
        ],
      },
      // Every URL is the switchboard member's output (what it actually
      // bound), so the compound starts it first.
      reactor: {
        // the override is a full statement: keep the connect host's protocol
        protocol: connect.reactor.protocol,
        backends: {
          // The switchboard, by the address of its system drive.
          sb: {
            kind: "remote",
            remote: {
              url: {
                $output: {
                  host: "switchboard",
                  path: ["drives", "system", "url"],
                },
              },
            },
          },
        },
        // Every drive the switchboard member serves, by the URL it reports,
        // in key-sorted order.
        drives: {
          $map: {
            over: { $output: { host: "switchboard", path: ["drives"] } },
            to: { slug: { $key: true }, remote: { url: { $item: ["url"] } } },
          },
        },
      },
    },
  },
};
