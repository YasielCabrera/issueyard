import { useReactorClient } from "@powerhousedao/reactor-browser";
import { Project } from "document-models/project";
import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { at, dispatchAsync, type Dispatch } from "../../lib/dispatch.js";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { formatRange, t } from "../../strings/index.js";
import type { CycleRow, CyclesApi } from "./api.js";
import { CycleDialog, type CycleInput } from "./cycle-dialog.js";
import { CYCLE_ERRORS, orderedCycles, stateIn } from "./model.js";
import { transferAll, TransferDialog } from "./transfer.js";

/** The name of the cycle error a rejected action carries. */
export function cycleErrorName(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const snake = (name: string) =>
    name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
  return (
    CYCLE_ERRORS.find(
      (name) => message.includes(name) || message.includes(snake(name)),
    ) ?? "generic"
  );
}

/** The writes of the cycle screens, each one operation on the project document (09 "Operations"). */
export function cycleWrites(dispatch: Dispatch<ProjectAction>) {
  const run = async (action: ProjectAction) => {
    try {
      await dispatchAsync(dispatch, action);
      return undefined;
    } catch (error) {
      return cycleErrorName(error);
    }
  };
  return {
    add: (id: string, input: CycleInput) =>
      run(
        Project.actions.addCycle({
          id,
          name: input.name,
          goal: input.goal || undefined,
          startDate: input.startDate,
          endDate: input.endDate,
          at: at(),
        }),
      ),
    update: (id: string, input: Partial<CycleInput>) =>
      run(Project.actions.updateCycle({ id, ...input, at: at() })),
    finish: (id: string) => run(Project.actions.finishCycle({ id, at: at() })),
    startNext: (id: string, nextId: string) =>
      run(Project.actions.startNextCycle({ id, nextId, at: at() })),
    remove: (id: string) => run(Project.actions.deleteCycle({ id, at: at() })),
  };
}

type Kind = "edit" | "finish" | "startNext" | "delete";

/**
 * The Transfer dialog lives above the rows: finishing a cycle moves its row to
 * another group, which would drop a dialog that the row owned.
 */
export function useTransfer(options: {
  project: ProjectDocument;
  today: string;
  api: CyclesApi | undefined;
  onChanged?: () => void;
}) {
  const [row, setRow] = useState<CycleRow>();
  const source = options.project.state.global.cycles.find(
    (c) => c.id === row?.id,
  );
  const node =
    row && source ? (
      <TransferDialog
        projectId={row.projectId}
        source={source}
        cycles={options.project.state.global.cycles}
        today={options.today}
        api={options.api}
        onClose={() => setRow(undefined)}
        onDone={options.onChanged}
      />
    ) : null;
  return { open: setRow, node };
}

function Confirm(props: {
  title: string;
  description: string;
  confirm: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("cycles.dialog.cancel")}
          </Button>
          <Button onClick={props.onConfirm}>{props.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The row menu and the dialogs behind it (09 "Finish early and start next"):
 * each action shows only when allowed.
 */
export function CycleActions(props: {
  project: ProjectDocument;
  dispatch: Dispatch<ProjectAction>;
  row: CycleRow;
  today: string;
  api: CyclesApi | undefined;
  onChanged?: () => void;
  onTransfer: (row: CycleRow) => void;
  /** Called after the project document applied a delete, so a detail page can leave. */
  onDeleted?: () => void;
}) {
  const { project, row, today } = props;
  const client = useReactorClient();
  const [open, setOpen] = useState<Kind>();
  const writes = cycleWrites(props.dispatch);
  const cycles = project.state.global.cycles;
  const doc = cycles.find((c) => c.id === row.id);
  const upcoming = orderedCycles(cycles, today).filter(
    (c) => stateIn(c, today) === "UPCOMING",
  );
  const next = upcoming[0];
  const close = () => setOpen(undefined);
  const changed = () => props.onChanged?.();
  if (!doc) return null;

  const items: [Kind | "transfer", string][] = [
    ["edit", t("cycles.action.edit")],
  ];
  if (row.state !== "UPCOMING" && row.unfinished > 0)
    items.push([
      "transfer",
      t("cycles.action.transfer", { count: row.unfinished }),
    ]);
  if (row.state === "ACTIVE") {
    items.push(["finish", t("cycles.action.finish")]);
    if (next) items.push(["startNext", t("cycles.action.startNext")]);
  }
  items.push(["delete", t("cycles.action.delete")]);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("cycles.menu")}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items.map(([kind, label]) => (
            <DropdownMenuItem
              key={kind}
              onSelect={() =>
                kind === "transfer" ? props.onTransfer(row) : setOpen(kind)
              }
            >
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {open === "edit" ? (
        <CycleDialog
          cycles={cycles}
          cycle={doc}
          today={today}
          onClose={close}
          onSubmit={async (input) => {
            const failure = await writes.update(doc.id, {
              name: input.name,
              goal: input.goal,
              startDate: input.startDate,
              endDate: input.endDate,
            });
            if (!failure) changed();
            return failure;
          }}
        />
      ) : null}

      {open === "finish" ? (
        <Confirm
          title={t("cycles.finish.title", { name: doc.name })}
          description={t("cycles.finish.description")}
          confirm={t("cycles.finish.confirm")}
          onClose={close}
          onConfirm={() =>
            void writes.finish(doc.id).then((failure) => {
              close();
              if (failure) return;
              changed();
              if (row.unfinished > 0) props.onTransfer(row);
            })
          }
        />
      ) : null}

      {open === "startNext" && next ? (
        <Confirm
          title={t("cycles.startNext.title", { next: next.name })}
          description={t("cycles.startNext.description", {
            name: doc.name,
            next: next.name,
            range: formatRange(today, next.endDate ?? today),
          })}
          confirm={t("cycles.startNext.confirm")}
          onClose={close}
          onConfirm={() =>
            void writes.startNext(doc.id, next.id).then(async (failure) => {
              close();
              if (failure) return;
              if (!props.api || !client)
                toast.error(t("cycles.transfer.offline"));
              else
                await transferAll({
                  api: props.api,
                  client: client,
                  projectId: row.projectId,
                  fromCycleId: doc.id,
                  toCycleId: next.id,
                  toName: next.name,
                });
              changed();
            })
          }
        />
      ) : null}

      {open === "delete" ? (
        <Confirm
          title={t("cycles.delete.title", { name: doc.name })}
          description={t("cycles.delete.description", {
            count: row.progress.total,
          })}
          confirm={t("cycles.delete.confirm")}
          onClose={close}
          onConfirm={() =>
            void writes.remove(doc.id).then((failure) => {
              close();
              if (failure) return;
              changed();
              props.onDeleted?.();
            })
          }
        />
      ) : null}
    </>
  );
}
