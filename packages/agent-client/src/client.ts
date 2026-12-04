/**
 * `@ticket-landia/agent-client` (10 "The bridge"): the agent key, bearer
 * tokens, the two-step signed write, `tools/list` passthrough with its
 * cache, and the attachment path rule. The bridge is a thin stdio shell
 * around it.
 */
import { actionSigningTarget } from "@powerhousedao/shared/document-model";
import {
  RenownCryptoBuilder,
  RenownCryptoSigner,
  type RenownCrypto,
} from "@renown/sdk/node";
import { generateId, type Action } from "document-model";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { apiBase } from "./pairing.js";
import {
  BRIDGE_ONLY,
  isWriteTool,
  listedTools,
  modelTools,
  type ToolSpec,
} from "./schema.js";
import {
  loadKeys,
  loadToolCache,
  saveToolCache,
  type Connection,
  type KeyPair,
  type StoreOptions,
} from "./store.js";

const TOKEN_SECONDS = 60 * 60;
const RENEW_BEFORE_MS = 5 * 60 * 1000;
export const CLIENT_NAME = "ticket-landia-mcp";
export const CLIENT_VERSION = "0.1.0";

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Context the bridge adds to every call (10 "Project context"). */
export type CallContext = { project?: string; label?: string };

class Unreachable extends Error {}

type RpcAnswer = {
  result?: Record<string, unknown>;
  error?: { message: string };
  status: number;
};

export function toolError(
  code: string,
  message: string,
  details: Record<string, unknown> = {},
): ToolResult {
  return {
    content: [{ type: "text", text: `${code}: ${message}` }],
    structuredContent: { code, message, details },
    isError: true,
  };
}

const unavailable = () =>
  toolError(
    "unavailable",
    "The ticket-landia server can't be reached. Start ticket-landia, then call again.",
    { retryAfter: 5 },
  );

/** A JWK pair store in memory, which a new key is generated into. */
class HeldKeys {
  pair: KeyPair | undefined;
  constructor(pair?: KeyPair) {
    this.pair = pair;
  }
  loadKeyPair() {
    return Promise.resolve(this.pair as never);
  }
  saveKeyPair(pair: unknown) {
    this.pair = pair as KeyPair;
    return Promise.resolve();
  }
}

/** A new P-256 `did:key`, or the stored one. */
export async function agentCrypto(
  pair?: KeyPair,
): Promise<{ crypto: RenownCrypto; keys: KeyPair }> {
  const held = new HeldKeys(pair);
  const crypto = await new RenownCryptoBuilder()
    .withKeyPairStorage(held as never)
    .build();
  if (!held.pair) throw new Error("The key pair wasn't generated.");
  return { crypto, keys: held.pair };
}

/** The last 8 characters of the `did:key` (14 §5). */
export const fingerprint = (did: string) => did.slice(-8);

/**
 * 10 "Write tools take attachments": the bridge reads a path only under its
 * working directory or the OS temp directory.
 */
export function attachmentPathError(
  path: string,
  cwd = process.cwd(),
): string | undefined {
  const real = (target: string) => {
    try {
      return realpathSync(target);
    } catch {
      return resolve(target);
    }
  };
  const file = real(resolve(cwd, path));
  for (const root of [real(cwd), real(tmpdir())]) {
    const inside = relative(root, file);
    if (inside && !inside.startsWith("..") && !isAbsolute(inside))
      return undefined;
  }
  return `${path} is outside the working directory and the temp directory. Copy the file into the project or the temp directory first.`;
}

export class AgentClient {
  readonly #connection: Connection;
  readonly #crypto: RenownCrypto;
  readonly #signer: RenownCryptoSigner;
  readonly #options: StoreOptions;
  #token: { value: string; until: number } | undefined;

