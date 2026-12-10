import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu.js";
import { t } from "../../../strings/index.js";
import type { GrantableWorkspace } from "./api.js";

type Projects = GrantableWorkspace["projects"];

/** Null for every project, current and future. */
export type ProjectScope = string[] | null;

function scopeLabel(scope: ProjectScope, projects: Projects): string {
  if (!scope) return t("settings.agents.projects.all");
  if (scope.length === 1) {
    const only = projects.find((project) => project.id === scope[0]);
    if (only) return only.name;
  }
  return t("settings.agents.projects.some", { count: scope.length });
}

function toggled(scope: ProjectScope, id: string, projects: Projects) {
  const chosen = new Set(scope ?? []);
  if (chosen.has(id)) chosen.delete(id);
  else chosen.add(id);
  if (chosen.size === 0) return null;
  const listed = projects.filter((project) => chosen.has(project.id));
  const unlisted = [...chosen].filter(
    (chosenId) => !projects.some((project) => project.id === chosenId),
  );
  return [...listed.map((project) => project.id), ...unlisted];
}

const sameScope = (left: ProjectScope, right: ProjectScope) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.length === right.length &&
    left.every((id, index) => id === right[index]));

/**
 * The projects an agent may work in (10 "Pairing"): All projects, or the
 * ones the member checks. Unchecking the last project goes back to all.
 * The choice applies when the menu closes, so a paired agent saves once.
 */
export function ProjectsPicker(props: {
  value: ProjectScope;
  projects: Projects;
  onChange: (scope: ProjectScope) => void;
}) {
  const [draft, setDraft] = useState<ProjectScope>(props.value);
  const [open, setOpen] = useState(false);
  const shown = open ? draft : props.value;
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(props.value);
        else if (!sameScope(draft, props.value)) props.onChange(draft);
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t("settings.agents.projects")}
          className="w-36 justify-between font-normal"
        >
          <span className="truncate">{scopeLabel(shown, props.projects)}</span>
          <ChevronDownIcon className="size-4 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuCheckboxItem
          checked={draft === null}
          onSelect={(event) => {
            event.preventDefault();
            setDraft(null);
          }}
        >
          {t("settings.agents.projects.all")}
        </DropdownMenuCheckboxItem>
        {props.projects.length > 0 && <DropdownMenuSeparator />}
        {props.projects.map((project) => (
          <DropdownMenuCheckboxItem
            key={project.id}
            checked={draft?.includes(project.id) ?? false}
            onSelect={(event) => {
              event.preventDefault();
              setDraft(toggled(draft, project.id, props.projects));
            }}
          >
            <span className="truncate">{project.name}</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {project.key}
            </span>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
