import {
  Subgraph,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { handleClaim, installDir } from "./bootstrap-claim.js";

/**
 * The index subgraph of spec 18. In M0 it serves one HTTP route, the desktop
 * install claim, and no GraphQL field.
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
    return Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    for (const route of this.routes.splice(0)) route.dispose();
    return Promise.resolve();
  }
}
