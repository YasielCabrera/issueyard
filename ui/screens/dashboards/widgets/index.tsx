import { t } from "../../../strings/index.js";
import { GitHubSyncHealthWidget } from "../github-sync-health.js";
import { readWidgetConfig } from "../config.js";
import type { Widget } from "../overview.js";
import { ActivityFeedWidget } from "./activity-feed.js";
import { BreakdownWidget } from "./breakdown.js";
import { BurnupWidget } from "./burnup.js";
import { InitiativeProgressWidget } from "./initiative-progress.js";
import { PulseWidget } from "./pulse.js";
import { RecentTicketsWidget } from "./recent-tickets.js";
import type { WidgetContext, WidgetProps } from "./shared.js";
import { ThroughputWidget } from "./throughput.js";
import { TicketCountWidget } from "./ticket-count.js";

const BODIES: Record<string, (props: WidgetProps) => React.ReactNode> = {
  ticket_count: TicketCountWidget,
  breakdown: BreakdownWidget,
  throughput: ThroughputWidget,
  burnup: BurnupWidget,
  pulse: PulseWidget,
  recent_tickets: RecentTicketsWidget,
  activity_feed: ActivityFeedWidget,
  initiative_progress: InitiativeProgressWidget,
  github_sync_health: GitHubSyncHealthWidget,
};

/** A widget's body: its type's component, or "Unsupported widget" for an unknown type or a newer config. */
export function WidgetBody(props: {
  widget: Widget;
  context: WidgetContext;
  signal: number;
}) {
  const config = readWidgetConfig(
    props.widget.type,
    props.widget.config,
    props.context.projectId !== null,
  );
  const Body = BODIES[props.widget.type];
  if (config.kind === "unsupported" || !Body)
    return (
      <p className="text-sm text-muted-foreground">
        {t("dashboards.unsupported")}
      </p>
    );
  return (
    <Body
      values={config.values}
      context={props.context}
      signal={props.signal}
    />
  );
}
