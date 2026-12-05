import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import {
  addDays,
  cycleLength,
  nextCycleName,
  nextCycleStart,
} from "../../../packages/planning/src/index.js";
import { t, type MessageKey } from "../../strings/index.js";
import { stateIn, datesOf, type ProjectCycle } from "./model.js";

export type CycleInput = {
  name: string;
  goal: string;
  startDate: string;
  endDate: string;
};

const WEEKS = [1, 2, 3, 4];
const field =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm";

/** New cycle and Edit cycle (09 "Create and edit"). Locked date fields are disabled with a hint. */
export function CycleDialog(props: {
  cycles: readonly ProjectCycle[];
  /** Absent for a new cycle. */
  cycle?: ProjectCycle;
  today: string;
  /** Resolves with an error name to show, or undefined when it applied. */
  onSubmit: (input: CycleInput) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const { cycle, today } = props;
  const state = cycle ? stateIn(cycle, today) : "UPCOMING";
  const initialStart = cycle
    ? datesOf(cycle).startDate
    : nextCycleStart(props.cycles.map(datesOf), today);
  const initialEnd = cycle ? datesOf(cycle).endDate : addDays(initialStart, 13);
  const [name, setName] = useState(
    cycle?.name ??
      nextCycleName(props.cycles.map((c) => ({ ...datesOf(c), name: c.name }))),
  );
  const [goal, setGoal] = useState(cycle?.goal ?? "");
  const [startDate, setStartDate] = useState(initialStart);
  const [endDate, setEndDate] = useState(initialEnd);
  const [custom, setCustom] = useState(
    cycle ? !matchesWeeks(initialStart, initialEnd) : false,
  );
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const startLocked = state !== "UPCOMING";
  const endLocked = state === "COMPLETED";
  const weeks = custom ? "custom" : String(lengthWeeks(startDate, endDate));

  const chooseLength = (value: string) => {
    if (value === "custom") return setCustom(true);
    setCustom(false);
    setEndDate(addDays(startDate, 7 * Number(value) - 1));
  };
  const chooseStart = (value: string) => {
    setStartDate(value);
    if (!custom && value) setEndDate(addDays(value, 7 * Number(weeks) - 1));
  };

  const submit = async () => {
    setBusy(true);
    const failure = await props.onSubmit({ name, goal, startDate, endDate });
    setBusy(false);
    if (failure) setError(failure);
    else props.onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {cycle ? t("cycles.dialog.editTitle") : t("cycles.dialog.newTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="cycle-name">{t("cycles.dialog.name")}</Label>
            <Input
              id="cycle-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cycle-goal">{t("cycles.dialog.goal")}</Label>
            <Textarea
              id="cycle-goal"
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="cycle-start">{t("cycles.dialog.starts")}</Label>
              <input
                id="cycle-start"
                type="date"
                className={field}
                value={startDate}
                disabled={startLocked}
                onChange={(event) => chooseStart(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cycle-length">{t("cycles.dialog.length")}</Label>
              <select
                id="cycle-length"
                className={field}
                value={weeks}
                disabled={endLocked || startLocked}
                onChange={(event) => chooseLength(event.target.value)}
              >
                {WEEKS.map((n) => (
                  <option key={n} value={String(n)}>
                    {t("cycles.length.weeks", { count: n })}
                  </option>
                ))}
                <option value="custom">{t("cycles.dialog.custom")}</option>
              </select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cycle-end">{t("cycles.dialog.ends")}</Label>
            <input
              id="cycle-end"
              type="date"
              className={field}
              value={endDate}
              disabled={endLocked}
              onChange={(event) => {
                setEndDate(event.target.value);
                setCustom(true);
              }}
            />
          </div>
          {startLocked ? (
            <p className="text-xs text-muted-foreground">
              {state === "ACTIVE"
                ? t("cycles.dialog.lockedStart")
                : t("cycles.dialog.lockedDates")}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {t(
                (`cycles.error.${error}` in cycleErrors
                  ? `cycles.error.${error}`
                  : "cycles.error.generic") as MessageKey,
              )}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("cycles.dialog.cancel")}
          </Button>
          <Button disabled={busy} onClick={() => void submit()}>
            {cycle ? t("cycles.dialog.save") : t("cycles.dialog.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const cycleErrors: Record<string, true> = {
  "cycles.error.NameInvalid": true,
  "cycles.error.GoalTooLong": true,
  "cycles.error.InvalidCycleRange": true,
  "cycles.error.CycleOverlap": true,
  "cycles.error.CycleDatesLocked": true,
};

function matchesWeeks(start: string, end: string) {
  const { unit, count } = cycleLength(start, end);
  return unit === "weeks" && count >= 1 && count <= 4;
}

const lengthWeeks = (start: string, end: string) =>
  matchesWeeks(start, end) ? cycleLength(start, end).count : 2;
