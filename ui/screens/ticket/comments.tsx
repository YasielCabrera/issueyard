import { useUnposted } from "./github-line.js";
import { Ticket } from "document-models/ticket";
import { Bot, Lock, MoreHorizontal, SmilePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Identicon } from "../../components/identicon.js";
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
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { Switch } from "../../components/ui/switch.js";
import { at, newId } from "../../lib/dispatch.js";
import { cn } from "../../lib/utils.js";
import type { TicketState } from "../../lib/workspace.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { useTicketFocus } from "./focus.js";
import {
  attachmentCandidates,
  MentionTextarea,
  useMentionCandidates,
} from "./mention-picker.js";
import { personName } from "./properties.js";
import type { useTicketEdit } from "./scope.js";
import { permissions, type TicketScope } from "./scope.js";

export const QUICK_REACTIONS = ["👍", "✅", "❤️", "🎉", "👀", "😄"];
const MORE_REACTIONS = [
  "🙏",
  "🚀",
  "🔥",
  "😕",
  "😢",
  "🤔",
  "👎",
  "💯",
  "🙌",
  "⭐",
];

type Comment = TicketState["comments"][number];
type Edit = ReturnType<typeof useTicketEdit>;

/** One grapheme that is an emoji (05: "Any single emoji"). */
export const isOneEmoji = (text: string) => {
  const segments = [
    ...new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text),
  ];
  return segments.length === 1 && /\p{Extended_Pictographic}/u.test(text);
};

/** The author line of a comment: the member, or "Agent (for Member)". */
function authorName(scope: TicketScope, comment: Comment) {
  const agent = scope.workspace.state.global.agents.find(
    (a) => a.appKey === comment.author.appKey,
  );
  if (agent)
    return t("ticket.agent.label", {
      agent: agent.label,
      person: personName(scope, agent.onBehalfOf),
    });
  if (comment.author.githubLogin && !comment.author.address)
    return `@${comment.author.githubLogin}`;
  return (
    personName(scope, comment.author.address) ||
    comment.author.label ||
    t("ticket.actor.system")
  );
}

/** A top-level comment with its replies (05 "Comments"), as the timeline shows it. */
export function CommentThread(props: {
  scope: TicketScope;
  edit: Edit;
  comment: Comment;
  context: MarkdownContext;
  now?: Date;
}) {
  const { scope, comment } = props;
  const replies = scope.ticket.state.global.comments.filter(
    (c) => c.parentId === comment.id && !c.deletedAt,
  );
  if (comment.deletedAt && replies.length === 0) return null;
  return (
    <div id={`comment-${comment.id}`} className="flex flex-col gap-3">
      <CommentView {...props} />
      {replies.length > 0 && (
        <div className="ms-8 flex flex-col gap-3">
          {replies.map((reply) => (
            <CommentView key={reply.id} {...props} comment={reply} />
          ))}
        </div>
      )}
    </div>
  );
}

