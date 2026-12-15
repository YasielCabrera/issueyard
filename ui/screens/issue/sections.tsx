import { Issue } from "document-models/issue";
import {
  ArrowRightLeft,
  Ban,
  Check,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Globe,
  CircleDot,
  Link2,
  ListTree,
  Plus,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/utils.js";
import { toast } from "sonner";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import { CopyIconButton } from "../../components/copy-button.js";
import { ShortValue } from "../../components/short-value.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.js";
import { at, newId } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { Priority, RelationKind } from "../../lib/index-api.js";
import { AppLink, withIssue } from "../../lib/links.js";
import { defaultStatus, isClosed, shownStatus } from "../../lib/statuses.js";
import type { IssueDocument } from "../../lib/workspace.js";
import { t, type MessageKey } from "../../strings/index.js";
import {
  LINK_ORDER,
  linkText,
  parseLink,
  shortLink,
  type ParsedLink,
} from "./link-input.js";
import { Picker, issueItems } from "./picker.js";
import type { useIssueEdit } from "./scope.js";
import { keyOf, permissions, type IssueScope } from "./scope.js";
import { childCandidates, childrenOf } from "./tree.js";

type Edit = ReturnType<typeof useIssueEdit>;

function statusOf(scope: IssueScope, issue: IssueDocument) {
  const project = scope.projects.find(
    (p) => p.header.id === issue.state.global.projectId,
  );
  return project
    ? shownStatus(project.state.global, issue.state.global.statusId)
    : undefined;
}

/** A section's heading row: icon, title, count, then its actions at the end. */
export function SectionHeading(props: {
  icon: LucideIcon;
  title: string;
  count?: ReactNode;
  children?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <div className="flex min-h-7 items-center gap-1.5">
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <h2 className="text-sm font-medium">
        {props.title}
        {props.count != null && props.count !== 0 && (
          <span className="ms-1.5 text-xs font-normal text-muted-foreground tabular-nums">
            {props.count}
          </span>
        )}
      </h2>
      <span className="flex-1" />
      {props.children}
    </div>
  );
}

function IssueRow(props: {
  scope: IssueScope;
  issue: IssueDocument;
  blocked?: boolean;
  onRemove?: () => void;
}) {
  const { scope, issue } = props;
  const status = statusOf(scope, issue);
  const key = keyOf(scope, issue);
  return (
    <li
      className={cn(
        "group -mx-2 flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent",
        props.blocked && "bg-row-blocked hover:bg-row-blocked-hover",
      )}
      data-issue-row={key}
    >
      {status && <StatusIcon category={status.category} color={status.color} />}
      <AppLink
        href={withIssue(`/${scope.slug}`, key)}
        className="flex min-w-0 flex-1 items-center gap-2"
        title={issue.state.global.title}
      >
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {key}
        </span>
        <span className="truncate">{issue.state.global.title}</span>
      </AppLink>
      <PriorityIcon priority={issue.state.global.priority} />
      {props.onRemove && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label={t("issue.relation.remove", { key })}
          onClick={props.onRemove}
        >
          <X aria-hidden />
        </Button>
      )}
    </li>
  );
}

/** "1 / 3 done" in a pill whose background fills as sub-issues complete,
 * and turns green with a check once they all have. */
function SubIssueProgress(props: { done: number; total: number }) {
  const { done, total } = props;
  const label = t("issue.subIssues.progress", { done, total });
  const complete = total > 0 && done === total;
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-label={label}
      data-complete={complete || undefined}
      className="relative inline-flex h-6 items-center gap-1 overflow-hidden rounded-full bg-muted px-2.5 text-xs text-muted-foreground tabular-nums data-complete:text-foreground"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 start-0 transition-[width]",
          complete ? "bg-health-on-track/25" : "bg-foreground/10",
        )}
        style={{ width: `${total ? (done / total) * 100 : 0}%` }}
      />
      {complete && (
        <Check aria-hidden className="relative size-3 text-health-on-track" />
      )}
      <span className="relative">{label}</span>
    </span>
  );
}

/**
 * Sub-issues (05 "Sub-issues"): progress (completed over all but
 * canceled), rows by sort key, Hide done. The issues come from this
 * device's copy of the drive.
 */
