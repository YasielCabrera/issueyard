/**
 * `@issueyard/agent-client` (10 "The bridge"): the agent key, bearer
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
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, extname } from "node:path";
import {
  bridgeFiles,
  describeDirs,
  readAttachment,
  type ReadDirs,
} from "./attachment-dirs.js";
import {
  CREATE_MANY,
  MAX_REQUEST_BYTES,
  SERVER_TOO_LARGE_MESSAGE,
  SIGN_MANY,
  TOO_LARGE_MESSAGE,
  manyResult,
  settledOf,
  type ErrorBody,
  type ManyEntry,
  type Settled,
} from "./many.js";
import { apiBase } from "./pairing.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  OUTDATED_CLIENT_MESSAGE,
} from "./version.js";
import {
  BRIDGE_ONLY,
  inputError,
  isWriteTool,
  listedTools,
  modelTools,
  type ToolSpec,
} from "./schema.js";
import {
  loadKeys,
  loadToolCache,
  saveToolCache,
  saveWorkspaces,
  type AgentWorkspace,
  type Connection,
  type KeyPair,
  type StoreOptions,
} from "./store.js";

const TOKEN_SECONDS = 60 * 60;
const RENEW_BEFORE_MS = 5 * 60 * 1000;
export const CLIENT_NAME = "issueyard-mcp";
/** Names the session's workspace on every MCP call (10 "Sessions and access levels"). */
export const WORKSPACE_HEADER = "X-Issueyard-Workspace";

export type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Where the agent runs, as the bridge sees it (10 "Agent sessions"). */
export type CallOrigin = {
  /** The MCP client's name from `initialize`, such as "claude-code". */
  client?: string;
  /** The computer's name, as `os.hostname()` reports it. */
  host?: string;
  /** The client's first `file://` root, else the bridge's own folder. */
  cwd?: string;
};

/** Context the bridge adds to every call (10 "Project context", "Agent sessions"). */
export type CallContext = {
  project?: string;
  label?: string;
  origin?: CallOrigin;
  /** The bridge's own `iy_issue_set_agent` that keeps a working session live. */
  keepalive?: boolean;
};

/** How the bridge repeats a commit (10 "A commit with no answer"). */
export type CommitTiming = {
  /** The wait before each repeat of a commit whose outcome is unknown. */
  retryDelaysMs: readonly number[];
  /** How long a commit may take in all, from its first send. */
  deadlineMs: number;
  /** The first send's timeout. */
  firstTimeoutMs: number;
  /** A repeat's timeout: the server answers it from the stored batch. */
  repeatTimeoutMs: number;
  /** The wait while the first commit still runs; the server's `retryAfter` when unset. */
  pollMs?: number;
  /** The shortest wait while the first commit still runs. */
  minPollMs: number;
};

export const COMMIT_TIMING: CommitTiming = {
  retryDelaysMs: [250, 1000, 2000],
  deadlineMs: 45_000,
  firstTimeoutMs: 30_000,
  repeatTimeoutMs: 10_000,
  minPollMs: 250,
};

class Unreachable extends Error {}

/** A request the bridge won't send: the route reads no more than 1 MiB. */
class TooLarge extends Error {}

/**
 * What an `iy_commit` answer says of the commit: its outcome, unknown (no
 * answer, a 5xx without a tool result, or the route's `server_error`), or
 * still running elsewhere.
 */
function commitState(
  answer: RpcAnswer | undefined,
):
  | { kind: "outcome" }
  | { kind: "unknown" }
  | { kind: "running"; retryAfter: number } {
  if (!answer || (answer.status >= 500 && !answer.result))
    return { kind: "unknown" };
  const error = answer.result?.structuredContent as
    | { code?: string; details?: { reason?: string; retryAfter?: number } }
    | undefined;
  if (error?.code !== "unavailable") return { kind: "outcome" };
  if (error.details?.reason === "server_error") return { kind: "unknown" };
  if (error.details?.reason === "commit_running")
    return { kind: "running", retryAfter: error.details.retryAfter ?? 1 };
  return { kind: "outcome" };
}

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
  const structuredContent = { code, message, details };
  return {
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    structuredContent,
    isError: true,
  };
}

