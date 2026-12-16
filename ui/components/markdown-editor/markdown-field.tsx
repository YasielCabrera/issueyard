import { FileCode2, FileText } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { cn } from "../../lib/utils.js";
import {
  AttachmentThumb,
  AttachmentViewer,
  isImage,
  isPreviewable,
  type ShownAttachment,
} from "../../screens/issue/attachment-viewer.js";
import { HtmlThumbnail } from "../../screens/issue/html-frame.js";
import { isHtml } from "../../screens/issue/html-preview.js";
import type { MarkdownContext } from "../../screens/issue/markdown.js";
import {
  MentionTextarea,
  type MentionCandidate,
} from "../../screens/issue/mention-picker.js";
import { TextThumbnail } from "../../screens/issue/text-view.js";
import { t } from "../../strings/index.js";
import { Button } from "../ui/button.js";
import { RichMarkdownEditor } from "./rich-editor.js";

/**
 * A Markdown field with Write mode, the rich editor, and Markdown mode, the
 * monospace source, toggled from its corner (05 "Description editor"). Both
 * modes read and write the same string, so switching never changes it.
 */
export function MarkdownField(props: {
  value: string;
  onChange: (markdown: string) => void;
  context: MarkdownContext;
  candidates?: MentionCandidate[];
  ariaLabel: string;
  placeholder?: string;
  maxLength: number;
  onBlur?: () => void;
  /** Turns files into Markdown to insert; empty when they were only attached. */
  onFiles?: (files: File[]) => Promise<string[]>;
  /** Classes of the text in either mode, such as its minimum height. */
  className?: string;
  /** Classes of the text in Write mode only, such as the plan page's type. */
  writeClassName?: string;
}) {
  const [mode, setMode] = useState<"write" | "markdown">("write");
  const [unavailable, setUnavailable] = useState(false);
  const value = useRef(props.value);
  useLayoutEffect(() => {
    value.current = props.value;
  });

  const insert = async (files: File[], target: HTMLTextAreaElement) => {
    if (!props.onFiles || files.length === 0) return;
    const snippets = await props.onFiles(files);
    if (snippets.length === 0) return;
    const current = value.current;
    const at = Math.min(target.selectionStart, current.length);
    props.onChange(
      `${current.slice(0, at)}${snippets.join("\n")}${current.slice(at)}`,
    );
  };

  const markdown = mode === "markdown" || unavailable;
  return (
    <div className="relative">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="absolute end-0 top-0 z-10 size-7"
        aria-label={t("editor.markdownMode")}
        title={t("editor.markdownMode")}
        aria-pressed={markdown}
        onClick={() => {
          setUnavailable(false);
          setMode(markdown ? "write" : "markdown");
        }}
      >
        <FileCode2 aria-hidden />
      </Button>
      {markdown ? (
        <>
          {unavailable && (
            <p className="mb-2 pe-8 text-xs text-muted-foreground">
              {t("editor.unavailable")}
            </p>
          )}
          <MentionTextarea
            aria-label={props.ariaLabel}
            placeholder={props.placeholder}
            value={props.value}
            maxLength={props.maxLength}
            spellCheck
            className={cn(
              "field-sizing-content w-full resize-none rounded-sm bg-transparent pe-8 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
              props.className,
            )}
            candidates={props.candidates}
            onText={(text) => props.onChange(text.slice(0, props.maxLength))}
            onBlur={props.onBlur}
            onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
              const files = [...e.clipboardData.files];
              if (files.length === 0) return;
              e.preventDefault();
              void insert(files, e.currentTarget);
            }}
            onDrop={(e: DragEvent<HTMLTextAreaElement>) => {
              const files = [...e.dataTransfer.files];
              if (files.length === 0) return;
              e.preventDefault();
              e.stopPropagation();
              void insert(files, e.currentTarget);
            }}
          />
          <ReferencedAttachments
            context={props.context}
            attachments={referencedAttachments(
              props.value,
              props.context.attachments,
            )}
          />
        </>
      ) : (
        <RichMarkdownEditor
          value={props.value}
          onChange={props.onChange}
          context={props.context}
          candidates={props.candidates}
          ariaLabel={props.ariaLabel}
          placeholder={props.placeholder}
          maxLength={props.maxLength}
          className={cn("pe-8", props.className, props.writeClassName)}
          onBlur={props.onBlur}
          onFiles={props.onFiles}
          onOpenFailed={() => setUnavailable(true)}
        />
      )}
    </div>
  );
}

const ATTACHMENT_LINK = /\]\((attachment:\/\/v\d+:[^)\s]+)\)/g;

/** The attachments that `text` links to, in the order it first does. */
export function referencedAttachments<T extends ShownAttachment>(
  text: string,
  attachments: readonly T[],
): T[] {
  const found: T[] = [];
  for (const [, ref] of text.matchAll(ATTACHMENT_LINK)) {
    const attachment = attachments.find((a) => a.ref === ref);
    if (attachment && !found.includes(attachment)) found.push(attachment);
  }
  return found;
}

/**
 * Previews of what the Markdown shows, under the text in Markdown mode:
 * the raw `![name](attachment://…)` says little, the picture says what it is.
 */
function ReferencedAttachments(props: {
  context: MarkdownContext;
  attachments: ShownAttachment[];
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (props.attachments.length === 0) return null;
  const documentId = props.context.issueId;
  const previewable = props.attachments.filter(isPreviewable);
  return (
    <>
      <ul
        aria-label={t("issue.description.attachments")}
        className="mt-2 flex flex-wrap gap-2"
      >
        {props.attachments.map((attachment) => (
          <li key={attachment.ref} data-referenced={attachment.name}>
            {isPreviewable(attachment) ? (
              <button
                type="button"
                title={attachment.name}
                aria-label={t("issue.attachment.view", {
                  name: attachment.name,
                })}
                className="block cursor-zoom-in rounded-sm outline-none ring-1 ring-border hover:ring-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                onClick={() => setViewing(previewable.indexOf(attachment))}
              >
                {isImage(attachment) ? (
                  <AttachmentThumb
                    documentId={documentId}
                    attachment={attachment}
                    className="h-16 w-24"
                  />
                ) : isHtml(attachment) ? (
                  <HtmlThumbnail
                    documentId={documentId}
                    attachment={attachment}
                    className="h-16 w-24"
                  />
                ) : (
                  <TextThumbnail
                    documentId={documentId}
                    attachment={attachment}
                    className="h-16 w-24"
                  />
                )}
              </button>
            ) : (
              <span
                title={attachment.name}
                className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-sm bg-muted px-1 text-[11px] text-muted-foreground"
              >
                <FileText aria-hidden className="size-4" />
                <span className="w-full truncate text-center">
                  {attachment.name}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <AttachmentViewer
        context={props.context}
        items={previewable}
        index={viewing}
        onIndex={setViewing}
      />
    </>
  );
}