function CommentView(props: {
  scope: TicketScope;
  edit: Edit;
  comment: Comment;
  context: MarkdownContext;
  now?: Date;
}) {
  const { scope, edit, comment } = props;
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [redacting, setRedacting] = useState(false);
  const can = permissions(scope);
  const mine =
    scope.me !== undefined &&
    comment.author.address?.toLowerCase() === scope.me;
  const isAgent = scope.workspace.state.global.agents.some(
    (a) => a.appKey === comment.author.appKey,
  );
  const now = props.now ?? new Date();
  const gone = comment.deletedAt != null;
  const name = authorName(scope, comment);
  const unposted = useUnposted(comment.id) && !comment.internal && !gone;
  const focused = useTicketFocus()?.commentId === comment.id;
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) row.current?.scrollIntoView?.({ block: "center" });
  }, [focused]);
  return (
    <div
      ref={row}
      data-comment={comment.id}
      data-focused={focused || undefined}
      className={cn(
        "flex gap-2",
        focused && "rounded-md ring-2 ring-primary/40",
        comment.internal && "-mx-2 rounded-md bg-muted px-2 py-1.5",
      )}
    >
      {isAgent ? (
        <span
          aria-hidden
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm bg-muted"
        >
          <Bot className="size-3.5" />
        </span>
      ) : (
        <Identicon
          seed={
            comment.author.address ?? `gh:${comment.author.githubLogin ?? name}`
          }
          size={24}
          className="mt-0.5"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium">
            {gone ? t("ticket.comment.deleted") : name}
          </span>
          {isAgent && comment.author.label && !gone ? (
            <span className="text-muted-foreground">
              {comment.author.label}
            </span>
          ) : null}
          <time
            className="text-muted-foreground"
            title={formatDate(comment.createdAt, now)}
            dateTime={comment.createdAt}
          >
            {formatRelative(comment.createdAt, now)}
          </time>
          {comment.editedAt && !gone && (
            <span
              className="text-muted-foreground"
              title={formatDate(comment.editedAt, now)}
            >
              {t("ticket.comment.edited")}
            </span>
          )}
          {comment.internal && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-background px-1.5 py-0.5">
              <Lock aria-hidden className="size-2.5" />
              {t("ticket.comment.internal")}
            </span>
          )}
          {!gone && (mine || can.admin) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ms-auto size-6"
                  aria-label={t("ticket.comment.menu")}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {mine && !comment.redactedAt && (
                  <DropdownMenuItem onSelect={() => setEditing(true)}>
                    {t("ticket.comment.edit")}
                  </DropdownMenuItem>
                )}
                {mine && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() =>
                      void edit.edit(
                        Ticket.actions.deleteComment({
                          id: comment.id,
                          at: at(),
                        }),
                        { undoable: false },
                      )
                    }
                  >
                    {t("ticket.comment.delete")}
                  </DropdownMenuItem>
                )}
                {can.admin && !comment.redactedAt && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setRedacting(true)}
                  >
                    {t("ticket.comment.redact")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {gone ? (
          <p className="text-sm text-muted-foreground">
            {t("ticket.comment.deletedBody")}
          </p>
        ) : editing ? (
          <Composer
            initial={comment.body}
            submitLabel={t("common.save")}
            onCancel={() => setEditing(false)}
            onSubmit={(body) => {
              setEditing(false);
              return edit.edit(
                Ticket.actions.editComment({ id: comment.id, body, at: at() }),
                { undoable: false },
              );
            }}
          />
        ) : comment.redactedAt ? (
          <p className="text-sm text-muted-foreground">
            {t("ticket.comment.redacted")}
          </p>
        ) : (
          <Markdown text={comment.body} context={props.context} compact />
        )}
        {unposted && (
          <p role="status" className="text-xs text-muted-foreground">
            {t("ticket.github.unposted")}
          </p>
        )}
        {!gone && (
          <Reactions
            scope={scope}
            edit={edit}
            comment={comment}
            onReply={can.comment ? () => setReplying(true) : undefined}
          />
        )}
        {replying && (
          <Composer
            autoFocus
            submitLabel={t("ticket.comment.reply")}
            onCancel={() => setReplying(false)}
            onSubmit={(body) => {
              setReplying(false);
              return edit.edit(
                Ticket.actions.addComment({
                  id: newId(),
                  body,
                  parentId: comment.parentId ?? comment.id,
                  internal: comment.internal,
                  at: at(),
                }),
                { undoable: false },
              );
            }}
          />
        )}
      </div>
      <Dialog open={redacting} onOpenChange={setRedacting}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("ticket.comment.redactTitle")}</DialogTitle>
            <DialogDescription>
              {t("ticket.comment.redactBody")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRedacting(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setRedacting(false);
                void edit.edit(
                  Ticket.actions.redactComment({ id: comment.id, at: at() }),
                  { undoable: false },
                );
              }}
            >
              {t("ticket.comment.redact")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Reaction chips with counts and names; clicking your own removes it (05 "Comments"). */
function Reactions(props: {
  scope: TicketScope;
  edit: Edit;
  comment: Comment;
  onReply?: () => void;
}) {
  const { scope, edit, comment } = props;
  const me = scope.me;
  const byEmoji = new Map<string, string[]>();
  for (const r of comment.reactions)
    byEmoji.set(r.emoji, [
      ...(byEmoji.get(r.emoji) ?? []),
      r.address.toLowerCase(),
    ]);
  const toggle = (emoji: string) => {
    if (!me || !permissions(scope).comment) return;
    const mine = byEmoji.get(emoji)?.includes(me);
    void edit.edit(
      mine
        ? Ticket.actions.removeReaction({ id: comment.id, emoji, at: at() })
        : Ticket.actions.addReaction({ id: comment.id, emoji, at: at() }),
      { undoable: !mine },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {[...byEmoji].map(([emoji, people]) => (
        <button
          key={emoji}
          type="button"
          aria-pressed={me ? people.includes(me) : false}
          aria-label={t("ticket.reaction.chip", {
            emoji,
            count: people.length,
          })}
          title={people.map((p) => personName(scope, p)).join(", ")}
          className={cn(
            "inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs tabular-nums",
            me && people.includes(me) ? "bg-secondary" : "bg-muted",
          )}
          onClick={() => toggle(emoji)}
        >
          {emoji}
          <span>{people.length}</span>
        </button>
      ))}
      {permissions(scope).comment && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={t("ticket.reaction.add")}
            >
              <SmilePlus aria-hidden />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="flex w-auto flex-wrap gap-1 p-2"
          >
            {[...QUICK_REACTIONS, ...MORE_REACTIONS].map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="size-7 rounded-sm text-base hover:bg-accent"
                aria-label={t("ticket.reaction.react", { emoji })}
                onClick={() => toggle(emoji)}
              >
                {emoji}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
      {props.onReply && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs"
          onClick={props.onReply}
        >
          {t("ticket.comment.reply")}
        </Button>
      )}
    </div>
  );
}

/** A comment's text box: ⌘Enter sends. */
function Composer(props: {
  initial?: string;
  autoFocus?: boolean;
  submitLabel: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState(props.initial ?? "");
  const candidates = useMentionCandidates();
  const send = () => {
    if (!body.trim()) return;
    void props.onSubmit(body).then(() => setBody(""));
  };
  return (
    <div className="flex flex-col gap-2">
      <MentionTextarea
        autoFocus={props.autoFocus}
        aria-label={t("ticket.comment.label")}
        placeholder={t("ticket.comment.placeholder")}
        value={body}
        maxLength={20_000}
        candidates={candidates}
        className="field-sizing-content min-h-16 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onText={setBody}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
          if (e.key === "Escape") props.onCancel?.();
        }}
      />
      <div className="flex justify-end gap-2">
        {props.onCancel && (
          <Button size="sm" variant="ghost" onClick={props.onCancel}>
            {t("common.cancel")}
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          disabled={!body.trim()}
          onClick={send}
        >
          {props.submitLabel}
        </Button>
      </div>
    </div>
  );
}

const draftKey = (ticketId: string) =>
  `ticket-landia:comment-draft:${ticketId}`;

/** The composer under the timeline: an unsent draft per ticket, the Internal switch. */
export function CommentComposer(props: { scope: TicketScope; edit: Edit }) {
  const { scope, edit } = props;
  const ticketId = scope.ticket.header.id;
  const [internal, setInternal] = useState(false);
  const candidates = [
    ...useMentionCandidates(scope.ticket.state.global.projectId),
    ...attachmentCandidates(ticketId, scope.ticket.state.global.attachments),
  ];
  const [body, setBody] = useState(() => {
    try {
      return localStorage.getItem(draftKey(ticketId)) ?? "";
    } catch {
      return "";
    }
  });
  const keep = (value: string) => {
    setBody(value);
    try {
      if (value) localStorage.setItem(draftKey(ticketId), value);
      else localStorage.removeItem(draftKey(ticketId));
    } catch {
      // Without storage the draft lasts as long as the page.
    }
  };
  if (!permissions(scope).comment) return null;
  const send = () => {
    if (!body.trim()) return;
    void edit
      .edit(
        Ticket.actions.addComment({ id: newId(), body, internal, at: at() }),
        { undoable: false },
      )
      .then(() => keep(""));
  };
  return (
    <div className="flex flex-col gap-2">
      <MentionTextarea
        aria-label={t("ticket.comment.label")}
        placeholder={t("ticket.comment.placeholder")}
        value={body}
        maxLength={20_000}
        candidates={candidates}
        className="field-sizing-content min-h-20 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onText={keep}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
      />
      <div className="flex items-center gap-2">
        <label
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
          title={t("ticket.comment.internalHint")}
        >
          <Switch
            checked={internal}
            onCheckedChange={setInternal}
            aria-label={t("ticket.comment.internal")}
          />
          <Lock aria-hidden className="size-3" />
          {t("ticket.comment.internal")}
        </label>
        <Button
          size="sm"
          variant="secondary"
          className="ms-auto"
          disabled={!body.trim()}
          onClick={send}
        >
          {t("ticket.comment.send")}
        </Button>
      </div>
    </div>
  );
}
