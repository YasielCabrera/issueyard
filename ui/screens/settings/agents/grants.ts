// What an agent may do, as Account → Your agents says it.
import { t } from "../../../strings/index.js";
import type {
  AgentGrant,
  GrantableWorkspace,
  GrantState,
  MyAgents,
} from "./api.js";

const list = new Intl.ListFormat("en", { type: "conjunction" });
export const namesList = (names: string[]) => list.format(names);

export const newGrant = (workspaceId: string): AgentGrant => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
  projectIds: null,
});

export const grantOf = (grant: GrantState): AgentGrant => ({
  workspaceId: grant.workspaceId,
  access: grant.access,
  mayPostToGitHub: grant.mayPostToGitHub,
  defaultProjectId: grant.defaultProjectId,
  projectIds: grant.projectIds,
});

/**
 * By name. The Switchboard answers in no fixed order, so without this a row
 * could move when its own switch is used.
 */
export function inOrder({ workspaces, agents }: MyAgents): MyAgents {
  const sorted = [...workspaces].sort((a, b) => a.name.localeCompare(b.name));
  const place = new Map(sorted.map(({ id }, index) => [id, index]));
  const placeOf = (grant: GrantState) =>
    place.get(grant.workspaceId) ?? sorted.length;
  return {
    workspaces: sorted,
    agents: agents
      .map((agent) => ({
        ...agent,
        grants: [...agent.grants].sort(
          (a, b) =>
            placeOf(a) - placeOf(b) ||
            a.workspaceId.localeCompare(b.workspaceId),
        ),
      }))
      .sort(
        (a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id),
      ),
  };
}

export const isLive = (grant: GrantState) => grant.revokedAt === null;

/** An agent that can only view writes nothing, so its GitHub switch has no effect. */
export const postsToGitHub = (
  grant: Pick<AgentGrant, "access" | "mayPostToGitHub">,
) => grant.access === "issues" && grant.mayPostToGitHub;

export const accessLabel = (access: AgentGrant["access"]) =>
  t(
    access === "issues"
      ? "settings.agents.access.issues"
      : "settings.agents.access.readOnly",
  );

export function projectsLabel(
  projectIds: AgentGrant["projectIds"],
  projects: GrantableWorkspace["projects"],
): string {
  if (!projectIds) return t("settings.agents.projects.all");
  const only =
    projectIds.length === 1
      ? projects.find((project) => project.id === projectIds[0])
      : undefined;
  return (
    only?.name ??
    t("settings.agents.projects.some", { count: projectIds.length })
  );
}

/** One line for an agent's live grants, such as "Can edit issues in Acme and Beta". */
export function accessSummary(
  grants: GrantState[],
  workspaces: GrantableWorkspace[],
): string {
  const count = grants.length;
  const [first] = grants;
  if (!first) return "";
  const posts = postsToGitHub(first);
  if (
    grants.some(
      (grant) =>
        grant.access !== first.access || postsToGitHub(grant) !== posts,
    )
  )
    return t("settings.myAgents.summary.different", { count });

  const found = grants.map((grant) =>
    workspaces.find((workspace) => workspace.id === grant.workspaceId),
  );
  const names = found.flatMap((workspace) => workspace?.name ?? []);
  const where =
    count === 1 && !found[0]
      ? t("settings.myAgents.summary.unknownWorkspace")
      : count > 2 || names.length < count
        ? t("settings.myAgents.summary.workspaces", { count })
        : namesList(names);
  const what = grants.every((grant) => !grant.projectIds)
    ? t("settings.myAgents.summary.issues")
    : count === 1
      ? projectsLabel(first.projectIds, found[0]?.projects ?? [])
      : t("settings.myAgents.summary.someProjects");
  const access = t("settings.myAgents.summary", {
    access: first.access,
    what,
    where,
  });
  return posts ? t("settings.myAgents.summary.github", { access }) : access;
}
