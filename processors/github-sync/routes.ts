/**
 * The HTTP routes of 08 "Routes and mutations" tagged M3, under
 * `/api/<package>/github/`. Every route uses `auth: "renown"` and checks
 * the caller itself: no caller is `401`, a workspace the caller can't read
 * is `404`, a role below the table's is `403`. Tokens travel only inward,
 * in a request body; no response carries one.
 */
import type {
  IHttpScope,
  RouteContext,
  ScopedRouteHandle,
} from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { Project } from "../../document-models/project/index.js";
import {
  INSTALLATIONS_CACHE_MS,
  appSlug,
  isDesktop,
  isEnvTokenName,
  readEnvToken,
} from "./config.js";
import {
  CLIENT_TOO_OLD_MESSAGE,
  clientTooOld,
  tooOldDetails,
} from "../shared/index.js";
import { RateLimited, Unauthorized } from "./client.js";
import { installationRef, listInstallations } from "./app.js";
import { APP_ENDPOINT, repoEndpoint } from "./webhooks.js";
import { assertSecretRefAllowed } from "./connections.js";
import { remoteBodyHash, parse } from "./body.js";
import { GitHubError } from "./errors.js";
import { assigneeFor, githubIssueStateOf, statusForRemote } from "./merge.js";
import { RANK, type GithubSyncService, type Role } from "./service.js";
import { bodyContextOf, membersOf, projectOf, issueOf } from "./views.js";
import type { GitHubIssueJson } from "./engine.js";

type Body = Record<string, unknown>;
type Call = {
  caller: string;
  role: Role;
  workspaceId: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Body;
};

type Target =
  | "workspace"
  | "project"
  | "repository"
  | "issue"
  | "projectQuery"
  | "file"
  | "githubIssue";

type RouteSpec = {
  method: "GET" | "POST";
  path: string;
  role: Role;
  /** Where the workspace comes from: a query or body field, or the path. */
  target: Target;
  desktopOnly?: boolean;
  /** Answers `404` on a desktop: the team's app and its webhooks are a hosted thing (08 "Hosted Switchboards"). */
  hostedOnly?: boolean;
  handle(service: GithubSyncService, call: Call): Promise<unknown>;
};

