import { memberLabel } from "../../../document-models/shared/handles.js";
import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { Textarea } from "../../components/ui/textarea.js";
import { t, type MessageKey } from "../../strings/index.js";
import type { MemberInfo, ProjectInfo } from "../views/model/workspace.js";
import type { NewInitiative } from "./documents.js";

const STATUSES = [
  "PROPOSED",
  "PLANNED",
  "ACTIVE",
  "COMPLETED",
  "CANCELED",
] as const;
const PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 100_000;

export const NEW_INITIATIVE_FIELD =
  "block h-8 w-full rounded-md border bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** The New initiative dialog (09 "Initiatives list"). */
export function CreateInitiativeDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: readonly MemberInfo[];
  /** The projects that may be linked: unarchived, with initiatives on. */
  projects: readonly ProjectInfo[];
  defaultProjectIds: readonly string[];
  onCreate: (input: NewInitiative) => Promise<void>;
}) {
  const [draft, setDraft] = useState<NewInitiative>({
    title: "",
    description: "",
    status: "PLANNED",
    priority: "NONE",
    ownerAddress: null,
    startDate: null,
    targetDate: null,
    projectIds: [...props.defaultProjectIds],
  });
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<NewInitiative>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const title = draft.title.trim();
  const rangeBad =
    draft.startDate !== null &&
    draft.targetDate !== null &&
    draft.targetDate < draft.startDate;
  const valid =
    title.length >= 1 &&
    title.length <= TITLE_MAX &&
    !/[\r\n]/.test(title) &&
    !rangeBad;
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await props.onCreate({ ...draft, title });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t("initiatives.create.title")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            autoFocus
            aria-label={t("initiatives.create.name")}
            placeholder={t("initiatives.create.namePlaceholder")}
            value={draft.title}
            maxLength={TITLE_MAX}
            onChange={(e) => set({ title: e.target.value })}
          />
          <Textarea
            aria-label={t("initiatives.create.description")}
            placeholder={t("initiatives.create.descriptionPlaceholder")}
            value={draft.description}
            maxLength={DESCRIPTION_MAX}
            onChange={(e) => set({ description: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="initiatives.create.status">
              <select
                className={NEW_INITIATIVE_FIELD}
                value={draft.status}
                onChange={(e) =>
                  set({ status: e.target.value as NewInitiative["status"] })
                }
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`initiatives.status.${status}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="initiatives.create.priority">
              <select
                className={NEW_INITIATIVE_FIELD}
                value={draft.priority}
                onChange={(e) =>
                  set({ priority: e.target.value as NewInitiative["priority"] })
                }
              >
                {PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {t(`priority.${priority}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="initiatives.create.owner">
              <select
                className={NEW_INITIATIVE_FIELD}
                value={draft.ownerAddress ?? ""}
                onChange={(e) => set({ ownerAddress: e.target.value || null })}
              >
                <option value="">{t("initiatives.owner.none")}</option>
                {props.members.map((member) => (
                  <option key={member.address} value={member.address}>
                    {memberLabel(member)}
                  </option>
                ))}
              </select>
            </Field>
            <span />
            <Field label="initiatives.create.start">
              <Input
                type="date"
                value={draft.startDate ?? ""}
                onChange={(e) => set({ startDate: e.target.value || null })}
              />
            </Field>
            <Field label="initiatives.create.target">
              <Input
                type="date"
                value={draft.targetDate ?? ""}
                onChange={(e) => set({ targetDate: e.target.value || null })}
              />
            </Field>
          </div>
          {rangeBad && (
            <p role="alert" className="text-xs text-destructive-text">
              {t("initiatives.create.dateRange")}
            </p>
          )}
          {props.projects.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-xs text-muted-foreground">
                {t("initiatives.create.projects")}
              </legend>
              {props.projects.map((project) => (
                <label
                  key={project.id}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    checked={draft.projectIds.includes(project.id)}
                    onCheckedChange={(on) =>
                      set({
                        projectIds: on
                          ? [...draft.projectIds, project.id]
                          : draft.projectIds.filter((id) => id !== project.id),
                      })
                    }
                  />
                  {project.name}
                </label>
              ))}
            </fieldset>
          )}
          {failed && (
            <p role="alert" className="text-xs text-destructive-text">
              {t("initiatives.create.failed")}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => props.onOpenChange(false)}
            >
              {t("initiatives.create.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {t("initiatives.create.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field(props: { label: MessageKey; children: React.ReactNode }) {
  return (
    <Label className="flex flex-col items-stretch gap-1 text-xs font-normal text-muted-foreground">
      {t(props.label)}
      {props.children}
    </Label>
  );
}
