import { useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { Calendar } from "../../components/ui/calendar.js";
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { t } from "../../strings/index.js";

/** Tomorrow 09:00 local. */
export function tomorrowNine(now: Date): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

/** The next Monday 09:00 local, after today. */
export function nextMondayNine(now: Date): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  d.setHours(9, 0, 0, 0);
  return d;
}

/** Snooze choices (11 "Row actions"): Tomorrow, Next week, or a picked date and time. */
export function SnoozeMenu(props: {
  children: ReactNode;
  onSnooze: (until: Date) => void;
  now?: () => Date;
  /** Controlled, for the `H` shortcut. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const now = props.now ?? (() => new Date());
  const [held, setHeld] = useState(false);
  const open = props.open ?? held;
  const setOpen = props.onOpenChange ?? setHeld;
  const [picking, setPicking] = useState(false);
  const [day, setDay] = useState<Date | undefined>();
  const [time, setTime] = useState("09:00");
  const choose = (until: Date) => {
    props.onSnooze(until);
    setOpen(false);
    setPicking(false);
  };
  const picked = () => {
    if (!day) return undefined;
    const [h = 9, m = 0] = time.split(":").map(Number);
    const d = new Date(day);
    d.setHours(h, m, 0, 0);
    return d > now() ? d : undefined;
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{props.children}</PopoverTrigger>
      <PopoverContent className="w-auto p-1" align="end">
        <div className="flex flex-col">
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => choose(tomorrowNine(now()))}
          >
            {t("inbox.snooze.tomorrow")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => choose(nextMondayNine(now()))}
          >
            {t("inbox.snooze.nextWeek")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="justify-start"
            onClick={() => setPicking(true)}
          >
            {t("inbox.snooze.pick")}
          </Button>
        </div>
        {picking && (
          <div className="border-t p-2">
            <Calendar
              mode="single"
              selected={day}
              onSelect={setDay}
              disabled={{ before: now() }}
            />
            <div className="flex items-center gap-2">
              <Input
                type="time"
                aria-label={t("inbox.snooze.time")}
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!picked()}
                onClick={() => choose(picked()!)}
              >
                {t("inbox.snooze.confirm")}
              </Button>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
