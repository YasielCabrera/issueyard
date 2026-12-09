/**
 * The GitHub fields of 18: the three mutations of "Administrative
 * mutations" and `githubConflictCounts`. A mutation checks the caller's
 * membership here, lets github-sync decide what to dispatch, and writes
 * through the request's write client, which signs as the bot. No token
 * travels in an argument or a result (14 §6).
 */
import type { Action } from "document-model";
import { sql } from "kysely";
import {
  addGitHubConnection as addConnection,
  removeGitHubConnection as removeConnection,
  setMemberGitHub as setMember,
} from "../../processors/github-sync/index.js";
import { roleOf, workspaceOf, type AdminContext, type Role } from "./admin.js";
import { fail, forbidden, notFound } from "./errors.js";
import { readable, type IndexReader, type Scope } from "./reads.js";

type Execute = {
  readable: Promise<{
    job: {
      result?: {
        actions: {
          kind: string;
          code?: string;
          message?: string;
          reason?: string;
        }[];
      };
    };
  }>;
};

async function member(
  context: AdminContext,
  workspaceId: string,
): Promise<Role> {
  const workspace = await workspaceOf(context, workspaceId);
  const role = await roleOf(context, workspace.state);
  if (role === null) return notFound("workspace");
  if (role === "GUEST") return forbidden("MEMBER");
  return role;
}

function dispatcher(context: AdminContext) {
  return async (documentId: string, actions: Action[]) => {
    const write = (await context.clients.write.execute(
      documentId,
      "main",
      actions,
    )) as unknown as Execute;
    const { job } = await write.readable;
    const rejected = job.result?.actions.find(
      (action) => action.kind !== "applied",
    );
    if (rejected?.kind === "reducer-error")
      fail(
        rejected.code ?? "INVALID_INPUT",
        rejected.message ?? "The change was refused.",
      );
    if (rejected)
      fail("FORBIDDEN", rejected.reason ?? "The change was denied.", {
        requiredRole: "BOT",
      });
  };
}

/** github-sync's typed refusals keep their code (18 "Errors"). */
async function coded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (
      typeof code === "string" &&
      error instanceof Error &&
      !("extensions" in error)
    )
      fail(code, error.message);
    throw error;
  }
}

export async function addGitHubConnection(
  context: AdminContext,
  input: { workspaceId: string; id: string; grantId: string },
) {
  const role = await member(context, input.workspaceId);
  return coded(() =>
    addConnection(dispatcher(context), {
      ...input,
      caller: context.caller,
      role,
    }),
  );
}

export async function removeGitHubConnection(
  context: AdminContext,
  input: { workspaceId: string; id: string },
) {
  const role = await member(context, input.workspaceId);
  return coded(() =>
    removeConnection(dispatcher(context), {
      ...input,
      caller: context.caller,
      role,
    }),
  );
}

export async function setMemberGitHub(
  context: AdminContext,
  input: {
    workspaceId: string;
    address?: string | null;
    connectionId?: string | null;
  },
) {
  const role = await member(context, input.workspaceId);
  return coded(() =>
    setMember(dispatcher(context), { ...input, caller: context.caller, role }),
  );
}

/** Per project and repository: the linked issues the caller can read, and how many are in conflict. */
export async function githubConflictCounts(
  db: IndexReader,
  scope: Scope,
  projectIds: readonly string[] | null | undefined,
) {
  let query = db
    .selectFrom("issues")
    .select([
      "issues.project_id as projectId",
      "issues.github_repo as githubRepo",
      sql<number>`count(*)`.as("linked"),
      sql<number>`count(*) filter (where issues.has_conflict)`.as("conflicts"),
    ])
    .where("issues.github_repo", "is not", null)
    .where(readable(scope, "issues", "id"));
  if (projectIds?.length)
    query = query.where("issues.project_id", "in", projectIds);
  const rows = await query
    .groupBy(["issues.project_id", "issues.github_repo"])
    .orderBy("issues.project_id")
    .orderBy("issues.github_repo")
    .execute();
  return rows.map((row) => ({
    projectId: row.projectId,
    githubRepo: row.githubRepo!,
    linked: Number(row.linked),
    conflicts: Number(row.conflicts),
  }));
}
