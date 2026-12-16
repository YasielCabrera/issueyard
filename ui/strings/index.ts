import { IntlMessageFormat } from "intl-messageformat";
import { agentSessionStrings } from "./agent-sessions.js";
import { agentStrings } from "./agents.js";
import { breadcrumbStrings } from "./breadcrumb.js";
import { cyclesStrings } from "./cycles.js";
import { dashboardStrings } from "./dashboards.js";
import { devicesStrings } from "./devices.js";
import { editorStrings } from "./editor.js";
import { en } from "./en.js";
import { githubStrings } from "./github.js";
import { homeStrings } from "./home.js";
import { initiativeStrings } from "./initiatives.js";
import { invitesStrings } from "./invites.js";
import { membersStrings } from "./members.js";
import { moveStrings } from "./move.js";
import { notificationStrings } from "./notifications.js";
import { offlineStrings } from "./offline.js";
import { onboardingStrings } from "./onboarding.js";
import { openInAppStrings } from "./open-in-app.js";
import { palette } from "./palette.js";
import { planStrings } from "./plan.js";
import { settingsStrings } from "./settings.js";
import { switcher } from "./switcher.js";
import { issueStrings } from "./issue.js";
import { updateStrings } from "./update.js";
import { views } from "./views.js";
import { viewsActions } from "./views-actions.js";

export {
  formatDate,
  formatDateTime,
  formatElapsed,
  formatRange,
  formatRelative,
} from "./dates.js";

/**
 * Every message, from the shell's `en.ts` and one file per area, so lanes
 * that add screens at the same time don't edit one file. A key appears in
 * one file only (ui/strings/areas.test.ts).
 */
export const messages = {
  ...en,
  ...onboardingStrings,
  ...settingsStrings,
  ...issueStrings,
  ...views,
  ...viewsActions,
  ...palette,
  ...planStrings,
  ...switcher,
  ...breadcrumbStrings,
  ...githubStrings,
  ...agentStrings,
  ...agentSessionStrings,
  ...cyclesStrings,
  ...initiativeStrings,
  ...notificationStrings,
  ...dashboardStrings,
  ...updateStrings,
  ...membersStrings,
  ...invitesStrings,
  ...homeStrings,
  ...devicesStrings,
  ...moveStrings,
  ...offlineStrings,
  ...editorStrings,
  ...openInAppStrings,
} as const;

export const AREAS = {
  en,
  onboarding: onboardingStrings,
  settings: settingsStrings,
  issue: issueStrings,
  views,
  viewsActions,
  palette,
  plan: planStrings,
  switcher,
  breadcrumb: breadcrumbStrings,
  github: githubStrings,
  agents: agentStrings,
  agentSessions: agentSessionStrings,
  cycles: cyclesStrings,
  initiatives: initiativeStrings,
  notifications: notificationStrings,
  dashboards: dashboardStrings,
  update: updateStrings,
  members: membersStrings,
  invites: invitesStrings,
  home: homeStrings,
  devices: devicesStrings,
  move: moveStrings,
  offline: offlineStrings,
  editor: editorStrings,
  openInApp: openInAppStrings,
};

export type MessageKey = keyof typeof messages;

type Values = Record<string, string | number | Date>;

const formats = new Map<MessageKey, IntlMessageFormat>();

/** The English text of `key`, with `values` filled in (ICU message syntax). */
export function t(key: MessageKey, values?: Values): string {
  let format = formats.get(key);
  if (!format) {
    format = new IntlMessageFormat(messages[key], "en");
    formats.set(key, format);
  }
  return String(format.format(values));
}

/** The text before and after `{name}` in `key`, to put a component there. */
export function around(key: MessageKey, name: string): [string, string] {
  const [before, after] = t(key, { [name]: "\u0000" }).split("\u0000");
  return [before, after];
}
