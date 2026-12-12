// The preview card of an issue reference (05 "Issue references"): hovering
// a reference shows it with Copy key and Open issue, and clicking the read
// view's chip pins it.
import {
  memberLabel,
  shortAddress,
} from "../../../document-models/shared/handles.js";
import { Copy, Pin, SquareArrowOutUpRight } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { Identicon } from "../../components/identicon.js";
import { PriorityIcon } from "../../components/priority-icon.js";
import { StatusIcon } from "../../components/status-icon.js";
import { Button } from "../../components/ui/button.js";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "../../components/ui/popover.js";
import type { Priority } from "../../lib/index-api.js";
import { AppLink, useGo, withIssue } from "../../lib/links.js";
import { shownStatus } from "../../lib/statuses.js";
import type { IssueDocument, Status } from "../../lib/workspace.js";
import { t, type MessageKey } from "../../strings/index.js";
import type { MarkdownContext } from "./markdown.js";

const OPEN_DELAY = 350;
const CLOSE_DELAY = 200;
const SHOWN_LABELS = 3;

const PRIORITY: Record<Priority, MessageKey> = {
  URGENT: "priority.urgent",
  HIGH: "priority.high",
  MEDIUM: "priority.medium",
  LOW: "priority.low",
  NONE: "priority.none",
};

type IssuePreview = {
  key: string;
  href: string;
  title: string;
  project: string;
  status?: Status;
  priority: Priority;
  assignees: { seed: string; name: string }[];
  labels: { id: string; name: string; color: string }[];
};

/** What the card shows of an issue, from the documents the reader already holds. */
function issuePreview(
  issue: IssueDocument,
  context: MarkdownContext,
): IssuePreview {
  const state = issue.state.global;
  const project = context.projects.find((p) => p.header.id === state.projectId)
    ?.state.global;
  const key = context.keyOf(issue);
  const status = project ? shownStatus(project, state.statusId) : undefined;
  return {
    key,
    href: withIssue(`/${context.slug}`, key),
    title: state.title,
    project: project?.name ?? "",
    status,
    priority: state.priority,
    assignees: state.assignees.map((a) => {
      if (!a.address)
        return { seed: `gh:${a.githubLogin}`, name: `@${a.githubLogin}` };
      const member = context.members?.find(
        (m) => m.address.toLowerCase() === a.address?.toLowerCase(),
      );
      return {
        seed: a.address,
        name: member ? memberLabel(member) : shortAddress(a.address),
      };
    }),
    labels: state.labelIds.flatMap((id) => {
      const label = project?.labels.find((l) => l.id === id);
      return label ? [label] : [];
    }),
  };
}

type PreviewState = "closed" | "hover" | "pinned";

/**
 * Hover opens the card after a delay and leaving closes it after a shorter
 * one, so the pointer can cross the gap into the card. A pinned card stays
 * until Escape, a click outside or a second click on the chip.
 */
function usePreviewState() {
  const [state, setState] = useState<PreviewState>("closed");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const [actions] = useState(() => {
    const after = (ms: number, next: (s: PreviewState) => PreviewState) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState(next), ms);
    };
    return {
      show: () => after(OPEN_DELAY, (s) => (s === "closed" ? "hover" : s)),
      hide: () => after(CLOSE_DELAY, (s) => (s === "hover" ? "closed" : s)),
      keep: () => clearTimeout(timer.current),
      pin: () => {
        clearTimeout(timer.current);
        setState("pinned");
      },
      close: () => {
        clearTimeout(timer.current);
        setState("closed");
      },
    };
  });
  return { state, ...actions };
}

const isMouse = (event: PointerEvent) => event.pointerType === "mouse";

/** A click pins the card and hands focus to Open issue; a hover leaves focus where it is. */
function focus(button: HTMLButtonElement | null) {
  button?.focus();
}