  private constructor(
    connection: Connection,
    crypto: RenownCrypto,
    options: StoreOptions,
  ) {
    this.#connection = connection;
    this.#crypto = crypto;
    this.#options = options;
    this.#signer = new RenownCryptoSigner(crypto, CLIENT_NAME, {
      address: connection.address,
      networkId: "eip155",
      chainId: 1,
    });
  }

  static async open(
    options: StoreOptions,
    connection: Connection,
  ): Promise<AgentClient> {
    const { crypto } = await agentCrypto(await loadKeys(options, connection));
    return new AgentClient(connection, crypto, options);
  }

  get connection(): Connection {
    return this.#connection;
  }

  get did(): string {
    return this.#crypto.did;
  }

  /** A JWT in Renown's bearer format, valid one hour, renewed before it runs out. */
  async #bearer(): Promise<string> {
    if (this.#token && this.#token.until - Date.now() > RENEW_BEFORE_MS)
      return this.#token.value;
    const value = await this.#crypto.getBearerToken(this.#connection.address, {
      expiresIn: TOKEN_SECONDS,
    });
    this.#token = { value, until: Date.now() + TOKEN_SECONDS * 1000 };
    return value;
  }

  async #rpc(
    method: string,
    params: Record<string, unknown>,
  ): Promise<RpcAnswer> {
    let response: Response;
    try {
      response = await fetch(`${apiBase(this.#connection.serverUrl)}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${await this.#bearer()}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: generateId(),
          method,
          params,
        }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Unreachable();
    }
    const text = await response.text();
    try {
      const body = JSON.parse(text) as {
        result?: Record<string, unknown>;
        error?: { message: string };
      };
      return { ...body, status: response.status };
    } catch {
      if (response.status >= 500) throw new Unreachable();
      return {
        status: response.status,
        error: { message: text || response.statusText },
      };
    }
  }

  /** What the server lists, minus the protocol tools; the cache or `tools.json` when it's unreachable. */
  async listTools(): Promise<ToolSpec[]> {
    const slug = this.#connection.workspace.slug;
    try {
      const answer = await this.#rpc("tools/list", {});
      const tools = answer.result?.tools as ToolSpec[] | undefined;
      if (tools) {
        saveToolCache(this.#options, slug, tools);
        return modelTools(tools);
      }
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
    }
    const cached = loadToolCache(this.#options, slug) as ToolSpec[] | undefined;
    return modelTools(cached ?? listedTools(this.#connection.access));
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    context: CallContext = {},
  ): Promise<ToolResult> {
    if (BRIDGE_ONLY.has(name) || !name.startsWith("tl_"))
      return toolError("invalid_input", `There is no tool ${name}.`, {
        field: "name",
      });
    const attachments = Array.isArray(args.attachments)
      ? (args.attachments as { path?: unknown }[])
      : [];
    for (const [index, attachment] of attachments.entries()) {
      const problem = attachmentPathError(
        typeof attachment.path === "string" ? attachment.path : "",
      );
      if (problem)
        return toolError("invalid_input", problem, {
          field: "attachments",
          index,
        });
    }
    if (attachments.length > 0)
      return toolError(
        "unavailable",
        "This server doesn't take agent uploads yet. Leave the file out and describe it in text.",
        { retryAfter: 3600 },
      );
    try {
      const first = await this.#callOnce(name, args, context);
      // A batch that expired or went stale is prepared again once (10 "Errors").
      if (first.structuredContent?.code === "prepare_expired")
        return await this.#callOnce(name, args, context);
      return first;
    } catch (error) {
      if (error instanceof Unreachable) return unavailable();
      throw error;
    }
  }

  async #callOnce(
    name: string,
    args: Record<string, unknown>,
    context: CallContext,
  ): Promise<ToolResult> {
    const meta: Record<string, unknown> = {
      "ticket-landia/context": {
        ...(context.project ? { project: context.project } : {}),
        ...(context.label ? { label: context.label.slice(0, 80) } : {}),
      },
    };
    if (isWriteTool(name)) meta["ticket-landia/revisionId"] = generateId();
    const answer = await this.#rpc("tools/call", {
      name,
      arguments: args,
      _meta: meta,
    });
    const result = this.#result(answer);
    const sign = (
      answer.result?._meta as Record<string, unknown> | undefined
    )?.["ticket-landia/sign"] as
      | { prepareId: string; items: { documentId: string; action: Action }[] }
      | undefined;
    if (!sign) return result;
    const items = [];
    for (const { documentId, action } of sign.items) {
      const tuple = await this.#signer.signAction(
        action,
        actionSigningTarget(action, documentId, "main"),
      );
      items.push({ id: action.id, signature: JSON.stringify(tuple) });
    }
    return this.#result(
      await this.#rpc("tools/call", {
        name: "tl_commit",
        arguments: { prepareId: sign.prepareId, items },
        _meta: { "ticket-landia/context": meta["ticket-landia/context"] },
      }),
    );
  }

  #result(answer: RpcAnswer): ToolResult {
    if (answer.status === 401)
      return toolError(
        "denied",
        "The server refused this agent's token: its delegation may have expired. Renew the agent in Settings → Agents.",
        { reason: "expired" },
      );
    if (answer.error || !answer.result)
      return toolError(
        answer.status === 403 ? "denied" : "unavailable",
        answer.error?.message ?? "The server gave no answer.",
        answer.status === 403 ? { reason: "revoked" } : { retryAfter: 5 },
      );
    const { content, structuredContent, isError } =
      answer.result as Partial<ToolResult>;
    return {
      content: content ?? [],
      ...(structuredContent ? { structuredContent } : {}),
      ...(isError ? { isError: true } : {}),
    };
  }
}