export function SubIssuesSection(props: {
  scope: IssueScope;
  onCreate: () => void;
  onAddExisting: () => void;
}) {
  const { scope } = props;
  const [hideDone, setHideDone] = useState(false);
  const children = childrenOf(scope.issue.header.id, scope.issues).filter(
    (c) => !c.state.global.archivedAt,
  );
  if (children.length === 0) return null;
  const categories = children.map((c) => statusOf(scope, c)?.category);
  const counted = categories.filter((c) => c !== "CANCELED");
  const done = counted.filter((c) => c === "COMPLETED").length;
  const shown = hideDone
    ? children.filter((_, i) => !isClosed(categories[i] ?? "UNSTARTED"))
    : children;
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("issue.section.subIssues")}
    >
      <SectionHeading icon={ListTree} title={t("issue.section.subIssues")}>
        <SubIssueProgress done={done} total={counted.length} />
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          aria-pressed={hideDone}
          onClick={() => setHideDone((h) => !h)}
        >
          {hideDone
            ? t("issue.subIssues.showDone")
            : t("issue.subIssues.hideDone")}
        </Button>
        {permissions(scope).edit && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("issue.subIssues.create")}
            onClick={props.onCreate}
          >
            <Plus aria-hidden />
          </Button>
        )}
      </SectionHeading>
      <ul className="flex flex-col">
        {shown.map((child) => (
          <IssueRow key={child.header.id} scope={scope} issue={child} />
        ))}
      </ul>
    </section>
  );
}

/** "Add existing" sub-issue: a picker of the project's issues that keep the tree valid. */
export function AddExistingSubIssue(props: {
  scope: IssueScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { scope } = props;
  const candidates = childCandidates(scope.issue, scope.issues);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("issue.subIssues.addExisting")}</DialogTitle>
          <DialogDescription>
            {t("issue.subIssues.addExistingBody")}
          </DialogDescription>
        </DialogHeader>
        <Picker
          label={t("issue.subIssues.addExisting")}
          items={issueItems(candidates, (x) => keyOf(scope, x))}
          selected={[]}
          onPick={(childId) => {
            props.onOpenChange(false);
            void scope.writer
              ?.execute(childId, [
                Issue.actions.setParent({
                  parentId: scope.issue.header.id,
                  at: at(),
                }),
              ])
              .catch((error: unknown) =>
                toast.error(errorSentence(errorCodeOf(error as Error))),
              );
          }}
          trigger={
            <Button variant="outline">
              {t("issue.subIssues.chooseIssue")}
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  );
}

export type RelationChoice =
  | "blocks"
  | "blockedBy"
  | "relates"
  | "duplicateOf"
  | "duplicatedBy";
const CHOICES: [RelationChoice, MessageKey][] = [
  ["blocks", "issue.relation.blocks"],
  ["blockedBy", "issue.relation.blockedBy"],
  ["relates", "issue.relation.relates"],
  ["duplicateOf", "issue.relation.duplicateOf"],
  ["duplicatedBy", "issue.relation.duplicatedBy"],
];

/** Where a relation is stored (05 "Relations"): on its source, whichever side the user picked it from. */
export function relationWrite(
  choice: RelationChoice,
  self: string,
  other: string,
) {
  const kind: RelationKind =
    choice === "blocks" || choice === "blockedBy"
      ? "BLOCKS"
      : choice === "relates"
        ? "RELATES"
        : "DUPLICATES";
  const outgoing =
    choice === "blocks" || choice === "relates" || choice === "duplicateOf";
  return outgoing
    ? { source: self, kind, target: other }
    : { source: other, kind, target: self };
}

type ShownRelation = {
  id: string;
  choice: RelationChoice;
  other: IssueDocument;
  storedOn: string;
};

/** The relations of the issue in both directions, from the issues this device holds. */
export function relationsOf(scope: IssueScope): ShownRelation[] {
  const self = scope.issue.header.id;
  const out: ShownRelation[] = [];
  for (const r of scope.issue.state.global.relations) {
    const other = scope.issues.find((x) => x.header.id === r.targetIssueId);
    if (!other) continue;
    out.push({
      id: r.id,
      other,
      storedOn: self,
      choice:
        r.kind === "BLOCKS"
          ? "blocks"
          : r.kind === "RELATES"
            ? "relates"
            : "duplicateOf",
    });
  }
  for (const other of scope.issues) {
    if (other.header.id === self) continue;
    for (const r of other.state.global.relations) {
      if (r.targetIssueId !== self) continue;
      out.push({
        id: r.id,
        other,
        storedOn: other.header.id,
        choice:
          r.kind === "BLOCKS"
            ? "blockedBy"
            : r.kind === "RELATES"
              ? "relates"
              : "duplicatedBy",
      });
    }
  }
  return out;
}

