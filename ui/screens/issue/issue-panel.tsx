import { useDispatch } from "../../lib/reactor.js";
import { useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import type { Dispatch } from "../../lib/dispatch.js";
import type { RefResult } from "../../lib/index-api.js";
import { paths, useGo, withIssue } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  findIssue,
  type IssueAction,
  type IssueDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { useIssueOperations } from "./activity-view.js";
import { useNewIssue } from "./new-issue-host.js";
import { keyOf, type IssueScope } from "./scope.js";
import { IssueDetail } from "./issue-detail.js";
import { useIssueWriter } from "./writer.js";

/** The scope of one issue of the current workspace. */
export function useIssueScope(issue: IssueDocument): IssueScope {
  const data = useWorkspace();
  const [live, dispatch] = useDispatch(issue);
  const document = live ?? issue;
  return {
    issue: document,
    dispatch: dispatch,
    project: data.projects.find(
      (p) => p.header.id === document.state.global.projectId,
    ),
    projects: data.projects,
    issues: data.issues,
    plans: data.plans,
    workspace: data.workspace,
    slug: data.slug,
    driveId: data.driveId,
    folders: data.folders,
    me: data.me,
    role: data.role,
    roleFor: data.roleFor,
    writer: useIssueWriter(),
    api: useIndexApi(),
  };
}

/** A key that matches no local issue: what the index says of it (06: "IY-42 was deleted"). */
function useRemoteRef(ref: string | undefined, found: boolean) {
  const api = useIndexApi();
  const { workspace } = useWorkspace();
  const [result, setResult] = useState<RefResult>();
  useEffect(() => {
    if (!ref || found || !api) return;
    let current = true;
    api.resolveRef({ workspaceId: workspace.header.id, ref }).then(
      (r) => current && setResult(r),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, ref, found, workspace.header.id]);
  return found ? undefined : result;
}

/** "Issue not found", or "IY-42 was deleted" (06 "Issue open mode"). */
export function IssueMissing(props: {
  refText: string;
  deleted: boolean;
  action?: ReactNode;
}) {
  return (
    <EmptyState
      art="lost"
      size="md"
      title={
        props.deleted
          ? t("issue.deleted", { key: props.refText })
          : t("issue.notFound")
      }
      description={
        props.deleted ? t("issue.deleted.body") : t("issue.notFound.body")
      }
      action={props.action}
    />
  );
}

/** The detail of a resolved issue with its operations, order preference and new-issue links. */
export function ResolvedIssue(props: {
  issue: IssueDocument;
  container: "panel" | "page";
  wide?: boolean;
  onClose?: () => void;
  onExpand?: (key: string) => void;
  onDeleted?: () => void;
}) {
  const scope = useIssueScope(props.issue);
  const operations = useIssueOperations(props.issue.header.id);
  const { preferences, set } = useAccountPreferences();
  const open = useNewIssue();
  return (
    <IssueDetail
      scope={scope}
      container={props.container}
      wide={props.wide}
      operations={operations}
      activityOrder={preferences["issue.activityOrder"] ?? "oldest"}
      onActivityOrderChange={(order) => void set("issue.activityOrder", order)}
      onClose={props.onClose}
      onExpand={
        props.onExpand
          ? () => props.onExpand!(keyOf(scope, scope.issue))
          : undefined
      }
      onCreateRelated={(prefill) =>
        open({ ...prefill, projectId: scope.issue.state.global.projectId })
      }
      onDeleted={props.onDeleted}
    />
  );
}

/**
 * The side panel (05 "Issue detail layout", 12 §4.3): `?issue=` on any
 * workspace screen opens it, 720 px at the end edge over the view. Escape
 * closes it when focus isn't in a field or picker; a click outside closes it.
 */
export function IssuePanelHost() {
  const location = useRouterState({ select: (s) => s.location });
  const ref = new URLSearchParams(location.searchStr).get("issue") ?? undefined;
  const { issues, projects, workspace } = useWorkspace();
  const go = useGo();
  const panel = useRef<HTMLDivElement>(null);
  const issue = ref ? findIssue(ref, issues, projects) : undefined;
  const remote = useRemoteRef(ref, issue !== undefined);
  const current = `${location.pathname}${location.searchStr}`;
  const close = () => go(withIssue(current, undefined));
  const { slug } = useWorkspace();
  const canonical = issue ? keyOf({ projects }, issue) : undefined;

  useEffect(() => {
    if (ref && canonical && canonical !== ref)
      go(withIssue(current, canonical), { replace: true });
  }, [ref, canonical, current, go]);

  useEffect(() => {
    if (!ref) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable], [role=dialog][aria-modal=true], [data-radix-popper-content-wrapper]",
        )
      )
        return;
      close();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!panel.current || !target || panel.current.contains(target)) return;
      if (
        (target as HTMLElement).closest?.(
          "[data-radix-popper-content-wrapper], [role=dialog], [data-sonner-toaster]",
        )
      )
        return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  });

  if (!ref) return null;
  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="false"
      aria-label={canonical ?? ref}
      data-slot="issue-panel"
      className="fixed inset-y-0 end-0 z-40 w-[720px] max-w-[92vw] overflow-y-auto bg-card px-8 pb-5 text-card-foreground elevation-side-panel motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:fade-in-0 motion-safe:duration-250"
    >
      {issue ? (
        <ResolvedIssue
          key={issue.header.id}
          issue={issue}
          container="panel"
          onClose={close}
          onExpand={(key) => go(paths.issue(slug, key))}
          onDeleted={close}
        />
      ) : (
        <div className="flex h-full flex-col">
          <div className="flex h-12 items-center justify-end">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("issue.close")}
              onClick={close}
            >
              <X aria-hidden />
            </Button>
          </div>
          <IssueMissing
            refText={remote?.key ?? ref}
            deleted={remote?.kind === "DELETED"}
          />
        </div>
      )}
    </div>
  );
}

/** Whether the viewport is at least `px` wide. */
function useMinWidth(px: number) {
  const query = `(min-width: ${px}px)`;
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => setMatches(list.matches);
    list.addEventListener("change", change);
    change();
    return () => list.removeEventListener("change", change);
  }, [query]);
  return matches;
}

/**
 * The full-page issue (12 §4.3): the same content in a main column; from
 * 1280 px the properties move to a 340 px sidebar. The route accepts a
 * document id and a moved key and replaces the URL with the current key.
 */
export function IssuePage(props: { issueKey: string }) {
  const { issues, projects, workspace } = useWorkspace();
  const go = useGo();
  const wide = useMinWidth(1280);
  const issue = findIssue(props.issueKey, issues, projects);
  const remote = useRemoteRef(props.issueKey, issue !== undefined);
  const { slug } = useWorkspace();
  const canonical = issue ? keyOf({ projects }, issue) : undefined;
  useEffect(() => {
    if (canonical && canonical !== props.issueKey)
      go(paths.issue(slug, canonical), { replace: true });
  }, [canonical, props.issueKey, slug, go]);
  if (!issue)
    return (
      <IssueMissing
        refText={remote?.key ?? props.issueKey}
        deleted={remote?.kind === "DELETED"}
      />
    );
  return (
    <div
      data-slot="issue-page"
      className={
        wide
          ? "mx-auto w-full max-w-[calc(48rem+340px+2.5rem)] px-12 py-6"
          : "mx-auto w-full max-w-3xl px-8 py-6"
      }
    >
      <ResolvedIssue
        key={issue.header.id}
        issue={issue}
        container="page"
        wide={wide}
        onDeleted={() => go(paths.workspace(slug))}
      />
    </div>
  );
}
