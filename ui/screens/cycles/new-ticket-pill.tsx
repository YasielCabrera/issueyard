import { CalendarRange } from "lucide-react";
import { cn } from "../../lib/utils.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { Picker } from "../ticket/picker.js";
import { cycleItems } from "./ticket-cycle.js";
import { utcDay } from "./model.js";

const NONE = "none";

/** The New ticket dialog's Cycle pill: active and upcoming cycles of the draft's project. */
export function CyclePill(props: {
  projectId: string;
  value: string | null;
  onChange: (cycleId: string | null) => void;
}) {
  const project = useOptionalWorkspace()?.projects.find(
    (p) => p.header.id === props.projectId,
  );
  const cycles = project?.state.global.cycles ?? [];
  const current = cycles.find((c) => c.id === props.value);
  return (
    <Picker
      label={t("cycles.property.label")}
      items={cycleItems(cycles, utcDay(new Date()), props.value)}
      selected={[props.value ?? NONE]}
      onPick={(value) => props.onChange(value === NONE ? null : value)}
      trigger={
        <button
          type="button"
          aria-label={t("cycles.property.label")}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent",
            current ? "bg-muted" : "text-muted-foreground",
          )}
        >
          <CalendarRange aria-hidden className="size-3.5" />
          {current ? current.name : t("cycles.property.none")}
        </button>
      }
    />
  );
}
