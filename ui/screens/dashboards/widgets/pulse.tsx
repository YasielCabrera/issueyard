import { useEffect, useState } from "react";
import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { formatDate, t } from "../../../strings/index.js";
import { useDashboardsApi, type PulseColumn } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

const LEVEL_CLASS = [
  "bg-muted",
  "bg-foreground/15",
  "bg-foreground/35",
  "bg-foreground/60",
  "bg-foreground/90",
];
const CELL = 12;
const GAP = 2;

/** A cell's level is its quartile among the non-empty cells shown (12 §3.8). */
export function pulseLevels(columns: PulseColumn[]): number[][] {
  const filled = columns
    .flatMap((column) => column.cells)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const at = (share: number) =>
    filled[Math.min(filled.length - 1, Math.floor(filled.length * share))] ?? 0;
  const cuts = [at(0.25), at(0.5), at(0.75)];
  return columns.map((column) =>
    column.cells.map((n) =>
      n <= 0 ? 0 : n <= cuts[0] ? 1 : n <= cuts[1] ? 2 : n <= cuts[2] ? 3 : 4,
    ),
  );
}

/** The width of the element a callback ref is given, kept current as it resizes. */
function useWidth() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return;
    const read = () => setWidth(node.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width] as const;
}

export function PulseWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const unit = values.granularity as string;
  const who = values.who as string;
  const [measure, width] = useWidth();
  const columns = Math.max(1, Math.min(60, Math.floor(width / (CELL + GAP))));
  const { state, retry } = useWidgetData(
    api && width > 0
      ? () => api.pulse(queryOf(context, filters), unit, columns, who)
      : undefined,
    {
      key: keyOf(context, filters, unit, who, columns),
      workspaceId: context.workspaceId,
      clock: true,
      signal: props.signal,
    },
  );
  return (
    <div ref={measure} className="w-full">
      <StateView state={state} retry={retry}>
        {(data) => {
          const levels = pulseLevels(data);
          return (
            <div
              className="flex gap-0.5 overflow-hidden"
              role="img"
              aria-label={t("dashboards.type.pulse")}
            >
              {data.map((column, c) => (
                <div key={column.start} className="flex flex-col gap-0.5">
                  {column.cells.map((count, r) => (
                    <span
                      key={r}
                      data-level={levels[c][r]}
                      title={`${formatDate(column.start)}: ${count}`}
                      className={`size-3 rounded-sm ${LEVEL_CLASS[levels[c][r]]}`}
                    />
                  ))}
                </div>
              ))}
            </div>
          );
        }}
      </StateView>
    </div>
  );
}
