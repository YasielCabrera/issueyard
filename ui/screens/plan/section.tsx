import { Check, MessageSquare, Plus } from "lucide-react";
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
import { actorLabel } from "../ticket/activity-view.js";
import type { MarkdownContext } from "../ticket/markdown.js";
import { keyOf, type TicketScope } from "../ticket/scope.js";
import { createPlan } from "./create.js";
import { plansOfTicket } from "./documents.js";
import { PlanMarkdown } from "./markdown.js";
import { planPathSegment, planRef } from "./model.js";

/** Open top-level comments of a plan. */
export function openComments(plan: PlanDocument) {
  return plan.state.global.comments.filter(
    (c) => c.parentId == null && c.deletedAt == null && c.resolvedAt == null,
  ).length;
}

/** Undeleted plans of the ticket whose body uses this attachment ref (07 "Attachments"). */
export function plansUsing(
  plans: readonly PlanDocument[],
  ref: string,
): PlanDocument[] {
  return plans.filter((plan) => plan.state.global.body.includes(ref));
}

/** Creates "Untitled plan" and opens it (07 "Lifecycle"). */
export function useNewPlan(scope: TicketScope) {
  const go = useGo();
  const ticketKey = keyOf(scope, scope.ticket);
  return () =>
    void createPlan({
      driveId: scope.driveId,
      workspace: scope.workspace.state.global,
      ticketId: scope.ticket.header.id,
      title: t("plan.untitled"),
    }).then(
      (id) =>
        go(
          `${paths.plan(scope.slug, ticketKey, planPathSegment(null, id))}?edit=1`,
        ),
      () => toast.error(t("plan.create.failed")),
    );
}

/** Copies the prompt that asks an agent for a plan of this ticket. */
export function askAgentToPlan(ticketKey: string) {
  void navigator.clipboard
    .writeText(t("plan.prompt.ask", { key: ticketKey }))
    .then(() => toast(t("ticket.copied")));
}

/**
 * The ticket's Plans section (07 "Plans on the ticket"): rows by number,
 * archived plans behind "Show archived". In the side panel a row opens a
 * read-only preview with Open; on the ticket page it opens the plan.
 */
export function PlansSection(props: {
  scope: TicketScope;
  context: MarkdownContext;
  container: "panel" | "page";
}) {
  const { scope } = props;
  const plans = plansOfTicket(scope.plans, scope.ticket.header.id);
  const [archived, setArchived] = useState(false);
  const [preview, setPreview] = useState<PlanDocument | null>(null);
  const newPlan = useNewPlan(scope);
  const ticketKey = keyOf(scope, scope.ticket);
  if (plans.length === 0) return null;
  const active = plans.filter((p) => p.state.global.status === "ACTIVE");
  const hidden = plans.length - active.length;
  const shown = archived ? plans : active;
  const href = (plan: PlanDocument) =>
    paths.plan(
      scope.slug,
      ticketKey,
      planPathSegment(plan.state.global.number, plan.header.id),
    );
  return (
    <section aria-label={t("plan.section")} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium">
          {t("plan.section")}{" "}
          <span className="text-xs text-muted-foreground">{active.length}</span>
        </h2>
        {atLeast(scope.role, "member") && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t("plan.new")}
            onClick={newPlan}
          >
            <Plus aria-hidden />
          </Button>
        )}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          className="h-6 text-xs"
          onClick={() => askAgentToPlan(ticketKey)}
        >
          {t("plan.askAgent")}
        </Button>
      </div>
      <ul className="flex flex-col">
        {shown.map((plan) => {
          const state = plan.state.global;
          const ref = planRef(ticketKey, state.number, plan.header.id);
          const count = openComments(plan);
          return (
            <li key={plan.header.id} data-plan-row={ref}>
              <AppLink
                href={href(plan)}
                className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                onClick={(event) => {
                  if (props.container !== "panel") return;
                  event.preventDefault();
                  setPreview(plan);
                }}
              >
                <span className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {ref.slice(ticketKey.length + 1)}
                </span>
                <span className="min-w-0 flex-1 truncate">{state.title}</span>
                <Badge
                  variant={
                    state.reviewStatus === "READY" ? "default" : "secondary"
                  }
                  data-review-status={state.reviewStatus}
                >
                  {state.reviewStatus === "READY" && <Check aria-hidden />}
                  {state.reviewStatus === "READY"
                    ? t("plan.badge.ready")
                    : t("plan.badge.draft")}
                </Badge>
                {count > 0 && (
                  <span
                    className="flex items-center gap-1 text-xs text-muted-foreground"
                    title={t("plan.openComments", { count })}
                  >
                    <MessageSquare aria-hidden className="size-3" />
                    {count}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  {t("plan.updatedBy", {
                    when: formatRelative(new Date(state.updatedAt)),
                    name: actorLabel(scope, state.updatedBy),
                  })}
                </span>
              </AppLink>
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className="self-start text-xs"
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
                    ticketKey,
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