/** The open issues blocking this one (05: blocked while a blocker is outside COMPLETED and CANCELED). */
export function blockersOf(scope: IssueScope) {
  return relationsOf(scope)
    .filter(
      (r) =>
        r.choice === "blockedBy" &&
        !isClosed(statusOf(scope, r.other)?.category ?? "UNSTARTED"),
    )
    .map((r) => r.other);
}

/** The groups of the Relations section, blockers first, plain relations last. */
const GROUPS: [RelationChoice, MessageKey][] = [
  ["blockedBy", "issue.relation.blockedBy"],
  ["blocks", "issue.relation.blocks"],
  ["duplicateOf", "issue.relation.duplicateOf"],
  ["duplicatedBy", "issue.relation.duplicatedBy"],
  ["relates", "issue.relation.related"],
];
/** Related issues past this many fold behind "Show N more". */
const FOLD_AFTER = 4;
const FOLDED_SHOWN = 3;

/**
 * Relations (05 "Relations"), grouped by kind with blockers first. Related
 * issues past four fold behind "Show N more". Members always see the section,
 * empty or not, so they can add the first relation from its header.
 */
export function RelationsSection(props: {
  scope: IssueScope;
  edit: Edit;
  onAdd: () => void;
  onCreateRelated: () => void;
}) {
  const { scope, edit } = props;
  const [unfolded, setUnfolded] = useState(false);
  const relations = relationsOf(scope);
  const canEdit = permissions(scope).edit;
  if (relations.length === 0 && !canEdit) return null;
  const remove = (r: ShownRelation) => {
    const action = Issue.actions.removeRelation({ id: r.id, at: at() });
    if (r.storedOn === scope.issue.header.id) void edit.edit(action);
    else void scope.writer?.execute(r.storedOn, [action]);
  };
  const open = (r: ShownRelation) =>
    r.choice === "blockedBy" &&
    !isClosed(statusOf(scope, r.other)?.category ?? "UNSTARTED");
  return (
    <section
      className="flex flex-col gap-1"
      aria-label={t("issue.section.relations")}
    >
      <SectionHeading
        icon={ArrowRightLeft}
        title={t("issue.section.relations")}
        count={relations.length}
      >
        {canEdit && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={t("issue.add.relation")}
              >
                <Plus aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={props.onAdd}>
                {t("issue.relation.add")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={props.onCreateRelated}>
                {t("issue.relation.createRelated")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </SectionHeading>
      {relations.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {t("issue.relation.none")}
        </p>
      )}
      {GROUPS.map(([choice, label]) => {
        const group = relations.filter((r) => r.choice === choice);
        if (group.length === 0) return null;
        const folds = choice === "relates" && group.length > FOLD_AFTER;
        const shown = folds && !unfolded ? group.slice(0, FOLDED_SHOWN) : group;
        const blocking = group.some(open);
        return (
          <div key={choice} data-relation-group={choice}>
            <h3
              className={cn(
                "flex items-center gap-1.5 pt-1.5 pb-0.5 text-xs text-muted-foreground",
                blocking && "text-destructive-text",
              )}
            >
              {blocking && <Ban aria-hidden className="size-3" />}
              {t(label)}
              <span className="tabular-nums">{group.length}</span>
            </h3>
            <ul className="flex flex-col">
              {shown.map((r) => (
                <IssueRow
                  key={`${r.storedOn}-${r.id}`}
                  scope={scope}
                  issue={r.other}
                  blocked={open(r)}
                  onRemove={canEdit ? () => remove(r) : undefined}
                />
              ))}
            </ul>
            {folds && (
              <Button
                variant="ghost"
                size="sm"
                className="-ms-2 h-7 text-xs text-muted-foreground"
                aria-expanded={unfolded}
                onClick={() => setUnfolded((u) => !u)}
              >
                {unfolded
                  ? t("issue.relation.showFewer")
                  : t("issue.relation.showMore", {
                      count: group.length - FOLDED_SHOWN,
                    })}
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Add relation (05 "Relations"): a kind and any active issue of the workspace but this one. */
export function AddRelationDialog(props: {
  scope: IssueScope;
  edit: Edit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { scope, edit } = props;
  const [choice, setChoice] = useState<RelationChoice>("blockedBy");
  const [closeDuplicate, setCloseDuplicate] = useState(true);
  const self = scope.issue.header.id;
  const existing = relationsOf(scope);
  const archivedProjects = new Set(
    scope.projects
      .filter((p) => p.state.global.archivedAt)
      .map((p) => p.header.id),
  );
  const candidates = scope.issues.filter(
    (x) =>
      x.header.id !== self &&
      !x.state.global.archivedAt &&
      !archivedProjects.has(x.state.global.projectId),
  );
  const add = async (otherId: string) => {
    const write = relationWrite(choice, self, otherId);
    const exists = existing.some(
      (r) =>
        r.other.header.id === otherId &&
        relationWrite(r.choice, self, otherId).kind === write.kind,
    );
    props.onOpenChange(false);
    if (exists) {
      toast(t("issue.relation.exists"));
      return;
    }
    const action = Issue.actions.addRelation({
      id: newId(),
      kind: write.kind,
      targetIssueId: write.target,
      at: at(),
    });
    try {
      if (write.source === self) await edit.edit(action);
      else await scope.writer?.execute(write.source, [action]);
      if (choice === "duplicateOf" && closeDuplicate && scope.project) {
        const statuses = scope.project.state.global.statuses;
        const target =
          statuses.find(
            (s) => s.category === "CANCELED" && s.closeReason === "DUPLICATE",
          ) ?? defaultStatus(statuses, "CANCELED");
        if (target)
          await edit.edit(
            Issue.actions.setStatus({
              statusId: target.id,
              sortKey: scope.issue.state.global.sortKey,
              at: at(),
            }),
          );
      }
    } catch (error) {
      toast.error(errorSentence(errorCodeOf(error as Error)));
    }
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("issue.relation.add")}</DialogTitle>
          <DialogDescription>{t("issue.relation.addBody")}</DialogDescription>
        </DialogHeader>
        <Select
          value={choice}
          onValueChange={(v) => setChoice(v as RelationChoice)}
        >
          <SelectTrigger
            className="w-full"
            aria-label={t("issue.relation.kind")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHOICES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {t(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {choice === "duplicateOf" && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={closeDuplicate}
              onCheckedChange={(c) => setCloseDuplicate(c === true)}
            />
            {t("issue.relation.closeDuplicate")}
          </label>
        )}
        <Picker
          label={t("issue.relation.issue")}
          items={issueItems(candidates, (x) => keyOf(scope, x))}
          selected={[]}
          onPick={(id) => void add(id)}
          trigger={
            <Button variant="outline">{t("issue.relation.chooseIssue")}</Button>
          }
        />
      </DialogContent>
    </Dialog>
  );
}

const LINK_ICON = {
  PULL_REQUEST: GitPullRequest,
  BRANCH: GitBranch,
  GITHUB_ISSUE: CircleDot,
  URL: Globe,
} as const;

/** Links: pull requests, branches, GitHub issues and URLs. Members see it empty too, to add the first one. */
export function LinksSection(props: {
  scope: IssueScope;
  edit: Edit;
  onAdd: () => void;
}) {
  const { scope, edit } = props;
  const links = [...scope.issue.state.global.links].sort(
    (a, b) => LINK_ORDER.indexOf(a.kind) - LINK_ORDER.indexOf(b.kind),
  );
  const canEdit = permissions(scope).edit;
  if (links.length === 0 && !canEdit) return null;
  return (
    <section
      className="flex flex-col gap-1"
      aria-label={t("issue.section.links")}
    >
      <SectionHeading
        icon={Link2}
        title={t("issue.section.links")}
        count={links.length}
      >
        {canEdit && (
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t("issue.add.link")}
            onClick={props.onAdd}
          >
            <Plus aria-hidden />
          </Button>
        )}
      </SectionHeading>
      {links.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("issue.link.none")}</p>
      )}
      <ul className="flex flex-col">
        {links.map((link) => {
          const Icon = LINK_ICON[link.kind];
          const href =
            link.url ??
            (link.kind === "URL" ? link.key : `https://${link.key}`);
          const { name, detail } = linkText(link);
          return (
            <li
              key={link.id}
              data-link={link.key}
              className="group -mx-2 flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent"
            >
              <Icon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              {/* The detail goes under a name that leaves it no room. */}
              <span className="flex min-w-0 flex-wrap gap-x-2">
                <ShortValue
                  short={name}
                  full={link.title ? `${link.title}\n${href}` : href}
                />
                {detail && (
                  <span className="max-w-full truncate text-muted-foreground">
                    {detail}
                  </span>
                )}
              </span>
              {link.state && (
                <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
                  {link.state}
                </span>
              )}
              {link.source === "AUTOMATION" && (
                <span className="text-xs text-muted-foreground">
                  {t("issue.link.auto")}
                </span>
              )}
              <span className="ms-auto flex shrink-0 gap-0.5 *:text-muted-foreground *:hover:text-foreground">
                <Button asChild variant="ghost" size="icon" className="size-6">
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={t("issue.link.open")}
                  >
                    <ExternalLink aria-hidden className="size-3.5" />
                  </a>
                </Button>
                <CopyIconButton value={href} label={t("issue.link.copy")} />
                {permissions(scope).edit && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t("issue.link.remove", {
                      link: name,
                    })}
                    onClick={() =>
                      void edit.edit(
                        Issue.actions.removeLink({ id: link.id, at: at() }),
                        { undoable: false },
                      )
                    }
                  >
                    <X aria-hidden className="size-3.5" />
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Add link: one input, parsed; `owner/repo#n` asks whether it is a pull request or a GitHub issue. */
export function AddLinkDialog(props: {
  scope: IssueScope;
  edit: Edit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { scope, edit } = props;
  const [text, setText] = useState("");
  const [asking, setAsking] =
    useState<Extract<ParsedLink, { kind: "AMBIGUOUS" }>>();
  const [invalid, setInvalid] = useState(false);
  const add = (link: {
    kind: "PULL_REQUEST" | "GITHUB_ISSUE" | "BRANCH" | "URL";
    key: string;
    url: string;
  }) => {
    props.onOpenChange(false);
    setText("");
    setAsking(undefined);
    if (
      scope.issue.state.global.links.some(
        (l) => l.kind === link.kind && l.key === link.key,
      )
    )
      return;
    void edit.edit(
      Issue.actions.addLink({
        id: newId(),
        kind: link.kind,
        key: link.key,
        url: link.url,
        source: "USER",
        closing: link.kind === "PULL_REQUEST" ? true : undefined,
        at: at(),
      }),
      { undoable: false },
    );
  };
  const submit = () => {
    const parsed = parseLink(text);
    if (parsed.kind === "INVALID") return setInvalid(true);
    if (parsed.kind === "AMBIGUOUS") return setAsking(parsed);
    add(parsed);
  };
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("issue.link.add")}</DialogTitle>
          <DialogDescription>{t("issue.link.addBody")}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          aria-label={t("issue.link.input")}
          placeholder={t("issue.link.placeholder")}
          value={text}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            setText(e.target.value);
            setInvalid(false);
            setAsking(undefined);
          }}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        {invalid && (
          <p role="alert" className="text-xs text-destructive-text">
            {t("issue.link.invalid")}
          </p>
        )}
        {asking && (
          <div className="flex items-center gap-2 text-sm">
            <span className="flex-1">
              {t("issue.link.which", {
                ref: `${asking.owner}/${asking.repo}#${asking.number}`,
              })}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                add(
                  shortLink(
                    asking.owner,
                    asking.repo,
                    asking.number,
                    "PULL_REQUEST",
                  ),
                )
              }
            >
              {t("issue.link.pullRequest")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                add(
                  shortLink(
                    asking.owner,
                    asking.repo,
                    asking.number,
                    "GITHUB_ISSUE",
                  ),
                )
              }
            >
              {t("issue.link.githubIssue")}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!text.trim()} onClick={submit}>
            {t("issue.link.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