const installationsCache = new Map<string, { at: number; value: unknown }>();

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/** The M3 routes of 08, in the table's order. */
export const ROUTES: RouteSpec[] = [
  {
    method: "POST",
    path: "github/device/start",
    role: "MEMBER",
    target: "workspace",
    handle: (service, call) =>
      service.device.start(call.caller, text(call.body.host) || "github.com"),
  },
  {
    method: "GET",
    path: "github/device/:attemptId",
    role: "MEMBER",
    target: "workspace",
    handle: (service, call) =>
      service.device.poll(call.params.attemptId, call.caller),
  },
  {
    method: "POST",
    path: "github/tokens",
    role: "MEMBER",
    target: "workspace",
    handle: pasteToken,
  },
  {
    method: "GET",
    path: "github/local-accounts",
    role: "MEMBER",
    target: "workspace",
    desktopOnly: true,
    handle: async (service) => {
      const rows: {
        source: "gh-cli" | "env";
        host: string;
        login?: string;
        name?: string;
      }[] = (await service.sources.ghAccounts()).map((account) => ({
        source: "gh-cli",
        host: account.host,
        login: account.login,
      }));
      for (const name of ["GH_TOKEN", "GITHUB_TOKEN"])
        if (readEnvToken(name))
          rows.push({ source: "env", host: "github.com", name });
      return rows;
    },
  },
  {
    method: "GET",
    path: "github/secrets",
    role: "MEMBER",
    target: "workspace",
    handle: async (service, call) => {
      const secrets = await service.sources.store.listSecrets(call.caller);
      return Promise.all(
        secrets.map(async (secret) => ({
          secretId: secret.secret_ref,
          host: secret.host,
          kind: secret.kind,
          accountLogin: secret.account_login,
          workspaces: await service.workspacesUsing(secret.secret_ref),
        })),
      );
    },
  },
  {
    method: "POST",
    path: "github/grants",
    role: "MEMBER",
    target: "workspace",
    handle: grantFor,
  },
  {
    method: "GET",
    path: "github/app/installations",
    role: "ADMIN",
    target: "workspace",
    hostedOnly: true,
    handle: appInstallations,
  },
  {
    method: "GET",
    path: "github/webhooks",
    role: "ADMIN",
    target: "workspace",
    hostedOnly: true,
    handle: webhookEndpoints,
  },
  {
    method: "POST",
    path: "github/webhooks/rotate",
    role: "ADMIN",
    target: "workspace",
    hostedOnly: true,
    handle: rotateWebhook,
  },
  {
    method: "GET",
    path: "github/connections/:connectionId/installations",
    role: "MEMBER",
    target: "workspace",
    handle: installations,
  },
  {
    method: "GET",
    path: "github/connections/:connectionId/repositories",
    role: "ADMIN",
    target: "workspace",
    handle: repositories,
  },
  {
    method: "GET",
    path: "github/connections/:connectionId/repositories/:githubRepoId/preview",
    role: "ADMIN",
    target: "projectQuery",
    handle: async (service, call) => {
      const connection = await service.connection(
        call.workspaceId,
        call.params.connectionId,
      );
      if (!connection)
        throw new GitHubError(
          "CONNECTION_NOT_FOUND",
          "No connection with this id.",
        );
      return service.preview({
        workspaceId: call.workspaceId,
        projectId: call.query.get("projectId")!,
        connection,
        githubRepoId: Number(call.params.githubRepoId),
      });
    },
  },
  {
    method: "POST",
    path: "github/repositories/:repositoryId/resume-tracking",
    role: "ADMIN",
    target: "repository",
    handle: async (service, call) => ({
      resumed: await service.resumeTracking(call.params.repositoryId),
    }),
  },
  {
    method: "POST",
    path: "github/repositories/:repositoryId/sync",
    role: "ADMIN",
    target: "repository",
    handle: async (service, call) => {
      void service.scheduler.runNow(call.params.repositoryId, true);
      return { queued: true };
    },
  },
  {
    method: "GET",
    path: "github/repositories/:repositoryId/differences",
    role: "ADMIN",
    target: "repository",
    handle: async (service, call) => ({
      differing: await service.differences(call.params.repositoryId),
    }),
  },
  {
    method: "POST",
    path: "github/repositories/:repositoryId/mode-switch",
    role: "ADMIN",
    target: "repository",
    handle: async (service, call) => {
      const keep = text(call.body.keep);
      if (keep !== "LOCAL" && keep !== "REMOTE")
        throw new GitHubError("INVALID_INPUT", "keep is LOCAL or REMOTE.");
      await service.recordModeSwitch(call.params.repositoryId, keep);
      return { recorded: true };
    },
  },
  {
    method: "POST",
    path: "github/projects/:projectId/status-holds/:statusId/confirm",
    role: "ADMIN",
    target: "project",
    handle: async (service, call) => ({
      queued: await service.confirmStatusHold(
        call.params.projectId,
        call.params.statusId,
      ),
    }),
  },
  {
    method: "GET",
    path: "github/status",
    role: "MEMBER",
    target: "workspace",
    handle: async (service, call) => {
      const driveId = call.query.get("primaryDriveId");
      const result = await service.status(
        call.workspaceId,
        async (projectId) =>
          (!driveId ||
            (await service.primaryProject(
              call.workspaceId,
              driveId,
              projectId,
            ))) &&
          (await service.canReadProject(projectId, call.caller, call.role)),
      );
      // Connection setup belongs to the operator. A project view must not
      // include workspace-wide credentials or other projects' connections.
      return driveId
        ? { ...result, connections: [], deviceFlow: false }
        : result;
    },
  },
  {
    method: "GET",
    path: "github/issues/:issueId",
    role: "GUEST",
    target: "issue",
    handle: (service, call) => service.pushState(call.params.issueId),
  },
  {
    method: "POST",
    path: "github/issues/:issueId/refresh",
    role: "MEMBER",
    target: "issue",
    handle: async (service, call) => {
      await service.refreshIssue(call.params.issueId);
      return { queued: true };
    },
  },
  {
    method: "POST",
    path: "github/issues/:issueId/retry",
    role: "MEMBER",
    target: "issue",
    handle: async (service, call) => {
      await service.push.retry(
        call.params.issueId,
        text(call.body.commentId) || undefined,
      );
      return { queued: true };
    },
  },
  {
    method: "GET",
    path: "github/issues/:issueId/timeline",
    role: "GUEST",
    target: "issue",
    handle: timeline,
  },
  {
    method: "GET",
    path: "github/files/:opaqueId",
    role: "GUEST",
    target: "file",
    handle: resolveFile,
  },
  {
    method: "GET",
    path: "github/issues",
    role: "MEMBER",
    target: "projectQuery",
    handle: untrackedGitHubIssues,
  },
  {
    method: "GET",
    path: "github/issue",
    role: "MEMBER",
    target: "githubIssue",
    handle: async (service, call) => {
      const { issue: githubIssue } = await readGitHubIssue(service, call);
      return {
        title: githubIssue.title,
        description: parse(
          githubIssue.body,
          bodyContextOf((await service.workspace(call.workspaceId))!),
        ),
        labels: githubIssue.labels.map((label) => label.name),
        assignees: (githubIssue.assignees ?? []).map((login) => login.login),
        state: githubIssueStateOf(githubIssue),
      };
    },
  },
  {
    method: "POST",
    path: "github/issue/prepare",
    role: "MEMBER",
    target: "githubIssue",
    handle: prepareGitHubIssue,
  },
];

