// Edit layout (11 "Edit layout"): a draft kept in memory, the Add widget
// panel, a widget's settings popover and the stale-revision dialog.
import { Settings2 } from "lucide-react";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet.js";
import { Textarea } from "../../components/ui/textarea.js";
import { readFilterSet } from "../../../packages/filters/src/index.js";
import { t } from "../../strings/index.js";
import { CATALOG, GROUPS, catalogEntry } from "./catalog.js";
import {
  isWidgetType,
  readWidgetConfig,
  specsFor,
  writeWidgetConfig,
  type KeySpec,
  type WidgetType,
} from "./config.js";
import { cellAt, compact, insertAt, spotAtBottom } from "./grid-model.js";
import type { Widget } from "./overview.js";

type Cell = { x: number; y: number };

const sameLayout = (a: readonly Widget[], b: readonly Widget[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** A draft of a dashboard's layout, started from the saved one at a revision. */
export function useLayoutDraft(saved: readonly Widget[], revision: number) {
  const [draft, setDraft] = useState<Widget[] | null>(null);
  const [startedAt, setStartedAt] = useState(revision);
  const editing = draft !== null;
  const dirty = draft !== null && !sameLayout(draft, saved);
  const start = useCallback(() => {
    setDraft(saved.map((widget) => ({ ...widget })));
    setStartedAt(revision);
  }, [saved, revision]);
  const discard = useCallback(() => setDraft(null), []);
  const add = useCallback((type: WidgetType, cell?: Cell) => {
    const entry = catalogEntry(type)!;
    setDraft((current) => {
      if (!current) return current;
      const spot = cell ?? spotAtBottom(current);
      const widget: Widget = {
        id: crypto.randomUUID(),
        type,
        title: null,
        ...spot,
        w: entry.w,
        h: entry.h,
        config: writeWidgetConfig({}, {}),
      };
      return cell
        ? insertAt(current, widget, cell.x, cell.y)
        : compact([...current, widget]);
    });
  }, []);
  const remove = useCallback(
    (id: string) =>
      setDraft((current) =>
        current
          ? compact(current.filter((widget) => widget.id !== id))
          : current,
      ),
    [],
  );
  const update = useCallback(
    (id: string, patch: Partial<Pick<Widget, "title" | "config">>) =>
      setDraft((current) =>
        current
          ? current.map((widget) =>
              widget.id === id ? { ...widget, ...patch } : widget,
            )
          : current,
      ),
    [],
  );
  return {
    draft,
    editing,
    dirty,
    startedAt,
    start,
    discard,
    add,
    remove,
    update,
    setLayout: setDraft,
  };
}

/** The panel that lists the catalog by group, with search and a preview of each type. */
export function AddWidgetPanel(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (type: WidgetType, cell?: Cell) => void;
}) {
  const [search, setSearch] = useState("");
  const dropped = useRef(false);

  /** A drag from an entry onto the grid adds the widget at that cell; a click adds it at the bottom. */
  const dragFrom = (type: WidgetType) => (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    dropped.current = false;
    const fromX = event.clientX;
    const fromY = event.clientY;
    let moved = false;
    const move = (next: PointerEvent) => {
      if (Math.hypot(next.clientX - fromX, next.clientY - fromY) > 4)
        moved = true;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", end);
    };
    const stop = (up: PointerEvent) => {
      end();
      const grid = document.querySelector("[data-grid]");
      const target = up.target instanceof Element ? up.target : null;
      if (!moved || !grid || target?.closest('[data-slot="sheet-content"]'))
        return;
      const rect = grid.getBoundingClientRect();
      if (
        up.clientX < rect.left ||
        up.clientX > rect.right ||
        up.clientY < rect.top
      )
        return;
      dropped.current = true;
      props.onAdd(type, cellAt(rect, up.clientX, up.clientY));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", end);
  };
  const query = search.trim().toLowerCase();
  const groups = useMemo(
    () =>
      GROUPS.map((group) => ({
        group,
        entries: CATALOG.filter(
          (entry) =>
            entry.group === group &&
            (!query ||
              `${t(entry.name)} ${t(entry.description)}`
                .toLowerCase()
                .includes(query)),
        ),
      })).filter(({ entries }) => entries.length > 0),
    [query],
  );
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent side="right" className="w-96 max-w-full overflow-auto">
        <SheetHeader>
          <SheetTitle>{t("dashboards.edit.addWidget")}</SheetTitle>
          <SheetDescription>
            {t("dashboards.edit.addDescription")}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <Input
            value={search}
            placeholder={t("dashboards.edit.search")}
            aria-label={t("dashboards.edit.search")}
            onChange={(event) => setSearch(event.target.value)}
          />
          {groups.map(({ group, entries }) => (
            <section key={group} className="flex flex-col gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {t(`dashboards.group.${group}`)}
              </h3>
              <ul className="flex flex-col gap-2">
                {entries.map((entry) => (
                  <li key={entry.type}>
                    <button
                      type="button"
                      className="flex w-full flex-col gap-1 rounded-md border p-3 text-start hover:bg-accent"
                      onPointerDown={dragFrom(entry.type)}
                      onClick={() => {
                        if (dropped.current) dropped.current = false;
                        else props.onAdd(entry.type);
                      }}
                    >
                      <span className="text-sm font-medium">
                        {t(entry.name)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t(entry.description)}
                      </span>
                      <span
                        aria-hidden
                        className="h-1.5 rounded-sm bg-muted"
                        style={{ width: `${(entry.w / 12) * 100}%` }}
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function KeyControl(props: {
  name: string;
  spec: KeySpec;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { name, spec, value } = props;
  const label = t(`dashboards.config.${name}` as never);
  if (spec.control === "choice")
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`cfg-${name}`}>{label}</Label>
        <select
          id={`cfg-${name}`}
          className="h-8 rounded-md border bg-background px-2 text-sm"
          value={value as string}
          onChange={(event) => props.onChange(event.target.value)}
        >
          {(spec.options.includes(value as string)
            ? spec.options
            : [value as string, ...spec.options]
          ).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
    );
  if (spec.control === "int")
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`cfg-${name}`}>{label}</Label>
        <Input
          id={`cfg-${name}`}
          type="number"
          min={spec.min}
          max={spec.max}
          defaultValue={value as number}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isInteger(next) && next >= spec.min && next <= spec.max)
              props.onChange(next);
          }}
        />
      </div>
    );
  if (spec.control === "filters")
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`cfg-${name}`}>{label}</Label>
        <Textarea
          id={`cfg-${name}`}
          className="font-mono text-xs"
          defaultValue={JSON.stringify(value, null, 1)}
          onChange={(event) => {
            try {
              const parsed = readFilterSet(JSON.parse(event.target.value));
              if (parsed) props.onChange(parsed.set);
            } catch {
              // An unfinished edit keeps the last valid filters.
            }
          }}
        />
      </div>
    );
  if (spec.control === "list")
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={`cfg-${name}`}>{label}</Label>
        <Input
          id={`cfg-${name}`}
          defaultValue={(value as string[]).join(", ")}
          onChange={(event) =>
            props.onChange(
              event.target.value
                .split(",")
                .map((part) => part.trim())
                .filter(Boolean),
            )
          }
        />
      </div>
    );
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`cfg-${name}`}>{label}</Label>
      <Input
        id={`cfg-${name}`}
        defaultValue={(value as string | null) ?? ""}
        onChange={(event) => props.onChange(event.target.value || null)}
      />
    </div>
  );
}

