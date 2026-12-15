/**
 * `serve` on a machine not paired for its workspace: one bridge-local tool,
 * `iy_pair`, which starts a pairing from inside the agent. Once the member
 * approves, the bridge stores the key as `pair` does, switches to the
 * workspace's tools and tells the client its tool list changed.
 */
import {
  AgentClient,
  loadConnections,
  toolError,
  type AgentWorkspace,
  type CallContext,
  type ClientSettings,
  type StoreOptions,
  type ToolResult,
} from "../../agent-client/src/index.js";
import {
  approveHint,
  defaultLabel,
  openLink,
  openPairing,
  saveApproved,
  waitForApproval,
  type Approved,
  type Started,
} from "./flow.js";
import { clientTools, type ToolSource } from "./serve.js";

export const IY_PAIR = {
  name: "iy_pair",
  title: "Connect to Issueyard",
  description:
    "Issueyard's tools aren't set up on this machine yet. Call this when the user asks for Issueyard and its tools are missing. It answers a link, a pairing code and a fingerprint: show the user the link and the fingerprint, and ask them to approve the agent in Issueyard after checking that Issueyard shows the same fingerprint. Issueyard's tools appear once they approve. Call it again to see whether the pairing went through.",
  annotations: {
    readOnlyHint: false,
    idempotentHint: true,
    destructiveHint: false,
    openWorldHint: true,
  },
  inputSchema: {
    type: "object",
    properties: {
      label: {
        type: "string",
        maxLength: 80,
        description:
          'The agent\'s name in Issueyard, such as "Claude Code on alice-laptop". Defaults to "Agent on <this computer>".',
      },
    },
    additionalProperties: false,
  },
};

export type PairingSettings = {
  /** The server to pair with. */
  server: string;
  options: StoreOptions;
  /** `--workspace`: the workspace to serve once paired. */
  workspace?: string;
  open: boolean;
  pollMs: number;
  context: CallContext;
  settings?: ClientSettings;
};

type Waiting = Started & { status: "waiting"; fingerprint: string };

type State =
  | { status: "idle" | "rejected" | "expired" }
  | { status: "starting"; started: Promise<ToolResult | undefined> }
  | Waiting
  | { status: "choose"; workspaces: AgentWorkspace[] }
  | { status: "paired"; workspace: AgentWorkspace };

const describe = (workspaces: AgentWorkspace[]) =>
  workspaces
    .map(
      (workspace) =>
        `${workspace.name} (${workspace.slug}, ${workspace.access})`,
    )
    .join(", ");

export class PairingTools implements ToolSource {
  readonly #settings: PairingSettings;
  readonly #abort = new AbortController();
  #state: State = { status: "idle" };
  #active: ToolSource | undefined;
  #changed: () => void = () => undefined;
  #roots: string[] = [];

  constructor(settings: PairingSettings) {
    this.#settings = settings;
  }

  watch(changed: () => void): void {
    this.#changed = changed;
  }

  close(): void {
    this.#abort.abort();
  }

  setRoots(roots: string[]): void {
    this.#roots = roots;
    this.#active?.setRoots?.(roots);
  }

  async listTools(): Promise<unknown[]> {
    return this.#active ? this.#active.listTools() : [IY_PAIR];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    extra?: Pick<CallContext, "origin" | "keepalive">,
  ): Promise<ToolResult> {
    if (name === IY_PAIR.name) return this.#pair(args);
    if (this.#active) return this.#active.callTool(name, args, extra);
    return toolError(
      "invalid_input",
      `There is no tool ${name} yet. Call iy_pair to connect this agent to Issueyard first.`,
      { field: "name" },
    );
  }

  async #pair(args: Record<string, unknown>): Promise<ToolResult> {
    const state = this.#state;
    if (state.status === "idle") {
      const label =
        typeof args.label === "string" && args.label.trim()
          ? args.label.trim().slice(0, 80)
          : defaultLabel();
      const started = this.#start(label);
      this.#state = { status: "starting", started };
      const failed = await started;
      if (failed) return failed;
    } else if (state.status === "starting") {
      const failed = await state.started;
      if (failed) return failed;
    }
    return this.#answer();
  }