const handles: ScopedRouteHandle[] = [];

/** Registers every route once per process; a second call replaces the first's. */
export function registerRoutes(
  http: IHttpScope,
  service: () => Promise<GithubSyncService>,
): void {
  for (const handle of handles.splice(0)) handle.dispose();
  for (const spec of ROUTES) {
    const handler = (request: Request, ctx: RouteContext) =>
      serve(spec, request, ctx, service);
    handles.push(
      spec.method === "GET"
        ? http.get(spec.path, { auth: "renown" }, handler)
        : http.post(spec.path, { auth: "renown" }, handler),
    );
  }
}

/** Exposed for tests that drive the routes without a Switchboard. */
export async function serve(
  spec: RouteSpec,
  request: Request,
  ctx: Pick<RouteContext, "params" | "user">,
  service: () => Promise<GithubSyncService>,
): Promise<Response> {
  const caller = ctx.user?.address?.toLowerCase();
  if (!caller)
    return json(
      { code: "UNAUTHENTICATED", message: "Sign in to continue." },
      401,
    );
  if (clientTooOld(request.headers))
    return json({ ...tooOldDetails(), message: CLIENT_TOO_OLD_MESSAGE }, 426);
  try {
    const sync = await service();
    const url = new URL(request.url);
    const body: Body =
      spec.method === "POST"
        ? ((await request.json().catch(() => ({}))) as Body)
        : {};
    const workspaceId = await workspaceOf(
      sync,
      spec.target,
      ctx.params,
      url.searchParams,
      body,
    );
    const role = workspaceId ? await sync.roleOf(workspaceId, caller) : null;
    if (!workspaceId || !role)
      return json({ code: "NOT_FOUND", message: "Not found." }, 404);
    const projectId = await projectOfTarget(
      sync,
      spec.target,
      ctx.params,
      url.searchParams,
      body,
    );
    const primaryId = url.searchParams.get("primaryDriveId");
    if (primaryId !== null) {
      const status = spec.path === "github/status";
      const run = spec.path === "github/repositories/:repositoryId/sync";
      if (
        (!status && !run) ||
        !(await sync.primaryDrive(workspaceId, primaryId)) ||
        (run &&
          (!projectId ||
            !(await sync.primaryProject(workspaceId, primaryId, projectId))))
      )
        return json({ code: "NOT_FOUND", message: "Not found." }, 404);
    }
    if (projectId && !(await sync.canReadProject(projectId, caller, role)))
      return json({ code: "NOT_FOUND", message: "Not found." }, 404);
    if (RANK[role] < RANK[spec.role])
      return json(
        {
          code: "FORBIDDEN",
          message: `This needs the ${spec.role} role.`,
          requiredRole: spec.role,
        },
        403,
      );
    if ((spec.desktopOnly && !isDesktop()) || (spec.hostedOnly && isDesktop()))
      return json({ code: "NOT_FOUND", message: "Not found." }, 404);
    sync.scheduler.noteActivity(workspaceId);
    const result = await spec.handle(sync, {
      caller,
      role,
      workspaceId,
      params: ctx.params,
      query: url.searchParams,
      body,
    });
    return json(result, 200);
  } catch (error) {
    return failure(error);
  }
}

/** The project a route's target lives in, for the restricted-project check. */
async function projectOfTarget(
  service: GithubSyncService,
  target: Target,
  params: Record<string, string>,
  query: URLSearchParams,
  body: Body,
): Promise<string | undefined> {
  if (target === "project") return params.projectId;
  if (target === "githubIssue")
    return (
      await service.tables.binding(
        text(body.repositoryId) || query.get("repositoryId") || "",
      )
    )?.projectId;
  if (target === "projectQuery") return query.get("projectId") ?? undefined;
  if (target === "repository")
    return (await service.tables.binding(params.repositoryId))?.projectId;
  if (target === "issue" || target === "file") {
    const issueId =
      target === "issue"
        ? params.issueId
        : (
            await service.tables.db
              .selectFrom("attachment_links")
              .select("document_id")
              .where("id", "=", params.opaqueId)
              .executeTakeFirst()
          )?.document_id;
    return issueId
      ? issueOf(await service.ports.read(issueId))?.projectId
      : undefined;
  }
  return undefined;
}

