import { Project } from "document-models/project";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { at, newId } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { errorCode } from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { mapLabels, mapStatus, moveActions } from "./move.js";
import { keyOf, permissions, type IssueScope } from "./scope.js";
import { subtreeOf } from "./tree.js";

/**
 * Move to another project (05): pick a target, preview the status and label
 * mapping and the subtree, then MOVE_TO_PROJECT on each issue, parent
 * first, and each document into the target's issues folder.
 */
export function MoveDialog(props: {
  scope: IssueScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved?: () => void;
}) {
  const { scope } = props;
  const [targetId, setTargetId] = useState<string>();
  const [createMissing, setCreateMissing] = useState(true);
  const [busy, setBusy] = useState(false);
  const source = scope.project?.state.global;
  const targets = scope.projects.filter(
    (p) =>
      p.header.id !== scope.project?.header.id &&
      !p.state.global.archivedAt &&
      !p.state.global.restricted,
  );
  const target = targets.find((p) => p.header.id === targetId);
  const subtree = subtreeOf(scope.issue.header.id, scope.issues);
  const status =
    source && target
      ? mapStatus(
          source,
          target.state.global,
          scope.issue.state.global.statusId,
        )
      : undefined;
  const labels =
    source && target
      ? mapLabels(
          source,
          target.state.global,
          scope.issue.state.global.labelIds,
        )
      : undefined;
  const linked = subtree.filter((x) => x.state.global.github !== null);
  const admin = permissions(scope).admin;

  const move = async () => {
    if (!source || !target || !scope.writer) return;
    setBusy(true);
    try {
      if (admin && createMissing && labels && labels.dropped.length > 0) {
        await scope.writer.execute(
          target.header.id,
          labels.dropped.map((name) => {
            const label = source.labels.find((l) => l.name === name);
            return Project.actions.createLabel({
              id: newId(),
              name,
              color: label?.color ?? "#6b7280",
              at: at(),
            });
          }),
        );
      }
      const targetState = { ...target.state.global, id: target.header.id };
      // Issues sit at the workspace drive's root (02 "createProject"), so a
      // move changes no node; Connect can't move a reactor-drive's nodes.
      for (const { issueId, action } of moveActions(
        subtree,
        source,
        targetState,
        at(),
      ))
        await scope.writer.execute(issueId, [action]);
      props.onOpenChange(false);
      props.onMoved?.();
    } catch (error) {
      toast.error(errorSentence(errorCodeOf(error as Error)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("issue.move.title", { key: keyOf(scope, scope.issue) })}
          </DialogTitle>
          <DialogDescription>
            {subtree.length > 1
              ? t("issue.move.subtree", { count: subtree.length - 1 })
              : t("issue.move.body")}
          </DialogDescription>
        </DialogHeader>
        {linked.length > 0 ? (
          <p role="alert" className="text-sm text-destructive-text">
            {t("issue.move.linked")}
          </p>
        ) : targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("issue.move.noTargets")}
          </p>
        ) : (
          <>
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger
                className="w-full"
                aria-label={t("issue.move.target")}
              >
                <SelectValue placeholder={t("issue.move.target")} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((p) => (
                  <SelectItem key={p.header.id} value={p.header.id}>
                    {`${p.state.global.key} · ${p.state.global.name}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {status && (
              <p
                className="flex items-center gap-2 text-sm"
                data-testid="move-status"
              >
                {status.from?.name ?? t("issue.status.none")}
                <ArrowRight
                  aria-hidden
                  className="size-3.5 text-muted-foreground"
                />
                {status.byDefault
                  ? t("issue.move.byDefault", { status: status.to.name })
                  : status.to.name}
              </p>
            )}
            {labels && labels.dropped.length > 0 && (
              <div className="flex flex-col gap-2 text-sm">
                <p className="text-muted-foreground">
                  {t("issue.move.dropped", {
                    labels: labels.dropped.join(", "),
                  })}
                </p>
                {admin && (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={createMissing}
                      onCheckedChange={(c) => setCreateMissing(c === true)}
                    />
                    {t("issue.move.createMissing", {
                      key: target?.state.global.key ?? "",
                    })}
                  </label>
                )}
              </div>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!target || busy || linked.length > 0}
            onClick={() => void move()}
          >
            {t("issue.move.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Delete (05 "Delete"): only an unlinked issue, by its creator or an admin,
 * through `deleteWorkspaceDocument` on the owner. "Archive instead" is
 * offered beside it.
 */
export function DeleteDialog(props: {
  scope: IssueScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onArchive: () => void;
  onDeleted: () => void;
}) {
  const { scope } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const key = keyOf(scope, scope.issue);
  const remove = async () => {
    if (!scope.api) return;
    setBusy(true);
    setError(undefined);
    try {
      await scope.api.deleteWorkspaceDocument({
        workspaceId: scope.workspace.header.id,
        documentId: scope.issue.header.id,
      });
      props.onOpenChange(false);
      props.onDeleted();
    } catch (failure) {
      setError(errorCode(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("issue.delete.title", { key })}</DialogTitle>
          <DialogDescription>
            {scope.issue.state.global.title}
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc ps-5 text-sm text-muted-foreground">
          <li>{t("issue.delete.plans")}</li>
          <li>{t("issue.delete.children")}</li>
          <li>{t("issue.delete.relations")}</li>
          <li>{t("issue.delete.attachments")}</li>
          <li>{t("issue.delete.final")}</li>
        </ul>
        {error && (
          <p role="alert" className="text-xs text-destructive-text">
            {errorSentence(error)}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              props.onOpenChange(false);
              props.onArchive();
            }}
          >
            {t("issue.delete.archiveInstead")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || !scope.api}
            onClick={() => void remove()}
          >
            {t("issue.delete.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
