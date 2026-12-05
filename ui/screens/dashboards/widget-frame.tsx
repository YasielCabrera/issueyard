// One widget on the page (12 §5.8): a borderless section with a quiet header
// and a hairline, then the body. Outside edit mode its menu has Open as view
// and Refresh; in edit mode a drag handle, settings, remove and a resize corner.
import { GripVertical, MoreHorizontal, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { t } from "../../strings/index.js";
import { catalogEntry } from "./catalog.js";
import type { Handles } from "./grid.js";
import type { Widget } from "./overview.js";

export function WidgetFrame(props: {
  widget: Widget;
  handles: Handles | null;
  editing: boolean;
  onOpenAsView?: () => void;
  onRefresh: () => void;
  onRemove: () => void;
  settings: ReactNode;
  children: ReactNode;
}) {
  const { widget, handles } = props;
  const entry = catalogEntry(widget.type);
  const title =
    widget.title?.trim() ||
    (entry ? t(entry.name) : t("dashboards.unsupported"));
  return (
    <section
      aria-label={title}
      data-widget-type={widget.type}
      className="flex h-full min-h-0 flex-col rounded-sm data-[editing=true]:border data-[editing=true]:border-dashed"
      data-editing={props.editing}
    >
      <header
        className="flex h-8 shrink-0 items-center gap-1 border-b"
        data-testid="widget-header"
      >
        {props.editing && handles && (
          <span
            role="button"
            tabIndex={0}
            aria-label={t("dashboards.edit.drag")}
            className="cursor-grab touch-none text-muted-foreground"
            {...handles.drag}
          >
            <GripVertical className="size-4" />
          </span>
        )}
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h3>
        {props.editing ? (
          <>
            {props.settings}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("dashboards.edit.remove")}
              onClick={props.onRemove}
            >
              <Trash2 className="size-4" />
            </Button>
          </>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("dashboards.widget.menu")}
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {entry?.openAsView && props.onOpenAsView && (
                <DropdownMenuItem onSelect={props.onOpenAsView}>
                  {t("dashboards.widget.openAsView")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={props.onRefresh}>
                {t("dashboards.widget.refresh")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-hidden pt-2">
        {props.children}
      </div>
      {props.editing && handles && (
        <span
          role="separator"
          aria-label={t("dashboards.edit.resize")}
          className="absolute end-0 bottom-0 size-3 cursor-nwse-resize touch-none rounded-br-sm border-e-2 border-b-2 border-muted-foreground"
          {...handles.resize}
        />
      )}
    </section>
  );
}