async function workspaceOf(
  service: GithubSyncService,
  target: Target,
  params: Record<string, string>,
  query: URLSearchParams,
  body: Body,
): Promise<string | undefined> {
  if (target === "project") return service.workspaceOfProject(params.projectId);
  if (target === "repository")
    return service.workspaceOfRepository(params.repositoryId);
  if (target === "issue") return service.workspaceOfIssue(params.issueId);
  if (target === "file") {
    const row = await service.tables.db
      .selectFrom("attachment_links")
      .select("document_id")
      .where("id", "=", params.opaqueId)
      .executeTakeFirst();
    return row ? service.workspaceOfIssue(row.document_id) : undefined;
  }
  if (target === "projectQuery") {
    const projectId = query.get("projectId");
    return projectId ? service.workspaceOfProject(projectId) : undefined;
  }
  return text(body.workspaceId) || query.get("workspaceId") || undefined;
}

function failure(error: unknown): Response {
  if (error instanceof RateLimited)
    return json(
      {
        code: "RATE_LIMITED",
        message: error.message,
        retryAfter: Math.max(
          1,
          Math.ceil((error.until.getTime() - Date.now()) / 1000),
        ),
      },
      429,
    );
  if (error instanceof Unauthorized)
    return json(
      { code: "RECONNECT_NEEDED", message: "Reconnect GitHub to continue." },
      409,
    );
  if (error instanceof GitHubError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "FORBIDDEN"
          ? 403
          : error.code === "GITHUB_UNAVAILABLE"
            ? 502
            : 400;
    return json({ code: error.code, message: error.message }, status);
  }
  return json(
    { code: "GITHUB_UNAVAILABLE", message: "GitHub sync couldn't do that." },
    500,
  );
}

function json(body: unknown, status: number): Response {
  return Response.json(body ?? null, { status });
}

// ---- Handlers ----

/** `POST tokens`: checks a pasted token with `GET /user` and a repository read, stores it, grants it. */
async function pasteToken(service: GithubSyncService, call: Call) {
  const host = text(call.body.host).toLowerCase() || "github.com";
  const token = text(call.body.token);
  if (!token || /\s/.test(token))
    throw new GitHubError("INVALID_INPUT", "Paste a token.");
  await assertSecretRefAllowed("paste", host, service.sources.http.resolveHost);
  const client = service.sources.clientForToken(host, token);
  const user = await client.get<{ login?: string; id?: number }>(
    "/user",
    undefined,
    {
      budget: "interactive",
    },
  );
  if (user.status !== 200 || !user.body?.login || user.body.id == null)
    throw new GitHubError("INVALID_INPUT", "GitHub didn't accept that token.");
  const repos = await client.get<unknown[]>(
    "/user/repos",
    { per_page: 1 },
    { budget: "interactive" },
  );
  if (repos.status !== 200)
    throw new GitHubError(
      "INVALID_INPUT",
      "That token can't read repositories.",
    );
  const secret = await service.sources.store.putSecret({
    ownerAddress: call.caller,
    host,
    kind: "PERSONAL_TOKEN",
    accountLogin: user.body.login,
    githubUserId: user.body.id,
    accessToken: token,
  });
  const grant = await service.sources.store.createGrant({
    callerAddress: call.caller,
    secretRef: secret.secret_ref,
    host,
    kind: "PERSONAL_TOKEN",
    accountLogin: user.body.login,
    githubUserId: user.body.id,
  });
  return { grantId: grant.grant_id, accountLogin: user.body.login };
}

/**
 * `POST grants`: a grant for something the Switchboard already holds: a
 * `gh` account, an allowlisted environment token, or a secret of the
 * caller's own. The `gh` and environment sources exist only on a desktop.
 */