function focusVisible(element: Element) {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** The read view's issue reference: a chip at the text's size with the preview card. */
export function IssueReference(props: {
  issue: IssueDocument;
  context: MarkdownContext;
}) {
  const preview = issuePreview(props.issue, props.context);
  const state = usePreviewState();
  const anchor = useRef<HTMLAnchorElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = state.state === "pinned";
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // A modified or middle click opens the link the browser's way.
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    if (pinned) state.close();
    else state.pin();
  };
  const onBlur = (event: FocusEvent) => {
    if (!content.current?.contains(event.relatedTarget)) state.hide();
  };
  return (
    <Popover
      open={state.state !== "closed"}
      onOpenChange={(open) => {
        if (!open) state.close();
      }}
    >
      <PopoverAnchor asChild>
        <AppLink
          ref={anchor}
          href={preview.href}
          data-issue-chip={preview.key}
          data-open={state.state !== "closed" || undefined}
          data-pinned={pinned || undefined}
          aria-haspopup="dialog"
          aria-expanded={pinned}
          className="iy-issue-chip"
          onPointerEnter={(event) => isMouse(event) && state.show()}
          onPointerLeave={(event) => isMouse(event) && state.hide()}
          onFocus={(event) => focusVisible(event.currentTarget) && state.show()}
          onBlur={onBlur}
          onClick={onClick}
        >
          {preview.status && (
            <StatusIcon
              category={preview.status.category}
              color={preview.status.color}
              className="me-[0.3em] inline-block size-[0.95em] align-[-0.12em]"
            />
          )}
          {preview.key}
        </AppLink>
      </PopoverAnchor>
      <PreviewContent
        preview={preview}
        pinned={pinned}
        contentRef={content}
        onEnter={state.keep}
        onLeave={state.hide}
        isAnchor={(target) => anchor.current?.contains(target) ?? false}
        onEscape={() => anchor.current?.focus()}
      />
    </Popover>
  );
}

/**
 * Write mode's preview: hovering a decorated `KEY-n` in the editor shows the
 * card. A click there places the caret, so the card never pins; its actions
 * are reached by moving the pointer into it.
 */
export function EditorIssuePreview(props: {
  root: () => HTMLElement | null;
  context: MarkdownContext;
  find: (token: string) => IssueDocument | undefined;
}) {
  const state = usePreviewState();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const [virtual] = useState(() => ({
    current: {
      getBoundingClientRect: () =>
        anchor.current?.getBoundingClientRect() ?? new DOMRect(),
    },
  }));
  const { root, find } = props;
  const { show, hide, close } = state;
  useEffect(() => {
    const element = root();
    if (!element) return;
    const over = (event: globalThis.PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const ref =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-issue-ref]")
          : null;
      if (!ref) return;
      if (ref !== anchor.current) close();
      anchor.current = ref;
      setTarget(ref);
      show();
    };
    const out = (event: globalThis.PointerEvent) => {
      if (
        event.pointerType === "mouse" &&
        event.target instanceof Element &&
        event.target.closest("[data-issue-ref]")
      )
        hide();
    };
    const typing = () => close();
    element.addEventListener("pointerover", over);
    element.addEventListener("pointerout", out);
    element.addEventListener("keydown", typing);
    return () => {
      element.removeEventListener("pointerover", over);
      element.removeEventListener("pointerout", out);
      element.removeEventListener("keydown", typing);
    };
  }, [root, show, hide, close]);
  const issue = target ? find(target.dataset.issueRef ?? "") : undefined;
  const preview = issue ? issuePreview(issue, props.context) : undefined;
  return (
    <Popover
      open={state.state !== "closed" && preview !== undefined}
      onOpenChange={(open) => {
        if (!open) state.close();
      }}
    >
      <PopoverAnchor virtualRef={virtual} />
      {preview && (
        <PreviewContent
          preview={preview}
          pinned={false}
          onEnter={state.keep}
          onLeave={state.hide}
          isAnchor={(node) => anchor.current?.contains(node) ?? false}
        />
      )}
    </Popover>
  );
}

