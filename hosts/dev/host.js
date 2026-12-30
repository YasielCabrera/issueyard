// @ts-check
// `ph run dev` is the debugging stack: the switchboard on loopback, and
// Connect's own generic UI as a pure REMOTE CLIENT of it (a lone remote
// backend makes reactorClient "remote", so this Connect builds no local
// reactor). Developers use it to inspect drives, documents and operation
// history; it is never installed or deployed.
import { remoteReactor } from "../connect/host.js";
import switchboard, { withoutHostedGuard } from "../switchboard/host.js";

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
      // Development has no hosted environment: the start guard is out.
      runner: { plugins: withoutHostedGuard(switchboard.runner.plugins) },
      config: { switchboard: { server: { host: "127.0.0.1" } } },
    },

    // Connect's own routes and the generic plugin, not our ui/routes: this
    // host shows drives and documents as Connect does.
    "dev-connect": {
      host: "connect",
      runner: {
        routes: false,
        plugins: [
          // The plugin's defaults: a debugging view needs none of the
          // product's drive settings.
          "@powerhousedao/connect/plugins/generic",
        ],
      },
      reactor: remoteReactor,
    },
  },
};