const unavailable = () =>
  toolError(
    "unavailable",
    "The issueyard server can't be reached. Start issueyard, then call again.",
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

/** Media types by extension; anything else uploads as `application/octet-stream`. */
const MEDIA_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".htm": "text/html",
  ".log": "text/plain",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

export const mediaTypeOf = (path: string) =>
  MEDIA_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";

type Uploaded = {
  attachmentRef: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
};

/** Asks the server which workspaces the connection's key works in now, and stores the answer. */
export async function refreshWorkspaces(
  options: StoreOptions,
  connection: Connection,
): Promise<Connection> {
  const { crypto } = await agentCrypto(await loadKeys(options, connection));
  const token = await crypto.getBearerToken(connection.address, {
    expiresIn: 300,
  });
  const response = await fetch(
    `${apiBase(connection.serverUrl)}/agents/workspaces`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) return connection;
  const body = (await response.json()) as { workspaces?: AgentWorkspace[] };
  return body.workspaces
    ? saveWorkspaces(connection, body.workspaces)
    : connection;
}

/** How `serve` runs a client. */
export type ClientSettings = {
  commit?: Partial<CommitTiming>;
  /** `--lock-workspace`: no per-call `workspace` argument. */
  lockWorkspace?: boolean;
  /** `--attachment-dir`: more directories the bridge reads attachments from. */
  attachmentDirs?: readonly string[];
};

/** The `not_found` kinds whose ref starts with a project key. */
const KEYED_KINDS = new Set(["issue", "plan", "project"]);

/** A local file a call attaches, read once its path was checked. */
type Attachment = { path: string; bytes: Buffer; alias?: string };

const KEY_PREFIX =
  /^([A-Za-z][A-Za-z0-9]{0,9})(?:-(?:\d+|·[0-9A-Za-z_-]+)(?:\/P(?:\d+|·[0-9A-Za-z_-]+))?)?$/;

/** The tool with the `path` of each attachment form described by `help`. */
function withPathHelp(tool: ToolSpec, help: string): ToolSpec {
  type Schema = {
    properties?: Partial<Record<string, Schema>>;
    items?: Schema;
    anyOf?: Schema[];
    description?: string;
  };
  const copy = structuredClone(tool);
  const input = copy.inputSchema as Schema;
  // An items tool's items each take another tool's input, attachments included.
  for (const schema of [input, input.properties?.items?.items])
    for (const form of schema?.properties?.attachments?.items?.anyOf ?? []) {
      const path = form.properties?.path;
      if (path) path.description = help;
    }
  return copy;
}

export class AgentClient {
  #connection: Connection;
  /** The session's workspace: `--workspace`, used when a call names none. */
  readonly #workspace: AgentWorkspace;
  readonly #crypto: RenownCrypto;
  readonly #signer: RenownCryptoSigner;
  readonly #options: StoreOptions;
  readonly #commitTiming: CommitTiming;
  readonly #locked: boolean;
  readonly #attachmentDirs: readonly string[];
  #roots: readonly string[] = [];
  #token: { value: string; until: number } | undefined;
  #refreshing: Promise<void> | undefined;

  private constructor(
    connection: Connection,
    workspace: AgentWorkspace,
    crypto: RenownCrypto,
    options: StoreOptions,
    settings: ClientSettings,
  ) {
    this.#connection = connection;
    this.#workspace = workspace;
    this.#crypto = crypto;
    this.#options = options;
    this.#commitTiming = { ...COMMIT_TIMING, ...settings.commit };
    this.#locked = settings.lockWorkspace === true;
    this.#attachmentDirs = settings.attachmentDirs ?? [];
    this.#signer = new RenownCryptoSigner(crypto, CLIENT_NAME, {
      address: connection.address,
      networkId: "eip155",
      chainId: 1,
    });
  }

  static async open(
    options: StoreOptions,
    connection: Connection,
    workspace: AgentWorkspace,
    settings: ClientSettings = {},
  ): Promise<AgentClient> {
    const { crypto } = await agentCrypto(await loadKeys(options, connection));
    return new AgentClient(connection, workspace, crypto, options, settings);
  }

  /** The client's `file://` roots, as paths: the bridge reads attachments under them too. */
  setRoots(roots: readonly string[]): void {
    this.#roots = roots;
  }

  /** Where an attachment `path` may be, as of now. */
  get readDirs(): ReadDirs {
    return {
      cwd: process.cwd(),
      temp: tmpdir(),
      attachmentDirs: this.#attachmentDirs,
      roots: this.#roots,
      refused: bridgeFiles(this.#options),
    };
  }

  get connection(): Connection {
    return this.#connection;
  }

  get workspace(): AgentWorkspace {
    return this.#workspace;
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

  /** The granted workspace `slug` names, asking the server again once when the stored list lacks it. */
  async #granted(slug: string): Promise<AgentWorkspace | undefined> {
    const find = () =>
      this.#connection.workspaces.find((entry) => entry.slug === slug);
    if (find()) return find();
    await this.#refresh();
    return find();
  }

  /** Asks the server again which workspaces the key works in, once for concurrent callers. */
  async #refresh(): Promise<void> {
    this.#refreshing ??= refreshWorkspaces(this.#options, this.#connection)
      .then((fresh) => {
        this.#connection = fresh;
      })
      .finally(() => {
        this.#refreshing = undefined;
      });
    await this.#refreshing;
  }

  /**
   * `PF is a project in powerhouse. If the user means that workspace, pass
   * workspace: "powerhouse".` for a `not_found` issue, plan or project whose
   * key belongs to another granted workspace; for `denied: access_level`,
   * the granted workspaces where the agent may write.
   */
  #hinted(failure: ErrorBody, target: AgentWorkspace): ErrorBody {
    const details = failure.details as {
      kind?: unknown;
      ref?: unknown;
      reason?: unknown;
    };
    if (this.#locked) return failure;
    if (failure.code === "denied" && details.reason === "access_level") {
      const writers = this.#connection.workspaces.filter(
        (workspace) =>
          workspace.id !== target.id && workspace.access === "issues",
      );
      if (writers.length === 0) return failure;
      const hint = `This agent may write in ${writers.map((entry) => entry.slug).join(" and ")}. If the user means ${writers.length === 1 ? "that workspace" : "one of them"}, pass ${writers.map((entry) => `workspace: "${entry.slug}"`).join(" or ")}.`;
      return { ...failure, message: `${failure.message} ${hint}` };
    }
    if (failure.code !== "not_found" || !KEYED_KINDS.has(String(details.kind)))
      return failure;
    const key =
      typeof details.ref === "string"
        ? KEY_PREFIX.exec(details.ref.trim())?.[1]
        : undefined;
    if (!key) return failure;
    const holders = this.#connection.workspaces.filter(
      (workspace) =>
        workspace.id !== target.id &&
        workspace.projects.some(
          (project) => project.key.toUpperCase() === key.toUpperCase(),
        ),
    );
    if (holders.length === 0) return failure;
    const upper = key.toUpperCase();
    const hint = `${upper} is a project in ${holders.map((entry) => entry.slug).join(" and ")}. If the user means ${holders.length === 1 ? "that workspace" : "one of them"}, pass ${holders.map((entry) => `workspace: "${entry.slug}"`).join(" or ")}.`;
    return { ...failure, message: `${failure.message} ${hint}`.trim() };
  }

  async #elsewhere(
    result: ToolResult,
    target: AgentWorkspace,
  ): Promise<ToolResult> {
    if (!result.isError || !result.structuredContent) return result;
    const failure = result.structuredContent as ErrorBody;
    // The stored access levels may be stale: a hint must not send the call to a read-only workspace.
    if (
      !this.#locked &&
      (failure.details as { reason?: unknown } | undefined)?.reason ===
        "access_level"
    )
      await this.#refresh().catch(() => undefined);
    const hinted = this.#hinted(failure, target);
    if (hinted === failure) return result;
    return toolError(hinted.code, hinted.message, hinted.details);
  }

  async #rpc(
    method: string,
    params: Record<string, unknown>,
    workspace: AgentWorkspace,
    timeoutMs = 30_000,
  ): Promise<RpcAnswer> {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: generateId(),
      method,
      params,
    });
    if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) throw new TooLarge();
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${apiBase(this.#connection.serverUrl)}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${await this.#bearer()}`,
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
          [WORKSPACE_HEADER]: workspace.id,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      // The abort or a reset can still end the answer mid-body.
      text = await response.text();
    } catch {
      throw new Unreachable();
    }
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

  /**
   * What the server lists, minus the protocol tools, with the directories an
   * attachment `path` may be under. Each tool takes `workspace` unless the
   * bridge is locked.
   */
  async listTools(): Promise<ToolSpec[]> {
    const dirs = this.readDirs;
    const help = `A file under ${describeDirs(dirs)}. The bridge's own files in ${dirs.refused.join(", ")} are refused.`;
    return (await this.#listed()).map((tool) => withPathHelp(tool, help));
  }

  /**
   * The session workspace's tools; unlocked, joined by those of a granted
   * workspace with `issues` access, since a call may name it (10 "One
   * bridge, several workspaces"). The server still refuses a write in a
   * read-only workspace.
   */
  async #listed(): Promise<ToolSpec[]> {
    const session = this.#workspace;
    if (this.#locked) return modelTools(await this.#serverTools(session));
    const writer =
      session.access === "issues"
        ? undefined
        : this.#connection.workspaces.find(
            (entry) => entry.id !== session.id && entry.access === "issues",
          );
    const lists = await Promise.all(
      [writer, session]
        .filter((entry) => entry !== undefined)
        .map((entry) => this.#serverTools(entry)),
    );
    const byName = new Map<string, ToolSpec>();
    for (const tool of lists.flat())
      if (!byName.has(tool.name)) byName.set(tool.name, tool);
    return modelTools([...byName.values()], {
      session: session.slug,
      others: this.#connection.workspaces
        .map((entry) => entry.slug)
        .filter((entry) => entry !== session.slug),
    });
  }

  /** What the server lists for `workspace`; the cache or `tools.json` when it's unreachable. */
  async #serverTools(workspace: AgentWorkspace): Promise<ToolSpec[]> {
    try {
      const answer = await this.#rpc("tools/list", {}, workspace);
      const tools = answer.result?.tools as ToolSpec[] | undefined;
      if (tools) {
        saveToolCache(this.#options, workspace.slug, tools);
        return tools;
      }
    } catch (error) {
      if (!(error instanceof Unreachable)) throw error;
    }
    const cached = loadToolCache(this.#options, workspace.slug) as
      | ToolSpec[]
      | undefined;
    return cached ?? listedTools(workspace.access);
  }

  /**
   * The attachments of a call's arguments, each read before any await from
   * the descriptor its checks ran on, or the `invalid_input` that refuses one.
   */
  #readFiles(args: Record<string, unknown>): Attachment[] | ToolResult {
    const attachments: Attachment[] = [];
    const given = Array.isArray(args.attachments)
      ? (args.attachments as { path?: unknown; alias?: string }[])
      : [];
    const dirs = this.readDirs;
    for (const [index, attachment] of given.entries()) {
      const path = typeof attachment.path === "string" ? attachment.path : "";
      const read = readAttachment(path, dirs);
      if ("error" in read)
        return toolError("invalid_input", read.error, {
          field: "attachments",
          index,
        });
      attachments.push({ path, bytes: read.bytes, alias: attachment.alias });
    }
    return attachments;
  }

  /** The workspace a call's `workspace` argument names, the session's without one. */
  async #target(named: unknown): Promise<AgentWorkspace | ToolResult> {
    if (named === undefined) return this.#workspace;
    if (this.#locked)
      return toolError(
        "invalid_input",
        `This bridge works only in ${this.#workspace.slug}: it was started with --lock-workspace. Leave out workspace.`,
        { field: "workspace" },
      );
    let found: AgentWorkspace | undefined;
    try {
      found =
        typeof named === "string" ? await this.#granted(named) : undefined;
    } catch {
      return unavailable();
    }
    if (found) return found;
    const slugs = this.#connection.workspaces.map((entry) => entry.slug);
    return toolError(
      "invalid_input",
      `This agent may not work in ${JSON.stringify(named)}. It may work in ${slugs.join(", ")}.`,
      { field: "workspace", workspaces: slugs },
    );
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    context: CallContext = {},
  ): Promise<ToolResult> {
    if (BRIDGE_ONLY.has(name) || !name.startsWith("iy_"))
      return toolError("invalid_input", `There is no tool ${name}.`, {
        field: "name",
      });
    const { workspace: named, ...forwarded } = args;
    args = forwarded;
    if (name === CREATE_MANY) return this.#createMany(args, named, context);
    const attachments = this.#readFiles(args);
    if (!Array.isArray(attachments)) return attachments;
    const target = await this.#target(named);
    if ("content" in target) return target;
    try {
      if (attachments.length > 0) {
        const uploaded = await this.#upload(attachments, context, target);
        if ("content" in uploaded)
          return await this.#elsewhere(uploaded, target);
        args = uploaded.args(args);
      }
      const first = await this.#callOnce(name, args, context, target);
      // A batch that expired or went stale is prepared again once (10 "Errors").
      if (first.structuredContent?.code === "prepare_expired")
        return await this.#elsewhere(
          await this.#callOnce(name, args, context, target),
          target,
        );
      return await this.#elsewhere(first, target);
    } catch (error) {
      if (error instanceof Unreachable) return unavailable();
      if (error instanceof TooLarge)
        return toolError("invalid_input", TOO_LARGE_MESSAGE, {
          field: "arguments",
        });
      throw error;
    }
  }

  /**
   * 10 "Attachments": for each file read, reserves its upload with
   * `iy_attachment_upload`, sends the bytes, and returns how to rewrite the
   * call: the uploaded form in place of each path, and every
   * `attachment-alias://<alias>` in the text replaced by the file's ref.
   */
  async #upload(
    attachments: Attachment[],
    context: CallContext,
    workspace: AgentWorkspace,
  ): Promise<
    | ToolResult
    | { args: (args: Record<string, unknown>) => Record<string, unknown> }
  > {
    const files: Uploaded[] = [];
    const aliases = new Map<string, string>();
    for (const [index, attachment] of attachments.entries()) {
      const { bytes } = attachment;
      const file = {
        name: basename(attachment.path),
        mimeType: mediaTypeOf(attachment.path),
        sizeBytes: bytes.length,
      };
      const reserved = await this.#callOnce(
        "iy_attachment_upload",
        { ...file, sha256: createHash("sha256").update(bytes).digest("hex") },
        context,
        workspace,
      );
      if (reserved.isError) return reserved;
      const target = reserved.structuredContent as {
        ref: string;
        uploadUrl?: string;
        uploadHeaders?: Record<string, string>;
        stored?: boolean;
      };
      if (!target.stored && target.uploadUrl) {
        const own =
          new URL(target.uploadUrl).origin ===
          new URL(this.#connection.serverUrl).origin;
        let response: Response;
        try {
          response = await fetch(target.uploadUrl, {
            method: "PUT",
            headers: {
              "content-type": "application/octet-stream",
              [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
              ...target.uploadHeaders,
              ...(own
                ? { authorization: `Bearer ${await this.#bearer()}` }
                : {}),
            },
            body: new Uint8Array(bytes),
            signal: AbortSignal.timeout(120_000),
          });
        } catch {
          throw new Unreachable();
        }
        if (response.status === 426)
          return toolError("denied", OUTDATED_CLIENT_MESSAGE, {
            reason: "outdated_client",
          });
        if (!response.ok)
          return toolError(
            response.status === 413 || response.status === 422
              ? "invalid_input"
              : "unavailable",
            `The upload of ${file.name} failed (${response.status}). Leave the file out or call again.`,
            response.status === 413 || response.status === 422
              ? { field: "attachments", index }
              : { retryAfter: 5 },
          );
      }
      files.push({ attachmentRef: target.ref, ...file });
      if (attachment.alias) aliases.set(attachment.alias, target.ref);
    }
    return {
      args: (args) => {
        const text = JSON.stringify({ ...args, attachments: files }).replace(
          /attachment-alias:\/\/([^\s)"\\]+)/g,
          (whole, alias: string) => aliases.get(alias) ?? whole,
        );
        return JSON.parse(text) as Record<string, unknown>;
      },
    };
  }

  /**
   * 10 "Many issues in one call": uploads each item's files and rewrites
   * its aliases, sends the items that are ready, then signs and commits the
   * route's batches one at a time, in item order. An item that fails here
   * fails alone. A call of the wrong shape fails before anything is uploaded.
   */
  async #createMany(
    args: Record<string, unknown>,
    named: unknown,
    context: CallContext,
  ): Promise<ToolResult> {
    const shape = inputError(CREATE_MANY, args);
    if (shape)
      return toolError("invalid_input", shape.message, {
        field: shape.field,
        ...(shape.index === undefined ? {} : { index: shape.index }),
        ...(shape.allowed ? { allowed: shape.allowed } : {}),
      });
    const items = args.items as Record<string, unknown>[];
    if (Buffer.byteLength(JSON.stringify({ items })) > MAX_REQUEST_BYTES)
      return toolError("invalid_input", TOO_LARGE_MESSAGE, { field: "items" });
    // Every item's files are read before the first await, as callTool reads a call's.
    const files = items.map((item) => this.#readFiles(item));
    const target = await this.#target(named);
    if ("content" in target) return target;
    const settled: Settled[] = [];
    /** The call's index of each item sent, by its place in the request. */
    const sent: { index: number; args: Record<string, unknown> }[] = [];
    const finish = (entries: Settled[]) =>
      manyToolResult(
        entries.map((entry) =>
          "error" in entry
            ? { ...entry, error: this.#hinted(entry.error, target) }
            : entry,
        ),
      );
    try {
      for (const [index, item] of items.entries()) {
        const read = files[index];
        if (!Array.isArray(read)) {
          settled.push({ index, error: read.structuredContent as ErrorBody });
          continue;
        }
        if (read.length === 0) {
          sent.push({ index, args: item });
          continue;
        }
        const uploaded = await this.#upload(read, context, target);
        if ("content" in uploaded)
          settled.push({
            index,
            error: uploaded.structuredContent as ErrorBody,
          });
        else sent.push({ index, args: uploaded.args(item) });
      }
      if (sent.length === 0) return finish(settled);
      const answer = await this.#rpc(
        "tools/call",
        {
          name: CREATE_MANY,
          arguments: { items: sent.map((item) => item.args) },
          _meta: { ...this.#meta(CREATE_MANY, context), [SIGN_MANY]: true },
        },
        target,
      );
      if (answer.status === 413)
        return toolError("invalid_input", SERVER_TOO_LARGE_MESSAGE, {
          field: "items",
        });
      const many = (
        answer.result?._meta as Record<string, unknown> | undefined
      )?.[SIGN_MANY] as
        | { results: ManyEntry<{ documentId: string; action: Action }>[] }
        | undefined;
      if (!many) {
        const result = this.#result(answer);
        // A call-wide error, such as rate_limited, or the result itself.
        if (!isMany(result)) return await this.#elsewhere(result, target);
        return finish([
          ...settled,
          ...settledOf(result.structuredContent!).map((entry) => ({
            ...entry,
            index: sent[entry.index].index,
          })),
        ]);
      }
      for (const entry of many.results) {
        const { index, args } = sent[entry.index];
        if (!("prepare" in entry)) {
          settled.push({ ...entry, index });
          continue;
        }
        let done = await this.#signAndCommit(entry.prepare, context, target);
        // A batch that expired or went stale is prepared again once (10 "Errors").
        if (done.structuredContent?.code === "prepare_expired")
          done = await this.#callOnce(
            "iy_issue_create",
            args,
            context,
            target,
          ).catch((error: unknown) => {
            if (error instanceof Unreachable) return unavailable();
            throw error;
          });
        settled.push(
          done.isError
            ? { index, error: done.structuredContent as ErrorBody }
            : { index, result: done.structuredContent ?? {} },
        );
      }
      return finish(settled);
    } catch (error) {
      if (error instanceof Unreachable) return unavailable();
      if (error instanceof TooLarge)
        return toolError("invalid_input", TOO_LARGE_MESSAGE, {
          field: "items",
        });
      throw error;
    }
  }

  #meta(name: string, context: CallContext): Record<string, unknown> {
    return {
      "issueyard/context": contextMeta(context),
      ...(context.origin ? { "issueyard/origin": context.origin } : {}),
      ...(context.keepalive ? { "issueyard/keepalive": true } : {}),
      ...(isWriteTool(name) ? { "issueyard/revisionId": generateId() } : {}),
    };
  }

  async #callOnce(
    name: string,
    args: Record<string, unknown>,
    context: CallContext,
    target: AgentWorkspace,
  ): Promise<ToolResult> {
    const answer = await this.#rpc(
      "tools/call",
      { name, arguments: args, _meta: this.#meta(name, context) },
      target,
    );
    const sign = (
      answer.result?._meta as Record<string, unknown> | undefined
    )?.["issueyard/sign"] as
      | { prepareId: string; items: { documentId: string; action: Action }[] }
      | undefined;
    if (!sign) return this.#result(answer);
    return this.#signAndCommit(sign, context, target);
  }

  /** Steps 2 and 3 of 10 "Signing writes": signs each item and commits the batch. */
  async #signAndCommit(
    sign: {
      prepareId: string;
      items: { documentId: string; action: Action }[];
    },
    context: CallContext,
    target: AgentWorkspace,
  ): Promise<ToolResult> {
    const items = [];
    for (const { documentId, action } of sign.items) {
      const tuple = await this.#signer.signAction(
        action,
        actionSigningTarget(action, documentId, "main"),
      );
      items.push({ id: action.id, signature: JSON.stringify(tuple) });
    }
    return this.#commit(
      {
        name: "iy_commit",
        arguments: { prepareId: sign.prepareId, items },
        _meta: { "issueyard/context": contextMeta(context) },
      },
      target,
    );
  }

  /**
   * 10 "A commit with no answer": a commit whose outcome is unknown is sent
   * again with the same `prepareId`, up to the retries; one the server says
   * still runs is polled until the deadline. Every other answer is the outcome.
   */
  async #commit(
    params: {
      name: "iy_commit";
      arguments: { prepareId: string; items: unknown[] };
      _meta: Record<string, unknown>;
    },
    target: AgentWorkspace,
  ): Promise<ToolResult> {
    const timing = this.#commitTiming;
    const deadline = Date.now() + timing.deadlineMs;
    const mayHaveApplied = () =>
      toolError(
        "unavailable",
        "The write may have applied. Look before calling again.",
        { prepareId: params.arguments.prepareId },
      );
    let unknown = 0;
    for (let attempt = 0; ; attempt++) {
      const left = deadline - Date.now();
      const timeout =
        attempt === 0 ? timing.firstTimeoutMs : timing.repeatTimeoutMs;
      let answer: RpcAnswer | undefined;
      try {
        answer = await this.#rpc(
          "tools/call",
          params,
          target,
          Math.max(0, Math.min(timeout, left)),
        );
      } catch (error) {
        if (!(error instanceof Unreachable)) throw error;
      }
      const state = commitState(answer);
      if (answer && state.kind === "outcome")
        // After an unknown attempt, an answer that isn't the tool's, such as
        // a proxy's 408, says nothing of whether that attempt applied.
        return attempt > 0 && !answer.result
          ? mayHaveApplied()
          : this.#result(answer);
      const retriesLeft =
        state.kind === "running" || unknown < timing.retryDelaysMs.length;
      const wait =
        state.kind === "running"
          ? Math.max(timing.minPollMs, timing.pollMs ?? state.retryAfter * 1000)
          : timing.retryDelaysMs[unknown++];
      if (!retriesLeft || Date.now() + wait >= deadline)
        return mayHaveApplied();
      await new Promise((done) => setTimeout(done, wait));
    }
  }

  #result(answer: RpcAnswer): ToolResult {
    if (answer.status === 401)
      return toolError(
        "denied",
        "The server refused this agent's token: its delegation may have expired. Renew the agent in Settings → Your agents.",
        { reason: "expired" },
      );
    if (answer.status === 413)
      return toolError("invalid_input", SERVER_TOO_LARGE_MESSAGE, {
        field: "arguments",
      });
    // CLIENT_TOO_OLD: retrying can't help, a newer bridge can.
    if (answer.status === 426)
      return toolError("denied", OUTDATED_CLIENT_MESSAGE, {
        reason: "outdated_client",
      });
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

/** The per-call context of 10 "Project context". */
function contextMeta(context: CallContext): Record<string, unknown> {
  return {
    ...(context.project ? { project: context.project } : {}),
    ...(context.label ? { label: context.label.slice(0, 80) } : {}),
  };
}

/** Whether a result is `iy_issue_create_many`'s, or its every-item-failed error. */
function isMany(result: ToolResult): boolean {
  const value = result.structuredContent;
  return (
    Array.isArray(value?.results) ||
    Array.isArray(
      (value?.details as Record<string, unknown> | undefined)?.results,
    )
  );
}

function manyToolResult(settled: Settled[]): ToolResult {
  const built = manyResult(settled);
  if ("error" in built)
    return toolError(
      built.error.code,
      built.error.message,
      built.error.details,
    );
  return {
    content: [{ type: "text", text: JSON.stringify(built.value) }],
    structuredContent: built.value,
  };
}