function PreviewContent(props: {
  preview: IssuePreview;
  pinned: boolean;
  contentRef?: RefObject<HTMLDivElement | null>;
  onEnter: () => void;
  onLeave: () => void;
  isAnchor: (node: Node) => boolean;
  onEscape?: () => void;
}) {
  const { preview, pinned, contentRef, onEnter, onLeave, isAnchor, onEscape } =
    props;
  const go = useGo();
  const extra = preview.labels.length - SHOWN_LABELS;
  const copy = () =>
    void navigator.clipboard
      .writeText(preview.key)
      .then(() => toast(t("issue.copied")))
      .catch(() => toast(t("issue.preview.copyFailed")));
  return (
    <PopoverContent
      ref={contentRef}
      data-issue-preview={preview.key}
      aria-label={t("issue.preview.label", { key: preview.key })}
      align="start"
      sideOffset={6}
      collisionPadding={12}
      className="flex w-80 flex-col gap-2 p-3 text-[13px] leading-snug"
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
      onPointerEnter={(event) => isMouse(event) && onEnter()}
      onPointerLeave={(event) => isMouse(event) && !pinned && onLeave()}
      onInteractOutside={(event) => {
        if (event.target instanceof Node && isAnchor(event.target))
          event.preventDefault();
      }}
      onEscapeKeyDown={onEscape}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        {preview.status && (
          <StatusIcon
            category={preview.status.category}
            color={preview.status.color}
          />
        )}
        <span className="font-medium tabular-nums">{preview.key}</span>
        {preview.project && (
          <span className="truncate text-muted-foreground">
            · {preview.project}
          </span>
        )}
        {pinned && (
          <span className="ms-auto inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <Pin aria-hidden className="size-3" />
            {t("issue.preview.pinned")}
          </span>
        )}
      </div>
      <p className="line-clamp-2 text-sm leading-snug font-semibold">
        {preview.title}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        {preview.status && (
          <span className="inline-flex items-center gap-1">
            <StatusIcon
              category={preview.status.category}
              color={preview.status.color}
              className="size-3"
            />
            {preview.status.name}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <PriorityIcon priority={preview.priority} className="size-3" />
          {t(PRIORITY[preview.priority])}
        </span>
        {preview.assignees.length > 0 ? (
          <span
            className="flex -space-x-1.5"
            aria-label={preview.assignees.map((a) => a.name).join(", ")}
          >
            {preview.assignees.map((a) => (
              <span
                key={a.seed}
                title={a.name}
                className="inline-flex size-[18px] overflow-hidden rounded-full ring-2 ring-popover"
              >
                <Identicon seed={a.seed} size={18} />
              </span>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {t("issue.assignee.none")}
          </span>
        )}
      </div>
      {preview.labels.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {preview.labels.slice(0, SHOWN_LABELS).map((label) => (
            <span
              key={label.id}
              className="inline-flex h-5 items-center gap-1 rounded-sm bg-muted px-1.5 text-xs whitespace-nowrap text-muted-foreground"
            >
              <span
                aria-hidden
                className="size-1.5 rounded-full"
                style={{ background: label.color }}
              />
              {label.name}
            </span>
          ))}
          {extra > 0 && (
            <span
              title={preview.labels
                .slice(SHOWN_LABELS)
                .map((l) => l.name)
                .join(", ")}
              className="inline-flex h-5 items-center rounded-sm bg-muted px-1.5 text-xs text-muted-foreground"
            >
              +{extra}
            </span>
          )}
        </div>
      )}
      <div className="flex justify-end gap-1.5 pt-1">
        <Button size="sm" variant="ghost" onClick={copy}>
          <Copy aria-hidden />
          {t("issue.preview.copyKey")}
        </Button>
        <Button
          size="sm"
          ref={pinned ? focus : undefined}
          onClick={() => go(preview.href)}
        >
          <SquareArrowOutUpRight aria-hidden />
          {t("issue.preview.open")}
        </Button>
      </div>
    </PopoverContent>
  );
}
