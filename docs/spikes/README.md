# Spikes

Each open question Qn in [13](../specs/13-open-questions.md#powerhouse-behavior-to-verify) was settled by a spike, run as [16 "Spikes"](../specs/16-testing-and-verification.md#spikes) describes. Each folder here holds the spike's README, with the question, the setup and the result, and the output of its last run.

The scripts were removed from the repository on 2026-12-09. They are in commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes), and each README's run commands work from a checkout of that commit. The throwaway model they ran on is now [`tests/harness/spike-model/`](../../tests/harness/spike-model/).

[Open parts](open-parts.md) lists the parts that haven't run in full, and the [wallet checklist](wallet-checklist.md) lists the steps that need a person and the real Renown.

## What checks each finding again on an upgrade

On every Powerhouse upgrade, the tests below run with the slow tests included (16 "Spikes", "Again on upgrade"). "slow" marks a test that CI skips. "desktop" means it runs only with `pnpm test:desktop`, and "topology" means it runs only with `pnpm test:topology`.

| Spike | What the code and specs rely on | Tests |
| --- | --- | --- |
| [Q1](q01/README.md) | Our routes coexist with Connect's, and nothing in `ui/routes` ships for other Connects | [`routes.e2e.ts`](../../tests/e2e/routes.e2e.ts), [`route-map.test.ts`](../../tests/routes/route-map.test.ts), [`build-output.test.ts`](../../tests/desktop/build-output.test.ts) (desktop) |
| [Q2](q02/README.md) | Group grants decide on the owner and on peers; a revocation that reaches an offline edit stores it with `deniedReason` | [`roster-sync.test.ts`](../../tests/api/roster-sync.test.ts), [`trusted-team-roles.test.ts`](../../tests/api/trusted-team-roles.test.ts), [`guest.test.ts`](../../tests/api/guest.test.ts) (slow), [`offline-revocation.test.ts`](../../tests/sync/offline-revocation.test.ts) (slow) |
| [Q3](q03/README.md) | One drive admits one address through the permission tables; pull needs READ and push needs WRITE | [`roster-sync.test.ts`](../../tests/api/roster-sync.test.ts), [`restricted.test.ts`](../../tests/api/restricted.test.ts), [`trusted-team-roles.test.ts`](../../tests/api/trusted-team-roles.test.ts), [`guest.test.ts`](../../tests/api/guest.test.ts) (slow) |
| [Q5](q05/README.md) | An operation keeps its id when a merge reorders the log | [`description-conflict.test.ts`](../../tests/sync/description-conflict.test.ts) |
| [Q6](q06/README.md) | Processors receive operations stored with an error or a `deniedReason` | [`description-conflict.test.ts`](../../tests/sync/description-conflict.test.ts), [`offline-revocation.test.ts`](../../tests/sync/offline-revocation.test.ts) (slow) |
| [Q7](q07/README.md) | A route submits an action signed by the agent's key | [`agent-tools.test.ts`](../../tests/api/agent-tools.test.ts) |
| [Q8](q08/README.md) | Credential lifetimes | By hand: the [wallet checklist](wallet-checklist.md) |
| [Q13](q13/README.md) | The Web Notification API is the desktop's only notification path | [`signals.test.tsx`](../../ui/screens/inbox/signals.test.tsx); the toast and badge by hand |
| [Q14](q14/README.md) | Our own Inter, with `cv05`, `cv08` and `zero` | [`theme.e2e.ts`](../../tests/e2e/theme.e2e.ts) |
| [Q16](q16/README.md) | `tsvector` full-text search on the read model | [`search.test.ts`](../../tests/perf/server/search.test.ts) (`pnpm test:perf`, PGlite); Postgres by hand |
| [Q17](q17/README.md) | Concurrent offline edits re-run by timestamp; the loser is stored with its error | [`q17.test.ts`](../../tests/sync/q17.test.ts) (fixtures 3 and 4 slow), [`description-conflict.test.ts`](../../tests/sync/description-conflict.test.ts), [`initiative-description.test.ts`](../../tests/sync/initiative-description.test.ts) |
| [Q18](q18/README.md) | Reducers read the verified signer; processors get `resultingState` | [`created-by.test.ts`](../../tests/sync/created-by.test.ts), [`agent-tools.test.ts`](../../tests/api/agent-tools.test.ts) |
| [Q19](q19/README.md) | A processor factory's outer function runs once per process; the hosted image serves `/graphql` | [`multi-drive-processors.test.ts`](../../tests/api/multi-drive-processors.test.ts) (slow), [`images.test.ts`](../../tests/topology/images.test.ts) (slow, topology) |
| [Q20](q20/README.md) | The bot's writes pass the in-document grants | Every tracker test that creates a workspace, [`stack.test.ts`](../../tests/desktop/stack.test.ts) (desktop); `ph login` by hand |
| [Q23](q23/README.md) | The desktop starts offline after one online sign-in | [`offline-start.e2e.ts`](../../tests/e2e/desktop/offline-start.e2e.ts) (slow), [`offline-bot-write.e2e.ts`](../../tests/e2e/desktop/offline-bot-write.e2e.ts) (slow), [`offline-first-run.e2e.ts`](../../tests/e2e/desktop/offline-first-run.e2e.ts); the real Renown by hand |
| [Q24](q24/README.md) | Workspace drives are `powerhouse/reactor-drive` | Every tracker test that creates a workspace. The size ceiling has no test yet |
| [Q26](q26/README.md), [S1](s1-replica-plugin/README.md) | A replica's reactor comes from the host plugin; signatures survive the replica | [`replica-plugin.test.ts`](../../tests/api/replica-plugin.test.ts) (slow), [`device-sync.test.ts`](../../tests/api/device-sync.test.ts) (slow), [`replica.test.ts`](../../tests/topology/replica.test.ts) (slow, topology); the real Renown by hand |
| [Q27](q27/README.md) | Bot dispatches stay on the owner | [`replica.test.ts`](../../tests/topology/replica.test.ts) (slow, topology) |
| [Q28](q28/README.md) | No host setting restricts origins, so routes check `Origin`; the CSP the desktop serves | [`origin.test.ts`](../../tests/api/origin.test.ts), [`bootstrap-claim.test.ts`](../../subgraphs/issueyard/bootstrap-claim.test.ts), [`build-output.test.ts`](../../tests/desktop/build-output.test.ts) (slow, desktop) |
| [Q29](q29/README.md) | A mutation creates a reactor-drive that Connect attaches at start | Every tracker test that creates a workspace, [`workspace-create.e2e.ts`](../../tests/e2e/desktop/workspace-create.e2e.ts) (slow) |
| [Q30](q30/README.md) | A processor module's exported functions write its tables from mutations and routes | [`numbers.test.ts`](../../tests/sync/numbers.test.ts) |
| [Q31](q31/README.md) | One delivery per operation across drives; a processor finds a document's drive | [`multi-drive-processors.test.ts`](../../tests/api/multi-drive-processors.test.ts) (slow), [`restricted.test.ts`](../../tests/api/restricted.test.ts) |
| [Q33](q33/README.md) | The bootstrap plugin, the claim without a restart, `ctx.user.appKey` on routes | [`stack.test.ts`](../../tests/desktop/stack.test.ts) (desktop), [`bootstrap.test.js`](../../tests/desktop/bootstrap.test.js), [`first-run.e2e.ts`](../../tests/e2e/desktop/first-run.e2e.ts); the real Renown by hand |
| [Q34](q34/README.md) | `REQUIRE_AUTHENTICATED_CALLER` covers GraphQL only; routes protect themselves | [`agent-pairing.test.ts`](../../tests/api/agent-pairing.test.ts), [`github-webhooks.test.ts`](../../tests/api/github-webhooks.test.ts), [`stack.test.ts`](../../tests/desktop/stack.test.ts) (desktop) |
| [Q35](q35/README.md) | A replica keeps attachment bytes, so the proxy is needed | [`replica-attachments.test.ts`](../../tests/api/replica-attachments.test.ts) (slow), [`attachment-proxy.test.ts`](../../hosts/switchboard/plugins/attachment-proxy.test.ts) |
| [Q36](q36/README.md) | A refused device key stops at its next request, sync included | [`devices.test.ts`](../../tests/api/devices.test.ts), [`device-sync.test.ts`](../../tests/api/device-sync.test.ts) (slow) |
| [Q37](q37/README.md) | Offline writes made after a credential expired are accepted after a new sign-in | [`credential-renewal.test.ts`](../../tests/sync/credential-renewal.test.ts) (slow); what the real Renown answers by hand |
| [Q38](q38/README.md) | Drives protected before they exist; `/graphql/r` writes refused; roles on enforcing peers; a removed member's edit refused (the app's issues miss this until the 13 gap "Documents don't inherit their drive's protection" closes; the test pins the denied record) | [`protect-drives.test.js`](../../tests/access/protect-drives.test.js), [`reactor-writes.test.js`](../../tests/access/reactor-writes.test.js), [`created-by.test.ts`](../../tests/sync/created-by.test.ts), [`offline-revocation.test.ts`](../../tests/sync/offline-revocation.test.ts) (slow), [`restricted-project.test.ts`](../../tests/api/restricted-project.test.ts) (slow), [`move.test.ts`](../../tests/topology/move.test.ts) (topology; `it.fails` until the move works) |

Q22 and Q25 never ran, and nothing relies on them.