async function grantFor(service: GithubSyncService, call: Call) {
  const store = service.sources.store;
  const source = text(call.body.source);
  const host = text(call.body.host).toLowerCase() || "github.com";
  if (source === "gh-cli" || source === "env") {
    const login = text(call.body.login);
    const name = text(call.body.name);
    const secretRef =
      source === "gh-cli" ? `gh-cli:${host}:${login}` : `env:${name}`;
    if (source === "env" && !isEnvTokenName(name))
      throw new GitHubError(
        "ENV_NOT_ALLOWED",
        "That environment variable can't be used as a GitHub token.",
      );
    if (source === "gh-cli" && !login)
      throw new GitHubError("INVALID_INPUT", "Choose a GitHub CLI account.");
    await assertSecretRefAllowed(
      secretRef,
      host,
      service.sources.http.resolveHost,
    );
    const token =
      source === "gh-cli"
        ? await service.sources.ghToken(host, login).catch(() => {
            throw new GitHubError(
              "INVALID_INPUT",
              "GitHub CLI isn't logged in to that account.",
            );
          })
        : readEnvToken(name);
    if (!token)
      throw new GitHubError(
        "ENV_NOT_ALLOWED",
        "That environment variable isn't set.",
      );
    const user = await service.sources
      .clientForToken(host, token)
      .get<{ login?: string; id?: number }>("/user", undefined, {
        budget: "interactive",
      });
    if (user.status !== 200 || !user.body?.login || user.body.id == null)
      throw new GitHubError(
        "INVALID_INPUT",
        "GitHub didn't accept that token.",
      );
    const kind = source === "gh-cli" ? "GH_CLI" : "PERSONAL_TOKEN";
    await store.putSecret({
      secretRef,
      ownerAddress: call.caller,
      host,
      kind,
      accountLogin: user.body.login,
      githubUserId: user.body.id,
    });
    service.sources.forget(secretRef);
    const grant = await store.createGrant({
      callerAddress: call.caller,
      secretRef,
      host,
      kind,
      accountLogin: user.body.login,
      githubUserId: user.body.id,
    });
    return { grantId: grant.grant_id, accountLogin: user.body.login };
  }
  if (call.body.installationId !== undefined)
    return installationGrant(service, call, host);
  const secretId = text(call.body.secretId);
  if (secretId) {
    const secret = await store.getSecret(secretId);
    if (!secret || secret.owner_address !== call.caller)
      throw new GitHubError(
        "GRANT_NOT_FOUND",
        "The GitHub sign-in didn't finish. Try again.",
      );
    const grant = await store.createGrant({
      callerAddress: call.caller,
      secretRef: secret.secret_ref,
      host: secret.host,
      kind: secret.kind,
      accountLogin: secret.account_login,
      githubUserId:
        secret.github_user_id == null ? null : Number(secret.github_user_id),
    });
    return { grantId: grant.grant_id, accountLogin: secret.account_login };
  }
  throw new GitHubError("INVALID_INPUT", "Choose a GitHub account.");
}

/**
 * `POST grants {installationId}`: an admin's grant on one installation of
 * the team's app. The secret holds no token: the private key stays in the
 * environment and the source mints installation tokens from it.
 */
async function installationGrant(
  service: GithubSyncService,
  call: Call,
  host: string,
) {
  if (isDesktop()) throw new GitHubError("NOT_FOUND", "Not found.");
  if (RANK[call.role] < RANK.ADMIN)
    throw new GitHubError("FORBIDDEN", "Only an admin adds an installation.");
  const installationId = Number(call.body.installationId);
  if (!Number.isSafeInteger(installationId) || installationId <= 0)
    throw new GitHubError("INVALID_INPUT", "Choose an installation.");
  const secretRef = installationRef(installationId);
  await assertSecretRefAllowed(
    secretRef,
    host,
    service.sources.http.resolveHost,
  );
  const found = (await listInstallations(service.sources.appClient(host))).find(
    (item) => item.installationId === installationId,
  );
  if (!found)
    throw new GitHubError("NOT_FOUND", "No installation with this id.");
  const store = service.sources.store;
  await store.putSecret({
    secretRef,
    ownerAddress: call.caller,
    host,
    kind: "APP_INSTALLATION",
    accountLogin: found.accountLogin,
    githubUserId: null,
  });
  service.sources.forget(secretRef);
  const grant = await store.createGrant({
    callerAddress: call.caller,
    secretRef,
    host,
    kind: "APP_INSTALLATION",
    accountLogin: found.accountLogin,
    githubUserId: null,
  });
  return { grantId: grant.grant_id, accountLogin: found.accountLogin };
}

