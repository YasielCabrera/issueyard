import { BurnupChart } from "../burnup-chart.js";
import type { WidgetProps } from "./shared.js";

/** The `burnup` widget: the config becomes the chart's source (11 "Widget catalog"). */
export function BurnupWidget(props: WidgetProps) {
  const { values, context } = props;
  const kind = values.source as "CYCLE" | "INITIATIVE" | "ALL";
  const cycleId = values.cycleId as string | null;
  const source =
    kind === "CYCLE"
      ? cycleId && cycleId !== "active"
        ? { kind: "CYCLE" as const, cycleId }
        : { kind: "ACTIVE_CYCLE" as const }
      : kind === "INITIATIVE"
        ? {
            kind,
            initiativeId: (values.initiativeId as string | null) ?? undefined,
          }
        : { kind };
  return (
    <BurnupChart
      workspaceId={context.workspaceId}
      projectId={context.projectId ?? undefined}
      source={source}
      measure={values.measure as "COUNT" | "POINTS"}
      days={values.days as number}
      forecastWeeks={values.forecastWeeks as number}
      forecast={values.forecast as "LINE" | "RANGE"}
      signal={props.signal}
    />
  );
}
