import { IntlMessageFormat } from "intl-messageformat";
import { agentStrings } from "./agents.js";
import { breadcrumbStrings } from "./breadcrumb.js";
import { cyclesStrings } from "./cycles.js";
import { dashboardStrings } from "./dashboards.js";
import { en } from "./en.js";
import { githubStrings } from "./github.js";
import { initiativeStrings } from "./initiatives.js";
import { notificationStrings } from "./notifications.js";
import { onboardingStrings } from "./onboarding.js";
import { palette } from "./palette.js";
import { planStrings } from "./plan.js";
import { settingsStrings } from "./settings.js";
import { switcher } from "./switcher.js";
import { ticketStrings } from "./ticket.js";
import { updateStrings } from "./update.js";
import { views } from "./views.js";
import { viewsActions } from "./views-actions.js";

export { formatDate, formatRange, formatRelative } from "./dates.js";

/**
 * Every message, from the shell's `en.ts` and one file per area, so lanes
 * that add screens at the same time don't edit one file. A key appears in
 * one file only (ui/strings/areas.test.ts).
 */
export const messages = {
  ...en,
  ...onboardingStrings,
  ...settingsStrings,
  ...ticketStrings,
  ...views,
  ...viewsActions,
  ...palette,
  ...planStrings,
  ...switcher,
  ...breadcrumbStrings,
  ...githubStrings,
  ...agentStrings,
  ...cyclesStrings,
  ...initiativeStrings,
  ...notificationStrings,
  ...dashboardStrings,
  ...updateStrings,
} as const;

export const AREAS = {
  en,
  onboarding: onboardingStrings,
  settings: settingsStrings,
  ticket: ticketStrings,
  views,
  viewsActions,
  palette,
  plan: planStrings,
  switcher,
  breadcrumb: breadcrumbStrings,
  github: githubStrings,
  agents: agentStrings,
  cycles: cyclesStrings,
  initiatives: initiativeStrings,
  notifications: notificationStrings,
  dashboards: dashboardStrings,
  update: updateStrings,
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
