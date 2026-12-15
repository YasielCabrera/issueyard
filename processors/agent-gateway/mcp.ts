/**
 * The MCP route (10 "MCP server"): Streamable HTTP at
 * `/api/issueyard/mcp`, answering each JSON-RPC request with one JSON
 * response. One session serves one workspace for one agent key; a key may
 * work in several workspaces, and the bridge names one in
 * `X-Issueyard-Workspace`.
 */
import type { RouteUser } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  inputError,
  isWriteTool,
  listedTools,
  outputErrors,
} from "../../packages/agent-client/src/schema.js";
import {
  CREATE_MANY,
  SIGN_MANY,
  MAX_REQUEST_BYTES,
  manyResult,
  type ManyEntry,
  type Settled,
} from "../../packages/agent-client/src/many.js";
import {
  CLIENT_TOO_OLD_MESSAGE,
  clientTooOld,
  workspaceMoving,
} from "../shared/index.js";
import { CLIENT_VERSION } from "../../packages/agent-client/src/version.js";
import { denied, invalid, sentence, type ToolError } from "./errors.js";
import { consumeSearch, consumeWrite, searchCost } from "./rate.js";
import { accessName, grantDenial } from "./grants.js";
import { KEEPALIVE_META, ORIGIN_META, originOf } from "./origin.js";
import { finish, perform, type GatewayDeps, type Session } from "./tools.js";
import { commitBatch } from "./writes.js";
import { loadWorkspace, type WorkspaceRecord } from "./world.js";

const WORKSPACE_HEADER = "x-issueyard-workspace";
const PROTOCOL = "2025-06-18";

type Rpc = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: {
    name?: string;
    arguments?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
    protocolVersion?: string;
  };
};

type Reply = { status: number; body?: unknown };

