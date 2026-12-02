<!-- powerhouse:begin — ph rewrites this block. Write project notes below the end marker. -->

# Powerhouse project

Before you write or change code, read the Powerhouse docs installed with this project, and follow them where other code or guidance in this repo differs. Start with `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`, then read the pages it lists for your task.

Read that path directly with your file tool; searches skip `node_modules`. If the file isn't there, read the same path from the workspace root, or install dependencies.

<!-- powerhouse:end -->

## Project notes

### CI under two minutes

CI runs every test and gives its result in about two minutes on GitHub's standard runners. The budgets below keep it there; don't let it grow.

Rules that outrank speed:

- Every run is the full suite. There is no test selection: this private repository on a user account has no merge queue to run everything before `main`. The `merge_group` trigger is ready for one.
- Never hide a failure. No retries, no wider timeouts, no skipped tests, no `continue-on-error`. A test that needs a retry has a bug: find it.
- Never check less. Lint rules, tests and checks only stay or grow. Moving a check to another job is fine; dropping or weakening one is not.

The jobs of `.github/workflows/ci.yml` run side by side; none waits for another:

| Job | Runs | Budget |
|---|---|---|
| `checks` | `pnpm check` (`scripts/check.ts`): the type checks of the root, `hosts/` and `ui/routes/`, lint, format, `ph model check`, `ph host check` for every host, links, criteria, perf, topology; lists every failure | 50 s |
| `node N` | Its share of the Vitest files that need no build | 110 s |
| `browser N` | The Connect build, then its share of the Playwright files and of the Vitest files that read the build; a re-run of a tree CI already built restores the build instead | 155 s |

The last step of each job, `scripts/ci/budget.sh`, fails the job when it ran longer than its `BUDGET_SECONDS` in `ci.yml`, counted from its first step; a job that missed the `node_modules` cache also gets its install time. A budget is the measured p95 plus a small margin. Raise one only with the runs that show why, never to make a run green.

Adding a test:

- Keep each test file under 20 s on a CI runner. Split a longer file; a shard can't split a file. A single test that takes longer on its own (the Q17 fixtures, the offline e2e flows, the claim chain of `first-run.e2e.ts`) sets the floor of its shard: don't add to it, and make it faster rather than longer.
- Vitest runs the files, and the tests in each file, in a random order. A test sets up or resets every piece of state it reads, and never counts on another test running first. A failed run prints its seed last; `pnpm test --sequence.seed=<seed>` replays that order.
- A Vitest file that reads the build (`.ph/connect-build`, `dist/`) starts with the line `// ci: needs the build`, so a browser shard runs it. Stack tests also need fixed ports, so browser shards run their Vitest files one at a time.
- Reducer tests live under `document-models/`; `node 1` runs them with coverage, apart from the rest.
- The split comes from the per-file times the newest successful push run on `main` recorded (its `timings-*` artifacts), over `scripts/ci/timings.json` for files it didn't time. Every shard plans the same split and fails when the split leaves a file out or runs one twice, or when it didn't run exactly its own files.
- When a shard goes over its budget: split the longest file, or raise `NODE_SHARDS` or `BROWSER_SHARDS` with the matrix list beside it. This plan allows 20 jobs at once; the workflow uses 19. Then run `pnpm ci:timings` to refresh `scripts/ci/timings.json`.

Run the same checks locally:

- `pnpm check`: everything the `checks` job runs. The pre-push hook runs it too.
- `pnpm test`, `pnpm test:desktop` (builds first) and `pnpm e2e`: every test file.
- `NODE_SHARDS=5 BROWSER_SHARDS=13 pnpm ci:shard node 1`: one CI shard, as CI splits it.

### Hooks and toolchain

- `pnpm install` installs git hooks with hk (`hk.pkl`), except when `CI` is set. Pre-commit formats the staged files with oxfmt, stages the result and lints them with `bun lint`. Pre-push runs `pnpm check`. Never commit or push with `--no-verify`; fix what the hook reports.
- pnpm installs, Vitest tests on Node, oxfmt formats. `bun check` type-checks and `bun lint` lints, from the exact bun canary pinned in `devDependencies`, because `bun lint` exists only in canaries. Spec 17 "Toolchain" has the measured reasons for each choice.
- `pnpm typecheck`, `pnpm lint`, `pnpm lint:fix`, `pnpm fmt` and `pnpm fmt --check` run one check each. With a global bun, `bun check`, `bun lint` and `bun fmt` run the scripts of the same name.
