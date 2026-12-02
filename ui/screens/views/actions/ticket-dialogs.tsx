// The Move to project and Delete dialogs a view opens for a selection or one
// ticket (05 "Move to another project", "Delete"; 06 "Selection and bulk
// edit", "Context menu").
import {
  getFullReactorClient,
  markLocalDriveWrite,
  useDriveNodes,
  useReactorClient,
} from "@powerhousedao/reactor-browser";
import { generateId } from "document-model";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProjectV1 } from "../../../../document-models/index.js";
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
import { useIndexClient, type TicketRow } from "../../../lib/index-client.js";
import { t } from "../../../strings/index.js";
import { isAdmin, ticketKey } from "../model/workspace.js";
import { useTreeReads } from "../tree/tree-reads.js";
import { useView } from "../view-context.js";
import { loadDescendants } from "./descendants.js";
import {
  canDelete,
  isGitHubLinked,
  moveActions,
  planMove,
} from "./move-plan.js";

export type TicketDialog = {
  kind: "move" | "delete";
  rows: TicketRow[];
} | null;

type DriveNode = {
  id: string;
  kind: string;
  name: string;
  parentFolder?: string | null;
};

/** The `/<KEY>/tickets/` folder of a project, when the drive lists folders. */
function ticketsFolder(nodes: readonly DriveNode[] | undefined, key: string) {
  const root = nodes?.find(
    (n) => n.kind === "folder" && !n.parentFolder && n.name === key,
  );
  return root
    ? nodes?.find(
        (n) =>
          n.kind === "folder" &&
          n.parentFolder === root.id &&
          n.name === "tickets",
      )?.id
    : undefined;
}

export function TicketDialogs(props: {
  dialog: TicketDialog;
  onClose: () => void;
}) {
  if (!props.dialog) return null;
  return props.dialog.kind === "move" ? (
    <MoveDialog rows={props.dialog.rows} onClose={props.onClose} />
  ) : (
    <DeleteDialog rows={props.dialog.rows} onClose={props.onClose} />
  );
}

function MoveDialog(props: { rows: TicketRow[]; onClose: () => void }) {
  const view = useView();
  const { data } = view;
  const reads = useTreeReads();
  const client = useReactorClient();
  const nodes = useDriveNodes(data.driveId) as DriveNode[] | undefined;
  const sources = new Set(props.rows.map((r) => r.projectId));
  const targets = data.projects.filter(
    (p) =>
      !p.archived &&
      !p.restricted &&
      !(sources.size === 1 && sources.has(p.id)),
  );
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [descendants, setDescendants] = useState<TicketRow[] | null>(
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
      const folder = ticketsFolder(nodes, target.key);
      const at = new Date().toISOString();
      let moved = 0;
      for (const { ticketId, action } of moveActions(plan, latest, data, at)) {
        try {
          const handle = await client.write.execute(ticketId, "main", [action]);
          await handle.written;
          const full = folder ? getFullReactorClient() : undefined;
          if (folder && full) {
            markLocalDriveWrite(data.driveId);
            const node = await full.write.drives.moveNode(
              data.driveId,
              ticketId,
              folder,
            );
            await node.readable;
          }
          moved += 1;
        } catch (error) {
          const row = plan.tickets.find((r) => r.id === ticketId)!;
          toast.error(
            t("views.move.failed", {
              key: ticketKey(row, data),
              reason: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }
      view.list.refresh();
      view.selection.clear();
      if (moved > 0)
        toast(t("views.move.done", { count: moved, target: target.name }));
      props.onClose();
    } finally {
      setBusy(false);
    }
  };

  const children = plan ? plan.tickets.length - props.rows.length : 0;
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("views.move.title", { count: props.rows.length })}
          </DialogTitle>
          <DialogDescription>{t("views.move.description")}</DialogDescription>
        </DialogHeader>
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
                  keys: plan.linked.map((r) => ticketKey(r, data)).join(", "),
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

function DeleteDialog(props: { rows: TicketRow[]; onClose: () => void }) {
  const view = useView();
  const { data } = view;
  const index = useIndexClient();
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
        await index.deleteWorkspaceDocument(data.workspaceId, row.id);
      } catch {
        failed.push(ticketKey(row, data));
      }
    }
    setBusy(false);
    view.list.dropOverlay(deletable.map((r) => r.id));
    view.list.refresh();
    view.selection.clear();
    const done = deletable.length - failed.length;
    if (done > 0) toast(t("views.deleteTickets.done", { count: done }));
    if (failed.length)
      toast.error(
        t("views.deleteTickets.failedTickets", { keys: failed.join(", ") }),
      );
    props.onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {single
              ? t("views.deleteTickets.one", {
                  key: ticketKey(single, data),
                  title: single.title,
                })
              : t("views.deleteTickets.many", { count: props.rows.length })}
          </DialogTitle>
          <DialogDescription>
            {t("views.deleteTickets.consequences")}
          </DialogDescription>
        </DialogHeader>
        {deletable.length < props.rows.length && (
          <p data-testid="delete-mixed" className="text-sm">
            {[
              t("views.deleteTickets.some", {
                count: deletable.length,
                total: props.rows.length,
              }),
              linked > 0
                ? t("views.deleteTickets.linked", { count: linked })
                : "",
              others > 0
                ? t("views.deleteTickets.notYours", { count: others })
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
            {t("views.deleteTickets.archiveInstead")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || deletable.length === 0}
            onClick={() => void remove()}
          >
            {t("views.deleteTickets.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
