import { Ticket } from "document-models/ticket";
import {
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  Globe,
  CircleDot,
  Plus,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils.js";
import { toast } from "sonner";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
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
import { AppLink, withTicket } from "../../lib/links.js";
import { defaultStatus, isClosed, shownStatus } from "../../lib/statuses.js";
import type { TicketDocument } from "../../lib/workspace.js";
import { t, type MessageKey } from "../../strings/index.js";
import {
  LINK_ORDER,
  parseLink,
  shortLink,
  shortRef,
  type ParsedLink,
} from "./link-input.js";
import { Picker, ticketItems } from "./picker.js";
import type { useTicketEdit } from "./scope.js";
import { keyOf, permissions, type TicketScope } from "./scope.js";
import { childCandidates, childrenOf } from "./tree.js";

type Edit = ReturnType<typeof useTicketEdit>;

function statusOf(scope: TicketScope, ticket: TicketDocument) {
  const project = scope.projects.find(
    (p) => p.header.id === ticket.state.global.projectId,
  );
  return project
    ? shownStatus(project.state.global, ticket.state.global.statusId)
    : undefined;
}

function TicketRow(props: {
  scope: TicketScope;
  ticket: TicketDocument;
  prefix?: string;
  onRemove?: () => void;
}) {
  const { scope, ticket } = props;
  const status = statusOf(scope, ticket);
  const key = keyOf(scope, ticket);
  return (
    <li
      className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
      data-ticket-row={key}
    >
      {props.prefix && (
        <span className="w-24 shrink-0 text-xs text-muted-foreground">
          {props.prefix}
        </span>
      )}
      {status && <StatusIcon category={status.category} color={status.color} />}
      <AppLink
        href={withTicket(`/${scope.slug}`, key)}
        className="flex min-w-0 flex-1 items-center gap-2"
      >
        <span className="text-xs text-muted-foreground tabular-nums">
          {key}
        </span>
        <span className="truncate">{ticket.state.global.title}</span>
      </AppLink>
      <PriorityIcon priority={ticket.state.global.priority} />
      {props.onRemove && (
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t("ticket.relation.remove", { key })}
          onClick={props.onRemove}
        >
          <X aria-hidden />
        </Button>
      )}
    </li>
  );
}

/** "1 / 3 done" in a pill whose background fills as sub-tickets complete,
 * and turns green with a check once they all have. */
function SubTicketProgress(props: { done: number; total: number }) {
  const { done, total } = props;
  const label = t("ticket.subTickets.progress", { done, total });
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
 * Sub-tickets (05 "Sub-tickets"): progress (completed over all but
 * canceled), rows by sort key, Hide done. The tickets come from this
 * device's copy of the drive.
 */
export function SubTicketsSection(props: {
  scope: TicketScope;
  onCreate: () => void;
  onAddExisting: () => void;
}) {
  const { scope } = props;
  const [hideDone, setHideDone] = useState(false);
  const children = childrenOf(scope.ticket.header.id, scope.tickets).filter(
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
      aria-label={t("ticket.section.subTickets")}
    >
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-medium">
          {t("ticket.section.subTickets")}
        </h2>
        <SubTicketProgress done={done} total={counted.length} />
        <Button
          variant="ghost"
          size="sm"
          className="ms-auto h-7 text-xs"
          aria-pressed={hideDone}
          onClick={() => setHideDone((h) => !h)}
        >
          {hideDone
            ? t("ticket.subTickets.showDone")
            : t("ticket.subTickets.hideDone")}
        </Button>
        {permissions(scope).edit && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("ticket.subTickets.create")}
            onClick={props.onCreate}
          >
            <Plus aria-hidden />
          </Button>
        )}
      </div>
      <ul className="flex flex-col">
        {shown.map((child) => (
          <TicketRow key={child.header.id} scope={scope} ticket={child} />
        ))}
      </ul>
    </section>
  );
}

