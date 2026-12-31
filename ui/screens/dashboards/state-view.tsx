// What a widget shows while it loads, when it fails, when it is stale and
// when nothing matches (11 "Freshness and offline", "Permissions and
// restricted projects").
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { Skeleton } from "../../components/ui/skeleton.js";
import { errorSentence } from "../../lib/errors.js";
import { Spot, spotForError, type SpotName } from "../../shell/art.js";
import { t } from "../../strings/index.js";
import { freshnessText, useReportFreshness } from "./freshness.js";
import type { WidgetData } from "./use-widget-data.js";

/** The skeleton a widget shows while it loads, shaped like what it will draw. */
export type SkeletonShape = "tile" | "bars" | "chart" | "list";

const ROWS = [92, 78, 85, 60, 70, 82];

function WidgetSkeleton(props: { shape: SkeletonShape }) {
  if (props.shape === "tile")
    return (
      <div data-skeleton="tile" className="flex h-full items-start">
        <Skeleton className="h-8 w-18" />
      </div>
    );
  if (props.shape === "chart")
    return (
      <div data-skeleton="chart" className="flex h-full">
        <Skeleton className="min-h-8 flex-1" />
      </div>
    );
  return (
    <div
      data-skeleton={props.shape}
      className="flex h-full flex-col gap-2.5 overflow-hidden"
    >
      {ROWS.map((width, i) =>
        props.shape === "bars" ? (
          <div key={i} className="flex shrink-0 items-center gap-3">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-2" style={{ width: `${width / 2}%` }} />
          </div>
        ) : (
          <Skeleton
            key={i}
            className="h-3.5 shrink-0"
            style={{ width: `${width}%` }}
          />
        ),
      )}
    </div>
  );
}

export function StateView<T>(props: {
  state: WidgetData<T>;
  retry: () => void;
  shape: SkeletonShape;
  children: (data: T) => ReactNode;
}) {
  const { state } = props;
  useReportFreshness(state);
  if (state.kind === "loading") return <WidgetSkeleton shape={props.shape} />;
  if (state.kind === "error")
    return (
      <WidgetNote
        role="alert"
        art={state.code === "NOT_FOUND" ? "locked" : spotForError(state.code)}
        action={
          state.code !== "NOT_FOUND" && (
            <Button size="sm" variant="outline" onClick={props.retry}>
              {t("dashboards.retry")}
            </Button>
          )
        }
      >
        {state.code === "NOT_FOUND"
          ? t("dashboards.noAccess")
          : errorSentence(state.code)}
      </WidgetNote>
    );
  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      {state.offline && (
        <p className="text-xs text-muted-foreground">
          {freshnessText(state, state.at)}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {props.children(state.data)}
      </div>
    </div>
  );
}

/**
 * A widget with nothing to show, or a failure, centered with a small spot.
 * The spot drops out when the widget is too short for it, so the line and
 * its button never clip.
 */
export function WidgetNote(props: {
  art: SpotName;
  role?: "alert";
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role={props.role}
      className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm [container-type:size]"
    >
      <Spot
        name={props.art}
        size="sm"
        className="[@container(max-height:159px)]:hidden"
      />
      <p className="max-w-[34ch] text-muted-foreground">{props.children}</p>
      {props.action}
    </div>
  );
}

/** No issue matches the widget's filters; a member can jump to them. */
export function NoMatchNote(props: { onEditFilters?: () => void }) {
  return (
    <WidgetNote
      art="empty"
      action={
        props.onEditFilters && (
          <Button size="sm" variant="outline" onClick={props.onEditFilters}>
            {t("dashboards.editFilters")}
          </Button>
        )
      }
    >
      {t("dashboards.empty")}
    </WidgetNote>
  );
}
