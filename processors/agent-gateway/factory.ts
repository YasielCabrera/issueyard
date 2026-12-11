import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { IHttpScope } from "@powerhousedao/shared/processors";
import type { PHDocumentHeader } from "document-model";
import type { Kysely } from "kysely";
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import {
  CLIENT_TOO_OLD_MESSAGE,
  clientTooOld,
  tooOldDetails,
} from "../shared/index.js";
import { globalOperations, strictDocumentViewReader } from "../shared/index.js";
import { IssueIndex } from "../issue-index/index.js";
import {
  bridgeWorkspaces,
  keyRevokedIn,
  myAgents,
  ownedWorkspaces,
} from "./grants.js";
import { handleMcp } from "./mcp.js";
import {
  bridgeView,
  claimCode,
  claimStarted,
  createPairing,
  incomingPairings,
  memberView,
  PairingError,
  PerHour,
  rejectPairing,
  startPairing,
  STARTS_PER_HOUR,
  WRONG_CODES_PER_HOUR,
  type NewPairing,
} from "./pairings.js";
import { AgentGateway } from "./processor.js";
import { revokedAgentKeys } from "./revoked.js";
import { rosterRole } from "./roles.js";
import type { DB } from "./schema.js";
import { tailnet } from "./tailnet.js";
import type { GatewayDeps } from "./tools.js";
import type { ReadApi } from "./world.js";

const NAMESPACE = AgentGateway.getNamespace("");

type Opened = { db: Kysely<DB>; deps: Omit<GatewayDeps, "origin"> };

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let opened: Promise<Opened> | undefined;
/** The HTTP scope the routes are on; the paths are fixed, so once per scope. */
let routesOn: IHttpScope | undefined;
/** Wrong codes the bridge sent, per source address. */
const wrongCodes = new PerHour(WRONG_CODES_PER_HOUR);
/** Pairings bridges started, per source address. */
const pairStarts = new PerHour(STARTS_PER_HOUR);
/** Wrong codes members sent to claim a started pairing, per member. */
const wrongClaims = new PerHour(WRONG_CODES_PER_HOUR);

/** The gateway this process opened, for the index subgraph's mutations (Q30). */
export async function gateway(): Promise<Opened> {
  if (!opened)
    throw new Error(
      "The agent gateway hasn't started on this Switchboard, so it can't pair agents.",
    );
  return opened;
}

/** Whether this process runs the gateway; false on a Switchboard without it. */
export function gatewayStarted(): boolean {
  return opened !== undefined;
}

/** See `keyRevokedIn`: for the index subgraph's revocations. */
export async function agentRevokedIn(
  appKey: string,
  workspaceId: string,
): Promise<void> {
  await keyRevokedIn((await gateway()).deps, appKey, workspaceId);
}

/** For tests: forget the wrong codes counted so far. */
export function resetPairingLimits(): void {
  wrongCodes.clear();
  pairStarts.clear();
  wrongClaims.clear();
}

function readApi(module: IProcessorHostModule): ReadApi {
  const find = strictDocumentViewReader(module);
  return {
    get: (id) => find(id).catch(() => undefined),
    find,
    async operations(id) {
      const operations = await globalOperations(module.read, id).catch(
        () => [],
      );
      return operations.map((operation) => ({
        index: operation.index,
        id: operation.id,
        actionId: operation.action.id,
        type: operation.action.type,
        error: (operation as { error?: string | null }).error ?? null,
        signer: operation.action.context?.signer
          ? {
              address: operation.action.context.signer.user.address,
              appKey: operation.action.context.signer.app.key,
            }
          : null,
        input: operation.action.input,
        timestampUtcMs: operation.timestampUtcMs,
      }));
    },
    async newDocument(type, auth) {
      const document = await module.read.newDocument(type, {
        initialState: { auth },
      } as never);
      // A drive's model keeps only `global` and `local` of the initial
      // state, so the policy goes on the drafted state (admin.ts `draft`).
      (document.state as { auth?: unknown }).auth = auth;
      return document;
    },
    async waitForJob(jobId) {
      return module.read.waitForJob(jobId);
    },
  };
}

