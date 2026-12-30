// The initiative description (09 "Initiative detail"): Markdown text saved
// 800 ms after the last change and on blur, one SET_INITIATIVE_DESCRIPTION at
// a time, each against the revision id the text started from. A merge that
// refuses a stored edit as stale raises the Reload / Keep mine banner.
import { Eye, PencilLine } from "lucide-react";
import { useEffect, useState } from "react";
import { InitiativeV1 } from "../../../document-models/index.js";
import { Button } from "../../components/ui/button.js";
import type { Dispatch } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import {
  DESCRIPTION_MAX,
  DescriptionConflictBanner,
  useAutosavedDescription,
} from "../issue/autosaved-description.js";
import { useJournal, matchFailures } from "../issue/journal.js";
import { Markdown, type MarkdownContext } from "../issue/markdown.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";

export function InitiativeDescription(props: {
  document: InitiativeDocument;
  dispatch: Dispatch<InitiativeAction>;
  editable: boolean;
  context: MarkdownContext;
}) {
  const journal = useJournal();
  const remote = props.document.state.global;
  const [preview, setPreview] = useState(false);
  const { text, note, schedule, save, conflict } = useAutosavedDescription({
    documentId: props.document.header.id,
    remote,
    dispatch: props.dispatch,
    createAction: InitiativeV1.actions.setInitiativeDescription,
  });

  // A merge can store this author's edit twice and keep the refusal: the
  // journal matches it, and the banner offers the text of the lost edit.
  useEffect(() => {
    for (const { actionId, code } of matchFailures(
      props.document.operations.global,
      journal,
    ))
      journal.fail(actionId, code);
  }, [props.document, journal]);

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
      <div className="relative">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute end-0 top-0 size-7"
          aria-label={
            preview
              ? t("issue.description.write")
              : t("issue.description.preview")
          }
          aria-pressed={preview}
          onClick={() => setPreview((p) => !p)}
        >
          {preview ? <PencilLine aria-hidden /> : <Eye aria-hidden />}
        </Button>
        {preview ? (
          <Markdown
            text={text}
            context={props.context}
            className="min-h-16 pe-8"
          />
        ) : (
          <textarea
            aria-label={t("issue.description.label")}
            placeholder={t("issue.description.placeholder")}
            value={text}
            maxLength={DESCRIPTION_MAX}
            spellCheck
            className="field-sizing-content min-h-24 w-full resize-none rounded-sm bg-transparent pe-8 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onChange={(e) => schedule(e.target.value.slice(0, DESCRIPTION_MAX))}
            onBlur={() => void save()}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {t(`initiatives.description.${note}`)}
      </p>
    </div>
  );
}
