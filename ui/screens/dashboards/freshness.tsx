// How fresh the page is (11 "Freshness and offline"): each widget reports
// when its data was read, and the toolbar shows the oldest of them, or the
// offline line while any widget shows data it couldn't refresh.
import { RefreshCw } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/button.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.js";
import { formatRelative, t } from "../../strings/index.js";
import type { WidgetData } from "./use-widget-data.js";

export type Freshness = { at: Date; offline: boolean };

type Report = (value: Freshness | null) => void;

const ReportContext = createContext<Report | null>(null);

/** The freshness of each widget on the page, by widget id. */
export function useFreshnessBoard() {
  const [entries, setEntries] = useState<Partial<Record<string, Freshness>>>(
    {},
  );
  const report = useCallback(
    (id: string, value: Freshness | null) =>
      setEntries((current) => {
        const known = current[id];
        if (!value) {
          if (!known) return current;
          const { [id]: _gone, ...rest } = current;
          return rest;
        }
        if (
          known &&
          known.at.getTime() === value.at.getTime() &&
          known.offline === value.offline
        )
          return current;
        return { ...current, [id]: value };
      }),
    [],
  );
  return { entries, report };
}

/** Where one widget's StateView reports to. */
export function FreshnessScope(props: {
  id: string;
  report: (id: string, value: Freshness | null) => void;
  children: ReactNode;
}) {
  const { id, report } = props;
  const bound = useCallback(
    (value: Freshness | null) => report(id, value),
    [id, report],
  );
  return (
    <ReportContext.Provider value={bound}>
      {props.children}
    </ReportContext.Provider>
  );
}

/** Reports a widget's load to the page: when it is ready, and gone when it isn't. */
export function useReportFreshness(state: WidgetData<unknown>) {
  const report = useContext(ReportContext);
  const at = state.kind === "ready" ? state.at.getTime() : null;
  const offline = state.kind === "ready" && state.offline;
  useEffect(() => {
    report?.(at === null ? null : { at: new Date(at), offline });
  }, [report, at, offline]);
  useEffect(() => () => report?.(null), [report]);
}

/** The page's freshness: the oldest read among `ids`, offline when any of them is. */
export function pageFreshness(
  entries: Partial<Record<string, Freshness>>,
  ids: readonly string[],
): Freshness | null {
  const found = ids.flatMap((id) => {
    const entry = entries[id];
    return entry ? [entry] : [];
  });
  if (found.length === 0) return null;
  return {
    at: new Date(Math.min(...found.map((entry) => entry.at.getTime()))),
    offline: found.some((entry) => entry.offline),
  };
}

/** The current time, again every `ms`. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** The text the toolbar shows for `value` at `now`. */
export function freshnessText(value: Freshness, now: Date): string {
  if (value.offline)
    return t("dashboards.offline", {
      time: value.at.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
  return now.getTime() - value.at.getTime() < 60_000
    ? t("dashboards.fresh.justNow")
    : t("dashboards.fresh.updated", { time: formatRelative(value.at, now) });
}

export function FreshnessIndicator(props: {
  value: Freshness | null;
  onRefresh: () => void;
}) {
  const now = useNow(30_000);
  const { value } = props;
  return (
    <div className="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
      {value && (
        <span
          data-testid="dashboard-freshness"
          className="flex items-center gap-1.5"
        >
          <span
            aria-hidden
            className={`size-1.5 rounded-full ${value.offline ? "bg-health-off-track" : "bg-health-on-track"}`}
          />
          <span className="@max-[859px]:sr-only">
            {freshnessText(value, now)}
          </span>
        </span>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("dashboards.fresh.refreshAll")}
            onClick={props.onRefresh}
          >
            <RefreshCw className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("dashboards.fresh.refreshAll")}</TooltipContent>
      </Tooltip>
    </div>
  );
}