function json(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new Error("body too large");
    chunks.push(Buffer.from(chunk as Buffer));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

const unauthenticated = () =>
  Response.json({ error: "Sign in to continue." }, { status: 401 });

function pairingFailure(error: unknown): Response {
  if (!(error instanceof PairingError)) throw error;
  const status =
    error.code === "RATE_LIMITED"
      ? 429
      : error.code === "INVALID_INPUT"
        ? 400
        : 404;
  return Response.json({ error: error.message, code: error.code }, { status });
}

const tooOld = (
  headers: Headers | IncomingHttpHeaders,
): Response | undefined =>
  clientTooOld(headers)
    ? Response.json(
        { error: CLIENT_TOO_OLD_MESSAGE, ...tooOldDetails() },
        { status: 426 },
      )
    : undefined;

/**
 * A pairing route that answers 426 `CLIENT_TOO_OLD` to a client below the
 * minimum. With `signedIn`, an anonymous caller gets 401 first, as on the
 * MCP route.
 */
function current<Args extends [Request, { user?: unknown }]>(
  handler: (...args: Args) => Promise<Response>,
  signedIn = false,
) {
  return async (...args: Args) =>
    (signedIn && !args[1].user ? unauthenticated() : undefined) ??
    tooOld(args[0].headers) ??
    (await handler(...args));
}

/**
 * Whether this Switchboard owns a workspace it holds. A device that only
 * replicates serves no MCP route and pairs no agent: the owner's key signs
 * every agent write, and the owner holds the tokens (02 "Replicas").
 */
async function ownsAWorkspace(
  index: Opened["deps"]["index"],
  hostKey: string | undefined,
): Promise<boolean> {
  if (!hostKey) return false;
  const row = await index
    .selectFrom("workspaces")
    .select("id")
    .where("bot_app_key", "=", hostKey)
    .executeTakeFirst();
  return row !== undefined;
}

/** `NOT_OWNER` unless the member could grant an agent some workspace here. */
async function notOwner(
  deps: Opened["deps"],
  hostKey: string | undefined,
  member: string,
) {
  const owned = await ownedWorkspaces(deps, hostKey);
  const roles = await Promise.all(
    owned.map((workspace) => rosterRole(deps.read, workspace, member)),
  );
  const refusal = roles.some((role) => role !== null && role !== "guest")
    ? undefined
    : Response.json(
        {
          error: "This server owns no workspace you can let an agent work in.",
          code: "NOT_OWNER",
        },
        { status: 404 },
      );
  return { owned, refusal };
}

async function nodeBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<{ body: unknown } | undefined> {
  try {
    return { body: await bodyOf(req) };
  } catch {
    json(res, 400, { error: "Send JSON." });
    return undefined;
  }
}

function register(
  http: IHttpScope,
  ready: Promise<Opened>,
  hostKey: () => string | undefined,
) {
  http.nodeRoute({
    method: ["POST", "GET", "DELETE"],
    path: "mcp",
    auth: "renown",
    handler: async (req, res, ctx) => {
      const { deps } = await ready;
      if (!(await ownsAWorkspace(deps.index, hostKey()))) {
        // The version gate holds on every Switchboard, owner or replica (15-9).
        if (clientTooOld(req.headers, false)) {
          json(res, 426, {
            error: CLIENT_TOO_OLD_MESSAGE,
            ...tooOldDetails(),
          });
          return;
        }
        json(res, 404, { error: "This Switchboard serves no MCP route." });
        return;
      }
      await handleMcp(req, res, {
        deps: { ...deps, origin: ctx.transport.baseUrl },
        user: ctx.user,
        hostKey: hostKey(),
      });
    },
  });

  http.get(
    "agents/mine",
    current(async (_req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { deps } = await ready;
      return Response.json(
        await myAgents(deps, hostKey(), ctx.user.address.toLowerCase()),
      );
    }, true),
  );

  // The bridge asks which workspaces its key works in now (10 "The bridge").
  http.get(
    "agents/workspaces",
    current(async (_req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { deps } = await ready;
      const appKey = ctx.user.appKey;
      const address = ctx.user.address.toLowerCase();
      const agent = (await ownedWorkspaces(deps, hostKey()))
        .flatMap((workspace) => workspace.agents)
        .find(
          (entry) =>
            entry.appKey === appKey &&
            entry.onBehalfOf === address &&
            !entry.revokedAt,
        );
      if (!agent)
        return Response.json(
          {
            error:
              "This key isn't paired with a workspace on this server. Run issueyard-mcp pair.",
          },
          { status: 403 },
        );
      return Response.json({
        agentId: agent.id,
        address,
        workspaces: await bridgeWorkspaces(deps, hostKey(), appKey),
      });
    }, true),
  );

  http.post(
    "agents/pairings",
    current(async (req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { db, deps } = await ready;
      const member = ctx.user.address.toLowerCase();
      const body = (await req.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      const { owned, refusal } = await notOwner(deps, hostKey(), member);
      if (refusal) return refusal;
      let renew: NewPairing["renew"];
      if (typeof body.agentId === "string") {
        const agent = owned
          .flatMap((workspace) => workspace.agents)
          .find(
            (item) =>
              item.id === body.agentId &&
              item.onBehalfOf === member &&
              !item.revokedAt,
          );
        if (!agent)
          return Response.json(
            { error: "This agent isn't yours, or it was revoked." },
            { status: 404 },
          );
        renew = { agentId: agent.id, appKey: agent.appKey, label: agent.label };
      }
      try {
        const created = await createPairing(
          db,
          { member, label: body.label, renew },
          new Date(),
        );
        return Response.json(created, { status: 201 });
      } catch (error) {
        return pairingFailure(error);
      }
    }, true),
  );

  // A pairing the bridge started from the terminal (`issueyard-mcp pair`
  // without a code): the member takes it with the code the bridge printed.
  http.post(
    "agents/pairings/claim",
    current(async (req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { db, deps } = await ready;
      const member = ctx.user.address.toLowerCase();
      const { refusal } = await notOwner(deps, hostKey(), member);
      if (refusal) return refusal;
      const outcome = await claimStarted(
        db,
        wrongClaims,
        { member, body: await req.json().catch(() => ({})) },
        new Date(),
      );
      return Response.json(outcome.body, { status: outcome.status });
    }, true),
  );

  http.get(
    "agents/incoming-pairings",
    current(async (_req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const resolver = tailnet();
      if (!resolver)
        return Response.json(
          { error: "This server prompts for no device pairings." },
          { status: 404 },
        );
      const owner = resolver.owner();
      if (!owner || owner !== ctx.user.address.toLowerCase())
        return Response.json([]);
      const { db } = await ready;
      return Response.json(await incomingPairings(db, new Date()));
    }, true),
  );

  http.get(
    "agents/pairings/:id",
    current(async (_req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { db } = await ready;
      const view = await memberView(
        db,
        ctx.params.id,
        ctx.user.address.toLowerCase(),
        new Date(),
      );
      return view
        ? Response.json(view)
        : Response.json(
            { error: "This pairing doesn't exist." },
            { status: 404 },
          );
    }, true),
  );

  http.post(
    "agents/pairings/:id/reject",
    current(async (_req, ctx) => {
      if (!ctx.user) return unauthenticated();
      const { db } = await ready;
      const done = await rejectPairing(
        db,
        ctx.params.id,
        ctx.user.address.toLowerCase(),
      );
      return done
        ? Response.json({ status: "rejected" })
        : Response.json(
            { error: "This pairing doesn't exist." },
            { status: 404 },
          );
    }, true),
  );

  // The bridge has no key the Switchboard knows yet: the code and the
  // pairing id are the proof (10 "Pairing", 14 §2 "Callers without a token").
  http.nodeRoute({
    method: "POST",
    path: "agents/pair",
    auth: "public",
    handler: async (req, res) => {
      if (clientTooOld(req.headers)) {
        json(res, 426, { error: CLIENT_TOO_OLD_MESSAGE, ...tooOldDetails() });
        return;
      }
      const { db } = await ready;
      const read = await nodeBody(req, res);
      if (!read) return;
      const outcome = await claimCode(
        db,
        wrongCodes,
        { ip: req.socket.remoteAddress ?? "unknown", body: read.body },
        new Date(),
      );
      json(res, outcome.status, outcome.body);
    },
  });

  // The bridge opens a pairing with its key; the code a member claims and
  // the member's approval guard it as on `agents/pair`.
  http.nodeRoute({
    method: "POST",
    path: "agents/pair/start",
    auth: "public",
    handler: async (req, res) => {
      if (clientTooOld(req.headers)) {
        json(res, 426, { error: CLIENT_TOO_OLD_MESSAGE, ...tooOldDetails() });
        return;
      }
      const { db } = await ready;
      const read = await nodeBody(req, res);
      if (!read) return;
      const source =
        (await tailnet()
          ?.callerOf(req)
          .catch(() => null)) ?? null;
      const outcome = await startPairing(
        db,
        pairStarts,
        {
          ip: req.socket.remoteAddress ?? "unknown",
          body: read.body,
          connectUrl: process.env.ISSUEYARD_CONNECT_URL?.trim() || null,
          source,
        },
        new Date(),
      );
      json(res, outcome.status, outcome.body);
    },
  });

  http.get(
    "agents/pair/:id",
    { auth: "public" },
    current(async (_req, ctx) => {
      const { db, deps } = await ready;
      const view = await bridgeView(
        db,
        ctx.params.id,
        new Date(),
        async (row) => ({
          status: "approved",
          agentId: row.agent_id,
          address: row.member_address,
          workspaces: await bridgeWorkspaces(deps, hostKey(), row.did),
        }),
      );
      return Response.json(view);
    }),
  );
}

export const agentGatewayFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
  }
  opened ??= (async () => {
    const db = (await module.relationalDb.createNamespace<DB>(
      NAMESPACE,
    )) as unknown as Kysely<DB>;
    await (await import("./migrations.js")).up(db as never);
    const index = IssueIndex.query("", module.relationalDb);
    const read = readApi(module);
    // Keys revoked in every workspace before this start; the processor adds later ones.
    const rows = await index
      .selectFrom("agents")
      .select(["app_key", "revoked_at"])
      .execute()
      .catch(() => []);
    const granted = new Set(
      rows.filter((row) => !row.revoked_at).map((row) => row.app_key),
    );
    for (const row of rows)
      if (!granted.has(row.app_key)) revokedAgentKeys().add(row.app_key);
    return {
      db,
      deps: {
        db,
        index,
        read,
        dispatch: module.dispatch,
        // The rosters themselves, which the index follows a moment later
        // (04 "Roles as rosters").
        isMember: async (workspace, address) =>
          (await rosterRole(read, workspace, address)) !== null,
      },
    };
  })();
  opened.catch(() => undefined);
  if (module.http && routesOn !== module.http) {
    routesOn = module.http;
    register(module.http, opened, () => module.host?.key);
  }
  return async (driveHeader: PHDocumentHeader) => {
    const { db } = await opened!;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      // Issue operations feed the index-lag check of the list tools.
      documentType: ["issueyard/workspace", "issueyard/issue"],
      scope: ["global", "document"],
    };
    const processor = new AgentGateway(
      NAMESPACE,
      filter,
      db as never,
      driveHeader.id,
      async (appKey, workspaceId) =>
        keyRevokedIn((await opened!).deps, appKey, workspaceId),
    );
    await processor.initAndUpgrade();
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "latest",
        id: "agent-gateway",
      },
    ];
  };
};
