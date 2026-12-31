import { cn } from "../../lib/utils.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.js";
import { t } from "../../strings/index.js";
import type { Health, InitiativeRow } from "./api.js";
import { healthInputs } from "./model.js";

export const HEALTH_COLOR: Record<Health, string> = {
  ON_TRACK: "bg-health-on-track",
  AT_RISK: "bg-health-at-risk",
  OFF_TRACK: "bg-health-off-track",
};

/** "62% done · 70% of time elapsed · 8 points behind". */
export function healthSentence(row: InitiativeRow): string {
  const inputs = healthInputs(row);
  if (!inputs) return t("initiatives.health.detailOnly", { done: 0 });
  const gap =
    inputs.gap === 0
      ? t("initiatives.health.onPace")
      : inputs.gap < 0
        ? t("initiatives.health.behind", { points: -inputs.gap })
        : t("initiatives.health.ahead", { points: inputs.gap });
  return t("initiatives.health.detail", {
    done: inputs.done,
    elapsed: inputs.elapsed,
    gap,
  });
}

/**
 * An initiative's health (12 §3.3): an 8 px dot in the health color and the
 * words in `foreground`, no fill; "No health" is a muted ring and text with
 * its reason in a tooltip.
 */
export function HealthBadge(props: { row: InitiativeRow }) {
  const { row } = props;
  if (row.health === null) {
    const reason = t(`initiatives.health.${row.noHealth ?? "NO_TARGET_DATE"}`);
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            data-health="none"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
          >
            <span
              aria-hidden
              data-health-dot
              className="size-2 shrink-0 rounded-full border border-muted-foreground"
            />
            {t("initiatives.health.none")}
            <span className="sr-only">{reason}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    );
  }
  const label = t(`initiatives.health.${row.health}`);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-health={row.health}
          className="inline-flex items-center gap-1.5 rounded-sm text-xs text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span
            aria-hidden
            data-health-dot
            className={cn(
              "size-2 shrink-0 rounded-full",
              HEALTH_COLOR[row.health],
            )}
          />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto text-xs" align="start">
        {healthSentence(row)}
      </PopoverContent>
    </Popover>
  );
}
