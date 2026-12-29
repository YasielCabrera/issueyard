# In-process Switchboard

`startTestSwitchboard()` starts a real Switchboard (`startSwitchboard` from `@powerhousedao/switchboard/server`) inside the test process:

- PGlite stores run in memory by default. Pass `dataDir` or `keepData` to use disk for persistence or restart tests. The temporary package and configuration under `tests/.data/` are removed on `stop()` unless retained.
- An OS-picked port on `127.0.0.1`. Nothing uses the project's ports.
- The four enforcement flags from `connect.reactor.featureFlags` in `powerhouse.config.json` (all on), unless the test overrides one.
- `auth.enabled: false` unless the test passes `auth`.
- No MCP, no workflows, no project package. The test registers its own package.

```ts
const renown = await RenownDouble.start();
const switchboard = await startTestSwitchboard({
  renown,
  signInAs: "bot",
  package: {
    documentModels: `${REPO_ROOT}/tests/harness/spike-model/index.ts`,
  },
});
await switchboard.client.write.drives.create({
  global: { name: "d" },
  slug: "d",
}); // ... then await switchboard.stop()
```

## Options

| Option                | Default                                       | Effect                                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renown`              | none                                          | The Renown double. Required while `authEnforcement` is on. Sets Switchboard's `auth.renown.url`.                                                                                                                        |
| `signInAs`            | none                                          | Signs the Switchboard in as that test wallet, as `ph login` would: the double issues a credential for the Switchboard's own key, then `renown.login()` runs. Its writes then carry that address.                        |
| `featureFlags`        | the project's                                 | Partial override of `documentDecisions`, `authEnforcement`, `authGroups`, `authConditions`.                                                                                                                             |
| `auth`                | `{ enabled: false }`                          | Switchboard's `auth` section: `admins`, `documentPermissions`, `requireAuthenticatedCaller`, and so on.                                                                                                                 |
| `package`             | none                                          | Absolute paths of modules shaped like a package's entries: `documentModels`, `processors` (exports `processorFactory`), `subgraphs` (exports subgraph classes).                                                         |
| `plugins`             | none                                          | Switchboard plugins by module path, for example `{ "./hosts/switchboard/plugins/reactor-writes.js": plugin }`. Only these run, through Switchboard's own plugin host; a factory plugin is called with its config first. |
| `dataDir`, `keepData` | fresh dir, removed                            | Reuse a directory, for example one `pnpm seed --data-dir` filled.                                                                                                                                                       |
| `logLevel`            | `error`, or `ISSUEYARD_SWITCHBOARD_LOG_LEVEL` | Switchboard's log level. `warn` shows refused signatures.                                                                                                                                                               |

The result has `url`, `graphqlUrl`, `driveUrl(slug)`, `client` (the full reactor client, signed by the Switchboard), `handle` (what `startSwitchboard` returned) and `identity` (`appKey`, and `address` after `signInAs`).

## How the package is loaded

Switchboard's own `ImportPackageLoader` loads the package, so a test exercises the same path a published package takes. The harness writes `test-package/dist/node/<entry>/index.mjs` files that re-export the test's TypeScript modules, and `enableNativeTs()` (`../native-ts.ts`) lets Node load those `.ts` files: Node strips the types, and the hook maps a relative `./x.js` import to `./x.ts`. The Switchboard therefore holds its own instance of each module, separate from the one Vitest loaded. To read what a processor saw, have it write to a table or to a `globalThis` value (see [Q18's processor](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q18/processor.ts)).

A script outside Vitest loads the same way with `node --import ./tests/harness/register-native-ts.mjs <script>.ts`.

## Server-side sync

`switchboardSyncManager(switchboard)` in `../two-reactors/` returns the Switchboard's sync manager: its remotes, dead letters and sync status per document. `SwitchboardReactor` doesn't type it; the harness reads `handle.api.syncManager` and fails loudly if a later version moves it.