/** `GET app/installations`: the installations of the team's app, with their repository counts. */
async function appInstallations(service: GithubSyncService, call: Call) {
  const host = text(call.query.get("host")).toLowerCase() || "github.com";
  await assertSecretRefAllowed("app", host, service.sources.http.resolveHost);
  const installations = await listInstallations(
    service.sources.appClient(host),
  );
  return Promise.all(
    installations.map(async (item) => ({
      installationId: item.installationId,
      accountLogin: item.accountLogin,
      repositoryCount: await service.sources
        .installationClient(item.installationId, host)
        .get<{ total_count?: number }>(
          "/installation/repositories",
          { per_page: 1 },
          { budget: "interactive" },
        )
        .then((response) =>
          response.status === 200 ? (response.body.total_count ?? null) : null,
        )
        .catch(() => null),
    })),
  );
}

/** `GET webhooks`: the app endpoint's URL and each hand-made repository endpoint of this workspace. */
async function webhookEndpoints(service: GithubSyncService, call: Call) {
  const endpoints = service.webhooks;
  if (!endpoints) return [];
  const mine = (await service.tables.bindings()).filter(
    (binding) => binding.workspaceId === call.workspaceId,
  );
  const delivered = async (repositoryIds: string[]) => {
    const times: number[] = [];
    for (const id of repositoryIds) {
      const at = await service.tables.lastDelivery(id);
      if (at) times.push(at.getTime());
    }
    return times.length ? new Date(Math.max(...times)).toISOString() : null;
  };
  const rows = [
    {
      key: APP_ENDPOINT,
      url: (await endpoints.endpointFor(APP_ENDPOINT)).url,
      lastDeliveryAt: await delivered(mine.map((item) => item.repositoryId)),
    },
  ];
  for (const endpoint of await endpoints.list()) {
    const binding = mine.find(
      (item) => repoEndpoint(item.repositoryId) === endpoint.key,
    );
    if (binding)
      rows.push({
        key: endpoint.key,
        url: endpoint.url,
        lastDeliveryAt: await delivered([binding.repositoryId]),
      });
  }
  return rows;
}

/** `POST webhooks/rotate {key}`: revokes the endpoint and makes a new one; also makes a repository's first. */
async function rotateWebhook(service: GithubSyncService, call: Call) {
  const endpoints = service.webhooks;
  const key = text(call.body.key);
  const repositoryId = key.startsWith("repo:") ? key.slice(5) : null;
  const known =
    key === APP_ENDPOINT ||
    (repositoryId != null &&
      (await service.workspaceOfRepository(repositoryId)) === call.workspaceId);
  if (!endpoints || !known)
    throw new GitHubError("NOT_FOUND", "No webhook endpoint with this key.");
  await endpoints.revoke(key);
  const made = await endpoints.endpointFor(key);
  return { key, url: made.url, lastDeliveryAt: null };
}

/** The installations an `APP_USER` token reaches; **Check again** skips the 60 s cache. */
async function installations(service: GithubSyncService, call: Call) {
  const connection = await service.connection(
    call.workspaceId,
    call.params.connectionId,
  );
  if (
    !connection ||
    (connection.ownerAddress.toLowerCase() !== call.caller &&
      RANK[call.role] < RANK.ADMIN)
  )
    throw new GitHubError(
      "CONNECTION_NOT_FOUND",
      "No connection with this id.",
    );
  const key = `${call.workspaceId}:${connection.id}`;
  const cached = installationsCache.get(key);
  const now = service.clock.nowMs();
  if (
    cached &&
    call.query.get("refresh") !== "true" &&
    now - cached.at < INSTALLATIONS_CACHE_MS
  )
    return cached.value;
  const client = await service.sources.client(connection.secretRef);
  const response = await client.get<{
    installations?: { id: number; account?: { login: string } }[];
  }>("/user/installations", undefined, { budget: "interactive" });
  const list = (response.body?.installations ?? []).map((item) => ({
    installationId: item.id,
    accountLogin: item.account?.login ?? "",
  }));
  const value = {
    installations: list,
    installLink: list.length
      ? null
      : `https://github.com/apps/${appSlug() || "issueyard"}/installations/new`,
  };
  installationsCache.set(key, { at: now, value });
  return value;
}

type RepoJson = {
  id: number;
  owner: { login: string };
  name: string;
  private: boolean;
  has_issues: boolean;
};

