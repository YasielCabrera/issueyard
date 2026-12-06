/**
 * Webhook deliveries on a hosted Switchboard (08 "Webhooks"). The platform
 * has already checked the HMAC and dropped repeated delivery ids, so the
 * handler only routes: a delivery acts on the repositories bound through a
 * connection to its installation, in every workspace that binds one, and
 * anything else gets `200` and is dropped (14 §7). A delivery never applies
 * its payload, except the deletions that polling can't see.
 */
import type {
  IHttpScope,
  IWebhookEndpoints,
} from "@powerhousedao/shared/processors";
import { Project } from "../../document-models/project/index.js";
import { installationIdOf } from "./app.js";
import { webhookSecret } from "./config.js";
import { logGitHub } from "./log.js";
import type { GithubSyncService } from "./service.js";
import type { Binding } from "./tables.js";
import { projectOf, workspaceOf } from "./views.js";

export const APP_ENDPOINT = "app";
export const repoEndpoint = (repositoryId: string) => `repo:${repositoryId}`;

export type Delivery = {
  key: string;
  headers: Record<string, string>;
  body: unknown;
};

type Reply = { status: number; body?: string; unprocessed?: boolean };

type Payload = {
  action?: string;
  installation?: { id?: number };
  repository?: { id?: number; name?: string; owner?: { login?: string } };
  issue?: { number?: number };
};

const OK: Reply = { status: 200, body: "ok" };

/**
 * Registers the `github` family: HMAC-verified with the app's webhook
 * secret, failing closed, and deduplicated on `x-github-delivery`.
 * Without the secret no endpoint exists.
 */
export async function registerWebhooks(
  http: IHttpScope,
  service: () => Promise<GithubSyncService>,
): Promise<IWebhookEndpoints | undefined> {
  const secret = webhookSecret();
  if (!secret) return undefined;
  return http.webhooks.register({
    name: "github",
    defaults: {
      methods: ["POST"],
      verify: { scheme: "hmac-prefixed", secret },
      dedupe: { field: { header: "x-github-delivery" } },
    },
    onRequest: async (request) => {
      try {
        return await deliver(await service(), {
          key: request.key,
          headers: request.headers,
          body: request.body,
        });
      } catch (error) {
        logGitHub("webhook_failed", { error: String(error) }, "error");
        return { status: 503, unprocessed: true };
      }
    },
  });
}

/** Routes one verified delivery. Exposed so tests can drive it without a Switchboard. */
export async function deliver(
  service: GithubSyncService,
  delivery: Delivery,
): Promise<Reply> {
  const payload = delivery.body as Payload | null;
  const event = delivery.headers["x-github-event"];
  const githubRepoId = payload?.repository?.id;
  if (!payload || typeof payload !== "object" || event === "ping") return OK;
  if (typeof githubRepoId !== "number") return OK;
  const targets = delivery.key.startsWith("repo:")
    ? await ofRepository(service, delivery.key.slice(5), githubRepoId)
    : await ofInstallation(service, payload.installation?.id, githubRepoId);
  for (const binding of targets) {
    await service.tables.setDelivery(binding.repositoryId, service.clock.now());
    try {
      await act(service, binding, event, payload);
    } catch (error) {
      logGitHub("webhook_apply_failed", { error: String(error) }, "warn");
    }
  }
  return OK;
}

/** The bindings on this Switchboard of `githubRepoId` through a connection to the installation. */
async function ofInstallation(
  service: GithubSyncService,
  installationId: number | undefined,
  githubRepoId: number,
): Promise<Binding[]> {
  if (typeof installationId !== "number") return [];
  const out: Binding[] = [];
  for (const binding of await service.tables.bindings()) {
    if (binding.githubRepoId !== githubRepoId) continue;
    const workspace = workspaceOf(
      await service.ports.read(binding.workspaceId),
    );
    const repository = projectOf(
      await service.ports.read(binding.projectId),
    )?.repositories.find((item) => item.id === binding.repositoryId);
    const connection = workspace?.githubConnections.find(
      (item) => item.id === repository?.connectionId,
    );
    if (
      connection?.kind === "APP_INSTALLATION" &&
      installationIdOf(connection.secretRef) === installationId
    )
      out.push(binding);
  }
  return out;
}

/** A hand-made repository endpoint acts only on its own repository. */
async function ofRepository(
  service: GithubSyncService,
  repositoryId: string,
  githubRepoId: number,
): Promise<Binding[]> {
  const binding = await service.tables.binding(repositoryId);
  return binding?.githubRepoId === githubRepoId ? [binding] : [];
}

async function act(
  service: GithubSyncService,
  binding: Binding,
  event: string | undefined,
  payload: Payload,
): Promise<void> {
  const number = payload.issue?.number;
  const gone =
    (event === "issues" &&
      (payload.action === "deleted" || payload.action === "transferred")) ||
    (event === "issue_comment" && payload.action === "deleted");
  if (gone) {
    if (typeof number !== "number") return;
    const link = await service.tables.link(
      binding.workspaceId,
      binding.githubRepoId,
      number,
    );
    if (link?.tracking !== "TRACKED") return;
    const context = await service.engine.context(binding);
    if (context && typeof context !== "string")
      await service.engine.refreshTicket(context, link.ticketId);
    return;
  }
  if (
    event === "repository" &&
    (payload.action === "renamed" || payload.action === "transferred")
  ) {
    const context = await service.engine.context(binding);
    if (context && typeof context !== "string") {
      const answer = await context.client.get<{
        name?: string;
        owner?: { login?: string };
      }>(`/repositories/${binding.githubRepoId}`, undefined, {
        budget: "interactive",
      });
      const { name, owner } = answer.status === 200 ? answer.body : {};
      if (name && owner?.login)
        await service.ports.execute(binding.projectId, [
          Project.actions.updateRepository({
            id: binding.repositoryId,
            owner: owner.login,
            name,
            at: service.clock.now().toISOString(),
          }),
        ]);
    }
  }
  service.scheduler.syncSoon(binding.repositoryId);
}
