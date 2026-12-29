// @ts-check
// These are the actual Connect file routes. This bridge is type-checked
// with ui/routes and its generated TanStack types. The package has its own,
// unrelated Connect route tree and consumes the portable AnyRoute interface.
import { Route as ProjectkeyCyclesCycleid } from "../routes/_app/$workspace/$projectKey/cycles/$cycleId.js";
import { Route as ProjectkeyCyclesIndex } from "../routes/_app/$workspace/$projectKey/cycles/index.js";
import { Route as ProjectkeyDashboardsDashboardid } from "../routes/_app/$workspace/$projectKey/dashboards/$dashboardId.js";
import { Route as ProjectkeyDashboardsIndex } from "../routes/_app/$workspace/$projectKey/dashboards/index.js";
import { Route as ProjectkeyDashboardsOverview } from "../routes/_app/$workspace/$projectKey/dashboards/overview.js";
import { Route as ProjectkeyInitiatives } from "../routes/_app/$workspace/$projectKey/initiatives.js";
import { Route as ProjectkeySettingsAutomation } from "../routes/_app/$workspace/$projectKey/settings/automation.js";
import { Route as ProjectkeySettingsFeatures } from "../routes/_app/$workspace/$projectKey/settings/features.js";
import { Route as ProjectkeySettingsGeneral } from "../routes/_app/$workspace/$projectKey/settings/general.js";
import { Route as ProjectkeySettingsLabels } from "../routes/_app/$workspace/$projectKey/settings/labels.js";
import { Route as ProjectkeySettingsRepositories } from "../routes/_app/$workspace/$projectKey/settings/repositories.js";
import { Route as ProjectkeySettingsStatuses } from "../routes/_app/$workspace/$projectKey/settings/statuses.js";
import { Route as ProjectkeySettings } from "../routes/_app/$workspace/$projectKey/settings.js";
import { Route as ProjectkeyViewViewid } from "../routes/_app/$workspace/$projectKey/view/$viewId.js";
import { Route as Projectkey } from "../routes/_app/$workspace/$projectKey.js";
import { Route as AllIndex } from "../routes/_app/$workspace/all/index.js";
import { Route as AllViewViewid } from "../routes/_app/$workspace/all/view/$viewId.js";
import { Route as DashboardsDashboardid } from "../routes/_app/$workspace/dashboards/$dashboardId.js";
import { Route as DashboardsIndex } from "../routes/_app/$workspace/dashboards/index.js";
import { Route as DashboardsOverview } from "../routes/_app/$workspace/dashboards/overview.js";
import { Route as Inbox } from "../routes/_app/$workspace/inbox.js";
import { Route as InitiativesInitiativeid } from "../routes/_app/$workspace/initiatives/$initiativeId.js";
import { Route as InitiativesIndex } from "../routes/_app/$workspace/initiatives/index.js";
import { Route as IssueIssuekeyIndex } from "../routes/_app/$workspace/issue/$issueKey/index.js";
import { Route as IssueIssuekeyPlansPlannumber } from "../routes/_app/$workspace/issue/$issueKey/plans/$planNumber.js";
import { Route as My } from "../routes/_app/$workspace/my.js";
import { Route as SettingsAbout } from "../routes/_app/$workspace/settings/about.js";
import { Route as SettingsNotifications } from "../routes/_app/$workspace/settings/notifications.js";
import { Route as SettingsInvites } from "../routes/_app/$workspace/settings/invites.js";
import { Route as SettingsGithub } from "../routes/_app/$workspace/settings/github.js";
import { Route as SettingsAgents } from "../routes/_app/$workspace/settings/agents.js";
import { Route as SettingsAppearance } from "../routes/_app/$workspace/settings/appearance.js";
import { Route as SettingsGeneral } from "../routes/_app/$workspace/settings/general.js";
import { Route as SettingsMembers } from "../routes/_app/$workspace/settings/members.js";
import { Route as SettingsPreferences } from "../routes/_app/$workspace/settings/preferences.js";
import { Route as SettingsProfile } from "../routes/_app/$workspace/settings/profile.js";
import { Route as SettingsProjects } from "../routes/_app/$workspace/settings/projects.js";
import { Route as Settings } from "../routes/_app/$workspace/settings.js";

export const pages = {
  "$projectKey/cycles/$cycleId": ProjectkeyCyclesCycleid,
  "$projectKey/cycles/": ProjectkeyCyclesIndex,
  "$projectKey/dashboards/$dashboardId": ProjectkeyDashboardsDashboardid,
  "$projectKey/dashboards/": ProjectkeyDashboardsIndex,
  "$projectKey/dashboards/overview": ProjectkeyDashboardsOverview,
  "$projectKey/initiatives": ProjectkeyInitiatives,
  "$projectKey/settings/automation": ProjectkeySettingsAutomation,
  "$projectKey/settings/features": ProjectkeySettingsFeatures,
  "$projectKey/settings/general": ProjectkeySettingsGeneral,
  "$projectKey/settings/labels": ProjectkeySettingsLabels,
  "$projectKey/settings/repositories": ProjectkeySettingsRepositories,
  "$projectKey/settings/statuses": ProjectkeySettingsStatuses,
  "$projectKey/settings": ProjectkeySettings,
  "$projectKey/view/$viewId": ProjectkeyViewViewid,
  $projectKey: Projectkey,
  "all/": AllIndex,
  "all/view/$viewId": AllViewViewid,
  "dashboards/$dashboardId": DashboardsDashboardid,
  "dashboards/": DashboardsIndex,
  "dashboards/overview": DashboardsOverview,
  inbox: Inbox,
  "initiatives/$initiativeId": InitiativesInitiativeid,
  "initiatives/": InitiativesIndex,
  "issue/$issueKey/": IssueIssuekeyIndex,
  "issue/$issueKey/plans/$planNumber": IssueIssuekeyPlansPlannumber,
  my: My,
  "settings/about": SettingsAbout,
  "settings/notifications": SettingsNotifications,
  "settings/invites": SettingsInvites,
  "settings/github": SettingsGithub,
  "settings/agents": SettingsAgents,
  "settings/appearance": SettingsAppearance,
  "settings/general": SettingsGeneral,
  "settings/members": SettingsMembers,
  "settings/preferences": SettingsPreferences,
  "settings/profile": SettingsProfile,
  "settings/projects": SettingsProjects,
  settings: Settings,
};
