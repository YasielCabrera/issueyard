// The Filter menu and the pill row of 06 "View toolbar": pick a field, then
// values; the condition takes the field's default operator. A pill's
// operator and values edit in place.
import { Check, ListFilter, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { cn } from "../../lib/utils.js";
import type { MessageKey } from "../../strings/index.js";
import { t } from "../../strings/index.js";
import {
  DATE_PRESETS,
  fieldDisabled,
  fieldLabel,
  offeredFields,
  valueLabel,
  valueOptions,
  type ValueOption,
} from "./model/filter-values.js";
import {
  addCondition,
  FIELDS,
  removeCondition,
  updateCondition,
  type FilterCondition,
  type FilterField,
  type FilterSet,
} from "./model/filters.js";
import { OPERATORS } from "../../../packages/filters/src/schema.js";
import { useView } from "./view-context.js";

type Props = { filters: FilterSet; onChange: (filters: FilterSet) => void };

/** The toolbar's Filter button (`F`). */
export function FilterMenu(
  props: Props & { open: boolean; onOpenChange: (open: boolean) => void },
) {
  const view = useView();
  const [field, setField] = useState<FilterField | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const close = () => {
    props.onOpenChange(false);
    setField(null);
  };
  const add = (f: FilterField, values: unknown[]) => {
    props.onChange(addCondition(props.filters, f, values));
    close();
  };
  return (
    <Popover
      open={props.open}
      onOpenChange={(open) => {
        props.onOpenChange(open);
        if (!open) setField(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-keyshortcuts="F">
          <ListFilter />
          {t("views.toolbar.filter")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-0">
        {field === null ? (
          <Command>
            <CommandInput placeholder={t("views.filter.searchFields")} />
            <CommandList>
              <CommandEmpty>{t("views.filter.noField")}</CommandEmpty>
              <CommandGroup>
                {offeredFields(view.data, view.scope).map((f) => (
                  <CommandItem
                    key={f}
                    value={fieldLabel(f)}
                    onSelect={() => setField(f)}
                  >
                    {fieldLabel(f)}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        ) : (
          <ValueList
            field={field}
            selected={[]}
            onPick={(value) => add(field, [value])}
            draft={draft}
            setDraft={setDraft}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ValueList(props: {
  field: FilterField;
  selected: readonly unknown[];
  onPick: (value: unknown) => void;
  draft: string | null;
  setDraft: (value: string | null) => void;
}) {
  const view = useView();
  const kind = FIELDS[props.field].kind;
  if (kind === "text" || kind === "number" || props.field === "githubRepo")
    return (
      <form
        className="flex flex-col gap-2 p-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = (props.draft ?? "").trim();
          if (!text) return;
          props.onPick(
            kind === "number"
              ? Number(text)
              : props.field === "githubRepo"
                ? text.toLowerCase()
                : text,
          );
          props.setDraft(null);
        }}
      >
        <label className="text-xs text-muted-foreground" htmlFor="filter-value">
          {fieldLabel(props.field)}
        </label>
        <input
          id="filter-value"
          autoFocus
          type={kind === "number" ? "number" : "text"}
          value={props.draft ?? ""}
          onChange={(event) => props.setDraft(event.target.value)}
          className="h-8 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
      </form>
    );
  const options =
    kind === "date"
      ? DATE_PRESETS.map((p) => ({
          value: p,
          label: valueLabel(props.field, p, view.data, view.scope).label,
        }))
      : valueOptions(props.field, view.data, view.scope);
  return (
    <Command>
      <CommandInput
        placeholder={t("views.filter.searchValues", {
          field: fieldLabel(props.field),
        })}
      />
      <CommandList>
        <CommandEmpty>{t("views.filter.noValue")}</CommandEmpty>
        {groupsOf(options).map((group, index) => (
          <CommandGroup
            key={`${index}:${group.heading}`}
            heading={group.heading}
          >
            {group.options.map((option) => (
              <CommandItem
                key={String(option.value)}
                value={`${option.label} ${String(option.value)}`}
                onSelect={() => props.onPick(option.value)}
              >
                <Check
                  className={cn(
                    !props.selected.includes(option.value) && "invisible",
                  )}
                />
                {option.color && (
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: option.color }}
                  />
                )}
                {option.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      {kind === "date" && (
        <form
          className="flex gap-2 border-t p-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (props.draft) props.onPick(props.draft);
          }}
        >
          <input
            type="date"
            aria-label={t("views.filter.customDate")}
            value={props.draft ?? ""}
            onChange={(event) => props.setDraft(event.target.value)}
            className="h-8 flex-1 rounded-md border border-input bg-transparent px-2 text-sm"
          />
          <Button type="submit" size="sm" variant="outline">
            {t("views.filter.apply")}
          </Button>
        </form>
      )}
    </Command>
  );
}

/** Adjacent options that share a `group`, each run under its heading. */
function groupsOf(options: readonly ValueOption[]) {
  const groups: { heading: string | undefined; options: ValueOption[] }[] = [];
  for (const option of options) {
    const last = groups.at(-1);
    if (last && last.heading === option.group) last.options.push(option);
    else groups.push({ heading: option.group, options: [option] });
  }
  return groups;
}

/** The pill row under the view row, shown when the effective set has conditions. */
export function FilterPills(
  props: Props & { dropped: number; onDiscard?: () => void },
) {
  const view = useView();
  const { filters } = props;
  if (filters.conditions.length === 0 && props.dropped === 0) return null;
  return (
    <div
      data-testid="filter-pills"
      className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5"
    >
      {filters.conditions.map((condition) => (
        <ConditionPill
          key={condition.id}
          condition={condition}
          disabled={fieldDisabled(condition.field, view.data, view.scope)}
          onChange={(change) =>
            props.onChange(updateCondition(filters, condition.id, change))
          }
          onRemove={() =>
            props.onChange(removeCondition(filters, condition.id))
          }
        />
      ))}
      {filters.conditions.length >= 2 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs">
              {t(
                filters.match === "all"
                  ? "views.filter.matchAll"
                  : "views.filter.matchAny",
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem
              onSelect={() => props.onChange({ ...filters, match: "all" })}
            >
              {t("views.filter.matchAll")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => props.onChange({ ...filters, match: "any" })}
            >
              {t("views.filter.matchAny")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {props.dropped > 0 && (
        <span role="status" className="text-xs text-warning">
          {t("views.filter.unreadable", { count: props.dropped })}
        </span>
      )}
      {filters.conditions.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          onClick={() => props.onChange({ ...filters, conditions: [] })}
        >
          {t("views.filter.clear")}
        </Button>
      )}
    </div>
  );
}

function PillPart(props: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={cn("flex h-6 items-center px-1.5", props.className)}
      aria-label={props.label}
    >
      {props.children}
    </span>
  );
}

function ConditionPill(props: {
  condition: FilterCondition;
  disabled: boolean;
  onChange: (change: Partial<Pick<FilterCondition, "op" | "values">>) => void;
  onRemove: () => void;
}) {
  const view = useView();
  const { condition } = props;
  const kind = FIELDS[condition.field].kind;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const values = condition.values as unknown[];
  const labels = values.map((v) =>
    valueLabel(condition.field, v, view.data, view.scope),
  );
  const needsValues = !["is_set", "is_not_set"].includes(condition.op);
  const toggle = (value: unknown) => {
    if (kind !== "set") {
      props.onChange({ values: [value] as never });
      setOpen(false);
      return;
    }
    props.onChange({
      values: (values.includes(value)
        ? values.filter((v) => v !== value)
        : [...values, value]) as never,
    });
  };
  return (
    <span
      data-testid="filter-pill"
      data-field={condition.field}
      className={cn(
        "flex items-center rounded-sm bg-muted text-xs",
        props.disabled && "opacity-50",
      )}
      title={props.disabled ? t("views.filter.featureOff") : undefined}
    >
      <PillPart className="text-muted-foreground">
        {fieldLabel(condition.field)}
      </PillPart>
      <DropdownMenu>
        <DropdownMenuTrigger className="h-6 rounded-sm px-1 hover:bg-accent">
          {t(`views.op.${condition.op}`)}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {(OPERATORS[kind] as readonly string[]).map((op) => (
            <DropdownMenuItem
              key={op}
              onSelect={() =>
                props.onChange({ op: op as FilterCondition["op"] })
              }
            >
              {t(`views.op.${op}` as MessageKey)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {needsValues && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger className="flex h-6 max-w-64 items-center gap-1 rounded-sm px-1 font-medium hover:bg-accent">
            {labels.length === 0 ? (
              <span className="text-muted-foreground">
                {t("views.filter.pickValues")}
              </span>
            ) : (
              labels.map((l, i) => (
                <span
                  key={i}
                  className={cn(
                    "truncate",
                    l.deleted && "text-destructive-text",
                  )}
                >
                  {l.label}
                  {i < labels.length - 1 ? "," : ""}
                </span>
              ))
            )}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-0">
            <ValueList
              field={condition.field}
              selected={values}
              onPick={toggle}
              draft={draft}
              setDraft={setDraft}
            />
            {labels.some((l) => l.deleted) && (
              <div className="border-t p-1">
                {values.map((v, i) =>
                  labels[i].deleted ? (
                    <Button
                      key={i}
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      onClick={() =>
                        props.onChange({
                          values: values.filter((x) => x !== v) as never,
                        })
                      }
                    >
                      <X />
                      {labels[i].label}
                    </Button>
                  ) : null,
                )}
              </div>
            )}
          </PopoverContent>
        </Popover>
      )}
      <button
        type="button"
        aria-label={t("views.filter.remove", {
          field: fieldLabel(condition.field),
        })}
        onClick={props.onRemove}
        className="flex size-6 items-center justify-center rounded-sm hover:bg-accent"
      >
        <X className="size-3" />
      </button>
    </span>
  );
}
