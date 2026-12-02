<!-- powerhouse:begin — ph rewrites this block. Write project notes below the end marker. -->

# Powerhouse project

Before you write or change code, read the Powerhouse docs installed with this project, and follow them where other code or guidance in this repo differs. Start with `node_modules/@powerhousedao/ph-cli/dist/docs/README.md`, then read the pages it lists for your task.

Read that path directly with your file tool; searches skip `node_modules`. If the file isn't there, read the same path from the workspace root, or install dependencies.

<!-- powerhouse:end -->

## Project notes

### Hooks and toolchain

- `pnpm install` installs git hooks with hk (`hk.pkl`). Pre-commit formats the staged files with oxfmt, stages the result and lints them with `bun lint`. Pre-push runs `pnpm check`, the same script as the CI `check` job. Never commit or push with `--no-verify`; fix what the hook reports.
- pnpm installs, Vitest tests on Node, oxfmt formats. `bun check` type-checks and `bun lint` lints, from the exact bun canary pinned in `devDependencies`, because `bun lint` exists only in canaries. Spec 17 "Toolchain" has the measured reasons for each choice.
- Run `pnpm check`, `pnpm lint`, `pnpm fmt`; with a global bun, `bun check`, `bun lint` and `bun fmt` run the same scripts.