/** The repository picker: an installation's repositories, or the token's own for other kinds. */
async function repositories(service: GithubSyncService, call: Call) {
  const connection = await service.connection(
    call.workspaceId,
    call.params.connectionId,
  );
  if (!connection)
    throw new GitHubError(
      "CONNECTION_NOT_FOUND",
      "No connection with this id.",
    );
  const client = await service.sources.client(connection.secretRef);
  const page = Number(call.query.get("cursor") ?? 1) || 1;
  const installationId = call.query.get("installationId");
  const response = installationId
    ? await client.get<{ repositories: RepoJson[] }>(
        `/user/installations/${Number(installationId)}/repositories`,
        { per_page: 100, page },
        { budget: "interactive" },
      )
    : await client.get<RepoJson[]>(
        "/user/repos",
        { per_page: 100, page, sort: "full_name" },
        { budget: "interactive" },
      );
  if (response.status !== 200)
    throw new GitHubError(
      "GITHUB_UNAVAILABLE",
      `GitHub answered ${response.status}.`,
    );
  const list: RepoJson[] = Array.isArray(response.body)
    ? response.body
    : response.body.repositories;
  const query = (call.query.get("query") ?? "").toLowerCase();
  const bindings = await service.tables.bindings();
  const out = [];
  for (const repo of list) {
    const fullName = `${repo.owner.login}/${repo.name}`;
    if (query && !fullName.toLowerCase().includes(query)) continue;
    const bound = bindings.find(
      (binding) =>
        binding.workspaceId === call.workspaceId &&
        binding.githubRepoId === repo.id,
    );
    const project = bound
      ? projectOf(await service.ports.read(bound.projectId))
      : undefined;
    out.push({
      githubRepoId: repo.id,
      owner: repo.owner.login,
      name: repo.name,
      private: repo.private,
      githubIssuesEnabled: repo.has_issues,
      boundToProject: project
        ? { projectId: project.id, key: project.key }
        : null,
    });
  }
  return {
    repositories: out,
    nextCursor: response.nextPage ? String(response.nextPage) : null,
  };
}

const timelineCache = new Map<string, { at: number; value: unknown }>();

/** The GitHub tab: the GitHub issue's timeline and milestone, through the repository connection, cached 60 s. */
async function timeline(service: GithubSyncService, call: Call) {
  const issue = issueOf(await service.ports.read(call.params.issueId));
  if (!issue?.github)
    throw new GitHubError("NOT_FOUND", "No GitHub issue for this issue.");
  const now = service.clock.nowMs();
  const cached = timelineCache.get(issue.id);
  if (cached && now - cached.at < 60_000) return cached.value;
  const context = await service.repoContext(issue.github.repositoryId);
  const path = `/repos/${context.repository.owner}/${context.repository.name}/issues/${issue.github.number}`;
  const [events, githubIssue] = await Promise.all([
    context.client.get<unknown[]>(
      `${path}/timeline`,
      { per_page: 100 },
      { budget: "interactive" },
    ),
    context.client.get<{ milestone: unknown }>(path, undefined, {
      budget: "interactive",
    }),
  ]);
  const value = {
    events: events.status === 200 ? events.body : [],
    milestone:
      githubIssue.status === 200 ? (githubIssue.body.milestone ?? null) : null,
  };
  timelineCache.set(issue.id, { at: now, value });
  return value;
}

/**
 * `GET files/<opaque id>`: which issue an attachment stand-in on GitHub
 * belongs to, for a reader who can read it (08 "Body rendering"). It
 * answers where to look and never the file's bytes or hash.
 */
async function resolveFile(service: GithubSyncService, call: Call) {
  const row = await service.tables.db
    .selectFrom("attachment_links")
    .selectAll()
    .where("id", "=", call.params.opaqueId)
    .executeTakeFirst();
  const issue = row && issueOf(await service.ports.read(row.document_id));
  if (!row || !issue)
    throw new GitHubError("NOT_FOUND", "No attachment with this id.");
  const project = projectOf(await service.ports.read(issue.projectId));
  const workspace = await service.workspace(call.workspaceId);
  const attachment = (
    issue as { attachments?: { id: string; ref: string }[] }
  ).attachments?.find((item) => item.ref === row.attachment_ref);
  const number = (issue as { number?: number | null }).number;
  return {
    workspaceSlug: (workspace as { slug?: string } | undefined)?.slug ?? null,
    issueKey:
      project?.key && number != null ? `${project.key}-${number}` : null,
    issueId: issue.id,
    attachmentId: attachment?.id ?? null,
  };
}

