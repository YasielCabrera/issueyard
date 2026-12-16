// The Move to project and Delete dialogs a view opens for a selection or one
// issue (05 "Move to another project", "Delete"; 06 "Selection and bulk
// edit", "Context menu").
import { useReactorClient } from "../../../lib/reactor.js";
import { generateId } from "document-model";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProjectV1 } from "../../../../document-models/index.js";
import { failureToasts } from "../../../components/failure-toast.js";
import { Button } from "../../../components/ui/button.js";
import { Checkbox } from "../../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.js";
import type { IssueRow } from "../../../lib/index-api.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { useWorkspace } from "../../../lib/workspace-context.js";
import { useIssueWriter } from "../../issue/writer.js";
import { t } from "../../../strings/index.js";
import { isAdmin, issueKey } from "../model/workspace.js";
import { useView } from "../view-context.js";
import { loadDescendants } from "./descendants.js";
import {
  canDelete,
  isGitHubLinked,
  moveActions,
  planMove,
} from "./move-plan.js";

export type IssueDialog = {
  kind: "move" | "delete";
  rows: IssueRow[];
} | null;

export function IssueDialogs(props: {
  dialog: IssueDialog;
  onClose: () => void;
}) {
  if (!props.dialog) return null;
  return props.dialog.kind === "move" ? (
    <MoveDialog rows={props.dialog.rows} onClose={props.onClose} />
  ) : (
    <DeleteDialog rows={props.dialog.rows} onClose={props.onClose} />
  );
}

