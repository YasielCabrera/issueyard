// The widget types (11 "Widget catalog"): where each is offered, its default
// size and the minimum height that fits its content.
import type { MessageKey } from "../../strings/index.js";
import type { WidgetType } from "./config.js";

export type WidgetGroup = "ISSUES" | "PLANNING" | "GITHUB";
export type DashboardScope = "WORKSPACE" | "PROJECT";

export type CatalogEntry = {
  type: WidgetType;
  group: WidgetGroup;
  w: number;
  h: number;
  minH: number;
  scopes: readonly DashboardScope[];
  openAsView: boolean;
  name: MessageKey;
  description: MessageKey;
};

const both: readonly DashboardScope[] = ["WORKSPACE", "PROJECT"];

export const CATALOG: readonly CatalogEntry[] = [
  {
    type: "issue_count",
    group: "ISSUES",
    w: 3,
    h: 3,
    minH: 2,
    scopes: both,
    openAsView: true,
    name: "dashboards.type.issue_count",
    description: "dashboards.type.issue_count.description",
  },
  {
    type: "breakdown",
    group: "ISSUES",
    w: 6,
    h: 6,
    minH: 4,
    scopes: both,
    openAsView: true,
    name: "dashboards.type.breakdown",
    description: "dashboards.type.breakdown.description",
  },
  {
    type: "throughput",
    group: "ISSUES",
    w: 6,
    h: 6,
    minH: 4,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.throughput",
    description: "dashboards.type.throughput.description",
  },
  {
    type: "pulse",
    group: "ISSUES",
    w: 12,
    h: 5,
    minH: 4,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.pulse",
    description: "dashboards.type.pulse.description",
  },
  {
    type: "recent_issues",
    group: "ISSUES",
    w: 6,
    h: 7,
    minH: 4,
    scopes: both,
    openAsView: true,
    name: "dashboards.type.recent_issues",
    description: "dashboards.type.recent_issues.description",
  },
  {
    type: "activity_feed",
    group: "ISSUES",
    w: 6,
    h: 7,
    minH: 4,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.activity_feed",
    description: "dashboards.type.activity_feed.description",
  },
  {
    type: "burnup",
    group: "PLANNING",
    w: 6,
    h: 6,
    minH: 5,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.burnup",
    description: "dashboards.type.burnup.description",
  },
  {
    type: "initiative_progress",
    group: "PLANNING",
    w: 6,
    h: 6,
    minH: 4,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.initiative_progress",
    description: "dashboards.type.initiative_progress.description",
  },
  {
    type: "github_sync_health",
    group: "GITHUB",
    w: 6,
    h: 5,
    minH: 4,
    scopes: both,
    openAsView: false,
    name: "dashboards.type.github_sync_health",
    description: "dashboards.type.github_sync_health.description",
  },
];

export const catalogEntry = (type: string) =>
  CATALOG.find((entry) => entry.type === type);

export const GROUPS: readonly WidgetGroup[] = ["ISSUES", "PLANNING", "GITHUB"];
