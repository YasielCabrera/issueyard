// Breadcrumb sources that route files name in `staticData.breadcrumb` (12 §4.2).
// They read the workspace the shell already holds, so none makes a request.
import { useMemo } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip.js";
import { paths } from "../lib/links.js";
import { useWorkspaceViews } from "../lib/workspace-shell.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { findIssue, type ProjectDocument } from "../lib/workspace.js";
import {
  ACCOUNT_SECTIONS,
  DEVICE_SECTIONS,
  MEMBER_SECTIONS,
  PROJECT_SECTIONS,
  settingsDoor,
  WORKSPACE_SECTIONS,
  type SettingsSection,
} from "../screens/settings/settings-nav.js";
import { planBySegment, plansOfIssue } from "../screens/plan/documents.js";
import { planPathSegment, planRef } from "../screens/plan/model.js";
import { keyOf } from "../screens/issue/scope.js";
import { ancestorsOf } from "../screens/issue/tree.js";
import { savedViewOf } from "../screens/views/model/view-state.js";
import { t } from "../strings/index.js";
import { Crumbs, type BreadcrumbSource, type Segment } from "./breadcrumb.js";

type Params = Record<string, string>;

function projectByKey(projects: readonly ProjectDocument[], key: string) {
  const upper = key.toUpperCase();
  return projects.find((p) => p.state.global.key.toUpperCase() === upper);
}

function projectSegment(slug: string, project: ProjectDocument): Segment {
  const key = project.state.global.key;
  return {
    id: `project:${project.header.id}`,
    text: project.state.global.name,
    href: paths.project(slug, key),
  };
}

/** The name of a saved view of the open workspace, or undefined until it arrives. */
function useViewName(viewId: string | undefined) {
  const docs = useWorkspaceViews();
  return useMemo(() => {
    if (!viewId) return undefined;
    const doc = docs.find((d) => d.header.id === viewId);
    return doc ? savedViewOf(doc)?.name : undefined;
  }, [docs, viewId]);
}

/** `Project › All` on a project's list and board, `Project › Bugs` on a saved view. */
export const ProjectViewCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  const viewName = useViewName(params.viewId);
  const project = data && projectByKey(data.projects, params.projectKey);
  if (!data || !project) return null;
  const key = project.state.global.key;
  const here = params.viewId
    ? `${paths.project(data.slug, key)}/view/${encodeURIComponent(params.viewId)}`
    : paths.project(data.slug, key);
  return (
    <Crumbs
      segments={[
        projectSegment(data.slug, project),
        {
          id: "view",
          text: params.viewId
            ? (viewName ?? t("screen.savedView"))
            : t("views.tabs.all"),
          href: here,
        },
      ]}
    />
  );
};

/** `All issues`, and `All issues › Bugs` on a workspace-scoped saved view. */
export const AllIssuesCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  const viewName = useViewName(params.viewId);
  if (!data) return null;
  const all: Segment = {
    id: "all",
    text: t("screen.allIssues"),
    href: `/${data.slug}/all`,
  };
  return (
    <Crumbs
      segments={
        params.viewId
          ? [
              all,
              {
                id: "view",
                text: viewName ?? t("screen.savedView"),
                href: `/${data.slug}/all/view/${encodeURIComponent(params.viewId)}`,
              },
            ]
          : [all]
      }
    />
  );
};

/** `My issues`. */
export const MyIssuesCrumbs: BreadcrumbSource = () => {
  const data = useOptionalWorkspace();
  if (!data) return null;
  return (
    <Crumbs
      segments={[
        { id: "my", text: t("screen.myIssues"), href: `/${data.slug}/my` },
      ]}
    />
  );
};

/**
 * `Project › IY-12 › IY-42` on the issue page (05 "Sub-issues"), with the
 * ancestors from the same lookup the panel's header uses. A provisional key
 * shows muted with the panel's tooltip, and changes in place when the
 * number arrives, since the workspace holds the issue document.
 */
