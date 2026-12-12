import { memberLabel } from "../../../document-models/shared/handles.js";
import {
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "../../lib/utils.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { AttachmentThumb, type ShownAttachment } from "./attachment-viewer.js";
import { attachmentMarkdown } from "./attachments.js";

export type MentionCandidate = {
  /** The link written into the text. */
  link: string;
  name: string;
  handle: string;
  /** Set when the person can't read the project (11 "Mentions": the editor warns). */
  unreadable?: boolean;
  /** Drawn before the name, such as an attachment's thumbnail. */
  icon?: ReactNode;
  /** Shown after the name in place of `@handle`. */
  detail?: string;
};

/**
 * The issue's attachments, for the `@` picker: picking one writes the
 * Markdown that shows it, `![name](attachment://…)` for an image or a page.
 */
export function attachmentCandidates(
  documentId: string,
  attachments: readonly ShownAttachment[],
): MentionCandidate[] {
  return attachments.map((attachment) => ({
    link: attachmentMarkdown(
      attachment.name,
      attachment.ref,
      attachment.mimeType,
    ),
    name: attachment.name,
    handle: "",
    detail: t("issue.attachment.kind"),
    icon: (
      <AttachmentThumb
        documentId={documentId}
        attachment={attachment}
        className="size-5"
      />
    ),
  }));
}

/** Members and agents of the current workspace, for the `@` picker (11 "Mentions"). */
export function useMentionCandidates(projectId?: string): MentionCandidate[] {
  const data = useOptionalWorkspace();
  if (!data) return [];
  const ws = data.workspace.state.global;
  const project = data.projects.find((p) => p.header.id === projectId);
  const restricted = project?.state.global.restricted ?? false;
  const members = ws.members.map((m) => {
    const name = memberLabel(m);
    const role = data.roleFor(m.address);
    return {
      link: `[@${name}](mention:${m.address.toLowerCase()})`,
      name,
      handle: m.handle,
      unreadable: role === null || (restricted && role === "guest"),
    };
  });
  const agents = ws.agents
    .filter((a) => !a.revokedAt)
    .map((a) => ({
      link: `[@${a.label}](mention:agent:${a.id})`,
      name: a.label,
      handle: a.label.toLowerCase().replace(/\s+/g, "-"),
    }));
  return [...members, ...agents];
}

/** The first candidates whose name or handle contains `query`. */
export function matchCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
): MentionCandidate[] {
  return candidates
    .filter((c) =>
      `${c.name} ${c.handle}`.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 8);
}

const TRIGGER = /(^|[\s(])@([\w.-]*)$/;

type Props = Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onChange" | "value"
> & {
  value: string;
  onText: (value: string) => void;
  candidates?: MentionCandidate[];
};

/** A textarea whose `@` opens a picker that inserts `[@Name](mention:0x…)`. */
export function MentionTextarea(props: Props) {
  const { value, onText, candidates = [], onKeyDown, ...rest } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const found = query === null ? [] : matchCandidates(candidates, query);
  const update = (text: string, caret: number) => {
    const match = TRIGGER.exec(text.slice(0, caret));
    setQuery(match ? match[2] : null);
    setActive(0);
  };
  const pick = (candidate: MentionCandidate) => {
    const el = ref.current;
    const caret = el?.selectionStart ?? value.length;
    const before = value
      .slice(0, caret)
      .replace(TRIGGER, (_, lead: string) => lead);
    const next = `${before}${candidate.link} ${value.slice(caret)}`;
    onText(next);
    setQuery(null);
    const at = before.length + candidate.link.length + 1;
    requestAnimationFrame(() => el?.setSelectionRange(at, at));
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (found.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive(
          (i) =>
            (i + (event.key === "ArrowDown" ? 1 : found.length - 1)) %
            found.length,
        );
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(found[active]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setQuery(null);
        return;
      }
    }
    onKeyDown?.(event);
  };
  return (
    <div className="relative">
      <textarea
        {...rest}
        ref={ref}
        value={value}
        onChange={(e) => {
          onText(e.target.value);
          update(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={keys}
        onBlur={(e) => {
          rest.onBlur?.(e);
          setTimeout(() => setQuery(null), 150);
        }}
      />
      {found.length > 0 && (
        <MentionList
          className="absolute z-20 mt-1"
          candidates={found}
          active={active}
          onPick={pick}
        />
      )}
    </div>
  );
}

/** The `@` picker's options; it warns about a member who can't read the project. */
export function MentionList(props: {
  candidates: MentionCandidate[];
  active: number;
  onPick: (candidate: MentionCandidate) => void;
  className?: string;
}) {
  return (
    <ul
      role="listbox"
      aria-label={t("mention.picker")}
      className={cn(
        "w-64 rounded-md border bg-popover p-1 text-sm shadow-md",
        props.className,
      )}
    >
      {props.candidates.map((c, i) => (
        <li
          key={c.link}
          role="option"
          aria-selected={i === props.active}
          className={`flex cursor-pointer flex-wrap items-center gap-x-1.5 rounded px-2 py-1 ${i === props.active ? "bg-accent" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            props.onPick(c);
          }}
        >
          {c.icon}
          <span className="min-w-0 truncate">{c.name}</span>
          <span className="shrink-0 text-muted-foreground">
            {c.detail ?? `@${c.handle}`}
          </span>
          {c.unreadable && (
            <span role="note" className="basis-full text-xs text-warning">
              {t("mention.unreadable", { name: c.name })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
