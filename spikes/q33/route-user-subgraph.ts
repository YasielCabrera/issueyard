// The throwaway subgraph of spikes/q33/route-user.ts: one route with
// `auth: "renown"` that answers what the handler sees as `ctx.user`.
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";

export class Q33RouteUser extends Subgraph {
  static override readonly subgraphName = "q33-route-user";

  static override getSchema(
    schema: SchemaBuilder<Q33RouteUser>,
  ): readonly SubgraphSchemaEntry<Q33RouteUser>[] {
    return [
      schema.type(
        ph.object("Q33RouteUserPlaceholder", {
          fields: { ok: ph.Boolean({ required: true }) },
        }),
      ),
    ];
  }

  override onSetup(): Promise<void> {
    this.http.get("whoami", { auth: "renown" }, (_request, ctx) =>
      Response.json({ authEnabled: ctx.authEnabled, user: ctx.user ?? null }),
    );
    return Promise.resolve();
  }
}