/** "Add existing" sub-ticket: a picker of the project's tickets that keep the tree valid. */
export function AddExistingSubTicket(props: {
  scope: TicketScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { scope } = props;
  const candidates = childCandidates(scope.ticket, scope.tickets);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("ticket.subTickets.addExisting")}</DialogTitle>
          <DialogDescription>
            {t("ticket.subTickets.addExistingBody")}
          </DialogDescription>
        </DialogHeader>
        <Picker
          label={t("ticket.subTickets.addExisting")}
          items={ticketItems(candidates, (x) => keyOf(scope, x))}
          selected={[]}
          onPick={(childId) => {
            props.onOpenChange(false);
            void scope.writer
              ?.execute(childId, [
                Ticket.actions.setParent({
                  parentId: scope.ticket.header.id,
                  at: at(),
                }),
              ])
              .catch((error: unknown) =>
                toast.error(errorSentence(errorCodeOf(error as Error))),
              );
          }}
          trigger={
            <Button variant="outline">
              {t("ticket.subTickets.chooseTicket")}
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
  ["blocks", "ticket.relation.blocks"],
  ["blockedBy", "ticket.relation.blockedBy"],
  ["relates", "ticket.relation.relates"],
  ["duplicateOf", "ticket.relation.duplicateOf"],
  ["duplicatedBy", "ticket.relation.duplicatedBy"],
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
  other: TicketDocument;
  storedOn: string;
};

/** The relations of the ticket in both directions, from the tickets this device holds. */
export function relationsOf(scope: TicketScope): ShownRelation[] {
  const self = scope.ticket.header.id;
  const out: ShownRelation[] = [];
  for (const r of scope.ticket.state.global.relations) {
    const other = scope.tickets.find((x) => x.header.id === r.targetTicketId);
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
  for (const other of scope.tickets) {
    if (other.header.id === self) continue;
    for (const r of other.state.global.relations) {
      if (r.targetTicketId !== self) continue;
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

/** The open tickets blocking this one (05: blocked while a blocker is outside COMPLETED and CANCELED). */
export function blockersOf(scope: TicketScope) {
  return relationsOf(scope)
    .filter(
      (r) =>
        r.choice === "blockedBy" &&
        !isClosed(statusOf(scope, r.other)?.category ?? "UNSTARTED"),
    )
    .map((r) => r.other);
}

const CHOICE_LABEL = new Map(CHOICES);

export function RelationsSection(props: { scope: TicketScope; edit: Edit }) {
  const { scope, edit } = props;
  const relations = relationsOf(scope);
  if (relations.length === 0) return null;
  const remove = (r: ShownRelation) => {
    const action = Ticket.actions.removeRelation({ id: r.id, at: at() });
    if (r.storedOn === scope.ticket.header.id) void edit.edit(action);
    else void scope.writer?.execute(r.storedOn, [action]);
  };
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("ticket.section.relations")}
    >
      <h2 className="text-sm font-medium">
        {t("ticket.section.relations")}{" "}
        <span className="text-xs text-muted-foreground">
          {relations.length}
        </span>
      </h2>
      <ul className="flex flex-col">
        {relations.map((r) => (
          <TicketRow
            key={`${r.storedOn}-${r.id}`}
            scope={scope}
            ticket={r.other}
            prefix={t(CHOICE_LABEL.get(r.choice)!)}
            onRemove={permissions(scope).edit ? () => remove(r) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}

/** Add relation (05 "Relations"): a kind and any ticket of the workspace but this one. */
export function AddRelationDialog(props: {
  scope: TicketScope;
  edit: Edit;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { scope, edit } = props;
  const [choice, setChoice] = useState<RelationChoice>("blockedBy");
  const [closeDuplicate, setCloseDuplicate] = useState(true);
  const self = scope.ticket.header.id;
  const existing = relationsOf(scope);
  const candidates = scope.tickets.filter((x) => x.header.id !== self);
  const add = async (otherId: string) => {
    const write = relationWrite(choice, self, otherId);
    const exists = existing.some(
      (r) =>
        r.other.header.id === otherId &&
        relationWrite(r.choice, self, otherId).kind === write.kind,
    );
    props.onOpenChange(false);
    if (exists) {
      toast(t("ticket.relation.exists"));
      return;
    }
    const action = Ticket.actions.addRelation({
      id: newId(),
      kind: write.kind,
      targetTicketId: write.target,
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
            Ticket.actions.setStatus({
              statusId: target.id,
              sortKey: scope.ticket.state.global.sortKey,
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
          <DialogTitle>{t("ticket.relation.add")}</DialogTitle>
          <DialogDescription>{t("ticket.relation.addBody")}</DialogDescription>
        </DialogHeader>
        <Select
          value={choice}
          onValueChange={(v) => setChoice(v as RelationChoice)}
        >
          <SelectTrigger
            className="w-full"
            aria-label={t("ticket.relation.kind")}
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
            {t("ticket.relation.closeDuplicate")}
          </label>
        )}
        <Picker
          label={t("ticket.relation.ticket")}
          items={ticketItems(candidates, (x) => keyOf(scope, x))}
          selected={[]}
          onPick={(id) => void add(id)}
          trigger={
            <Button variant="outline">
              {t("ticket.relation.chooseTicket")}
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  );
}

const LINK_ICON = {
  PULL_REQUEST: GitPullRequest,
  BRANCH: GitBranch,
  ISSUE: CircleDot,
  URL: Globe,
} as const;

export function LinksSection(props: { scope: TicketScope; edit: Edit }) {
  const { scope, edit } = props;
  const links = [...scope.ticket.state.global.links].sort(
    (a, b) => LINK_ORDER.indexOf(a.kind) - LINK_ORDER.indexOf(b.kind),
  );
  if (links.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("ticket.section.links")}
    >
      <h2 className="text-sm font-medium">
        {t("ticket.section.links")}{" "}
        <span className="text-xs text-muted-foreground">{links.length}</span>
      </h2>
      <ul className="flex flex-col">
        {links.map((link) => {
          const Icon = LINK_ICON[link.kind];
          const href =
            link.url ??
            (link.kind === "URL" ? link.key : `https://${link.key}`);
          return (
            <li
              key={link.id}
              data-link={link.key}
              className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
            >
              <Icon aria-hidden className="size-3.5 text-muted-foreground" />
              <span className="truncate">{shortRef(link.kind, link.key)}</span>
              {link.title && (
                <span className="truncate text-muted-foreground">
                  {link.title}
                </span>
              )}
              {link.state && (
                <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
                  {link.state}
                </span>
              )}
              {link.source === "AUTOMATION" && (
                <span className="text-xs text-muted-foreground">
                  {t("ticket.link.auto")}
                </span>
              )}
              <span className="ms-auto flex gap-1">
                <Button asChild variant="ghost" size="icon" className="size-6">
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={t("ticket.link.open")}
                  >
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  aria-label={t("ticket.link.copy")}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(href)
                      .then(() => toast(t("ticket.copied")))
                  }
                >
                  <Copy aria-hidden />
                </Button>
                {permissions(scope).edit && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t("ticket.link.remove", {
                      link: shortRef(link.kind, link.key),
                    })}
                    onClick={() =>
                      void edit.edit(
                        Ticket.actions.removeLink({ id: link.id, at: at() }),
                        { undoable: false },
                      )
                    }
                  >
                    <X aria-hidden />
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

/** Add link: one input, parsed; `owner/repo#n` asks whether it is a pull request or an issue. */
export function AddLinkDialog(props: {
  scope: TicketScope;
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
    kind: "PULL_REQUEST" | "ISSUE" | "BRANCH" | "URL";
    key: string;
    url: string;
  }) => {
    props.onOpenChange(false);
    setText("");
    setAsking(undefined);
    if (
      scope.ticket.state.global.links.some(
        (l) => l.kind === link.kind && l.key === link.key,
      )
    )
      return;
    void edit.edit(
      Ticket.actions.addLink({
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
          <DialogTitle>{t("ticket.link.add")}</DialogTitle>
          <DialogDescription>{t("ticket.link.addBody")}</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          aria-label={t("ticket.link.input")}
          placeholder={t("ticket.link.placeholder")}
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
            {t("ticket.link.invalid")}
          </p>
        )}
        {asking && (
          <div className="flex items-center gap-2 text-sm">
            <span className="flex-1">
              {t("ticket.link.which", {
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
              {t("ticket.link.pullRequest")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                add(
                  shortLink(asking.owner, asking.repo, asking.number, "ISSUE"),
                )
              }
            >
              {t("ticket.link.issue")}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!text.trim()} onClick={submit}>
            {t("ticket.link.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
