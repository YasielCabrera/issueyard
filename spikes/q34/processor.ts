import type {
  IProcessorHostModuleBase,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";

const WEBHOOK_KEY = "q34-repository";
const ENDPOINT_KEY = "__ticketLandiaQ34Webhook";

/** The webhook URL the factory made, for the spike script to call. */
export function webhookUrl(): string | undefined {
  return (globalThis as unknown as Record<string, string | undefined>)[
    ENDPOINT_KEY
  ];
}

export function forgetWebhookUrl(): void {
  delete (globalThis as unknown as Record<string, string | undefined>)[
    ENDPOINT_KEY
  ];
}

/**
 * The routes of 10 "Pairing" and one webhook family of 08, registered once
 * from the factory's outer function as the agent-gateway and github-sync
 * factories would:
 *
 * - `POST agents/pair` and `GET agents/pair/:id`, `auth: "public"`: the two
 *   calls the bridge makes before it has a key the Switchboard knows.
 * - `POST agents/pair/status`, `auth: "public"`: the fallback poll of 10,
 *   with the pairing id in the body.
 * - `POST agents/pairings`, default `auth` ("renown"): a route that must
 *   keep needing a token.
 * - `GET agents/whoami`, `auth: "renown-optional"`: shows whether the
 *   require-authenticated-caller floor covers package routes at all.
 * - A webhook family with one endpoint, `verify: none`.
 */
export const processorFactory = (module: IProcessorHostModuleBase) => {
  const http = module.http;
  if (http) {
    http.post("agents/pair", { auth: "public" }, () =>
      Response.json({ pairingId: "p-1" }, { status: 201 }),
    );
    http.get("agents/pair/:id", { auth: "public" }, (_request, ctx) =>
      Response.json({ pairingId: ctx.params.id, status: "pending" }),
    );
    http.post("agents/pair/status", { auth: "public" }, async (request) => {
      const body = (await request.json()) as { pairingId: string };
      return Response.json({ pairingId: body.pairingId, status: "pending" });
    });
    http.get("agents/whoami", { auth: "renown-optional" }, (_request, ctx) =>
      Response.json({ caller: ctx.user?.address ?? null }),
    );
    http.post("agents/pairings", (_request, ctx) =>
      Response.json({ caller: ctx.user?.address ?? null }, { status: 201 }),
    );
    void http.webhooks
      .register({
        name: "q34-github",
        defaults: { methods: ["POST"], verify: { scheme: "none" } },
        // The body must be a string: an object fails the delivery with
        // `The "chunk" argument must be of type string …` (see README).
        onRequest: () =>
          Promise.resolve({
            status: 202,
            body: JSON.stringify({ ok: true }),
            contentType: "application/json",
          }),
      })
      .then((endpoints) => endpoints.endpointFor(WEBHOOK_KEY))
      .then((endpoint) => {
        (globalThis as unknown as Record<string, string>)[ENDPOINT_KEY] =
          endpoint.url;
      })
      .catch(() => undefined);
  }
  return (): Promise<ProcessorRecord[]> => Promise.resolve([]);
};
