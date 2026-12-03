import { useDispatch } from "@powerhousedao/reactor-browser";
import { Project } from "document-models/project";
import { GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ColorInput, CommitInput } from "../../components/commit-input.js";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { Input } from "../../components/ui/input.js";
import { RadioGroup, RadioGroupItem } from "../../components/ui/radio-group.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { Switch } from "../../components/ui/switch.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import type { IndexApi, StatusCategory } from "../../lib/index-api.js";
import { CATEGORIES } from "../../lib/statuses.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  type ProjectAction,
  type ProjectDocument,
  type Role,
  type Status,
  type TicketDocument,
} from "../../lib/workspace.js";
import { useProject, useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, useSaveState } from "./layout.js";

export const CATEGORY_LABEL: Record<StatusCategory, MessageKey> = {
  BACKLOG: "status.category.backlog",
  UNSTARTED: "status.category.unstarted",
  STARTED: "status.category.started",
  COMPLETED: "status.category.completed",
  CANCELED: "status.category.canceled",
};

export function ProjectStatusesRoute() {
  const project = useProject();
  const { workspace, role, tickets } = useWorkspace();
  const [, dispatch] = useDispatch(project);
  return (
    <ProjectStatuses
      project={project}
      workspaceId={workspace.header.id}
      tickets={tickets}
      role={role}
      dispatch={dispatch}
      api={useIndexApi()}
    />
  );
}

/**
 * Project → Statuses (05 "Status settings"): statuses in category sections,
 * renamed and recolored inline, a default per category, the close reason of
 * canceled statuses, collapsed by default, reordered by drag or from the
 * row menu, moved to another category, added and deleted.
 */
export function ProjectStatuses(props: {
  project: ProjectDocument;
  workspaceId: string;
  tickets: TicketDocument[];
  role: Role | null;
  dispatch: Dispatch<ProjectAction>;
  api: IndexApi | undefined;
}) {
  const { state, save } = useSaveState();
  const [deleting, setDeleting] = useState<Status>();
  const statuses = props.project.state.global.statuses;
  const canEdit = atLeast(props.role, "admin");
  const run = (action: ProjectAction) =>
    void save(() => dispatchAsync(props.dispatch, action));
  const update = (
    id: string,
    patch: Omit<
      Parameters<typeof Project.actions.updateStatus>[0],
      "id" | "at"
    >,
  ) => run(Project.actions.updateStatus({ id, ...patch, at: at() }));
  return (
    <SettingsPage
      title={t("settings.statuses")}
      description={t("settings.project.statuses.description")}
      save={state}
    >
      {CATEGORIES.map((category) => (
        <CategorySection
          key={category}
          category={category}
          statuses={statuses.filter((s) => s.category === category)}
          canEdit={canEdit}
          onUpdate={update}
          onReorder={(ids) =>
            run(Project.actions.reorderStatuses({ category, ids, at: at() }))
          }
          onAdd={(name, color) =>
            run(
              Project.actions.addStatus({
                id: newId(),
                name,
                category,
                color,
                at: at(),
              }),
            )
          }
          onDelete={setDeleting}
        />
      ))}
      {deleting && (
        <DeleteStatusDialog
          status={deleting}
          siblings={statuses.filter(
            (s) => s.category === deleting.category && s.id !== deleting.id,
          )}
          localCount={
            props.tickets.filter((t) => t.state.global.statusId === deleting.id)
              .length
          }
          api={props.api}
          workspaceId={props.workspaceId}
          projectId={props.project.header.id}
          onClose={() => setDeleting(undefined)}
          onConfirm={(reassignTo) => {
            setDeleting(undefined);
            run(
              Project.actions.deleteStatus({
                id: deleting.id,
                reassignTo,
                at: at(),
              }),
            );
          }}
        />
      )}
    </SettingsPage>
  );
}

