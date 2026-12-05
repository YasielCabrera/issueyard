// The Display popover of 06 "Display schema": the active layout's controls
// and "Reset to default".
import { SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import {
  GROUP_FIELDS,
  ORDER_FIELDS,
  PROPERTIES,
  type GroupBy,
  type ListDisplay,
  type Property,
} from "./model/display.js";
import { useView } from "./view-context.js";

function Row(props: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <label htmlFor={props.htmlFor} className="text-sm text-muted-foreground">
        {props.label}
      </label>
      {props.children}
    </div>
  );
}

const selectClass =
  "h-8 w-40 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

const WEEK_STARTS = [1, 0, 6] as const;

/** The timeline's and calendar's own controls (06 "Display schema"). */
function DatedControls() {
  const view = useView();
  if (view.activeLayout === "timeline") {
    const timeline = view.display.timeline;
    const set = (patch: Partial<typeof timeline>) =>
      view.setDisplay({ ...view.display, timeline: { ...timeline, ...patch } });
    return (
      <>
        <Row label={t("views.timeline.scale")} htmlFor="display-scale">
          <select
            id="display-scale"
            className={selectClass}
            value={timeline.scale}
            onChange={(e) =>
              set({ scale: e.target.value as typeof timeline.scale })
            }
          >
            {(["week", "month", "quarter"] as const).map((value) => (
              <option key={value} value={value}>
                {t(`views.timeline.scale.${value}`)}
              </option>
            ))}
          </select>
        </Row>
        <OrderingRows
          ordering={timeline.ordering}
          onChange={(ordering) => set({ ordering })}
        />
        <Toggle
          label={t("views.display.subTicketsSeparate")}
          checked={timeline.subTickets.separate}
          onChange={(separate) =>
            set({ subTickets: { ...timeline.subTickets, separate } })
          }
        />
      </>
    );
  }
  const calendar = view.display.calendar;
  const set = (patch: Partial<typeof calendar>) =>
    view.setDisplay({ ...view.display, calendar: { ...calendar, ...patch } });
  return (
    <>
      <Row label={t("views.calendar.mode")} htmlFor="display-mode">
        <select
          id="display-mode"
          className={selectClass}
          value={calendar.mode}
          onChange={(e) =>
            set({ mode: e.target.value as typeof calendar.mode })
          }
        >
          {(["month", "byDay", "byWeek"] as const).map((value) => (
            <option key={value} value={value}>
              {t(`views.calendar.mode.${value}`)}
            </option>
          ))}
        </select>
      </Row>
      <Row label={t("views.calendar.dateField")} htmlFor="display-date-field">
        <select
          id="display-date-field"
          className={selectClass}
          value={calendar.dateField}
          onChange={(e) =>
            set({ dateField: e.target.value as typeof calendar.dateField })
          }
        >
          {(["dueDate", "startDate"] as const).map((value) => (
            <option key={value} value={value}>
              {t(`views.calendar.dateField.${value}`)}
            </option>
          ))}
        </select>
      </Row>
      {calendar.mode === "byDay" && (
        <Row label={t("views.calendar.days")} htmlFor="display-days">
          <select
            id="display-days"
            className={selectClass}
            value={calendar.days}
            onChange={(e) => set({ days: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Row>
      )}
      {calendar.mode === "byWeek" && (
        <>
          <Row label={t("views.calendar.weeks")} htmlFor="display-weeks">
            <select
              id="display-weeks"
              className={selectClass}
              value={calendar.weeks}
              onChange={(e) => set({ weeks: Number(e.target.value) })}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Row>
          <Toggle
            label={t("views.calendar.splitByDay")}
            checked={calendar.splitByDay}
            onChange={(splitByDay) => set({ splitByDay })}
          />
        </>
      )}
      <Toggle
        label={t("views.calendar.showUnscheduledToggle")}
        checked={calendar.showUnscheduled}
        onChange={(showUnscheduled) => set({ showUnscheduled })}
      />
      <Row label={t("views.display.weekStart")} htmlFor="display-week-start">
        <select
          id="display-week-start"
          className={selectClass}
          value={view.display.weekStart}
          onChange={(e) =>
            view.setDisplay({
              ...view.display,
              weekStart: Number(e.target.value) as 0 | 1 | 6,
            })
          }
        >
          {WEEK_STARTS.map((day) => (
            <option key={day} value={day}>
              {t(`views.display.weekStart.${day}`)}
            </option>
          ))}
        </select>
      </Row>
    </>
  );
}

function OrderingRows(props: {
  ordering: ListDisplay["ordering"];
  onChange: (ordering: ListDisplay["ordering"]) => void;
}) {
  return (
    <Row label={t("views.display.ordering")} htmlFor="display-ordering">
      <div className="flex gap-1">
        <select
          id="display-ordering"
          className={cn(selectClass, "w-28")}
          value={props.ordering.field}
          onChange={(e) =>
            props.onChange({
              ...props.ordering,
              field: e.target.value as ListDisplay["ordering"]["field"],
            })
          }
        >
          {ORDER_FIELDS.map((f) => (
            <option key={f} value={f}>
              {t(`views.order.${f}`)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("views.display.direction")}
          className={cn(selectClass, "w-[4.75rem]")}
          value={props.ordering.direction}
          onChange={(e) =>
            props.onChange({
              ...props.ordering,
              direction: e.target.value as "asc" | "desc",
            })
          }
        >
          <option value="asc">{t("views.display.asc")}</option>
          <option value="desc">{t("views.display.desc")}</option>
        </select>
      </div>
    </Row>
  );
}

export function DisplayPanel(props: { onReset: () => void }) {
  const view = useView();
  const layout = view.layout;
  const dated =
    view.activeLayout === "timeline" || view.activeLayout === "calendar";
  const list = view.display[layout];
  const set = (patch: Partial<ListDisplay>) =>
    view.setDisplay({ ...view.display, [layout]: { ...list, ...patch } });
  const groups = GROUP_FIELDS.filter(
    (g) =>
      (g !== "project" || view.scope.kind === "workspace") &&
      (g !== "cycle" || view.match.features.cycles) &&
      (g !== "initiative" || view.match.features.initiatives),
  );
  const groupOptions =
    layout === "board" ? groups.filter((g) => g !== "none") : groups;
  const toggleProperty = (p: Property) =>
    set({
      properties: list.properties.includes(p)
        ? list.properties.filter((x) => x !== p)
        : [...list.properties, p],
    });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm">
          <SlidersHorizontal />
          {t("views.toolbar.display")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80"
        aria-label={t("views.toolbar.display")}
      >
        <div className="flex flex-col">
          {dated ? (
            <>
              <DatedControls />
              <Toggle
                label={t("views.display.archived")}
                checked={view.display.showArchived}
                onChange={(v) =>
                  view.setDisplay({ ...view.display, showArchived: v })
                }
              />
            </>
          ) : (
            <>
              <Row label={t("views.display.group")} htmlFor="display-group">
                <select
                  id="display-group"
                  className={selectClass}
                  value={list.group}
                  onChange={(e) => {
                    const group = e.target.value as GroupBy;
                    set({
                      group,
                      subGroup:
                        list.subGroup === group ? "none" : list.subGroup,
                    });
                  }}
                >
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>
                      {t(`views.groupBy.${g}`)}
                    </option>
                  ))}
                </select>
              </Row>
              <Row
                label={t("views.display.subGroup")}
                htmlFor="display-subgroup"
              >
                <select
                  id="display-subgroup"
                  className={selectClass}
                  value={list.subGroup}
                  onChange={(e) => set({ subGroup: e.target.value as GroupBy })}
                >
                  {groups
                    .filter((g) => g === "none" || g !== list.group)
                    .map((g) => (
                      <option key={g} value={g}>
                        {t(`views.groupBy.${g}`)}
                      </option>
                    ))}
                </select>
              </Row>
              <OrderingRows
                ordering={list.ordering}
                onChange={(ordering) => set({ ordering })}
              />
              <Toggle
                label={t("views.display.showEmpty")}
                checked={list.showEmptyGroups}
                onChange={(v) => set({ showEmptyGroups: v })}
              />
              <Toggle
                label={t("views.display.subTicketsSeparate")}
                checked={list.subTickets.separate}
                onChange={(v) =>
                  set({ subTickets: { ...list.subTickets, separate: v } })
                }
              />
              <Toggle
                label={t("views.display.subTicketsNested")}
                checked={list.subTickets.nested}
                onChange={(v) =>
                  set({ subTickets: { ...list.subTickets, nested: v } })
                }
              />
              {list.subTickets.nested && (
                <Toggle
                  label={t("views.display.subTicketsCollapsed")}
                  checked={list.subTickets.collapsed}
                  onChange={(v) =>
                    set({ subTickets: { ...list.subTickets, collapsed: v } })
                  }
                />
              )}
              <Toggle
                label={t("views.display.relations")}
                checked={list.showRelations}
                onChange={(v) => set({ showRelations: v })}
              />
              <Toggle
                label={t("views.display.archived")}
                checked={view.display.showArchived}
                onChange={(v) =>
                  view.setDisplay({ ...view.display, showArchived: v })
                }
              />
              <p className="mt-3 mb-1 text-xs text-muted-foreground">
                {t("views.display.properties")}
              </p>
              <div className="flex flex-wrap gap-1">
                {PROPERTIES.filter(
                  (p) =>
                    (p !== "project" || view.scope.kind === "workspace") &&
                    (p !== "cycle" || view.match.features.cycles) &&
                    (p !== "initiative" || view.match.features.initiatives),
                ).map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={list.properties.includes(p)}
                    onClick={() => toggleProperty(p)}
                    className={cn(
                      "h-6 rounded-sm px-1.5 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      list.properties.includes(p)
                        ? "bg-secondary text-secondary-foreground"
                        : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {t(`views.property.${p}`)}
                  </button>
                ))}
              </div>
            </>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 self-start"
            onClick={props.onReset}
          >
            {t("views.display.reset")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Toggle(props: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 py-1 text-sm text-muted-foreground">
      {props.label}
      <input
        type="checkbox"
        role="switch"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
        className="size-4 accent-primary"
      />
    </label>
  );
}
