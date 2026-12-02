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

export function DisplayPanel(props: { onReset: () => void }) {
  const view = useView();
  const layout = view.layout;
  const list = view.display[layout];
  const set = (patch: Partial<ListDisplay>) =>
    view.setDisplay({ ...view.display, [layout]: { ...list, ...patch } });
  const groups = GROUP_FIELDS.filter(
    (g) =>
      (g !== "project" || view.scope.kind === "workspace") &&
      (g !== "cycle" || view.data.projects.some((p) => p.features.cycles)) &&
      (g !== "initiative" ||
        view.data.projects.some((p) => p.features.initiatives)),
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
          <Row label={t("views.display.group")} htmlFor="display-group">
            <select
              id="display-group"
              className={selectClass}
              value={list.group}
              onChange={(e) => {
                const group = e.target.value as GroupBy;
                set({
                  group,
                  subGroup: list.subGroup === group ? "none" : list.subGroup,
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
          <Row label={t("views.display.subGroup")} htmlFor="display-subgroup">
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
          <Row label={t("views.display.ordering")} htmlFor="display-ordering">
            <div className="flex gap-1">
              <select
                id="display-ordering"
                className={cn(selectClass, "w-28")}
                value={list.ordering.field}
                onChange={(e) =>
                  set({
                    ordering: {
                      ...list.ordering,
                      field: e.target.value as ListDisplay["ordering"]["field"],
                    },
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
                value={list.ordering.direction}
                onChange={(e) =>
                  set({
                    ordering: {
                      ...list.ordering,
                      direction: e.target.value as "asc" | "desc",
                    },
                  })
                }
              >
                <option value="asc">{t("views.display.asc")}</option>
                <option value="desc">{t("views.display.desc")}</option>
              </select>
            </div>
          </Row>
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
              (p) => p !== "project" || view.scope.kind === "workspace",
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
