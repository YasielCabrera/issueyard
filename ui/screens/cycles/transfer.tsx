import { useReactorClient } from "@powerhousedao/reactor-browser";
import { Ticket } from "document-models/ticket";
import { useEffect, useState } from "react";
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
import { Label } from "../../components/ui/label.js";
import { t } from "../../strings/index.js";
import type { CyclesApi } from "./api.js";
import { stateIn, type ProjectCycle } from "./model.js";

type Writer = {
  write: {
    execute(
      id: string,
      branch: string,
      actions: ReturnType<typeof Ticket.actions.setCycle>[],
    ): Promise<{ written: Promise<unknown> }>;
  };
};

export type TransferResult = {
  moved: string[];
  failed: { id: string; key: string; reason: string }[];
};

const BATCH = 10;

/**
 * One `SET_CYCLE` per ticket through the browser reactor, signed by the user
 * (09 "Transfer unfinished tickets"). Each ticket stands alone, so a transfer
 * that stops leaves the rest for the next run.
 */
export async function transferTickets(options: {
  client: Writer;
  ids: readonly string[];
  cycleId: string | null;
  /** Names the failed tickets by key; without it, or for a ticket it can't name, the id stands in. */
  keys?: Pick<CyclesApi, "ticketKeys">;
  onProgress?: (done: number) => void;
}): Promise<TransferResult> {
  const result: TransferResult = { moved: [], failed: [] };
  for (let start = 0; start < options.ids.length; start += BATCH) {
    await Promise.all(
      options.ids.slice(start, start + BATCH).map(async (id) => {
        try {
          const handle = await options.client.write.execute(id, "main", [
            Ticket.actions.setCycle({
              cycleId: options.cycleId,
              at: new Date().toISOString(),
            }),
          ]);
          await handle.written;
          result.moved.push(id);
        } catch (error) {
          result.failed.push({
            id,
            key: id,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
        options.onProgress?.(result.moved.length + result.failed.length);
      }),
    );
  }
  if (result.failed.length > 0 && options.keys) {
    const keys: Record<string, string> = await options.keys
      .ticketKeys(result.failed.map((failure) => failure.id))
      .catch(() => ({}));
    for (const failure of result.failed)
      failure.key = keys[failure.id] ?? failure.id;
  }
  return result;
}

/** Moves the unfinished tickets of `cycleId` without asking, as Start next does. */
export async function transferAll(options: {
  api: CyclesApi;
  client: Writer;
  projectId: string;
  fromCycleId: string;
  toCycleId: string | null;
  toName: string;
}): Promise<TransferResult | null> {
  let ids: string[];
  try {
    ids = await options.api.unfinishedTicketIds(
      options.projectId,
      options.fromCycleId,
    );
  } catch (error) {
    toast.error(
      t("cycles.transfer.lookupFailed", {
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
  const result = await transferTickets({
    client: options.client,
    ids,
    cycleId: options.toCycleId,
    keys: options.api,
  });
  toast(
    t("cycles.transfer.done", {
      count: result.moved.length,
      target: options.toName,
    }),
  );
  for (const failure of result.failed)
    toast.error(
      t("cycles.transfer.failed", { key: failure.key, reason: failure.reason }),
    );
  return result;
}

const NONE = "";

export function TransferDialog(props: {
  projectId: string;
  source: ProjectCycle;
  cycles: readonly ProjectCycle[];
  today: string;
  api: CyclesApi | undefined;
  onClose: () => void;
  onDone?: (result: TransferResult) => void;
}) {
  const client = useReactorClient() as Writer | undefined;
  const [ids, setIds] = useState<string[]>();
  const [target, setTarget] = useState<string>(NONE);
  const [progress, setProgress] = useState<number>();
  const [result, setResult] = useState<TransferResult>();
  const offered = props.cycles
    .filter(
      (c) =>
        c.id !== props.source.id && stateIn(c, props.today) !== "COMPLETED",
    )
    .sort((a, b) => (a.startDate ?? "").localeCompare(b.startDate ?? ""));
  const earliestUpcoming = offered.find(
    (c) => stateIn(c, props.today) === "UPCOMING",
  );

  useEffect(() => {
    setTarget(earliestUpcoming?.id ?? NONE);
    void props.api
      ?.unfinishedTicketIds(props.projectId, props.source.id)
      .then(setIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.source.id]);

  const offline = !props.api || !client;
  const run = async () => {
    if (!client || !ids) return;
    setProgress(0);
    const outcome = await transferTickets({
      client,
      ids,
      cycleId: target === NONE ? null : target,
      keys: props.api,
      onProgress: setProgress,
    });
    setResult(outcome);
    const name =
      offered.find((c) => c.id === target)?.name ?? t("cycles.transfer.none");
    toast(
      t("cycles.transfer.done", { count: outcome.moved.length, target: name }),
    );
    props.onDone?.(outcome);
    if (outcome.failed.length === 0) return props.onClose();
    setIds(
      await props.api?.unfinishedTicketIds(props.projectId, props.source.id),
    );
    setProgress(undefined);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("cycles.transfer.title", { count: ids?.length ?? 0 })}
          </DialogTitle>
          <DialogDescription>
            {t("cycles.transfer.description", { name: props.source.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="transfer-target">{t("cycles.transfer.target")}</Label>
          <select
            id="transfer-target"
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            {offered.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={NONE}>{t("cycles.transfer.none")}</option>
          </select>
        </div>
        {offline ? (
          <p className="text-sm text-muted-foreground">
            {t("cycles.transfer.offline")}
          </p>
        ) : null}
        {progress !== undefined && ids ? (
          <p role="status" className="text-sm">
            {t("cycles.transfer.progress", {
              done: progress,
              total: ids.length,
            })}
          </p>
        ) : null}
        {result?.failed.map((failure) => (
          <p key={failure.id} role="alert" className="text-sm text-destructive">
            {t("cycles.transfer.failed", {
              key: failure.key,
              reason: failure.reason,
            })}
          </p>
        ))}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("cycles.dialog.cancel")}
          </Button>
          <Button
            disabled={offline || !ids || ids.length === 0}
            onClick={() => void run()}
          >
            {t("cycles.transfer.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
