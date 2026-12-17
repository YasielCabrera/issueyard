import { useId, type ReactNode } from "react";
import { Button } from "../../../components/ui/button.js";
import { Checkbox } from "../../../components/ui/checkbox.js";
import { Switch } from "../../../components/ui/switch.js";
import { cn } from "../../../lib/utils.js";
import { t } from "../../../strings/index.js";
import {
  DEFAULT_KEY_DAYS,
  MAX_KEY_DAYS,
  type AgentGrant,
  type GrantableWorkspace,
  type KeyDays,
} from "./api.js";
import { AccessSelect, GitHubSwitch, KeyDaysPicker } from "./grant-controls.js";
import { newGrant } from "./grants.js";
import { ProjectsPicker } from "./projects-picker.js";

type Abilities = Pick<AgentGrant, "access" | "mayPostToGitHub">;

/** What the member chooses for an agent they pair. */
export type AccessChoice = {
  chosen: ReadonlySet<string>;
  /** What the agent may do in every chosen workspace, unless `separate`. */
  shared: Abilities;
  separate: boolean;
  /** What differs from `shared` in a workspace while `separate` is on. */
  own: ReadonlyMap<string, Abilities>;
  projects: ReadonlyMap<string, string[] | null>;
  /** Null while the number of days typed isn't one a key may last. */
  days: KeyDays | null;
};

export type AccessErrors = { workspaces?: string; days?: string };

/** Can edit, in every workspace the member owns. */
export const startingAccess = (
  workspaces: GrantableWorkspace[],
): AccessChoice => ({
  chosen: new Set(
    workspaces
      .filter((workspace) => workspace.role === "owner")
      .map((workspace) => workspace.id),
  ),
  shared: { access: "issues", mayPostToGitHub: false },
  separate: false,
  own: new Map(),
  projects: new Map(),
  days: DEFAULT_KEY_DAYS,
});

const abilitiesIn = (choice: AccessChoice, workspaceId: string) =>
  (choice.separate && choice.own.get(workspaceId)) || choice.shared;

export const chosenGrants = (
  choice: AccessChoice,
  workspaces: GrantableWorkspace[],
): AgentGrant[] =>
  workspaces
    .filter((workspace) => choice.chosen.has(workspace.id))
    .map((workspace) => ({
      ...newGrant(workspace.id),
      ...abilitiesIn(choice, workspace.id),
      projectIds: choice.projects.get(workspace.id) ?? null,
    }));

export function accessErrors(choice: AccessChoice): AccessErrors {
  return {
    ...(choice.chosen.size === 0
      ? { workspaces: t("agentRequest.noWorkspace") }
      : {}),
    ...(choice.days === null
      ? { days: t("settings.agents.keyDays.range", { max: MAX_KEY_DAYS }) }
      : {}),
  };
}

