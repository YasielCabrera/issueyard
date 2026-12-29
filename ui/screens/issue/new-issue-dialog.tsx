import { browserProfile, organizationKey } from "../../lib/browser-profile.js";
import { projectDrive } from "../../lib/workspace.js";
import { memberLabel } from "../../../document-models/shared/handles.js";
import { Issue } from "document-models/issue";
import {
  CalendarDays,
  FolderPlus,
  GitFork,
  Paperclip,
  Tag,
  UserRound,
  X,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { PriorityIcon } from "../../components/priority-icon.js";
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
import { Input } from "../../components/ui/input.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { Switch } from "../../components/ui/switch.js";
import { at, newId } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { Priority } from "../../lib/index-api.js";
import { defaultStatus, orderedStatuses } from "../../lib/statuses.js";
import { cn } from "../../lib/utils.js";
import type {
  ProjectDocument,
  Role,
  IssueAction,
  IssueDocument,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { atLeast, issueKey } from "../../lib/workspace.js";
import { CyclePill } from "../cycles/new-issue-pill.js";
import {
  InitiativePill,
  useLinkInitiativeProject,
} from "../initiatives/new-issue-pill.js";
import { useCreateProject } from "../project/create-project-host.js";
import { t } from "../../strings/index.js";
import {
  sizeProblem,
  type AttachmentService,
  type Prepared,
} from "./attachments.js";
import { Picker, issueItems } from "./picker.js";
import { PRIORITIES, PRIORITY_LABEL } from "./properties.js";
import { keyAtTop, smallestKey } from "./sort-keys.js";
import type { IssueWriter } from "./writer.js";

export type NewIssuePrefill = {
  projectId?: string;
  parentId?: string;
  relatedTo?: string;
  title?: string;
  description?: string;
  statusId?: string;
  priority?: Priority;
  /** Addresses; the view's filters and the clicked group give these. */
  assignees?: string[];
  labelIds?: string[];
  /** Cycle and initiative the new issue starts in, from a cycle or an initiative page. */
  cycleId?: string;
  initiativeId?: string;
  /** From a calendar day's `+`. */
  startDate?: string;
  dueDate?: string;
  fromLink?: boolean;
};

type Draft = {
  projectId: string;
  title: string;
  description: string;
  statusId: string;
  priority: Priority;
  assignees: string[];
  labelIds: string[];
  startDate: string | null;
  dueDate: string | null;
  parentId: string | null;
  cycleId: string | null;
  initiativeId: string | null;
  files: string[];
};

const readDraft = (storageKey: string): Partial<Draft> | undefined => {
  try {
    const text = localStorage.getItem(storageKey);
    return text ? (JSON.parse(text) as Partial<Draft>) : undefined;
  } catch {
    return undefined;
  }
};
const writeDraft = (storageKey: string, draft: Draft | null) => {
  try {
    if (draft) localStorage.setItem(storageKey, JSON.stringify(draft));
    else localStorage.removeItem(storageKey);
  } catch {
    // Without storage the draft lasts as long as the dialog.
  }
};

export type CreatedIssue = { id: string; projectId: string };

/**
 * The new-issue dialog (05 "New-issue dialog", "Prefill", "What creation
 * dispatches"). With no open project it shows the first-project empty
 * state instead of the draft. Enter in the title creates, ⌘Enter creates
 * from anywhere, Escape closes and keeps the draft. Dropped files are
 * hashed and listed from local blobs; nothing uploads until the issue
 * and its ADD_ATTACHMENT exist.
 */
export function NewIssueDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prefill: NewIssuePrefill;
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  issues: IssueDocument[];
  driveId: string;
  folders: Map<string, { root?: string; issues?: string }>;
  me: string | undefined;
  role: Role | null;
  writer: IssueWriter | undefined;
  service: AttachmentService;
  onCreated: (created: CreatedIssue) => void;
}) {
  const { switchboard } = props.workspace.state.global;
  const storageKey = organizationKey(
    `issueyard:new-issue:${props.workspace.header.id}`,
    props.workspace.header.id,
    props.driveId,
    switchboard.url ?? "",
  );
  const open = props.projects.filter((p) => !p.state.global.archivedAt);
  const initial = (): Draft => {
    const saved = props.prefill.fromLink ? undefined : readDraft(storageKey);
    const projectId =
      props.prefill.projectId ??
      saved?.projectId ??
      props.workspace.state.global.settings.defaultProjectId ??
      open[0]?.header.id ??
      "";
    const project = props.projects.find((p) => p.header.id === projectId);
    const unstarted = project
      ? defaultStatus(project.state.global.statuses, "UNSTARTED")
      : undefined;
    const parent = props.issues.find(
      (x) => x.header.id === props.prefill.parentId,
    );
    return {
      projectId,
      title: (props.prefill.title ?? saved?.title ?? "").slice(0, 500),
      description: (
        props.prefill.description ??
        saved?.description ??
        ""
      ).slice(0, 20_000),
      statusId:
        props.prefill.statusId ??
        (saved?.projectId === projectId ? saved.statusId : undefined) ??
        unstarted?.id ??
        "",
      priority: props.prefill.priority ?? saved?.priority ?? "NONE",
      assignees: props.prefill.assignees ?? saved?.assignees ?? [],
      labelIds:
        props.prefill.labelIds ??
        (saved?.projectId === projectId ? (saved.labelIds ?? []) : []),
      startDate:
        props.prefill.startDate ??
        (props.prefill.dueDate ? null : saved?.startDate) ??
        null,
      dueDate:
        props.prefill.dueDate ??
        (props.prefill.startDate ? null : saved?.dueDate) ??
        null,
      parentId: parent?.header.id ?? null,
      cycleId: props.prefill.cycleId ?? parent?.state.global.cycleId ?? null,
      initiativeId:
        props.prefill.initiativeId ?? parent?.state.global.initiativeId ?? null,
      files: [],
    };
  };
  const [draft, setDraftState] = useState<Draft>(initial);
  const [lostFiles] = useState(() =>
    props.prefill.fromLink ? [] : (readDraft(storageKey)?.files ?? []),
  );
  const [files, setFiles] = useState<{ file: File; prepared: Prepared }[]>([]);
  const [createMore, setCreateMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const createProject = useCreateProject();
  const linkInitiative = useLinkInitiativeProject();
  const project = props.projects.find((p) => p.header.id === draft.projectId);
  const p = project?.state.global;
  // "Publish to owner/repo" (05, 08 "Publishing native issues"): on by the
  // default repository's `publishNewIssues`, off for a prefilled link (14 §7).
  const publishTo = p?.repositories.find(
    (repository) => repository.isDefault && repository.syncMode === "TWO_WAY",
  );
  const [publishChoice, setPublish] = useState<boolean>();
  const publish =
    !!publishTo &&
    (publishChoice ?? (publishTo.publishNewIssues && !props.prefill.fromLink));
  // The dialog can open before its project has synced: a project created a
  // moment ago, or the first one of a workspace. When the draft's project
  // isn't here yet, it takes the first wanted project that arrives, and a
  // project that arrives without a status picked gets its default one.
  const settled = !!project && draft.statusId !== "";
  // Adjusted during render, as React does for state that follows props: the
  // update re-renders before paint and stops once the draft has settled.
  if (!settled) {
    const wanted = [
      props.prefill.projectId,
      draft.projectId,
      props.workspace.state.global.settings.defaultProjectId,
      open[0]?.header.id,
    ];
    const arrived = wanted
      .map((id) => open.find((pp) => pp.header.id === id))
      .find((pp) => pp !== undefined);
    const statusId = arrived
      ? (defaultStatus(arrived.state.global.statuses, "UNSTARTED")?.id ?? "")
      : "";
    if (
      arrived &&
      (draft.projectId !== arrived.header.id || statusId !== draft.statusId)
    )
      setDraftState((d) => ({ ...d, projectId: arrived.header.id, statusId }));
  }
  const setDraft = (patch: Partial<Draft>) =>
    setDraftState((d) => {
      const next = { ...d, ...patch };
      writeDraft(storageKey, {
        ...next,
        files: files.map((f) => f.file.name),
      });
      return next;
    });

  const addFiles = async (list: File[]) => {
    const prepared: { file: File; prepared: Prepared }[] = [];
    for (const file of list) {
      const p2 = await props.service.prepare(file, "");
      if (sizeProblem(p2.sizeBytes, p2.mimeType)) continue;
      prepared.push({ file, prepared: p2 });
    }
    setFiles((f) => [...f, ...prepared]);
  };

  const discard = () => {
    writeDraft(storageKey, null);
    setFiles([]);
    setDraftState({
      ...initial(),
      title: "",
      description: "",
      assignees: [],
      labelIds: [],
      startDate: null,
      dueDate: null,
    });
  };

  const create = async () => {
    const title = draft.title.trim();
    if (!title || !p || !project || !props.writer || busy) return;
    setBusy(true);
    setError(undefined);
    const creation = { prepared: false };
    try {
      const id = await props.writer.newIssueId();
      const now = at();
      const sortKey = keyAtTop(
        smallestKey(
          props.issues
            .filter(
              (x) =>
                x.state.global.projectId === project.header.id &&
                x.state.global.statusId === draft.statusId,
            )
            .map((x) => x.state.global.sortKey),
        ),
      );
      const actions: IssueAction[] = [
        Issue.actions.initIssue({
          projectId: project.header.id,
          title,
          description: draft.description,
          revisionId: newId(),
          statusId: draft.statusId,
          sortKey,
          priority: draft.priority,
          source: "NATIVE",
          assignees: draft.assignees.map((address) => ({ address })),
          labelIds: draft.labelIds,
          startDate: draft.startDate,
          dueDate: draft.dueDate,
          parentId: draft.parentId,
          cycleId: draft.cycleId,
          initiativeId: draft.initiativeId,
          at: now,
        }),
        ...files.map(({ prepared }) =>
          Issue.actions.addAttachment({
            id: newId(),
            ref: prepared.ref,
            name: prepared.name,
            mimeType: prepared.mimeType,
            sizeBytes: prepared.sizeBytes,
            at: now,
          }),
        ),
        ...(props.prefill.relatedTo
          ? [
              Issue.actions.addRelation({
                id: newId(),
                kind: "RELATES",
                targetIssueId: props.prefill.relatedTo,
                at: now,
              }),
            ]
          : []),
        ...(publish && publishTo
          ? [
              Issue.actions.requestPublish({
                repositoryId: publishTo.id,
                at: now,
              }),
            ]
          : []),
      ];
      await props.writer.createIssue({
        id,
        driveId: projectDrive(
          props.driveId,
          props.workspace.state.global,
          project,
        ),
        folderId: props.folders.get(project.header.id)?.issues,
        name: title,
        workspace: props.workspace.state.global,
        actions,
        ...(browserProfile()
          ? {
              onPrepared: () => {
                creation.prepared = true;
                writeDraft(storageKey, null);
              },
            }
          : {}),
      });
      // The final project joins the initiative only now, so a cancelled dialog leaves no link (09).
      if (draft.initiativeId && p.features.initiatives)
        await linkInitiative(draft.initiativeId, project.header.id);
      for (const { prepared } of files)
        void prepared.upload(() => undefined).catch(() => undefined);
      props.onCreated({ id, projectId: project.header.id });
      setFiles([]);
      if (createMore) {
        setDraft({ title: "", description: "" });
      } else {
        writeDraft(storageKey, null);
        props.onOpenChange(false);
      }
    } catch (failure) {
      if (creation.prepared) props.onOpenChange(false);
      else setError(errorCodeOf(failure as Error));
    } finally {
      setBusy(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void create();
    }
  };
  const parentCandidates = props.issues.filter(
    (x) => x.state.global.projectId === draft.projectId,
  );
  const projectKey = p?.key ?? "";
  const keyOfLocal = (x: IssueDocument) =>
    issueKey(projectKey, x.state.global.number, x.header.id);
  const origin = props.prefill.parentId
    ? t("issue.new.subIssueOf", {
        key: keyOfLocal(
          props.issues.find((x) => x.header.id === props.prefill.parentId)!,
        ),
      })
    : props.prefill.relatedTo
      ? t("issue.new.relatedTo", {
          key: (() => {
            const related = props.issues.find(
              (x) => x.header.id === props.prefill.relatedTo,
            );
            const rp = props.projects.find(
              (pp) => pp.header.id === related?.state.global.projectId,
            );
            return related
              ? issueKey(
                  rp?.state.global.key,
                  related.state.global.number,
                  related.header.id,
                )
              : "";
          })(),
        })
      : undefined;
  const status = p?.statuses.find((s) => s.id === draft.statusId);
  const canCreateProject = atLeast(props.role, "admin");

  if (open.length === 0) {
    return (
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogContent className="sm:max-w-[640px]">
          <div className="flex min-h-64 flex-col items-center justify-center gap-1 p-8 text-center">
            <FolderPlus
              aria-hidden
              className="mb-2 size-8 text-muted-foreground"
            />
            <DialogTitle className="text-sm font-medium">
              {t("project.first.title")}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {t("issue.new.needsProject")}
            </DialogDescription>
            {canCreateProject ? (
              <Button
                size="sm"
                className="mt-4"
                onClick={() =>
                  createProject({ workspaceId: props.workspace.header.id })
                }
              >
                {t("project.first.action")}
              </Button>
            ) : (
              <p className="mt-4 text-xs text-muted-foreground">
                {t("issue.new.askAdmin")}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        className="flex flex-col gap-4 p-6 sm:max-w-[640px]"
        onKeyDown={onKey}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void addFiles([...e.dataTransfer.files]);
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length)
            void addFiles([...e.clipboardData.files]);
        }}
      >
        <DialogHeader className="flex-row items-center gap-2 text-start">
          <DialogTitle className="text-sm">{t("issue.new.title")}</DialogTitle>
          <Picker
            label={t("issue.new.project")}
            items={open.map((pp) => ({
              value: pp.header.id,
              label: `${pp.state.global.key} ${pp.state.global.name}`,
            }))}
            selected={[draft.projectId]}
            onPick={(projectId) => {
              const next = props.projects.find(
                (pp) => pp.header.id === projectId,
              );
              setDraft({
                projectId,
                statusId: next
                  ? (defaultStatus(next.state.global.statuses, "UNSTARTED")
                      ?.id ?? "")
                  : "",
                labelIds: [],
                parentId: null,
                cycleId: null,
              });
            }}
            trigger={
              <button
                type="button"
                className="rounded-sm bg-muted px-2 py-0.5 font-mono text-xs"
                aria-label={t("issue.new.project")}
              >
                {projectKey}
              </button>
            }
          />
          {origin && (
            <span className="text-xs text-muted-foreground">{origin}</span>
          )}
          {props.prefill.fromLink && (
            <span className="text-xs text-muted-foreground">
              {t("issue.new.fromLink")}
            </span>
          )}
          <DialogDescription className="sr-only">
            {t("issue.new.description")}
          </DialogDescription>
        </DialogHeader>
        <input
          autoFocus
          aria-label={t("issue.title")}
          placeholder={t("issue.new.titlePlaceholder")}
          value={draft.title}
          maxLength={500}
          className="bg-transparent text-lg font-semibold rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 placeholder:text-muted-foreground"
          onChange={(e) => setDraft({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              void create();
            }
          }}
        />
        <textarea
          aria-label={t("issue.description.label")}
          placeholder={t("issue.description.placeholder")}
          value={draft.description}
          maxLength={20_000}
          className="field-sizing-content min-h-20 resize-none bg-transparent font-mono text-sm rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 placeholder:text-muted-foreground"
          onChange={(e) => setDraft({ description: e.target.value })}
        />
        <div className="mt-4 flex flex-wrap gap-2">
          <Picker
            label={t("issue.property.status")}
            items={
              p
                ? orderedStatuses(p.statuses).map((s) => ({
                    value: s.id,
                    label: s.name,
                    icon: <StatusIcon category={s.category} color={s.color} />,
                  }))
                : []
            }
            selected={[draft.statusId]}
            onPick={(statusId) => setDraft({ statusId })}
            trigger={
              <Pill label={t("issue.property.status")}>
                {status && (
                  <StatusIcon category={status.category} color={status.color} />
                )}
                {status?.name}
              </Pill>
            }
          />
          <Picker
            label={t("issue.property.priority")}
            items={PRIORITIES.map((value) => ({
              value,
              label: t(PRIORITY_LABEL[value]),
              icon: <PriorityIcon priority={value} />,
            }))}
            selected={[draft.priority]}
            onPick={(value) => setDraft({ priority: value as Priority })}
            trigger={
              <Pill
                label={t("issue.property.priority")}
                muted={draft.priority === "NONE"}
              >
                <PriorityIcon priority={draft.priority} />
                {t(PRIORITY_LABEL[draft.priority])}
              </Pill>
            }
          />
          <Picker
            label={t("issue.property.assignees")}
            multiple
            items={props.workspace.state.global.members.map((m) => ({
              value: m.address.toLowerCase(),
              label:
                m.address.toLowerCase() === props.me
                  ? t("issue.assignee.me")
                  : memberLabel(m),
              disabled:
                draft.assignees.length >= 10 &&
                !draft.assignees.includes(m.address.toLowerCase()),
            }))}
            selected={draft.assignees}
            onPick={(address) =>
              setDraft({
                assignees: draft.assignees.includes(address)
                  ? draft.assignees.filter((a) => a !== address)
                  : [...draft.assignees, address].slice(0, 10),
              })
            }
            trigger={
              <Pill
                label={t("issue.property.assignees")}
                muted={draft.assignees.length === 0}
              >
                <UserRound aria-hidden className="size-3.5" />
                {draft.assignees.length
                  ? t("issue.new.assigneeCount", {
                      count: draft.assignees.length,
                    })
                  : t("issue.assignee.none")}
              </Pill>
            }
          />
          <Picker
            label={t("issue.property.labels")}
            multiple
            items={(p?.labels ?? []).map((l) => ({
              value: l.id,
              label: l.name,
              icon: (
                <span
                  aria-hidden
                  className="size-1.5 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
              ),
            }))}
            selected={draft.labelIds}
            onPick={(labelId) =>
              setDraft({
                labelIds: draft.labelIds.includes(labelId)
                  ? draft.labelIds.filter((l) => l !== labelId)
                  : [...draft.labelIds, labelId],
              })
            }
            trigger={
              <Pill
                label={t("issue.property.labels")}
                muted={draft.labelIds.length === 0}
              >
                <Tag aria-hidden className="size-3.5" />
                {draft.labelIds.length
                  ? draft.labelIds
                      .map((id) => p?.labels.find((l) => l.id === id)?.name)
                      .join(", ")
                  : t("issue.labels.none")}
              </Pill>
            }
          />
          <DatePill
            label={t("issue.property.startDate")}
            value={draft.startDate}
            max={draft.dueDate ?? undefined}
            onChange={(startDate) => setDraft({ startDate })}
          />
          <DatePill
            label={t("issue.property.dueDate")}
            value={draft.dueDate}
            min={draft.startDate ?? undefined}
            onChange={(dueDate) => setDraft({ dueDate })}
          />
          {p?.features.cycles && (
            <CyclePill
              projectId={draft.projectId}
              value={draft.cycleId}
              onChange={(cycleId) => setDraft({ cycleId })}
            />
          )}
          {p?.features.initiatives && (
            <InitiativePill
              projectId={draft.projectId}
              value={draft.initiativeId}
              onChange={(initiativeId) => setDraft({ initiativeId })}
            />
          )}
          {(p?.features.subIssues ?? true) && (
            <Picker
              label={t("issue.property.parent")}
              items={issueItems(parentCandidates, keyOfLocal)}
              selected={draft.parentId ? [draft.parentId] : []}
              onPick={(parentId) =>
                setDraft({
                  parentId: parentId === draft.parentId ? null : parentId,
                })
              }
              trigger={
                <Pill
                  label={t("issue.property.parent")}
                  muted={!draft.parentId}
                >
                  <GitFork aria-hidden className="size-3.5" />
                  {draft.parentId
                    ? keyOfLocal(
                        props.issues.find(
                          (x) => x.header.id === draft.parentId,
                        )!,
                      )
                    : t("issue.parent.none")}
                </Pill>
              }
            />
          )}
        </div>
        {(files.length > 0 || lostFiles.length > 0) && (
          <ul className="flex flex-wrap gap-1 text-xs">
            {files.map(({ file, prepared }) => (
              <li
                key={prepared.ref}
                className="inline-flex items-center gap-1 rounded-sm bg-muted px-2 py-0.5"
                data-pending-file={file.name}
              >
                {file.name}
                <button
                  type="button"
                  aria-label={t("issue.attachment.remove", {
                    name: file.name,
                  })}
                  onClick={() =>
                    setFiles((f) =>
                      f.filter((x) => x.prepared.ref !== prepared.ref),
                    )
                  }
                >
                  <X aria-hidden className="size-3" />
                </button>
              </li>
            ))}
            {lostFiles.length > 0 && (
              <li className="text-muted-foreground">
                {t("issue.new.lostFiles", { names: lostFiles.join(", ") })}
              </li>
            )}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive-text">
            {errorSentence(error)}
          </p>
        )}
        <DialogFooter className="mt-4 items-center border-t pt-3 sm:justify-between">
          <div className="flex items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = "";
                void addFiles(list);
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip aria-hidden />
              {t("issue.add.attach")}
            </Button>
            <Button variant="ghost" size="sm" onClick={discard}>
              {t("issue.new.discard")}
            </Button>
          </div>
          <div className="flex items-center gap-3">
            {publishTo && (
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Switch
                  checked={publish}
                  onCheckedChange={setPublish}
                  aria-label={t("issue.new.publish", {
                    repo: `${publishTo.owner}/${publishTo.name}`,
                  })}
                />
                {t("issue.new.publish", {
                  repo: `${publishTo.owner}/${publishTo.name}`,
                })}
              </label>
            )}
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch
                checked={createMore}
                onCheckedChange={setCreateMore}
                aria-label={t("issue.new.createMore")}
              />
              {t("issue.new.createMore")}
            </label>
            <Button
              disabled={!draft.title.trim() || busy || !props.writer || !p}
              onClick={() => void create()}
            >
              {t("issue.new.create")}
            </Button>
          </div>
        </DialogFooter>
        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-background/90 text-sm">
            {t("issue.new.drop")}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Pill(
  props: {
    label: string;
    muted?: boolean;
    children: React.ReactNode;
  } & React.ComponentProps<"button">,
) {
  const { label, muted, children, ...rest } = props;
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent",
        muted ? "text-muted-foreground" : "bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function DatePill(props: {
  label: string;
  value: string | null;
  min?: string;
  max?: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Pill label={props.label} muted={!props.value}>
          <CalendarDays aria-hidden className="size-3.5" />
          {props.value ?? props.label}
        </Pill>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-56 flex-col gap-2 p-2">
        <Input
          type="date"
          aria-label={props.label}
          min={props.min}
          max={props.max}
          defaultValue={props.value ?? ""}
          className="h-8"
          onChange={(e) => {
            const day = e.target.value;
            if (!day) return;
            if (
              (props.min && day < props.min) ||
              (props.max && day > props.max)
            )
              return;
            props.onChange(day);
          }}
        />
        <Button variant="ghost" size="sm" onClick={() => props.onChange(null)}>
          {t("issue.date.clear")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