function MoveDialog(props: { rows: IssueRow[]; onClose: () => void }) {
  const view = useView();
  const { data } = view;
  const reads = useIndexApi();
  const client = useReactorClient();
  const { folders } = useWorkspace();
  const writer = useIssueWriter();
  const sources = new Set(props.rows.map((r) => r.projectId));
  const targets = data.projects.filter(
    (p) =>
      !p.archived &&
      !p.restricted &&
      !(sources.size === 1 && sources.has(p.id)),
  );
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [descendants, setDescendants] = useState<IssueRow[] | null>(
    reads ? null : [],
  );
  const [createMissing, setCreateMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = targets.find((p) => p.id === targetId);

  useEffect(() => {
    if (!reads) return;
    let live = true;
    void loadDescendants(reads, data.workspaceId, props.rows)
      .catch(() => [])
      .then((rows) => live && setDescendants(rows));
    return () => {
      live = false;
    };
  }, [reads, data.workspaceId, props.rows]);

  const plan =
    target && descendants
      ? planMove(props.rows, descendants, target, data)
      : null;
  const blocked = !plan || plan.linked.length > 0 || plan.restricted;

  const move = async () => {
    if (!plan || !target || !client || blocked) return;
    setBusy(true);
    try {
      if (createMissing && plan.dropped.length > 0) {
        const at = new Date().toISOString();
        const handle = await client.write.execute(
          target.id,
          "main",
          plan.dropped.map((label) =>
            ProjectV1.actions.createLabel({
              id: generateId(),
              name: label.name,
              color: label.color,
              at,
            }),
          ),
        );
        await handle.written;
      }
      const latest = createMissing
        ? {
            ...target,
            labels: [
              ...target.labels,
              ...plan.dropped.map((l) => ({ ...l, groupId: null })),
            ],
          }
        : target;
      // The project's `/<KEY>/issues/` folder, when the drive's folders are known.
      const folder = folders.get(target.id)?.issues;
      const at = new Date().toISOString();
      let moved = 0;
      const failed: { key: string; error: unknown }[] = [];
      for (const { issueId, action } of moveActions(plan, latest, data, at)) {
        try {
          const handle = await client.write.execute(issueId, "main", [action]);
          await handle.written;
          if (folder && writer)
            await writer.moveNode(data.driveId, issueId, folder);
          moved += 1;
        } catch (error) {
          const row = plan.issues.find((r) => r.id === issueId)!;
          failed.push({ key: issueKey(row, data), error });
        }
      }
      failureToasts(failed, (alike) =>
        t("views.move.failed", { key: alike.map((f) => f.key).join(", ") }),
      );
      view.list.refresh();
      view.selection.clear();
      if (moved > 0)
        toast(t("views.move.done", { count: moved, target: target.name }));
      props.onClose();
    } finally {
      setBusy(false);
    }
  };

  const children = plan ? plan.issues.length - props.rows.length : 0;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("views.move.title", { count: props.rows.length })}
          </DialogTitle>
          <DialogDescription>{t("views.move.description")}</DialogDescription>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("issue.move.noTargets")}
          </p>
        ) : (
          <label className="flex flex-col gap-1.5 text-sm">
            {t("views.move.target")}
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="h-9 rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {targets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {plan && target && (
          <div
            data-testid="move-preview"
            className="flex flex-col gap-2 text-sm"
          >
            <ul className="flex flex-col gap-1">
              {plan.statuses.map((m) => (
                <li key={`${m.from?.id}:${m.to.id}`}>
                  {t(
                    m.byDefault
                      ? "views.move.statusDefault"
                      : "views.move.status",
                    {
                      from: m.from?.name ?? "",
                      to: m.to.name,
                    },
                  )}
                </li>
              ))}
            </ul>
            {plan.dropped.length > 0 && (
              <p className="text-muted-foreground">
                {t("views.move.dropped", {
                  target: target.key,
                  names: plan.dropped.map((l) => l.name).join(", "),
                })}
              </p>
            )}
            {plan.dropped.length > 0 && isAdmin(data.role) && (
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={createMissing}
                  onCheckedChange={(on) => setCreateMissing(on === true)}
                />
                {t("views.move.createLabels", { target: target.key })}
              </label>
            )}
            {children > 0 && (
              <p className="text-muted-foreground">
                {t("views.move.subtree", { count: children })}
              </p>
            )}
            {plan.linked.length > 0 && (
              <p role="alert" className="text-destructive">
                {t("views.move.linked", {
                  keys: plan.linked.map((r) => issueKey(r, data)).join(", "),
                })}
              </p>
            )}
            {plan.restricted && (
              <p role="alert" className="text-destructive">
                {t("views.move.restricted")}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("views.save.cancel")}
          </Button>
          <Button disabled={blocked || busy} onClick={() => void move()}>
            {t("views.move.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog(props: { rows: IssueRow[]; onClose: () => void }) {
  const view = useView();
  const { data } = view;
  const index = useIndexApi();
  const [busy, setBusy] = useState(false);
  const deletable = props.rows.filter((r) => canDelete(r, data));
  const linked = props.rows.filter(isGitHubLinked).length;
  const others = props.rows.length - deletable.length - linked;
  const single = props.rows.length === 1 ? props.rows[0] : null;

  const remove = async () => {
    if (!index) return;
    setBusy(true);
    const failed: string[] = [];
    for (const row of deletable) {
      try {
        await index.deleteWorkspaceDocument({
          workspaceId: data.workspaceId,
          documentId: row.id,
        });
      } catch {
        failed.push(issueKey(row, data));
      }
    }
    setBusy(false);
    view.list.dropOverlay(deletable.map((r) => r.id));
    view.list.refresh();
    view.selection.clear();
    const done = deletable.length - failed.length;
    if (done > 0) toast(t("views.deleteIssues.done", { count: done }));
    if (failed.length)
      toast.error(
        t("views.deleteIssues.failedIssues", { keys: failed.join(", ") }),
      );
    props.onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {single
              ? t("views.deleteIssues.one", {
                  key: issueKey(single, data),
                  title: single.title,
                })
              : t("views.deleteIssues.many", { count: props.rows.length })}
          </DialogTitle>
          <DialogDescription>
            {t("views.deleteIssues.consequences")}
          </DialogDescription>
        </DialogHeader>
        {deletable.length < props.rows.length && (
          <p data-testid="delete-mixed" className="text-sm">
            {[
              t("views.deleteIssues.some", {
                count: deletable.length,
                total: props.rows.length,
              }),
              linked > 0
                ? t("views.deleteIssues.linked", { count: linked })
                : "",
              others > 0
                ? t("views.deleteIssues.notYours", { count: others })
                : "",
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("views.save.cancel")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              void view.bulk(props.rows, { kind: "archive" });
              props.onClose();
            }}
          >
            {t("views.deleteIssues.archiveInstead")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || deletable.length === 0}
            onClick={() => void remove()}
          >
            {t("views.deleteIssues.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
