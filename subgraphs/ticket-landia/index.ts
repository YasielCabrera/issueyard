import {
  Subgraph,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { handleClaim, installDir } from "./bootstrap-claim.js";
import { desktopDelegation, handleHostKey, hostRenown } from "./host-key.js";
import {
  AccountInfo,
  ChangeBatch,
  CreateProjectInput,
  CreateProjectResult,
  CreateWorkspaceInput,
  CreateWorkspaceResult,
  IndexStatus,
  RefResult,
  RelationRow,
  SearchHit,
  ServerInfo,
  TicketCounts,
  TicketGroup,
  TicketPage,
  TicketQuery,
  TicketRow,
} from "./schema.js";

export { RenownReadModelSubgraph } from "./renown-read-model.js";

/** The resolver of a declared field that the Index and API lane has not written. */
function notImplemented(): never {
  throw new Error("Not implemented");
}

const required = { required: true } as const;

/**
 * The index subgraph of spec 18: the desktop's first-run routes, the install
 * claim and the host key's delegation, and the GraphQL fields that 18 tags
 * M1 and M2. The Index and API lane writes their resolvers.
 */
export class TicketLandiaSubgraph extends Subgraph {
  static override readonly subgraphName = "ticket-landia";

  static override getSchema(
    schema: SchemaBuilder<TicketLandiaSubgraph>,
  ): readonly SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
    const workspaceId = ph.PHID(required);
    return [
      schema.query("ticketGroups", {
        args: {
          query: ph.ref(TicketQuery, required),
          firstPerGroup: ph.Int({ required: true, defaultValue: 0 }),
        },
        type: ph.list(ph.ref(TicketGroup, required), required),
        resolve: notImplemented,
      }),
      schema.query("listTickets", {
        args: {
          query: ph.ref(TicketQuery, required),
          groupKey: ph.String(),
          subGroupKey: ph.String(),
          first: ph.Int({ required: true, defaultValue: 50 }),
          after: ph.String(),
        },
        type: ph.ref(TicketPage, required),
        resolve: notImplemented,
      }),
      schema.query("listTicketIds", {
        args: {
          query: ph.ref(TicketQuery, required),
          limit: ph.Int({ required: true, defaultValue: 5000 }),
        },
        type: ph.list(ph.PHID(required), required),
        resolve: notImplemented,
      }),
      schema.query("ticketsByIds", {
        args: { workspaceId, ids: ph.list(ph.PHID(required), required) },
        type: ph.list(ph.ref(TicketRow, required), required),
        resolve: notImplemented,
      }),
      schema.query("searchTickets", {
        args: {
          workspaceId,
          text: ph.String(required),
          projectId: ph.PHID(),
          includeArchived: ph.Boolean({ required: true, defaultValue: false }),
          first: ph.Int({ required: true, defaultValue: 20 }),
        },
        type: ph.list(ph.ref(SearchHit, required), required),
        resolve: notImplemented,
      }),
      schema.query("resolveRef", {
        args: { workspaceId, ref: ph.String(required) },
        type: ph.ref(RefResult, required),
        resolve: notImplemented,
      }),
      schema.query("firstSortKey", {
        args: {
          workspaceId,
          projectId: ph.PHID(required),
          statusId: ph.OID(required),
        },
        type: ph.String(),
        resolve: notImplemented,
      }),
      schema.query("ticketCounts", {
        args: { workspaceId, projectId: ph.PHID(required) },
        type: ph.ref(TicketCounts, required),
        resolve: notImplemented,
      }),
      schema.query("indexStatus", {
        args: { workspaceId },
        type: ph.ref(IndexStatus, required),
        resolve: notImplemented,
      }),
      schema.query("ticketChildren", {
        args: {
          workspaceId,
          parentIds: ph.list(ph.PHID(required), required),
          includeArchived: ph.Boolean({ required: true, defaultValue: false }),
        },
        type: ph.list(ph.ref(TicketRow, required), required),
        resolve: notImplemented,
      }),
      schema.query("ticketRelations", {
        args: { workspaceId, ticketIds: ph.list(ph.PHID(required), required) },
        type: ph.list(ph.ref(RelationRow, required), required),
        resolve: notImplemented,
      }),
      schema.query("account", {
        type: ph.ref(AccountInfo),
        resolve: notImplemented,
      }),
      schema.query("serverInfo", {
        type: ph.ref(ServerInfo, required),
        resolve: notImplemented,
      }),
      schema.subscription("indexChanges", {
        args: { workspaceId, cursor: ph.String() },
        type: ph.ref(ChangeBatch, required),
        subscribe: notImplemented,
      }),
      schema.mutation("createAccount", {
        type: ph.ref(AccountInfo, required),
        resolve: notImplemented,
      }),
      schema.mutation("createWorkspace", {
        args: { input: ph.ref(CreateWorkspaceInput, required) },
        type: ph.ref(CreateWorkspaceResult, required),
        resolve: notImplemented,
      }),
      schema.mutation("createProject", {
        args: { input: ph.ref(CreateProjectInput, required) },
        type: ph.ref(CreateProjectResult, required),
        resolve: notImplemented,
      }),
      schema.mutation("setProjectKey", {
        args: {
          workspaceId,
          projectId: ph.PHID(required),
          key: ph.String(required),
        },
        type: ph.String(required),
        resolve: notImplemented,
      }),
      schema.mutation("deleteWorkspaceDocument", {
        args: { workspaceId, documentId: ph.PHID(required) },
        type: ph.Boolean(required),
        resolve: notImplemented,
      }),
      schema.mutation("setHandle", {
        args: { workspaceId, handle: ph.String(required) },
        type: ph.String(required),
        resolve: notImplemented,
      }),
      schema.mutation("clearDeadLetter", {
        args: { remoteName: ph.String(required), id: ph.String(required) },
        type: ph.Boolean(required),
        resolve: notImplemented,
      }),
    ];
  }

  private routes: ScopedRouteHandle[] = [];

  override onSetup(): Promise<void> {
    if (process.env.TICKET_LANDIA_DESKTOP !== "1") return Promise.resolve();
    const allowedOrigin = `http://127.0.0.1:${process.env.TICKET_LANDIA_CONNECT_PORT}`;
    this.routes.push(
      this.http.post(
        "bootstrap/claim",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleClaim(request.headers.get("origin"), ctx.user, {
            dir: installDir(),
            allowedOrigin,
            admins: this.authorizationService.config.admins,
            now: () => new Date(),
            warn: (line) => console.warn(line),
          }),
      ),
    );
    const hostKey = {
      dir: installDir(),
      allowedOrigin,
      delegation: desktopDelegation(hostRenown()),
      warn: (line: string) => console.warn(line),
    };
    this.routes.push(
      this.http.get(
        "bootstrap/host-key",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleHostKey(
            "status",
            request.headers.get("origin"),
            ctx.user,
            hostKey,
          ),
      ),
      this.http.post(
        "bootstrap/host-key",
        { auth: "renown", body: "none" },
        (request, ctx) =>
          handleHostKey(
            new URL(request.url).searchParams.has("restart")
              ? "restart"
              : "start",
            request.headers.get("origin"),
            ctx.user,
            hostKey,
          ),
      ),
    );
    return Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    for (const route of this.routes.splice(0)) route.dispose();
    return Promise.resolve();
  }
}
