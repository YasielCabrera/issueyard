// What a widget shows while it loads, when it fails and when it is stale
// (11 "Freshness and offline", "Permissions and restricted projects").
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { Skeleton } from "../../components/ui/skeleton.js";
import { errorSentence } from "../../lib/errors.js";
import { formatDate, t } from "../../strings/index.js";
import type { WidgetData } from "./use-widget-data.js";

export function StateView<T>(props: {
  state: WidgetData<T>;
  retry: () => void;
  children: (data: T) => ReactNode;
}) {
  const { state } = props;
  if (state.kind === "loading")
    return <Skeleton className="h-full min-h-8 w-full" />;
  if (state.kind === "error")
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm">
        <p className="text-muted-foreground">
          {state.code === "NOT_FOUND"
            ? t("dashboards.noAccess")
            : errorSentence(state.code)}
        </p>
        {state.code !== "NOT_FOUND" && (
          <Button size="sm" variant="outline" onClick={props.retry}>
            {t("dashboards.retry")}
          </Button>
        )}
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      {state.offline && (
        <p className="text-xs text-muted-foreground">
          {t("dashboards.offline", {
            time: state.at.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
            date: formatDate(state.at),
          })}
        </p>
      )}
      <div className="min-h-0 flex-1">{props.children(state.data)}</div>
    </div>
  );
}
