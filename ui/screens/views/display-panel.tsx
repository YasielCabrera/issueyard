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

/** A labelled select; `onChange` gets the chosen option itself. */
function SelectRow<T extends string | number>(props: {
  label: string;
  id: string;
  value: T;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (option: T) => void;
}) {
  return (
    <Row label={props.label} htmlFor={props.id}>
      <select
        id={props.id}
        className={selectClass}
        value={props.value}
        onChange={(e) =>
          props.onChange(
            props.options.find((o) => String(o) === e.target.value)!,
          )
        }
      >
        {props.options.map((option) => (
          <option key={option} value={option}>
            {props.text(option)}
          </option>
        ))}
      </select>
    </Row>
  );
}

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
        <SelectRow
          label={t("views.timeline.scale")}
          id="display-scale"
          value={timeline.scale}
          options={["week", "month", "quarter"]}
          text={(scale) => t(`views.timeline.scale.${scale}`)}
          onChange={(scale) => set({ scale })}
        />
        <OrderingRows
          ordering={timeline.ordering}
          onChange={(ordering) => set({ ordering })}
        />
        <Toggle
          label={t("views.display.subIssuesSeparate")}
          checked={timeline.subIssues.separate}
          onChange={(separate) =>
            set({ subIssues: { ...timeline.subIssues, separate } })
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
      <SelectRow
        label={t("views.calendar.mode")}
        id="display-mode"
        value={calendar.mode}
        options={["month", "byDay", "byWeek"]}
        text={(mode) => t(`views.calendar.mode.${mode}`)}
        onChange={(mode) => set({ mode })}
      />
      <SelectRow
        label={t("views.calendar.dateField")}
        id="display-date-field"
        value={calendar.dateField}
        options={["dueDate", "startDate"]}
        text={(field) => t(`views.calendar.dateField.${field}`)}
        onChange={(dateField) => set({ dateField })}
      />
      {calendar.mode === "byDay" && (
        <SelectRow
          label={t("views.calendar.days")}
          id="display-days"
          value={calendar.days}
          options={[1, 2, 3, 4, 5, 6, 7]}
          text={String}
          onChange={(days) => set({ days })}
        />
      )}
      {calendar.mode === "byWeek" && (
        <>
          <SelectRow
            label={t("views.calendar.weeks")}
            id="display-weeks"
            value={calendar.weeks}
            options={[1, 2, 3, 4]}
            text={String}
            onChange={(weeks) => set({ weeks })}
          />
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
      <SelectRow
        label={t("views.display.weekStart")}
        id="display-week-start"
        value={view.display.weekStart}
        options={WEEK_STARTS}
        text={(day) => t(`views.display.weekStart.${day}`)}
        onChange={(weekStart) =>
          view.setDisplay({ ...view.display, weekStart })
        }
      />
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
              <SelectRow
                label={t("views.display.group")}
                id="display-group"
                value={list.group}
                options={groupOptions}
                text={(g) => t(`views.groupBy.${g}`)}
                onChange={(group) =>
                  set({
                    group,
                    subGroup: list.subGroup === group ? "none" : list.subGroup,
                  })
                }
              />
              <SelectRow
                label={t("views.display.subGroup")}
                id="display-subgroup"
                value={list.subGroup}
                options={groups.filter((g) => g === "none" || g !== list.group)}
                text={(g) => t(`views.groupBy.${g}`)}
                onChange={(subGroup) => set({ subGroup })}
              />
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
                label={t("views.display.subIssuesSeparate")}
                checked={list.subIssues.separate}
                onChange={(v) =>
                  set({ subIssues: { ...list.subIssues, separate: v } })
                }
              />
              <Toggle
                label={t("views.display.subIssuesNested")}
                checked={list.subIssues.nested}
                onChange={(v) =>
                  set({ subIssues: { ...list.subIssues, nested: v } })
                }
              />
              {list.subIssues.nested && (
                <Toggle
                  label={t("views.display.subIssuesCollapsed")}
                  checked={list.subIssues.collapsed}
                  onChange={(v) =>
                    set({ subIssues: { ...list.subIssues, collapsed: v } })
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
