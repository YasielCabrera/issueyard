import { CirclePlay, Flag, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import { Calendar } from "../../components/ui/calendar.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatLongDate, toDate } from "../../strings/dates.js";
import { t } from "../../strings/index.js";
import { daysBetween } from "../cycles/model.js";
import { calendarDay, DATE_SHORTCUTS, dateShortcuts } from "../issue/dates.js";
import { PILL } from "./pill.js";

export type DateField = "start" | "target";

export type InitiativeDates = {
  start: string | null;
  target: string | null;
  /** The day health counts from when there is no start date. */
  createdAt: string;
  /** The target has passed and the initiative isn't finished. */
  overdue: boolean;
};

const ICON = { start: CirclePlay, target: Flag };

/**
 * The time frame under both pickers. Like a cycle's, the length and the days
 * left count the target day; a missing date says what it means instead.
 */
export function timeFrameLines(dates: InitiativeDates, now: Date): string[] {
  const { start, target, overdue } = dates;
  const today = calendarDay(now);
  const lines: string[] = [];
  if (target) {
    const past = daysBetween(target, today);
    const left = daysBetween(today, target) + 1;
    if (start) {
      const days = daysBetween(start, target) + 1;
      lines.push(
        overdue
          ? t("initiatives.dates.past", { days, past })
          : target >= today
            ? t("initiatives.dates.left", { days, left })
            : t("initiatives.dates.length", { days }),
      );
    } else if (overdue) {
      lines.push(t("initiatives.dates.pastOnly", { past }));
    } else if (target >= today) {
      lines.push(t("initiatives.dates.leftOnly", { left }));
    }
  }
  if (!start)
    lines.push(
      t("initiatives.dates.noStart", {
        created: formatDate(dates.createdAt.slice(0, 10), now),
      }),
    );
  if (!target) lines.push(t("initiatives.dates.noTarget"));
  return lines;
}

/** One of the initiative's two date pills, labeled, with "Not set" when empty. */
export function DatePill(props: {
  field: DateField;
  dates: InitiativeDates;
  readOnly: boolean;
  now: Date;
  onChange: (day: string | null) => void;
}) {
  const { field, dates, now, readOnly } = props;
  const [open, setOpen] = useState(false);
  const value = dates[field];
  const Icon = ICON[field];
  const name = t(`initiatives.detail.${field}`);
  const long = t(`initiatives.dates.${field}`);
  const overdue = field === "target" && dates.overdue;
  const min = field === "target" ? (dates.start ?? undefined) : undefined;
  const max = field === "start" ? (dates.target ?? undefined) : undefined;
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);
  const shortcuts = dateShortcuts(now);
  const set = (day: string | null) => {
    setOpen(false);
    if (day !== value) props.onChange(day);
  };
  const shown = value ? formatDate(value, now) : t("initiatives.dates.notSet");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-date={field}
          data-empty={value ? undefined : ""}
          data-overdue={overdue ? "" : undefined}
          aria-label={`${name} ${shown}${overdue ? `, ${t("initiatives.dates.overdue")}` : ""}`}
          className={cn(
            PILL,
            "group",
            !value && "bg-transparent ring-1 ring-input ring-inset",
            overdue && "bg-overdue text-destructive-text",
          )}
        >
          <Icon aria-hidden className="size-3.5" />
          <span className={cn(!overdue && "text-muted-foreground")}>
            {name}
          </span>
          <span
            className={cn("tabular-nums", !value && "text-muted-foreground")}
          >
            {shown}
          </span>
          {!value && !readOnly && (
            <Plus
              aria-hidden
              className="-ml-0.5 size-3 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-auto flex-col p-2"
        aria-label={long}
      >
        <div className="flex items-baseline justify-between gap-4 px-1 pb-1">
          <span className="text-sm font-medium">{long}</span>
          <span
            className={cn(
              "text-xs tabular-nums",
              !value && "text-muted-foreground",
            )}
          >
            {value ? formatLongDate(value) : shown}
          </span>
        </div>
        {!readOnly && (
          <>
            {DATE_SHORTCUTS.filter(([key]) => allowed(shortcuts[key])).map(
              ([key, label]) => (
                <Button
                  key={key}
                  variant="ghost"
                  size="sm"
                  className="justify-between font-normal"
                  onClick={() => set(shortcuts[key])}
                >
                  {t(label)}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatDate(shortcuts[key], now)}
                  </span>
                </Button>
              ),
            )}
            <Calendar
              mode="single"
              required
              className="p-1"
              selected={value ? toDate(value) : undefined}
              defaultMonth={toDate(value ?? min ?? max ?? calendarDay(now))}
              disabled={[
                ...(min ? [{ before: toDate(min) }] : []),
                ...(max ? [{ after: toDate(max) }] : []),
              ]}
              onSelect={(date) => set(calendarDay(date))}
            />
            {value && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start font-normal"
                onClick={() => set(null)}
              >
                <X aria-hidden />
                {t(`initiatives.dates.clear.${field}`)}
              </Button>
            )}
          </>
        )}
        <div
          data-time-frame
          className="-mx-2 mt-1 -mb-2 flex flex-col gap-0.5 border-t px-3 py-2 text-xs text-muted-foreground"
        >
          {timeFrameLines(dates, now).map((line) => (
            <p key={line} className="max-w-60">
              {line}
            </p>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
