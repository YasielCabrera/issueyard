import type { PlanCommentThread } from "@ticket-landia/plan-anchors";
import { useState, type KeyboardEvent } from "react";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Textarea } from "../../components/ui/textarea.js";
import { cn } from "../../lib/utils.js";
import type { PlanDocument } from "../../lib/workspace.js";
import { formatDate, formatRelative, t } from "../../strings/index.js";
import { actorLabel } from "../ticket/activity-view.js";
import { Markdown, type MarkdownContext } from "../ticket/markdown.js";
import type { TicketScope } from "../ticket/scope.js";

export type PlanComment = PlanDocument["state"]["global"]["comments"][number];
export type Thread = PlanCommentThread<PlanComment>;

/** Submits on ⌘/Ctrl+Enter, cancels on Escape (07 "Plan page"). */
function keys(submit: () => void, cancel: () => void) {
  return (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };
}

/** The comment box: for a selection, a whole block, or the whole plan. */
export function Composer(props: {
  quote?: string;
  source?: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
}) {
  const [body, setBody] = useState("");
  const submit = () => {
    const text = body.trim();
    if (!text) return;
    props.onSubmit(text);
    setBody("");
  };
  const cancel = () => {
    setBody("");
    props.onCancel?.();
  };
  return (
    <form
      data-plan-composer=""
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {props.quote && (
        <blockquote className="border-s-2 ps-2 text-xs text-muted-foreground">
          {props.quote}
        </blockquote>
      )}
      {!props.quote && props.source && (
        <pre className="max-h-24 overflow-hidden text-xs whitespace-pre-wrap text-muted-foreground">
          {props.source}
        </pre>
      )}
      <Textarea
        aria-label={t("plan.comment.placeholder")}
        placeholder={t("plan.comment.placeholder")}
        value={body}
        autoFocus={props.autoFocus}
        maxLength={20_000}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={keys(submit, cancel)}
        className="min-h-16 text-sm"
      />
      <div className="flex justify-end gap-2">
        {props.onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={cancel}>
            {t("common.cancel")}
          </Button>
        )}
        <Button type="submit" size="sm" disabled={!body.trim()}>
          {t("plan.comment.button")}
        </Button>
      </div>
    </form>
  );
}

function Author(props: {
  scope: TicketScope;
  comment: PlanComment;
  now: Date;
}) {
  const { comment } = props;
  return (
    <p className="flex flex-wrap items-baseline gap-1 text-xs">
      <span className="font-medium">
        {actorLabel(props.scope, {
          address: comment.author.address,
          appKey: comment.author.appKey,
        })}
      </span>
      {comment.author.label && (
        <span data-author-label="" className="text-muted-foreground">
          {comment.author.label}
        </span>
      )}
      <time
        className="text-muted-foreground"
        title={formatDate(new Date(comment.createdAt), props.now)}
        dateTime={comment.createdAt}
      >
        {formatRelative(new Date(comment.createdAt), props.now)}
      </time>
    </p>
  );
}

/** A thread card (07 "Comment panel"; 12 §5.4). */
export function ThreadCard(props: {
  scope: TicketScope;
  thread: Thread;
  context: MarkdownContext;
  focused: boolean;
  now: Date;
  /** Members resolve and reopen; guests only comment and reply. */
  canResolve: boolean;
  canReply: boolean;
  onFocus: () => void;
  onResolve: () => void;
  onReopen: () => void;
  onDelete: (commentId: string) => void;
  onReply: (body: string) => void;
}) {
  const { scope, thread } = props;
  const { comment, location } = thread;
  const state = location?.status ?? "whole";
  const [replying, setReplying] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const mine = (c: PlanComment) =>
    scope.me !== undefined && c.author.address?.toLowerCase() === scope.me;
  const anchor = comment.anchor;
  return (
    <article
      data-comment-id={comment.id}
      data-anchor-status={state}
      aria-current={props.focused || undefined}
      className={cn(
        "flex cursor-pointer flex-col gap-2 rounded-md p-2 -mx-2",
        props.focused && "bg-secondary/60",
      )}
      onClick={props.onFocus}
    >
      {anchor?.quote?.text && state !== "outdated" ? (
        <blockquote className="line-clamp-3 border-s-2 ps-2 text-xs text-muted-foreground">
          {anchor.quote.text}
        </blockquote>
      ) : (
        anchor && (
          <pre
            data-stored-source=""
            className="line-clamp-4 text-xs whitespace-pre-wrap text-muted-foreground"
          >
            {anchor.source}
          </pre>
        )
      )}
      {state === "outdated" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">{t("plan.thread.outdated")}</Badge>
          {t("plan.thread.written", { revision: anchor?.revision ?? 0 })}
        </p>
      )}
      {[comment, ...thread.replies].map((c, index) => (
        <div
          key={c.id}
          data-reply-id={index > 0 ? c.id : undefined}
          className={cn("flex flex-col gap-1", index > 0 && "ms-4")}
        >
          <Author scope={scope} comment={c} now={props.now} />
          <Markdown text={c.body} context={props.context} compact />
          {mine(c) && (
            <div>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1 text-xs"
                onClick={(event) => {
                  event.stopPropagation();
                  if (index === 0 && thread.replies.length > 0)
                    setDeleting(c.id);
                  else props.onDelete(c.id);
                }}
              >
                {t("plan.thread.delete")}
              </Button>
            </div>
          )}
        </div>
      ))}
      <div
        className="flex flex-wrap gap-1"
        onClick={(event) => event.stopPropagation()}
      >
        {props.canReply && !replying && (
          <Button size="sm" variant="ghost" onClick={() => setReplying(true)}>
            {t("plan.thread.reply")}
          </Button>
        )}
        {props.canResolve && comment.resolvedAt == null && (
          <Button size="sm" variant="ghost" onClick={props.onResolve}>
            {t("plan.thread.resolve")}
          </Button>
        )}
        {props.canResolve && comment.resolvedAt != null && (
          <Button size="sm" variant="ghost" onClick={props.onReopen}>
            {t("plan.thread.reopen")}
          </Button>
        )}
      </div>
      {replying && (
        <div onClick={(event) => event.stopPropagation()}>
          <Composer
            autoFocus
            onSubmit={(body) => {
              props.onReply(body);
              setReplying(false);
            }}
            onCancel={() => setReplying(false)}
          />
        </div>
      )}
      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <DialogContent
          className="sm:max-w-[440px]"
          onClick={(event) => event.stopPropagation()}
        >
          <DialogHeader>
            <DialogTitle>{t("plan.thread.delete.title")}</DialogTitle>
            <DialogDescription>
              {t("plan.thread.delete.body")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleting) props.onDelete(deleting);
                setDeleting(null);
              }}
            >
              {t("plan.thread.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </article>
  );
}