/** The settings popover of a widget: its title (blank shows the type's name) and its config. */
export function WidgetSettings(props: {
  widget: Widget;
  projectScoped: boolean;
  /** Opens the popover when it first shows, as a widget's Edit filters does. */
  defaultOpen?: boolean;
  onChange: (patch: { title?: string | null; config?: string }) => void;
}) {
  const { widget } = props;
  const read = readWidgetConfig(
    widget.type,
    widget.config,
    props.projectScoped,
  );
  const specs = isWidgetType(widget.type)
    ? specsFor(widget.type, props.projectScoped)
    : undefined;
  return (
    <Popover defaultOpen={props.defaultOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("dashboards.edit.settings")}
        >
          <Settings2 className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`title-${widget.id}`}>
            {t("dashboards.edit.title")}
          </Label>
          <Input
            id={`title-${widget.id}`}
            defaultValue={widget.title ?? ""}
            onChange={(event) =>
              props.onChange({ title: event.target.value || null })
            }
          />
        </div>
        {read.kind === "ok" &&
          specs &&
          Object.entries(specs).map(([name, spec]) => (
            <KeyControl
              key={name}
              name={name}
              spec={spec}
              value={read.values[name]}
              onChange={(value) =>
                props.onChange({
                  config: writeWidgetConfig(read.raw, { [name]: value }),
                })
              }
            />
          ))}
      </PopoverContent>
    </Popover>
  );
}

/** Someone saved the dashboard meanwhile: take theirs, or send this layout again over it. */
export function StaleDialog(props: {
  open: boolean;
  onReload: () => void;
  onOverwrite: () => void;
}) {
  return (
    <Dialog open={props.open}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("dashboards.stale.title")}</DialogTitle>
          <DialogDescription>{t("dashboards.stale.body")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={props.onReload}>
            {t("dashboards.stale.reload")}
          </Button>
          <Button onClick={props.onOverwrite}>
            {t("dashboards.stale.overwrite")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
