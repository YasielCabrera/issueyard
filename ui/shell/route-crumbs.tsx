// The breadcrumb forms of the screens that exist at M1 and M2 (12 §4.2). Each
// route file names one of these in `staticData.breadcrumb`. They read the
// workspace the shell already holds, so no form makes a request of its own.
import { useMemo } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip.js";
import { paths } from "../lib/links.js";
import { useWorkspaceViews } from "../lib/workspace-shell.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { findTicket, type ProjectDocument } from "../lib/workspace.js";
import {
  ACCOUNT_SECTIONS,
  PROJECT_SECTIONS,
  WORKSPACE_SECTIONS,
} from "../screens/settings/settings-nav.js";
import { planBySegment, plansOfTicket } from "../screens/plan/documents.js";
import { planPathSegment, planRef } from "../screens/plan/model.js";
import { keyOf } from "../screens/ticket/scope.js";
import { ancestorsOf } from "../screens/ticket/tree.js";
import { savedViewOf } from "../screens/views/model/view-state.js";
import { t, type MessageKey } from "../strings/index.js";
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

/** `All tickets`, and `All tickets › Bugs` on a workspace-scoped saved view. */
export const AllTicketsCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  const viewName = useViewName(params.viewId);
  if (!data) return null;
  const all: Segment = {
    id: "all",
    text: t("screen.allTickets"),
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

/** `My tickets`. */
export const MyTicketsCrumbs: BreadcrumbSource = () => {
  const data = useOptionalWorkspace();
  if (!data) return null;
  return (
    <Crumbs
      segments={[
        { id: "my", text: t("screen.myTickets"), href: `/${data.slug}/my` },
      ]}
    />
  );
};

/**
 * `Project › IY-12 › IY-42` on the ticket page (05 "Sub-tickets"), with the
 * ancestors from the same lookup the panel's header uses. A provisional key
 * shows muted with the panel's tooltip, and changes in place when the
 * number arrives, since the workspace holds the ticket document.
 */
export const TicketCrumbs: BreadcrumbSource = ({
  params,
}: {
  params: Params;
}) => {
  const data = useOptionalWorkspace();
  if (!data) return null;
  const { tickets, projects, slug } = data;
  const ticket = findTicket(params.ticketKey, tickets, projects);
  if (!ticket) return null;
  const project = projects.find(
    (p) => p.header.id === ticket.state.global.projectId,
  );
  const key = keyOf({ projects }, ticket);
  const ancestors = ancestorsOf(ticket.header.id, tickets)
    .reverse()
    .map((a): Segment => {
      const ancestorKey = keyOf({ projects }, a);
      return {
        id: a.header.id,
        text: ancestorKey,
        label: <span className="tabular-nums">{ancestorKey}</span>,
        href: paths.ticket(slug, ancestorKey),
      };
    });
  const provisional = ticket.state.global.number == null;
  return (
    <Crumbs
      segments={[
        ...(project ? [projectSegment(slug, project)] : []),
        ...ancestors,
        {
          id: ticket.header.id,
          text: key,
          label: <CurrentKey ticketKey={key} provisional={provisional} />,
          href: paths.ticket(slug, key),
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
  const { tickets, projects, plans, slug } = data;
  const ticket = findTicket(params.ticketKey, tickets, projects);
  if (!ticket) return null;
  const key = keyOf({ projects }, ticket);
  const plan = planBySegment(
    plansOfTicket(plans, ticket.header.id),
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
          id: ticket.header.id,
          text: key,
          label: <span className="tabular-nums">{key}</span>,
          href: paths.ticket(slug, key),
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

function CurrentKey(props: { ticketKey: string; provisional: boolean }) {
  if (!props.provisional)
    return <span className="tabular-nums">{props.ticketKey}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="tabular-nums text-muted-foreground" data-provisional>
          {props.ticketKey}
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("ticket.key.provisional")}</TooltipContent>
    </Tooltip>
  );
}

const sectionLabel = (
  sections: [string, MessageKey][],
  section: string | undefined,
) => sections.find(([s]) => s === section)?.[1];

/** `Settings › Members`, also for the account pages that live under workspace settings. */
export function workspaceSettingsCrumbs(section: string): BreadcrumbSource {
  const Source: BreadcrumbSource = () => {
    const data = useOptionalWorkspace();
    const label = sectionLabel(
      [...WORKSPACE_SECTIONS, ...ACCOUNT_SECTIONS],
      section,
    );
    if (!data || !label) return null;
    return (
      <Crumbs
        segments={[
          {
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