  /** Opens the pairing and polls in the background; answers an error result when it can't open. */
  async #start(label: string): Promise<ToolResult | undefined> {
    const { server } = this.#settings;
    const opened = await openPairing(server, { label });
    if ("error" in opened || !opened.started) {
      this.#state = { status: "idle" };
      return toolError(
        "unavailable",
        "error" in opened ? opened.error : "The pairing didn't start.",
      );
    }
    const { started } = opened;
    this.#state = {
      ...started,
      status: "waiting",
      fingerprint: opened.fingerprint,
    };
    if (started.link && this.#settings.open) openLink(started.link);
    void waitForApproval(server, opened.pairingId, {
      intervalMs: this.#settings.pollMs,
      signal: this.#abort.signal,
    })
      .then(async (poll) => {
        if (this.#abort.signal.aborted) return;
        if (poll.status === "approved") await this.#approved(poll, opened.keys);
        else if (poll.status !== "pending")
          this.#state = { status: poll.status };
      })
      .catch((error: unknown) => {
        process.stderr.write(
          `Pairing failed: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        this.#state = { status: "idle" };
      });
    return undefined;
  }

  async #approved(
    approved: Approved,
    keys: Parameters<typeof saveApproved>[3],
  ): Promise<void> {
    const { options, server, workspace: slug } = this.#settings;
    const stored = await saveApproved(options, server, approved, keys);
    const workspaces = approved.workspaces;
    const workspace = slug
      ? workspaces.find((entry) => entry.slug === slug)
      : workspaces.length === 1
        ? workspaces[0]
        : undefined;
    if (!workspace) {
      this.#state = { status: "choose", workspaces };
      return;
    }
    const connection = loadConnections(options).find(
      (entry) => entry.path === stored.path,
    );
    if (!connection) throw new Error(`${stored.path} wasn't stored.`);
    const client = await AgentClient.open(
      options,
      connection,
      workspace,
      this.#settings.settings,
    );
    client.setRoots(this.#roots);
    this.#active = clientTools(client, this.#settings.context);
    this.#state = { status: "paired", workspace };
    this.#changed();
  }

  #answer(): ToolResult {
    const state = this.#state;
    switch (state.status) {
      case "waiting": {
        const text = [
          approveHint(state),
          ...(state.approval === "code" ? [`Pairing code: ${state.code}`] : []),
          `Fingerprint: ${state.fingerprint}`,
          `Approve in Issueyard; check that it shows fingerprint ${state.fingerprint}. Issueyard's tools appear here once the pairing is approved.`,
        ].join("\n");
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            status: "waiting",
            approval: state.approval,
            link: state.link,
            code: state.code,
            fingerprint: state.fingerprint,
            expiresAt: state.expiresAt,
          },
        };
      }
      case "choose": {
        const granted = describe(state.workspaces);
        const named = this.#settings.workspace;
        const text = named
          ? `Paired, but Issueyard didn't grant this agent ${named}. It may work in ${granted}. Change --workspace in the issueyard server's configuration to one of them and restart it.`
          : `Paired. Issueyard granted this agent ${granted}. Add --workspace <slug> to the issueyard server's configuration, naming one of them, and restart it.`;
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            status: "paired",
            workspaces: state.workspaces.map(({ slug, name, access }) => ({
              slug,
              name,
              access,
            })),
          },
        };
      }
      case "paired":
        return {
          content: [
            {
              type: "text",
              text: `Paired. Issueyard's tools work in ${describe([state.workspace])} now.`,
            },
          ],
          structuredContent: {
            status: "paired",
            workspaces: [
              {
                slug: state.workspace.slug,
                name: state.workspace.name,
                access: state.workspace.access,
              },
            ],
          },
        };
      case "rejected":
      case "expired":
        // Told once; the next call starts a new pairing.
        this.#state = { status: "idle" };
        return {
          content: [
            {
              type: "text",
              text:
                state.status === "rejected"
                  ? "The member rejected this pairing. Call iy_pair again to start a new one."
                  : "The pairing code expired. Call iy_pair again to start a new one.",
            },
          ],
          structuredContent: { status: state.status },
        };
      default:
        throw new Error(`iy_pair answered in state ${state.status}.`);
    }
  }
}