function CategorySection(props: {
  category: StatusCategory;
  statuses: Status[];
  canEdit: boolean;
  onUpdate: (
    id: string,
    patch: Omit<
      Parameters<typeof Project.actions.updateStatus>[0],
      "id" | "at"
    >,
  ) => void;
  onReorder: (ids: string[]) => void;
  onAdd: (name: string, color: string) => void;
  onDelete: (status: Status) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [dragged, setDragged] = useState<string>();
  const ids = props.statuses.map((s) => s.id);
  const defaultId = props.statuses.find((s) => s.isDefault)?.id;
  const move = (id: string, to: number) => {
    const next = ids.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
    if (next.join() !== ids.join()) props.onReorder(next);
  };
  const add = () => {
    const trimmed = name.trim();
    if (trimmed) props.onAdd(trimmed, props.statuses[0]?.color ?? "#6b7280");
    setName("");
    setAdding(false);
  };
  return (
    <SettingsGroup
      title={t(CATEGORY_LABEL[props.category])}
      action={
        props.canEdit && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("settings.project.statuses.add", {
              category: t(CATEGORY_LABEL[props.category]),
            })}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden />
            {t("common.add")}
          </Button>
        )
      }
    >
      <RadioGroup
        value={defaultId}
        disabled={!props.canEdit}
        onValueChange={(id) => props.onUpdate(id, { isDefault: true })}
        className="gap-0"
        aria-label={t("settings.project.statuses.defaultOf", {
          category: t(CATEGORY_LABEL[props.category]),
        })}
      >
        {props.statuses.map((status, index) => (
          <div
            key={status.id}
            data-testid={`status-row-${status.name}`}
            className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
            draggable={props.canEdit}
            onDragStart={() => setDragged(status.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragged) move(dragged, index);
              setDragged(undefined);
            }}
          >
            <GripVertical
              aria-hidden
              className="size-3.5 shrink-0 cursor-grab text-muted-foreground"
            />
            <StatusIcon category={status.category} color={status.color} />
            <CommitInput
              aria-label={t("settings.project.statuses.name")}
              value={status.name}
              maxLength={64}
              disabled={!props.canEdit}
              className="h-8 flex-1 border-transparent bg-transparent shadow-none hover:border-input"
              onCommit={(next) => props.onUpdate(status.id, { name: next })}
            />
            <ColorInput
              label={t("settings.project.statuses.color", {
                name: status.name,
              })}
              value={status.color}
              disabled={!props.canEdit}
              onCommit={(color) => props.onUpdate(status.id, { color })}
            />
            {status.category === "CANCELED" && (
              <Select
                disabled={!props.canEdit}
                value={status.closeReason ?? "NOT_PLANNED"}
                onValueChange={(value) =>
                  props.onUpdate(status.id, {
                    closeReason: value as "NOT_PLANNED" | "DUPLICATE",
                  })
                }
              >
                <SelectTrigger
                  size="sm"
                  className="w-32"
                  aria-label={t("settings.project.statuses.closeReason")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NOT_PLANNED">
                    {t("settings.project.statuses.notPlanned")}
                  </SelectItem>
                  <SelectItem value="DUPLICATE">
                    {t("settings.project.statuses.duplicate")}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch
                disabled={!props.canEdit}
                checked={status.collapsedByDefault}
                aria-label={t("settings.project.statuses.collapsed", {
                  name: status.name,
                })}
                onCheckedChange={(on) =>
                  props.onUpdate(status.id, { collapsedByDefault: on })
                }
              />
            </label>
            <RadioGroupItem
              value={status.id}
              aria-label={t("settings.project.statuses.default", {
                name: status.name,
              })}
            />
            {props.canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={t("settings.project.statuses.menu", {
                      name: status.name,
                    })}
                  >
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={index === 0}
                    onSelect={() => move(status.id, index - 1)}
                  >
                    {t("settings.project.statuses.moveUp")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={index === props.statuses.length - 1}
                    onSelect={() => move(status.id, index + 1)}
                  >
                    {t("settings.project.statuses.moveDown")}
                  </DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger
                      disabled={status.isDefault || props.statuses.length === 1}
                    >
                      {t("settings.project.statuses.changeCategory")}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {CATEGORIES.filter((c) => c !== status.category).map(
                        (category) => (
                          <DropdownMenuItem
                            key={category}
                            onSelect={() =>
                              props.onUpdate(status.id, { category })
                            }
                          >
                            {t(CATEGORY_LABEL[category])}
                          </DropdownMenuItem>
                        ),
                      )}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={props.statuses.length === 1}
                    onSelect={() => props.onDelete(status)}
                  >
                    {t("common.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ))}
      </RadioGroup>
      {adding && (
        <div className="flex items-center gap-2 py-2">
          <Input
            autoFocus
            aria-label={t("settings.project.statuses.newName")}
            placeholder={t("settings.project.statuses.newName")}
            maxLength={64}
            value={name}
            className="h-8"
            onChange={(e) => setName(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
              if (e.key === "Escape") {
                setName("");
                setAdding(false);
              }
            }}
          />
        </div>
      )}
    </SettingsGroup>
  );
}

/**
 * Deleting a status (05 "Status settings"): its ticket count, from the index
 * when it answers, and a required replacement in the same category.
 */
export function DeleteStatusDialog(props: {
  status: Status;
  siblings: Status[];
  localCount: number;
  api: IndexApi | undefined;
  workspaceId: string;
  projectId: string;
  onClose: () => void;
  onConfirm: (reassignTo: string) => void;
}) {
  const [reassignTo, setReassignTo] = useState<string>();
  const [count, setCount] = useState(props.localCount);
  const { api, workspaceId, projectId, status } = props;
  useEffect(() => {
    let current = true;
    api?.ticketCounts({ workspaceId, projectId }).then(
      (counts) => {
        const indexed = counts.byStatus.find((c) => c.id === status.id)?.count;
        if (current && indexed !== undefined) setCount(indexed);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, workspaceId, projectId, status.id]);
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("settings.project.statuses.delete.title", { name: status.name })}
          </DialogTitle>
          <DialogDescription>
            {t("settings.project.statuses.delete.body", { count })}
          </DialogDescription>
        </DialogHeader>
        <Select value={reassignTo} onValueChange={setReassignTo}>
          <SelectTrigger
            className="w-full"
            aria-label={t("settings.project.statuses.delete.replacement")}
          >
            <SelectValue
              placeholder={t("settings.project.statuses.delete.replacement")}
            />
          </SelectTrigger>
          <SelectContent>
            {props.siblings.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                <StatusIcon category={s.category} color={s.color} />
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={!reassignTo}
            onClick={() => reassignTo && props.onConfirm(reassignTo)}
          >
            {t("settings.project.statuses.delete.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
