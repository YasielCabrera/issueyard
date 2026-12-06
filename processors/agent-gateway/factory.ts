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
import { documentViewReader, globalOperations } from "../shared/index.js";
import { TicketIndex } from "../ticket-index/index.js";
import { sentence } from "./errors.js";
import { handleMcp } from "./mcp.js";
import {
  bridgeView,
  claimCode,
  createPairing,
  memberView,
  PairingError,
  rejectPairing,
  WrongCodes,
  type NewPairing,
} from "./pairings.js";
import { AgentGateway } from "./processor.js";
import { revokedAgentKeys } from "./revoked.js";
import type { DB } from "./schema.js";
import type { GatewayDeps } from "./tools.js";
import { loadWorkspace, projectsOf, type ReadApi } from "./world.js";

const NAMESPACE = AgentGateway.getNamespace("");

type Opened = { db: Kysely<DB>; deps: Omit<GatewayDeps, "origin"> };

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let opened: Promise<Opened> | undefined;
/** The HTTP scope the routes are on; the paths are fixed, so once per scope. */
let routesOn: IHttpScope | undefined;
const wrongCodes = new WrongCodes();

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

/** Step 8 of the move: the desktop's pairings and prepared writes of a workspace the cloud owns now. */
export async function forgetGatewayWorkspace(
  workspaceId: string,
): Promise<void> {
  if (!gatewayStarted()) return;
  const { db } = await gateway();
  for (const table of ["agent_pairings", "prepared_writes"] as const)
    await db
      .deleteFrom(table)
      .where("workspace_id", "=", workspaceId)
      .execute();
}

/** For tests: forget the wrong codes counted so far. */
export function resetPairingLimits(): void {
  wrongCodes.clear();
}

function readApi(module: IProcessorHostModule): ReadApi {
  const view = documentViewReader(module);
  return {
    get: (id) => view(id),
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
      const workspaceId =
        typeof body.workspaceId === "string" ? body.workspaceId : "";
      const workspace = await loadWorkspace(deps.read, deps.index, workspaceId);
      if (!workspace || !(await deps.isMember(workspace, member)))
        return Response.json(
          { error: "This workspace doesn't exist or you can't see it." },
          { status: 404 },
        );
      if (workspace.switchboard.appKey !== hostKey())
        return Response.json(
          { error: sentence("NOT_OWNER"), code: "NOT_OWNER" },
          { status: 404 },
        );
      let renew: NewPairing["renew"];
      if (typeof body.agentId === "string") {
        const agent = workspace.agents.find((item) => item.id === body.agentId);
        if (!agent || agent.onBehalfOf !== member || agent.revokedAt)
          return Response.json(
            { error: "This agent isn't yours, or it was revoked." },
            { status: 404 },
          );
        renew = {
          agentId: agent.id,
          appKey: agent.appKey,
          label: agent.label,
          access: agent.access,
          mayPostToGitHub: agent.mayPostToGitHub,
          defaultProjectId: agent.defaultProjectId ?? null,
        };
      }
      try {
        const created = await createPairing(
          db,
          {
            workspaceId: workspace.id,
            member,
            label: body.label,
            access: body.access,
            mayPostToGitHub: body.mayPostToGitHub,
            defaultProjectId: body.defaultProjectId,
            renew,
          },
          new Date(),
        );
        return Response.json(created, { status: 201 });
      } catch (error) {
        return pairingFailure(error);
      }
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
      let body: unknown;
      try {
        body = await bodyOf(req);
      } catch {
        json(res, 400, { error: "Send JSON." });
        return;
      }
      const outcome = await claimCode(
        db,
        wrongCodes,
        { ip: req.socket.remoteAddress ?? "unknown", body },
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
        async (row) => {
          const workspace = await loadWorkspace(
            deps.read,
            deps.index,
            row.workspace_id,
          );
          const projects = await projectsOf(deps.index, row.workspace_id);
          return {
            status: "approved",
            agentId: row.agent_id as string,
            access: row.access === "READ_ONLY" ? "read-only" : "tickets",
            address: row.member_address,
            workspace: {
              id: row.workspace_id,
              name: workspace?.name ?? "",
              slug: workspace?.slug ?? "",
            },
            projects: projects
              .filter((project) => !project.archived)
              .map((project) => ({ key: project.key, name: project.name })),
          };
        },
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
    const index = TicketIndex.query("", module.relationalDb);
    const read = readApi(module);
    // Keys revoked before this start; the processor adds later ones.
    const revoked = await index
      .selectFrom("agents")
      .select("app_key")
      .where("revoked_at", "is not", null)
      .execute()
      .catch(() => []);
    for (const row of revoked) revokedAgentKeys().add(row.app_key);
    return {
      db,
      deps: {
        db,
        index,
        read,
        dispatch: module.dispatch,
        // The rosters themselves, which the index follows a moment later
        // (04 "Roles as rosters").
        isMember: async (workspace, address) => {
          const { owners, admins, members, guests } = workspace.rosters;
          for (const id of [owners, admins, members, guests]) {
            const roster = await read.get(id);
            const held =
              (roster?.state.global as { members?: string[] } | undefined)
                ?.members ?? [];
            if (held.some((entry) => entry.toLowerCase() === address))
              return true;
          }
          return false;
        },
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
      // Ticket operations feed the index-lag check of the list tools.
      documentType: ["ticket-landia/workspace", "ticket-landia/ticket"],
      scope: ["global", "document"],
    };
    const processor = new AgentGateway(
      NAMESPACE,
      filter,
      db as never,
      driveHeader.id,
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
