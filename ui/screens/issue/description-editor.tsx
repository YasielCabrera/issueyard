import { Issue } from "document-models/issue";
import { useImperativeHandle, type Ref } from "react";
import { MarkdownField } from "../../components/markdown-editor/markdown-field.js";
import type { Dispatch } from "../../lib/dispatch.js";
import type { IssueAction, IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  DESCRIPTION_MAX,
  DescriptionConflictBanner,
  useAutosavedDescription,
  type SaveNote,
} from "./autosaved-description.js";
import { useIssueFocus } from "./focus.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import {
  attachmentCandidates,
  useMentionCandidates,
} from "./mention-picker.js";

/** What the page asks of the description editor. */
export type DescriptionHandle = {
  /** Adds `markdown` as a paragraph at the end and autosaves; false past the limit. */
  append(markdown: string): boolean;
};

const COUNTER_FROM = 90_000;

/**
 * The description (05 "Description editor", "Autosave and conflicts").
 * Edits save 800 ms after the last change and on blur, panel close, route
 * change and when the window is hidden; one SET_DESCRIPTION at a time, each
 * based on the revision id the text started from. A remote change replaces
 * clean text in place; over unsaved text it pauses autosave and asks.
 */
export function DescriptionEditor(props: {
  issue: IssueDocument;
  dispatch: Dispatch<IssueAction>;
  editable: boolean;
  context: MarkdownContext;
  onNote?: (note: SaveNote) => void;
  /** Turns files into Markdown to insert; empty when they were only attached. */
  onFiles?: (files: File[]) => Promise<string[]>;
  /** What the Attachments section's "Add to description" calls. */
  handle?: Ref<DescriptionHandle>;
}) {
  const remote = props.issue.state.global;
  const candidates = [
    ...useMentionCandidates(remote.projectId),
    ...attachmentCandidates(props.context.issueId, props.context.attachments),
  ];
  const focused = useIssueFocus()?.description === true;
  const { text, latest, note, schedule, save, conflict } =
    useAutosavedDescription({
      documentId: props.issue.header.id,
      remote,
      dispatch: props.dispatch,
      createAction: Issue.actions.setDescription,
      onNote: props.onNote,
      guardUnload: true,
    });

  useImperativeHandle(props.handle, () => ({
    append(markdown) {
      const current = latest.current.trimEnd();
      const next = current ? `${current}\n\n${markdown}\n` : `${markdown}\n`;
      if (next.length > DESCRIPTION_MAX) return false;
      schedule(next);
      return true;
    },
  }));

  if (!props.editable) {
    return remote.description ? (
      <Markdown text={remote.description} context={props.context} />
    ) : (
      <p className="text-sm text-muted-foreground">
        {t("issue.description.empty")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-note={note}>
      {conflict && <DescriptionConflictBanner {...conflict} />}
      <div
        className={focused ? "rounded-md ring-2 ring-primary/40" : undefined}
        data-focused={focused || undefined}
      >
        <MarkdownField
          value={text}
          onChange={schedule}
          context={props.context}
          candidates={candidates}
          ariaLabel={t("issue.description.label")}
          placeholder={t(
            props.context.attachments.length > 0
              ? "issue.description.placeholderAttachments"
              : "issue.description.placeholder",
          )}
          maxLength={DESCRIPTION_MAX}
          onBlur={() => void save()}
          onFiles={props.onFiles}
          className="min-h-24"
        />
      </div>
      {text.length > COUNTER_FROM && (
        <p className="text-end text-xs text-muted-foreground tabular-nums">
          {t("issue.description.counter", {
            count: text.length,
            max: DESCRIPTION_MAX,
          })}
        </p>
      )}
    </div>
  );
}