function send(res: ServerResponse, reply: Reply) {
  if (reply.body === undefined) {
    res.writeHead(reply.status).end();
    return;
  }
  const payload = JSON.stringify(reply.body);
  res.writeHead(reply.status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

const rpcResult = (id: Rpc["id"], result: unknown): Reply => ({
  status: 200,
  body: { jsonrpc: "2.0", id: id ?? null, result },
});

const rpcError = (
  id: Rpc["id"],
  code: number,
  message: string,
  status = 200,
): Reply => ({
  status,
  body: { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
});

/** A result with `structuredContent` and its JSON as the text (10 "Results"). */
export function toolResult(value: Record<string, unknown>, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
    isError,
  };
}

export function toolFailure(error: ToolError) {
  return toolResult(
    {
      code: error.code,
      message: error.message,
      details: error.details,
    },
    true,
  );
}

/** `invalid_input` for arguments that don't fit `tools.json`; an enum miss lists the allowed values. */
function schemaError(
  shape: NonNullable<ReturnType<typeof inputError>>,
): ToolError {
  return invalid(shape.field, shape.message, {
    ...(shape.index === undefined ? {} : { index: shape.index }),
    ...(shape.allowed ? { allowed: shape.allowed } : {}),
  });
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_REQUEST_BYTES) return undefined;
    chunks.push(Buffer.from(chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The per-call context the bridge sends (10 "Project context"): defaults and labels, never permissions. */
function contextOf(meta: Record<string, unknown> | undefined) {
  const context = meta?.["issueyard/context"] as
    | { project?: unknown; label?: unknown }
    | undefined;
  const project =
    typeof context?.project === "string" && context.project.trim()
      ? context.project.trim()
      : undefined;
  const label =
    typeof context?.label === "string" && context.label.trim()
      ? context.label.trim().slice(0, 80)
      : undefined;
  const revisionId = meta?.["issueyard/revisionId"];
  return {
    projectHint: project,
    label,
    origin: originOf(meta?.[ORIGIN_META]),
    keepalive: meta?.[KEEPALIVE_META] === true,
    revisionId:
      typeof revisionId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(revisionId)
        ? revisionId
        : undefined,
  };
}

/**
 * The workspace a key works in: the one the bridge named, else the only
 * one. From the index's `agents` rows, or, in the moment before the index
 * has an agent approveAgent or grantAgent just registered, from the
 * documents of the workspaces this Switchboard owns.
 */
async function workspaceOfKey(
  deps: GatewayDeps,
  appKey: string,
  hostKey: string | undefined,
  wanted: string | undefined,
): Promise<WorkspaceRecord | "ambiguous" | undefined> {
  let query = deps.index
    .selectFrom("agents")
    .select(["workspace_id"])
    .where("app_key", "=", appKey);
  if (wanted) query = query.where("workspace_id", "=", wanted);
  const rows = await query.execute();
  if (rows.length > 1) {
    const unrevoked = await deps.index
      .selectFrom("agents")
      .select(["workspace_id"])
      .where("app_key", "=", appKey)
      .where("revoked_at", "is", null)
      .execute();
    if (unrevoked.length > 1) return "ambiguous";
    return loadWorkspace(
      deps.read,
      deps.index,
      (unrevoked[0] ?? rows[0]).workspace_id,
    );
  }
  if (rows.length === 1)
    return loadWorkspace(deps.read, deps.index, rows[0].workspace_id);
  if (!hostKey) return undefined;
  const owned = await deps.index
    .selectFrom("workspaces")
    .select("id")
    .where("bot_app_key", "=", hostKey)
    .execute();
  for (const { id } of owned) {
    if (wanted && id !== wanted) continue;
    const workspace = await loadWorkspace(deps.read, deps.index, id);
    if (workspace?.agents.some((entry) => entry.appKey === appKey))
      return workspace;
  }
  return undefined;
}

type Resolved =
  | { session: Omit<Session, "projectHint" | "label" | "revisionId"> }
  | { error: ToolError }
  | { reply: Reply };

/**
 * The agent behind a verified token. The Switchboard checked the token
 * and that Renown binds its key to `user.address`; this checks the key is
 * a registered, unrevoked, unexpired agent of a member, here on its owner.
 */
async function resolveSession(
  deps: GatewayDeps,
  user: RouteUser,
  hostKey: string | undefined,
  wanted: string | undefined,
  now: Date,
): Promise<Resolved> {
  const address = user.address.toLowerCase();
  const found = await workspaceOfKey(deps, user.appKey, hostKey, wanted);
  if (found === "ambiguous")
    return {
      reply: rpcError(
        null,
        -32001,
        "This agent works in several workspaces. Start issueyard-mcp serve with --workspace.",
        400,
      ),
    };
  const workspace = found;
  const agent = workspace?.agents.find((entry) => entry.appKey === user.appKey);
  if (!workspace || !agent || agent.onBehalfOf !== address)
    return {
      reply: rpcError(
        null,
        -32001,
        wanted
          ? "This agent may not work in that workspace. Add it in Settings → Your agents."
          : "This key isn't paired with a workspace on this server. Run issueyard-mcp pair.",
        403,
      ),
    };
  if (workspace.switchboard.appKey !== hostKey || workspaceMoving(workspace.id))
    return {
      error: {
        code: "unavailable",
        message: sentence("NOT_OWNER"),
        details: { retryAfter: 60 },
      },
    };
  const refusal = await grantDenial(deps, workspace, agent, now);
  if (refusal) return { error: refusal };
  return {
    session: { agent, workspace, access: accessName(agent.access) },
  };
}

export async function handleMcp(
  req: IncomingMessage,
  res: ServerResponse,
  input: {
    deps: GatewayDeps;
    user: RouteUser | undefined;
    hostKey: string | undefined;
  },
): Promise<void> {
  if (!input.user) {
    send(res, rpcError(null, -32001, "Sign in to continue.", 401));
    return;
  }
  // Our clients label themselves; a third-party MCP client has no version to fall behind.
  if (clientTooOld(req.headers, false)) {
    send(res, rpcError(null, -32000, CLIENT_TOO_OLD_MESSAGE, 426));
    return;
  }
  if (req.method !== "POST") {
    // No server-initiated stream: every answer is the POST's own response.
    res.setHeader("allow", "POST");
    send(res, rpcError(null, -32000, "This server answers POST only.", 405));
    return;
  }
  const text = await readBody(req);
  if (text === undefined) {
    send(res, rpcError(null, -32600, "The request is larger than 1 MiB.", 413));
    return;
  }
  let message: Rpc;
  try {
    message = JSON.parse(text) as Rpc;
  } catch {
    send(res, rpcError(null, -32700, "The request isn't JSON.", 400));
    return;
  }
  const authorization = req.headers.authorization;
  const named = req.headers[WORKSPACE_HEADER];
  const wanted =
    typeof named === "string" && named.trim() ? named.trim() : undefined;
  send(res, await answer(message, { ...input, authorization, wanted }));
}

async function answer(
  message: Rpc,
  input: {
    deps: GatewayDeps;
    user: RouteUser | undefined;
    hostKey: string | undefined;
    authorization?: string;
    wanted?: string;
  },
): Promise<Reply> {
  const { deps } = input;
  if (message.id === undefined || message.id === null) return { status: 202 };
  if (message.method === "ping") return rpcResult(message.id, {});
  if (message.method === "initialize")
    return rpcResult(message.id, {
      protocolVersion: message.params?.protocolVersion ?? PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "issueyard", version: CLIENT_VERSION },
    });
  if (message.method !== "tools/list" && message.method !== "tools/call")
    return rpcError(message.id, -32601, `Unknown method ${message.method}.`);

  const now = new Date();
  const resolved = await resolveSession(
    deps,
    input.user as RouteUser,
    input.hostKey,
    input.wanted,
    now,
  );
  if ("reply" in resolved)
    return {
      ...resolved.reply,
      body: { ...(resolved.reply.body as object), id: message.id },
    };
  if (message.method === "tools/list") {
    if ("error" in resolved)
      return rpcError(message.id, -32002, resolved.error.message);
    return rpcResult(message.id, {
      tools: listedTools(resolved.session.access),
    });
  }
  type Called =
    | { kind: "ok"; tool: string; value: Record<string, unknown> }
    | { kind: "error"; error: ToolError }
    | {
        kind: "sign";
        sign: { prepareId: string; expiresAt: string; items: unknown };
      }
    | { kind: "many"; results: ManyEntry[] };
  const fail = (error: ToolError): Called => ({ kind: "error", error });
  const call = async (): Promise<Called> => {
    if ("error" in resolved) return fail(resolved.error);
    const name = message.params?.name ?? "";
    const args = message.params?.arguments ?? {};
    const session: Session = {
      ...resolved.session,
      ...contextOf(message.params?._meta),
      bearer: input.authorization,
    };
    if (name === "iy_commit") return commit(deps, session, args, now);
    if (isWriteTool(name) && session.access === "read-only")
      return fail(readOnly(session));
    // A bridge from before this tool would drop its batches unsigned.
    if (name === CREATE_MANY && message.params?._meta?.[SIGN_MANY] !== true)
      return fail(
        invalid(
          "items",
          "This issueyard-mcp can't sign iy_issue_create_many. Update Issueyard, or create the issues one at a time with iy_issue_create.",
        ),
      );
    const shape = inputError(name, args);
    if (shape) return fail(schemaError(shape));
    if (isWriteTool(name)) {
      const slot = consumeWrite(
        session.agent.appKey,
        now.getTime(),
        name === CREATE_MANY ? (args.items as unknown[]).length : 1,
      );
      if (!slot.ok)
        return fail({
          code: "rate_limited",
          message: `Too many writes this minute. Wait ${slot.retryAfter} seconds and call again.`,
          details: { retryAfter: slot.retryAfter, bucket: "writes" },
        });
    }
    if (name === "iy_search" || (name === "iy_issue_list" && args.query)) {
      const limit = typeof args.limit === "number" ? args.limit : 10;
      const slot = consumeSearch(
        session.agent.onBehalfOf,
        name === "iy_search" ? searchCost(limit) : 1,
        now.getTime(),
      );
      if (!slot.ok)
        return fail({
          code: "rate_limited",
          message: `Too many searches this minute. Wait ${slot.retryAfter} seconds and search again.`,
          details: { retryAfter: slot.retryAfter, bucket: "search" },
        });
    }
    const outcome = await perform(deps, session, name, args);
    if (outcome.kind === "error") return outcome;
    if (outcome.kind === "many") {
      // The bridge commits the items to sign and builds the result.
      if (outcome.results.some((entry) => "prepare" in entry)) {
        await recordCall(deps, session, name, []);
        return { kind: "many", results: outcome.results };
      }
      const built = manyResult(outcome.results as Settled[]);
      // Like a single create that fails, a call whose every item failed leaves no row.
      if ("error" in built) return fail(built.error);
      await recordCall(deps, session, name, []);
      return { kind: "ok", tool: name, value: built.value };
    }
    if (outcome.kind === "sign")
      return {
        kind: "sign",
        sign: {
          prepareId: outcome.prepareId,
          expiresAt: outcome.expiresAt,
          items: outcome.items,
        },
      };
    await recordCall(deps, session, name, []);
    return { kind: "ok", tool: name, value: outcome.value };
  };
  let called: Called;
  try {
    called = await call();
  } catch (error) {
    // A route bug shows as a retryable error, never as a stack trace. It can
    // follow a commit's submit, so the bridge repeats a commit that gets it.
    console.error("issueyard MCP tool failed", error);
    called = fail({
      code: "unavailable",
      message: "The server couldn't finish this call. Try again shortly.",
      details: { retryAfter: 5, reason: "server_error" },
    });
  }
  if (called.kind === "error")
    return rpcResult(message.id, toolFailure(called.error));
  if (called.kind === "sign")
    return rpcResult(message.id, {
      content: [],
      _meta: { "issueyard/sign": called.sign },
    });
  if (called.kind === "many")
    return rpcResult(message.id, {
      content: [],
      _meta: { [SIGN_MANY]: { results: called.results } },
    });
  const problems = outputErrors(called.tool, called.value);
  if (problems.length > 0)
    console.error(
      `issueyard ${called.tool} result doesn't fit tools.json`,
      problems,
    );
  return rpcResult(message.id, toolResult(called.value));
}

/** `denied: access_level` for a write in a read-only session's workspace. */
function readOnly(session: Session): ToolError {
  return denied(
    "access_level",
    `This agent is read-only in ${session.workspace.slug}, so it may not write there. A member can change its access level under Settings → Your agents.`,
  );
}

async function commit(
  deps: GatewayDeps,
  session: Session,
  args: Record<string, unknown>,
  now: Date,
): Promise<
  | { kind: "ok"; tool: string; value: Record<string, unknown> }
  | { kind: "error"; error: ToolError }
> {
  const fail = (error: ToolError) => ({ kind: "error" as const, error });
  if (session.access === "read-only") return fail(readOnly(session));
  const shape = inputError("iy_commit", args);
  if (shape) return fail(schemaError(shape));
  const committed = await commitBatch(deps.db, deps, {
    prepareId: String(args.prepareId),
    workspaceId: session.workspace.id,
    signer: {
      address: session.agent.onBehalfOf,
      appKey: session.agent.appKey,
    },
    items: args.items as { id?: string; signature: string }[],
    now,
  });
  if (!committed.ok)
    return fail({
      code: committed.code,
      message: committed.message,
      details:
        committed.code === "unavailable"
          ? { retryAfter: 1, reason: "commit_running" }
          : {},
    });
  // When this throws after the result was stored, the repeat writes no audit row.
  if (!committed.repeated)
    await recordCall(deps, session, committed.body.tool, committed.body.sign);
  const done = await finish(
    deps,
    { ...session, label: committed.body.label },
    committed.body,
    committed.outcomes,
  );
  if (done.kind === "error") return done;
  return { kind: "ok", tool: committed.body.tool, value: done.value };
}

/** `agent_calls`, the audit log of agent calls (10 "Attribution"). */
async function recordCall(
  deps: GatewayDeps,
  session: Session,
  tool: string,
  operations: { documentId: string; action: { id: string; type: string } }[],
) {
  await deps.db
    .insertInto("agent_calls")
    .values({
      id: generateId(),
      workspace_id: session.workspace.id,
      agent_id: session.agent.id,
      tool,
      label: session.label ?? null,
      operation_ids: JSON.stringify(
        operations.map(({ documentId, action }) => ({
          documentId,
          actionId: action.id,
          type: action.type,
        })),
      ) as never,
      at: new Date(),
    })
    .execute();
}
