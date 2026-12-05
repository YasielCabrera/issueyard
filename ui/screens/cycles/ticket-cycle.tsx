import { Ticket } from "document-models/ticket";
import { CalendarRange } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "../../components/ui/badge.js";
import { at } from "../../lib/dispatch.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { Picker, type PickerItem } from "../ticket/picker.js";
import { Row, Trigger, type PropertyProps } from "../ticket/properties.js";
import { permissions } from "../ticket/scope.js";
import { useCyclesApi, type TicketCycles } from "./api.js";
import { offeredCycles, stateIn, utcDay, type ProjectCycle } from "./model.js";

const NONE = "none";

/** The items of a cycle picker: active and upcoming cycles, and the one the ticket has. */
export function cycleItems(
  cycles: readonly ProjectCycle[],
  today: string,
  current: string | null | undefined,
): PickerItem[] {
  const items: PickerItem[] = offeredCycles(cycles, today).map((cycle) => ({
    value: cycle.id,
    label: cycle.name,
    group: t(`cycles.state.${stateIn(cycle, today)}`),
  }));
  const kept = current ? cycles.find((c) => c.id === current) : undefined;
  if (kept && !items.some((i) => i.value === kept.id))
    items.unshift({
      value: kept.id,
      label: kept.name,
      group: t(`cycles.state.${stateIn(kept, today)}`),
      disabled: true,
    });
  return [{ value: NONE, label: t("cycles.property.none") }, ...items];
}

/** The ticket's Cycle property: a picker of active and upcoming cycles (09 "Cycles on tickets and in views"). */
export function CycleProperty(props: PropertyProps) {
  const { scope, edit, layout } = props;
  const project = scope.project?.state.global;
  if (!project?.features.cycles) return null;
  const today = utcDay(new Date());
  const currentId = scope.ticket.state.global.cycleId;
  const current = project.cycles.find((c) => c.id === currentId);
  const can = permissions(scope);
  return (
    <Row layout={layout} label={t("cycles.property.label")}>
      <Picker
        label={t("cycles.property.label")}
        items={cycleItems(project.cycles, today, currentId)}
        selected={[currentId ?? NONE]}
        disabled={!can.edit}
        onPick={(value) => {
          const cycleId = value === NONE ? null : value;
          if (cycleId === (currentId ?? null)) return;
          void edit.edit(Ticket.actions.setCycle({ cycleId, at: at() }));
        }}
        trigger={
          <Trigger
            layout={layout}
            label={t("cycles.property.label")}
            readOnly={!can.edit}
            muted={!current}
          >
            <CalendarRange aria-hidden className="size-3.5" />
            <span className="truncate">
              {current ? current.name : t("cycles.property.none")}
            </span>
          </Trigger>
        }
      />
    </Row>
  );
}

/** "Cycles: A → B → C" and the "Carried over 2×" pill, from `ticketCycles` (09 "Carry-over history"). */
export function TicketCycleHistory(props: {
  ticketId: string;
  workspaceId: string;
  projectId: string;
}) {
  const api = useCyclesApi(props.workspaceId);
  const workspace = useOptionalWorkspace();
  const [history, setHistory] = useState<TicketCycles>();
  useEffect(() => {
    let live = true;
    void api
      ?.ticketCycles(props.ticketId)
      .then((next) => live && setHistory(next))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, props.ticketId]);
  const names = new Map(
    (workspace?.projects ?? []).flatMap((p) =>
      p.state.global.cycles.map((c) => [c.id, c.name] as const),
    ),
  );
  const cyclesOn = workspace?.projects.find(
    (p) => p.header.id === props.projectId,
  )?.state.global.features.cycles;
  if (cyclesOn === false || !history || history.cycleIds.length === 0)
    return null;
  return (
    <section
      aria-label={t("cycles.history.title")}
      className="flex items-center gap-2 text-sm text-muted-foreground"
    >
      <span>
        {t("cycles.history.title")}:{" "}
        {history.cycleIds
          .map((id) => names.get(id) ?? t("cycles.property.none"))
          .join(" → ")}
      </span>
      {history.carriedOver > 0 ? (
        <Badge variant="secondary">
          {t("cycles.history.carried", { count: history.carriedOver })}
        </Badge>
      ) : null}
    </section>
  );
}