export const IssueCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  if (!data) return null;
  const { issues, projects, slug } = data;
  const issue = findIssue(params.issueKey, issues, projects);
  if (!issue) return null;
  const project = projects.find(
    (p) => p.header.id === issue.state.global.projectId,
  );
  const key = keyOf({ projects }, issue);
  const ancestors = ancestorsOf(issue.header.id, issues)
    .reverse()
    .map((a): Segment => {
      const ancestorKey = keyOf({ projects }, a);
      return {
        id: a.header.id,
        text: ancestorKey,
        label: <span className="tabular-nums">{ancestorKey}</span>,
        href: paths.issue(slug, ancestorKey),
      };
    });
  const provisional = issue.state.global.number == null;
  return (
    <Crumbs
      segments={[
        ...(project ? [projectSegment(slug, project)] : []),
        ...ancestors,
        {
          id: issue.header.id,
          text: key,
          label: <CurrentKey issueKey={key} provisional={provisional} />,
          href: paths.issue(slug, key),
        },
      ]}
    />
  );
};

/** `IY-42 › P1 Plan title` on a plan page (12 §4.2). */
export const PlanCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  if (!data) return null;
  const { issues, projects, plans, slug } = data;
  const issue = findIssue(params.issueKey, issues, projects);
  if (!issue) return null;
  const key = keyOf({ projects }, issue);
  const plan = planBySegment(
    plansOfIssue(plans, issue.header.id),
    params.planNumber,
  );
  const ref = plan
    ? planRef(key, plan.state.global.number, plan.header.id).slice(
        key.length + 1,
      )
    : params.planNumber;
  return (
    <Crumbs
      segments={[
        {
          id: issue.header.id,
          text: key,
          label: <span className="tabular-nums">{key}</span>,
          href: paths.issue(slug, key),
        },
        {
          id: plan?.header.id ?? "plan",
          text: plan ? `${ref} ${plan.state.global.title}` : ref,
          href: paths.plan(
            slug,
            key,
            plan
              ? planPathSegment(plan.state.global.number, plan.header.id)
              : params.planNumber,
          ),
        },
      ]}
    />
  );
};

function CurrentKey(props: { issueKey: string; provisional: boolean }) {
  if (!props.provisional)
    return <span className="tabular-nums">{props.issueKey}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="tabular-nums text-muted-foreground" data-provisional>
          {props.issueKey}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("issue.key.provisional")}</TooltipContent>
    </Tooltip>
  );
}

const sectionLabel = (sections: SettingsSection[], section: string) =>
  sections.find((each) => each.section === section)?.label;

/**
 * `Settings › Members` on a page of the workspace door, `Account ›
 * Preferences` on one of the account door; both live under the workspace's
 * URL.
 */
export function workspaceSettingsCrumbs(section: string): BreadcrumbSource {
  const account = settingsDoor(section) === "account";
  const Source: BreadcrumbSource = () => {
    const data = useOptionalWorkspace();
    const label = sectionLabel(
      [
        ...WORKSPACE_SECTIONS,
        ...MEMBER_SECTIONS,
        ...ACCOUNT_SECTIONS,
        ...DEVICE_SECTIONS,
      ],
      section,
    );
    if (!data || !label) return null;
    return (
      <Crumbs
        segments={[
          account
            ? {
                id: "account",
                text: t("breadcrumb.account"),
                href: paths.workspaceSettings(data.slug, "preferences"),
              }
            : {
                id: "settings",
                text: t("breadcrumb.settings"),
                href: paths.workspaceSettings(data.slug),
              },
          {
            id: section,
            text: t(label),
            href: paths.workspaceSettings(data.slug, section),
          },
        ]}
      />
    );
  };
  return Source;
}

/** `Project › Settings › Labels`. */
export function projectSettingsCrumbs(section: string): BreadcrumbSource {
  const Source: BreadcrumbSource = ({ params }: { params: Params }) => {
    const data = useOptionalWorkspace();
    const project = data && projectByKey(data.projects, params.projectKey);
    const label = sectionLabel(PROJECT_SECTIONS, section);
    if (!data || !project || !label) return null;
    const key = project.state.global.key;
    return (
      <Crumbs
        segments={[
          projectSegment(data.slug, project),
          {
            id: "settings",
            text: t("breadcrumb.settings"),
            href: paths.projectSettings(data.slug, key),
          },
          {
            id: section,
            text: t(label),
            href: paths.projectSettings(data.slug, key, section),
          },
        ]}
      />
    );
  };
  return Source;
}