/** The picker of **Link GitHub issue**: GitHub issues of the project's repositories that no issue tracks. */
async function untrackedGitHubIssues(service: GithubSyncService, call: Call) {
  const projectId = call.query.get("projectId")!;
  const query = (call.query.get("query") ?? "").toLowerCase();
  const out = [];
  for (const binding of await service.tables.bindings()) {
    if (binding.projectId !== projectId) continue;
    const context = await service
      .repoContext(binding.repositoryId)
      .catch(() => null);
    if (!context) continue;
    const links = await service.tables.linksOfRepo(
      binding.workspaceId,
      binding.githubRepoId,
    );
    const response = await context.client.get<GitHubIssueJson[]>(
      `/repos/${context.repository.owner}/${context.repository.name}/issues`,
      { state: "all", sort: "updated", direction: "desc", per_page: 100 },
      { budget: "interactive" },
    );
    for (const githubIssue of response.status === 200 ? response.body : []) {
      if (
        githubIssue.pull_request ||
        links.some((link) => link.number === githubIssue.number)
      )
        continue;
      if (
        query &&
        !`${githubIssue.number} ${githubIssue.title}`
          .toLowerCase()
          .includes(query)
      )
        continue;
      out.push({
        repositoryId: binding.repositoryId,
        number: githubIssue.number,
        title: githubIssue.title,
        state: githubIssueStateOf(githubIssue),
      });
    }
  }
  return out;
}

async function readGitHubIssue(service: GithubSyncService, call: Call) {
  const repositoryId =
    text(call.body.repositoryId) || call.query.get("repositoryId") || "";
  const number = Number(call.body.number ?? call.query.get("number"));
  const context = await service.repoContext(repositoryId);
  if (context.binding.workspaceId !== call.workspaceId)
    throw new GitHubError("NOT_FOUND", "No repository with this id.");
  const response = await context.client.get<GitHubIssueJson>(
    `/repos/${context.repository.owner}/${context.repository.name}/issues/${number}`,
    undefined,
    { budget: "interactive" },
  );
  if (response.status !== 200 || response.body.pull_request)
    throw new GitHubError("NOT_FOUND", "No GitHub issue with this number.");
  return { context, issue: response.body };
}

/**
 * `POST issue/prepare`: reads the GitHub issue again, creates the project labels
 * it carries and the project lacks (as the bot: only admins and the bot
 * create labels), and answers every `LINK_GITHUB_ISSUE` field but `keep`,
 * `revisionId` and `at`.
 */
async function prepareGitHubIssue(service: GithubSyncService, call: Call) {
  const { context, issue: githubIssue } = await readGitHubIssue(service, call);
  let project = projectOf(await service.ports.read(context.binding.projectId))!;
  const at = service.clock.now().toISOString();
  for (const label of githubIssue.labels)
    if (
      !project.labels.some(
        (known) => known.name.toLowerCase() === label.name.toLowerCase(),
      )
    )
      await service.ports.execute(project.id, [
        Project.actions.createLabel({
          id: generateId(),
          name: label.name.slice(0, 50),
          color: `#${(label.color || "ededed").replace(/^#/, "")}`,
          at,
        }),
      ]);
  project = projectOf(await service.ports.read(project.id))!;
  const body = bodyContextOf(context.workspace);
  const state = githubIssueStateOf(githubIssue);
  return {
    repositoryId: context.repository.id,
    githubRepoId: context.binding.githubRepoId,
    owner: context.repository.owner,
    name: context.repository.name,
    number: githubIssue.number,
    nodeId: githubIssue.node_id,
    url: githubIssue.html_url,
    state,
    stateReason: githubIssue.state_reason,
    author: githubIssue.user?.login ?? null,
    remoteUpdatedAt: githubIssue.updated_at,
    base: {
      title: githubIssue.title,
      bodyHash: remoteBodyHash(githubIssue.body, body),
      labels: githubIssue.labels.map((label) => label.name),
      assignees: (githubIssue.assignees ?? []).map((login) => login.login),
      state,
    },
    remote: {
      title: githubIssue.title,
      description: parse(githubIssue.body, body),
      labelIds: githubIssue.labels.flatMap(
        (label) =>
          project.labels.find(
            (known) => known.name.toLowerCase() === label.name.toLowerCase(),
          )?.id ?? [],
      ),
      assignees: (githubIssue.assignees ?? []).map((login) =>
        assigneeFor(login, membersOf(context.workspace)),
      ),
      statusId:
        statusForRemote(
          { state: githubIssue.state, stateReason: githubIssue.state_reason },
          project.statuses,
          state === "OPEN" ? context.repository.intakeStatusId : null,
        ) ?? context.repository.intakeStatusId,
    },
  };
}