/** A label over its control, with a hint or what is wrong below it. */
export function Field(props: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | undefined;
  errorId?: string;
  children: ReactNode;
}) {
  const note = props.error ?? props.hint;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm">
      <label htmlFor={props.htmlFor} className="font-medium">
        {props.label}
      </label>
      {props.children}
      {note && (
        <p
          id={props.errorId}
          role={props.error ? "alert" : undefined}
          className={cn(
            "text-xs",
            props.error ? "text-destructive-text" : "text-muted-foreground",
          )}
        >
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * The workspaces and projects an agent may work in, what it may do there,
 * and how long its key lasts (10 "Pairing"). One access level covers every
 * workspace until the member asks for a different one in each.
 */
export function AccessFields(props: {
  workspaces: GrantableWorkspace[];
  value: AccessChoice;
  onChange: (value: AccessChoice) => void;
  errors?: AccessErrors | undefined;
}) {
  const { workspaces, value, errors } = props;
  const set = (change: Partial<AccessChoice>) =>
    props.onChange({ ...value, ...change });
  const listId = useId();
  const separateId = useId();
  const all = workspaces.every((workspace) => value.chosen.has(workspace.id));
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5 text-sm">
        <div className="flex min-h-6 items-center justify-between gap-2">
          <span id={listId} className="font-medium">
            {t("settings.myAgents.workspaces")}
          </span>
          {workspaces.length > 3 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="-me-2 text-muted-foreground"
              onClick={() =>
                set({
                  chosen: new Set(
                    all ? [] : workspaces.map((workspace) => workspace.id),
                  ),
                })
              }
            >
              {t(
                all
                  ? "settings.myAgents.selectNone"
                  : "settings.myAgents.selectAll",
              )}
            </Button>
          )}
        </div>
        {workspaces.length === 0 ? (
          <p className="text-muted-foreground">
            {t("settings.myAgents.noWorkspaces")}
          </p>
        ) : (
          <div
            role="group"
            aria-labelledby={listId}
            className="max-h-60 divide-y overflow-y-auto rounded-md border"
          >
            {workspaces.map((workspace) => {
              const on = value.chosen.has(workspace.id);
              const abilities = abilitiesIn(value, workspace.id);
              const change = (next: Abilities) =>
                set({ own: new Map(value.own).set(workspace.id, next) });
              return (
                <div
                  key={workspace.id}
                  role="group"
                  aria-label={workspace.name}
                  className="flex flex-col"
                >
                  <div className="flex min-h-10 items-center gap-2 pe-1">
                    <label className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch ps-3">
                      <Checkbox
                        aria-label={workspace.name}
                        aria-invalid={Boolean(errors?.workspaces) || undefined}
                        checked={on}
                        onCheckedChange={(checked) => {
                          const chosen = new Set(value.chosen);
                          if (checked === true) chosen.add(workspace.id);
                          else chosen.delete(workspace.id);
                          set({ chosen });
                        }}
                      />
                      <span className="truncate" title={workspace.name}>
                        {workspace.name}
                      </span>
                    </label>
                    {on && workspace.projects.length > 0 && (
                      <ProjectsPicker
                        className="max-w-40 text-muted-foreground"
                        value={value.projects.get(workspace.id) ?? null}
                        projects={workspace.projects}
                        onChange={(projectIds) =>
                          set({
                            projects: new Map(value.projects).set(
                              workspace.id,
                              projectIds,
                            ),
                          })
                        }
                      />
                    )}
                  </div>
                  {on && value.separate && (
                    <div className="flex items-center justify-between gap-3 pe-3 pb-2 ps-7">
                      <AccessSelect
                        value={abilities}
                        onChange={change}
                        className="w-28"
                      />
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {t("settings.agents.github")}
                        <GitHubSwitch value={abilities} onChange={change} />
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {errors?.workspaces && (
          <p role="alert" className="text-xs text-destructive-text">
            {errors.workspaces}
          </p>
        )}
        {(value.chosen.size > 1 || value.separate) && (
          <div className="flex items-center justify-between gap-3 pt-1.5">
            <label htmlFor={separateId}>
              {t("settings.agents.access.separate")}
            </label>
            <Switch
              id={separateId}
              checked={value.separate}
              onCheckedChange={(separate) => set({ separate })}
            />
          </div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {!value.separate && (
          <Field label={t("settings.agents.access")}>
            <AccessSelect
              value={value.shared}
              onChange={(shared) => set({ shared })}
              className="w-full"
            />
          </Field>
        )}
        <Field
          label={t("settings.agents.keyDays")}
          hint={t("settings.agents.keyDaysHint")}
          error={errors?.days}
        >
          <KeyDaysPicker
            days={value.days}
            onChange={(days) => set({ days })}
            invalid={Boolean(errors?.days)}
          />
        </Field>
      </div>
      {!value.separate && (
        <div className="flex items-center justify-between gap-4 text-sm">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t("settings.agents.github")}</span>
            <span className="text-xs text-muted-foreground">
              {t("settings.agents.githubHint")}
            </span>
          </span>
          <GitHubSwitch
            value={value.shared}
            onChange={(shared) => set({ shared })}
          />
        </div>
      )}
    </>
  );
}
