// The 12-column grid (11 "Edit layout", 12 §5.8). Each widget is placed by
// its box; in edit mode a header handle drags it and a corner resizes it.
// Below 768 px the grid stacks into two columns and editing is off.
import {
  useCallback,
  useEffect,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  COLUMNS,
  GAP_X,
  GAP_Y,
  NARROW_BELOW,
  ROW_HEIGHT,
  moveTo,
  narrowLayout,
  resizeTo,
} from "./grid-model.js";
import type { Widget } from "./overview.js";

export type Handles = {
  drag: { onPointerDown: (event: ReactPointerEvent) => void };
  resize: { onPointerDown: (event: ReactPointerEvent) => void };
};

/** Whether the viewport is narrower than 768 px. */
export function useNarrow(): boolean {
  const query = `(max-width: ${NARROW_BELOW - 1}px)`;
  const [narrow, setNarrow] = useState(
    () => window.matchMedia?.(query).matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return narrow;
}

export function DashboardGrid(props: {
  widgets: Widget[];
  editing: boolean;
  minHeight: (type: string) => number;
  onChange?: (widgets: Widget[]) => void;
  renderWidget: (widget: Widget, handles: Handles | null) => ReactNode;
}) {
  const { widgets, editing, onChange, minHeight } = props;
  const narrow = useNarrow();
  const columns = narrow ? 2 : COLUMNS;
  const shown = narrow ? narrowLayout(widgets) : widgets;

  const begin = useCallback(
    (mode: "move" | "resize", id: string) => (event: ReactPointerEvent) => {
      const grid = (event.currentTarget as HTMLElement).closest("[data-grid]");
      if (!grid || !onChange || event.button !== 0) return;
      event.preventDefault();
      const start = widgets;
      const origin = start.find((widget) => widget.id === id)!;
      const rect = grid.getBoundingClientRect();
      const columnPitch = (rect.width + GAP_X) / COLUMNS;
      const rowPitch = ROW_HEIGHT + GAP_Y;
      const fromX = event.clientX;
      const fromY = event.clientY;
      const move = (next: PointerEvent) => {
        const dx = Math.round((next.clientX - fromX) / columnPitch);
        const dy = Math.round((next.clientY - fromY) / rowPitch);
        onChange(
          mode === "move"
            ? moveTo(start, id, origin.x + dx, origin.y + dy)
            : resizeTo(
                start,
                id,
                origin.w + dx,
                origin.h + dy,
                minHeight(origin.type),
              ),
        );
      };
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
    },
    [widgets, onChange, minHeight],
  );

  const editable = editing && !narrow;
  return (
    <div
      data-grid=""
      data-testid="dashboard-grid"
      className="grid"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridAutoRows: `${ROW_HEIGHT}px`,
        columnGap: `${GAP_X}px`,
        rowGap: `${GAP_Y}px`,
      }}
    >
      {shown.map((widget) => (
        <div
          key={widget.id}
          data-widget-id={widget.id}
          data-x={widget.x}
          data-y={widget.y}
          data-w={widget.w}
          data-h={widget.h}
          className="relative min-w-0"
          style={{
            gridColumn: `${widget.x + 1} / span ${widget.w}`,
            gridRow: `${widget.y + 1} / span ${widget.h}`,
          }}
        >
          {props.renderWidget(
            widget,
            editable
              ? {
                  drag: { onPointerDown: begin("move", widget.id) },
                  resize: { onPointerDown: begin("resize", widget.id) },
                }
              : null,
          )}
        </div>
      ))}
    </div>
  );
}
