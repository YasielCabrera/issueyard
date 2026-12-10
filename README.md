<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.jpg">
  <img src="docs/assets/readme-banner-light.jpg" alt="Issueyard: issue tracking for people and coding agents" width="100%">
</picture>

# Issueyard

An issue tracker for people and coding agents. People use a local app that works offline. Agents use an MCP server. Issues sync both ways with GitHub issues.

Built on [Powerhouse](https://www.powerhouse.inc).

## Status

Pre-release. It runs from source in a browser. The desktop installer doesn't start yet because of a Powerhouse defect, and the hosted server for teams hasn't run on a real deployment.

## Run it

You need Node.js 24+, pnpm 12.8.1 and the Powerhouse CLI, `ph`:

```sh
pnpm add -g ph-cmd@6.3.0-dev.20
```

Then build and start the app:

```sh
pnpm install
ph run connect build
ph build
ph run desktop
```

Open http://localhost:6879.

To connect an agent, open **Settings → Your agents → Authorize agent** in the app and pick the workspaces it may work in. Then run the bridge from this checkout:

```sh
node packages/mcp-bridge/bin.mjs pair http://127.0.0.1:7879
```

The bridge isn't on npm yet. In the `.mcp.json` it prints, set `--workspace` to the workspace the project uses and replace `npx -y issueyard-mcp` with `node <checkout>/packages/mcp-bridge/bin.mjs`.

## Develop

Run `pnpm test`, `pnpm lint` and `pnpm tsc`. [AGENTS.md](AGENTS.md) has the CI rules.

## License

[AGPL-3.0-only](LICENSE)
