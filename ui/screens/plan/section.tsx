import { useDriveWrites } from "../../lib/drive-context.js";
import { Bot, Check, FileText, MessageSquare, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { AppLink, paths, useGo } from "../../lib/links.js";
import { atLeast, type PlanDocument } from "../../lib/workspace.js";
import { formatRelative, t } from "../../strings/index.js";
import { actorLabel } from "../issue/activity-view.js";
import type { MarkdownContext } from "../issue/markdown.js";
import { SectionHeading } from "../issue/sections.js";
import { keyOf, type IssueScope } from "../issue/scope.js";
import { createPlan } from "./create.js";
import { plansOfIssue } from "./documents.js";
import { PlanMarkdown } from "./markdown.js";
import { planPathSegment, planRef } from "./model.js";

/** Open top-level comments of a plan. */
export function openComments(plan: PlanDocument) {
  return plan.state.global.comments.filter(
    (c) => c.parentId == null && c.deletedAt == null && c.resolvedAt == null,
  ).length;
}

/** Undeleted plans of the issue whose body uses this attachment ref (07 "Attachments"). */
export function plansUsing(
  plans: readonly PlanDocument[],
  ref: string,
): PlanDocument[] {
  return plans.filter((plan) => plan.state.global.body.includes(ref));
}

/** Creates "Untitled plan" and opens it (07 "Lifecycle"). */
export function useNewPlan(scope: IssueScope) {
  const writes = useDriveWrites();
  const go = useGo();
  const issueKey = keyOf(scope, scope.issue);
  return () =>
    void createPlan({
      writes,
      driveId: scope.driveId,
      workspace: scope.workspace.state.global,
      issueId: scope.issue.header.id,
      title: t("plan.untitled"),
    }).then(
      (id) =>
        go(
          `${paths.plan(scope.slug, issueKey, planPathSegment(null, id))}?edit=1`,
        ),
      () => toast.error(t("plan.create.failed")),
    );
}

/** Copies the prompt that asks an agent for a plan of this issue. */
export function askAgentToPlan(issueKey: string) {
  void navigator.clipboard
    .writeText(t("plan.prompt.ask", { key: issueKey }))
    .then(() => toast(t("issue.copied")));
}

/**
 * The issue's Plans section (07 "Plans on the issue"): rows by number in one
 * card, archived plans behind "Show archived". Members see it with no plans
 * too, as an empty state with New plan and Ask agent to plan. In the side
 * panel a row opens a read-only preview with Open; on the issue page it opens
 * the plan.
 */
export function PlansSection(props: {
  scope: IssueScope;
  context: MarkdownContext;
  container: "panel" | "page";
}) {
  const { scope } = props;
  const plans = plansOfIssue(scope.plans, scope.issue.header.id);
  const [archived, setArchived] = useState(false);
  const [preview, setPreview] = useState<PlanDocument | null>(null);
  const newPlan = useNewPlan(scope);
  const issueKey = keyOf(scope, scope.issue);
  const member = atLeast(scope.role, "member");
  if (plans.length === 0 && !member) return null;
  const active = plans.filter((p) => p.state.global.status === "ACTIVE");
  const hidden = plans.length - active.length;
  const shown = archived ? plans : active;
  const href = (plan: PlanDocument) =>
    paths.plan(
      scope.slug,
      issueKey,
      planPathSegment(plan.state.global.number, plan.header.id),
    );
  return (
    <section aria-label={t("plan.section")} className="flex flex-col gap-2">
      <SectionHeading
        icon={FileText}
        title={t("plan.section")}
        count={active.length}
      >
        {plans.length > 0 && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => askAgentToPlan(issueKey)}
            >
              <Bot aria-hidden />
              {t("plan.askAgent")}
            </Button>
            {member && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t("plan.new")}
                onClick={newPlan}
              >
                <Plus aria-hidden />
              </Button>
            )}
          </>
        )}
      </SectionHeading>
      {plans.length === 0 && (
        <div
          data-slot="plans-empty"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground"
        >
          <FileText aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 basis-48">{t("plan.empty")}</span>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={newPlan}
          >
            {t("plan.new")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            onClick={() => askAgentToPlan(issueKey)}
          >
            <Bot aria-hidden />
            {t("plan.askAgent")}
          </Button>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="flex flex-col rounded-lg border bg-card px-3 py-1">
          {shown.map((plan) => {
            const state = plan.state.global;
            const ref = planRef(issueKey, state.number, plan.header.id);
            const count = openComments(plan);
            return (
              <li key={plan.header.id} data-plan-row={ref}>
                <AppLink
                  href={href(plan)}
                  className="-mx-2 flex items-start gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent"
                  onClick={(event) => {
                    if (props.container !== "panel") return;
                    event.preventDefault();
                    setPreview(plan);
                  }}
                >
                  <span className="w-8 shrink-0 pt-px text-xs text-muted-foreground tabular-nums">
                    {ref.slice(issueKey.length + 1)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="font-medium break-words">
                      {state.title}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <Badge
                        variant={
                          state.reviewStatus === "READY"
                            ? "default"
                            : "secondary"
                        }
                        data-review-status={state.reviewStatus}
                      >
                        {state.reviewStatus === "READY" && (
                          <Check aria-hidden />
                        )}
                        {state.reviewStatus === "READY"
                          ? t("plan.badge.ready")
                          : t("plan.badge.draft")}
                      </Badge>
                      {state.status !== "ACTIVE" && (
                        <Badge variant="outline">
                          {t("plan.badge.archived")}
                        </Badge>
                      )}
                      {count > 0 && (
                        <span
                          className="flex items-center gap-1"
                          title={t("plan.openComments", { count })}
                        >
                          <MessageSquare aria-hidden className="size-3" />
                          {count}
                        </span>
                      )}
                      <span>
                        {t("plan.updatedBy", {
                          when: formatRelative(new Date(state.updatedAt)),
                          name: actorLabel(scope, state.updatedBy),
                        })}
                      </span>
                    </span>
                  </span>
                </AppLink>
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className="-ms-2 self-start text-xs text-muted-foreground"
          onClick={() => setArchived((value) => !value)}
        >
          {archived
            ? t("plan.hideArchived")
            : t("plan.showArchived", { count: hidden })}
        </Button>
      )}
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => !open && setPreview(null)}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          {preview && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {planRef(
                    issueKey,
                    preview.state.global.number,
                    preview.header.id,
                  )}{" "}
                  {preview.state.global.title}
                </DialogTitle>
              </DialogHeader>
              <PlanMarkdown
                text={preview.state.global.body}
                context={props.context}
              />
              <DialogFooter>
                <Button asChild>
                  <AppLink href={href(preview)}>{t("plan.open")}</AppLink>
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
