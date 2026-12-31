// @ts-check
// The desktop shape: a production switchboard next to the BUILT Connect,
// supervised by the desktop runner (@powerhousedao/desktop — run/serve are
// the generic compound; `dev` opens a native shell window; `build` stages
// the shippable stack). Run `ph run connect build`, then `pnpm run build`
// (the server loads the project's document models from dist/, which a
// Connect build empties), then
// `ph run desktop`. At `run`, each member uses its own default mode below;
// `ph run desktop <verb>` forwards uniformly. Members derive from the sibling
// hosts (full inclusion); the server member serves the switchboard host's
// drives, and the connect member is a REMOTE CLIENT of it: no reactor of its
// own, every read and write through the switchboard (spec 02 "Read path").
import config from "../../powerhouse.config.json" with { type: "json" };
import switchboard, { withoutHostedGuard } from "../switchboard/host.js";
import connect, { remoteReactor } from "../connect/host.js";

/** @satisfies {PHHost} */
export default {
  name: "desktop",

  runner: {
    module: "@powerhousedao/desktop/runner",
    // app.json sets the window's identity and the vendored shell crate.
  },

  profile: {
    appId: "com.cabyas.issueyard",
    name: "Issueyard",
  },

  config: {
    startOrder: ["desktop-switchboard", "desktop-connect"],
    runtimeRecord: true, // single-instance record under .ph/run/
  },

  children: {
    "desktop-switchboard": {
      host: "switchboard",
      // (runner key-merges over the switchboard host's own: its plugins are
      // inherited.) A pinned port: a busy one fails the start instead of
      // moving the Switchboard, which would break the MCP URL an agent was
      // paired with.
      runner: {
        port: config.reactor?.port ?? 7879,
        strictPort: true,
        // The desktop bootstrap (spec 15): secrets, the admin from the
        // install record, and the claim route's switch. Desktop only.
        plugins: [
          ...withoutHostedGuard(switchboard.runner.plugins),
          {
            module: "./hosts/desktop/plugins/bootstrap.js",
            config: { connectPort: config.studio?.port ?? 3000 },
          },
          "./hosts/desktop/plugins/tailnet.js",
          // Builds the reactor with the channel a replica needs (spike S1).
          "./hosts/desktop/plugins/replica-reactor.js",
        ],
      },
      // An installed app has no environment, so the desktop settings of spec
      // 14 §3 are constants here. ADMINS comes from the bootstrap plugin.
      config: {
        switchboard: {
          server: { host: "127.0.0.1" },
          auth: {
            enabled: true,
            resolveIdentity: true,
            requireAuthenticatedCaller: true,
            requireAuthenticatedCallerExemptPaths: [
              "/health",
              "/ready",
              "/graphql/issueyard-public",
              // Connect's trust policy and Renown client read credentials
              // here without a token (desktop-connect below).
              "/graphql/renown-read-model",
            ],
            documentPermissions: { enabled: true },
            // Off, as hosted: drives are protected explicitly (14 §3).
            defaultProtection: false,
            attachmentReadsFollowDocumentPolicy: true,
            // Signers are verified through this Switchboard's own Renown read
            // model, served by the project's renown-read-model subgraph,
            // which keeps the credentials it verified online and answers
            // from them when Renown can't be reached (spec 04 "Offline and
            // credential expiry"). The token check runs on every request
            // then, so its cache gets the remote source's default back.
            renown: { source: "self" },
            credentialCacheTtlMs: 60_000,
          },
          inspection: { enabled: false, admin: true },
          features: { documentModelSubgraphs: false },
        },
      },
      reactor: {
        protocol: switchboard.reactor.protocol,
        backends: {
          main: {
            // the switchboard's own reactor; backend kind is required
            kind: "in-process",
            // The user's .ph tree, same names as the project's: ${userData}
            // resolves at the runner — the project root in the CLI, the OS
            // profile dir in a shell (PH_USER_DATA_DIR). The reactor store is
            // named here for clarity; the read model (.ph/read-storage),
            // identity and run records follow the same root by default.
            // NEVER point readModel at this dir: two PGlite instances on one
            // data dir corrupt it (the runner refuses the declaration).
            storage: {
              kind: "path",
              dataDir: "${userData}/.ph/reactor-storage",
            },
          },
        },
        // the reactor section is a full statement: keep the host's drives
        drives: switchboard.reactor.drives,
      },
    },
    "desktop-connect": {
      host: "connect",
      // serve the BUILT Connect on a pinned loopback port: the Switchboard
      // accepts this origin only, and the port doubles as a shell's
      // readiness probe
      runner: {
        defaultVerb: "serve",
        host: "127.0.0.1",
        port: config.studio?.port ?? 3000,
        strictPort: true,
      },
      // Connect reads Renown credentials from the Switchboard's read model,
      // which answers from the credentials it kept when Renown can't be
      // reached, so the bot's writes made offline verify in Connect too
      // (spec 04 "Offline and credential expiry"). With no wallet adapters,
      // sign-in stays the redirect to Renown.
      // No offline service worker: the window loads Connect from this
      // stack, so a worker adds nothing, and after an update it serves the
      // build it cached and offers "A new version of Connect is available".
      // The shell drops one an earlier build registered (no-service-worker.js).
      config: {
        ...connect.config,
        app: { ...connect.config.app, offline: false },
        renown: {
          ...connect.config.renown,
          switchboardUrl: {
            $concat: [
              { $output: { host: "switchboard", path: ["origin"] } },
              "/graphql/renown-read-model",
            ],
          },
        },
      },
      // A lone remote backend makes reactorClient "remote", as in the dev
      // host: Connect builds no browser reactor, so the window holds no
      // PGlite or second copy of every document (spec 02 "Read path" has the
      // memory measured). The web Connect keeps `worker`.
      reactor: remoteReactor,
    },
  },
};
