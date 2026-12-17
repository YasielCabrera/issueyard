import { useState } from "react";
import { Input } from "../../../components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../components/ui/select.js";
import { Switch } from "../../../components/ui/switch.js";
import { cn } from "../../../lib/utils.js";
import { t } from "../../../strings/index.js";
import {
  KEY_DAYS_PRESETS,
  MAX_KEY_DAYS,
  type AgentAccess,
  type AgentGrant,
  type KeyDays,
} from "./api.js";
import { accessLabel, postsToGitHub } from "./grants.js";

type Abilities = Pick<AgentGrant, "access" | "mayPostToGitHub">;

/** A control that reads as text until the pointer or the focus reaches it. */
export const QUIET =
  "border-transparent bg-transparent px-2 font-normal has-[>svg]:px-2 shadow-none hover:bg-accent data-[state=open]:bg-accent dark:border-transparent dark:bg-transparent dark:hover:bg-accent";

const ACCESS: [AgentAccess, string][] = [
  ["issues", t("settings.agents.access.issuesHint")],
  ["read-only", t("settings.agents.access.readOnlyHint")],
];

/**
 * Can edit or Can view. GitHub posting goes off with Can view, and stays off
 * until someone turns it on again.
 */
export function AccessSelect<T extends Abilities>(props: {
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const { value } = props;
  return (
    <Select
      value={value.access}
      onValueChange={(access) =>
        props.onChange({
          ...value,
          access: access as AgentAccess,
          mayPostToGitHub: false,
        })
      }
    >
      <SelectTrigger
        aria-label={t("settings.agents.access")}
        size="sm"
        className={props.className}
      >
        <SelectValue>{accessLabel(value.access)}</SelectValue>
      </SelectTrigger>
      <SelectContent align="start" className="w-64">
        {ACCESS.map(([access, hint]) => (
          <SelectItem
            key={access}
            value={access}
            textValue={accessLabel(access)}
          >
            <span className="flex flex-col">
              {accessLabel(access)}
              <span className="text-xs text-muted-foreground">{hint}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function GitHubSwitch<T extends Abilities>(props: {
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const { value } = props;
  const reads = value.access !== "issues";
  return (
    <span
      className="inline-flex"
      title={reads ? t("settings.agents.githubReadOnly") : undefined}
    >
      <Switch
        aria-label={t("settings.agents.github")}
        checked={postsToGitHub(value)}
        disabled={reads || props.disabled}
        onCheckedChange={(mayPostToGitHub) =>
          props.onChange({ ...value, mayPostToGitHub })
        }
      />
    </span>
  );
}

/** A whole number of days a key may last, or null. */
function parseKeyDays(text: string): KeyDays | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const days = Number(text);
  return days >= 1 && days <= MAX_KEY_DAYS ? days : null;
}

export const keyDaysLabel = (days: KeyDays) =>
  days === 1
    ? t("settings.agents.keyDays.day")
    : days === 365
      ? t("settings.agents.keyDays.year")
      : t("settings.agents.keyDays.days", { count: days });

/** How long the agent's key stays valid: a preset, or a number of days. */
export function KeyDaysPicker(props: {
  days: KeyDays | null;
  onChange: (days: KeyDays | null) => void;
  invalid?: boolean;
}) {
  const [custom, setCustom] = useState(
    props.days === null || !KEY_DAYS_PRESETS.includes(props.days),
  );
  const [text, setText] = useState(
    custom && props.days !== null ? String(props.days) : "",
  );
  return (
    <div className="flex items-center gap-2">
      <Select
        value={custom ? "custom" : String(props.days)}
        onValueChange={(value) => {
          setCustom(value === "custom");
          props.onChange(
            value === "custom" ? parseKeyDays(text) : Number(value),
          );
        }}
      >
        <SelectTrigger
          aria-label={t("settings.agents.keyDays")}
          size="sm"
          className={cn("min-w-0", custom ? "flex-1" : "w-full")}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {KEY_DAYS_PRESETS.map((days) => (
            <SelectItem key={days} value={String(days)}>
              {keyDaysLabel(days)}
            </SelectItem>
          ))}
          <SelectItem value="custom">
            {t("settings.agents.keyDays.custom")}
          </SelectItem>
        </SelectContent>
      </Select>
      {custom && (
        <Input
          aria-label={t("settings.agents.keyDays.count")}
          aria-invalid={props.invalid || undefined}
          inputMode="numeric"
          value={text}
          maxLength={3}
          onChange={(event) => {
            setText(event.target.value);
            props.onChange(parseKeyDays(event.target.value));
          }}
          className="h-8 w-16"
        />
      )}
    </div>
  );
}
