import {
  Subgraph,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { handleClaim, installDir } from "./bootstrap-claim.js";
import { desktopDelegation, handleHostKey, hostRenown } from "./host-key.js";

export { RenownReadModelSubgraph } from "./renown-read-model.js";

/**
 * The index subgraph of spec 18. In M0 it serves the desktop's first-run
 * routes, the install claim and the host key's delegation, and no GraphQL
 * field.
 */
export class TicketLandiaSubgraph extends Subgraph {
  static override readonly subgraphName = "ticket-landia";

  static override getSchema(
    schema: SchemaBuilder<TicketLandiaSubgraph>,
  ): readonly SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
    return [
      schema.type(
        ph.object("TicketLandiaPlaceholder", {
          fields: { ok: ph.Boolean({ required: true }) },
        }),
      ),
    ];
  }

  private readonly routes: ScopedRouteHandle[] = [];

  override onSetup(): Promise<void> {
    if (process.env.TICKET_LANDIA_DESKTOP !== "1") {
      return Promise.resolve();
    }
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
            warn: (line) => {
              console.warn(line);
            },
          }),
      ),
    );
    const hostKey = {
      dir: installDir(),
      allowedOrigin,
      delegation: desktopDelegation(hostRenown()),
      warn: (line: string) => {
        console.warn(line);
      },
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
    for (const route of this.routes.splice(0)) {
      route.dispose();
    }
    return Promise.resolve();
  }
}
