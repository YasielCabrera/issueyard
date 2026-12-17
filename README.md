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

## Connect an agent

Agents reach Issueyard through `issueyard-mcp`, a local MCP server. It isn't on npm: the desktop app carries it, and a checkout runs it with `node packages/mcp-bridge/bin.mjs`. Every agent key needs your approval in Issueyard, a matching fingerprint and a Renown delegation.

- **Claude Code on this computer:** in the desktop app, open **Settings → Your agents → Pair agent**, choose **Claude Code on this computer**, pick the workspaces, and click **Connect**. Approve the key in Renown when it opens. The app pairs the agent and adds it to Claude Code.
- **From the app:** under **Pair agent**, choose **Use a pairing code**, then **Create one**. Pick the workspaces and copy the command it shows, which carries the pairing code. Run it where the agent runs. Add `--install claude`, `--install codex` or `--install cursor` to add the server to that client.
- **From the terminal:** run the bridge without a code. It opens Issueyard with the code filled in, and finishes once you approve:

  ```sh
  node packages/mcp-bridge/bin.mjs pair http://127.0.0.1:7879 --install claude
  ```

- **From inside the agent:** an MCP configuration that runs `issueyard-mcp serve` on a machine that isn't paired offers one tool, `iy_pair`. The agent calls it and shows you the link and the fingerprint. Issueyard's tools appear once you approve.

Without `--install`, the bridge prints the MCP configuration for a project. [The agent API spec](docs/specs/10-agent-api.md#the-bridge) lists every option.

## Develop

Run `pnpm test`, `pnpm lint` and `pnpm tsc`. [AGENTS.md](AGENTS.md) has the CI rules.

## License

[AGPL-3.0-only](LICENSE)
