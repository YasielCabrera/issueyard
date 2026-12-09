<!-- powerhouse:begin — ph rewrites this block. Write project notes below the end marker. -->

# Powerhouse project

Before you write or change code, read the Powerhouse docs installed with this project, and follow them where other code or guidance in this repo differs. Start with `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`, then read the pages it lists for your task.

Read that path directly with your file tool; searches skip `node_modules`. If the file isn't there, read the same path from the workspace root, or install dependencies.

<!-- powerhouse:end -->

## Project notes

### CI under two minutes

Each pull-request job in `.github/workflows/ci.yml` finishes in under two minutes on GitHub's 4-vCPU runners (a public repository's `ubuntu-latest`: 2 cores with SMT). Ten minutes is the hard stop (`timeout-minutes`). CI runs every test that fits in that time. A test that doesn't fit is tagged slow: CI skips it, a local run includes it, and the `slow` job runs it when CI is started by hand (Actions → CI → Run workflow).

- Tag a Vitest test with `{ tags: ["slow"] }`, or a whole file with `/** @module-tag slow */` as its first line. Tag a Playwright test with `{ tag: "@slow" }`.
- `ISSUEYARD_SKIP_SLOW=1` skips the slow tests, as CI does. Plain `pnpm test`, `pnpm e2e` and `pnpm test:desktop` run everything. Run the suites your change touches locally before you push.
- The last step of each job warns when the job ran longer than `BUDGET_SECONDS` (120 s). When a job goes over, tag its slowest tests slow, or add a shard to its matrix (`vitest` or `e2e`). Keep the jobs few: an account on GitHub Free runs 20 jobs at once and queues the rest, and every job pays its setup, and the Connect build when it needs one. A desktop e2e file starts its own stack, and the first test that uses a seeded world pays for seeding it, so time a new one before it joins CI.
- `.github/workflows/desktop-release.yml` builds the installers on three operating systems and is outside this rule: it runs only by hand, to build installers or publish a release (`docs/operations/release.md`), never on a pull request, with a 60-minute timeout.
- Keep a test in CI when a spec criterion names the CI job that runs it. For example, criterion 16-7 has the `e2e` job compare the parity screens against their references.
