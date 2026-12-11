import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { ImageOff } from "lucide-react";
import { createContext, useContext } from "react";
import { cn } from "../../lib/utils.js";
import {
  AttachmentImage,
  Markdown,
  RemoteImage,
  type MarkdownContext,
} from "../../screens/issue/markdown.js";
import { isHtml } from "../../screens/issue/html-preview.js";
import { t } from "../../strings/index.js";
import { contentExtensions, InlineImage, SourceBlock } from "./schema.js";
import { definitions } from "./source.js";

/** What node views render images, chips and kept blocks against. */
export const EditorMarkdownContext = createContext<MarkdownContext | null>(
  null,
);

function useMarkdownContext(): MarkdownContext {
  const context = useContext(EditorMarkdownContext);
  if (!context) throw new Error("A Markdown node view needs its context");
  return context;
}

/**
 * An image as the read view shows it: an attachment loads, a remote image
 * waits for a click (14 §8), and the browser fetches nothing else. An HTML
 * attachment is the page's embed, a block as wide as the text.
 */
function ImageView(props: ReactNodeViewProps) {
  const context = useMarkdownContext();
  const src = String(props.node.attrs.src ?? "");
  const alt = String(props.node.attrs.alt ?? "");
  const page = context.attachments.some((a) => a.ref === src && isHtml(a));
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      data-page-embed={page || undefined}
      className={page ? "block" : "inline-block rounded-sm align-top"}
    >
      {src.startsWith("attachment:") ? (
        <AttachmentImage src={src} alt={alt} context={context} />
      ) : /^https?:/i.test(src) ? (
        <RemoteImage src={src} alt={alt} />
      ) : (
        <span className="inline-flex items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
          <ImageOff aria-hidden className="size-3" />
          {alt || src}
        </span>
      )}
    </NodeViewWrapper>
  );
}

/**
 * A block Write mode keeps as source: rendered as the read view renders it,
 * with the document's link definitions so a reference link resolves, or as
 * its source when that shows nothing, and edited in Markdown mode.
 */
function SourceBlockView(props: ReactNodeViewProps) {
  const context = useMarkdownContext();
  const source = String(props.node.attrs.source);
  const linked = [
    source,
    ...definitions(props.editor.state.doc.content, false),
  ].join("\n\n");
  return (
    <NodeViewWrapper
      contentEditable={false}
      data-source-block=""
      className="group/source relative rounded-sm"
    >
      {props.node.attrs.visible ? (
        <Markdown
          text={linked}
          context={context}
          className="[font-size:inherit] [line-height:inherit]"
        />
      ) : (
        <pre className="font-mono text-xs whitespace-pre-wrap text-muted-foreground">
          {source}
        </pre>
      )}
      <p
        className={cn(
          "pointer-events-none absolute end-0 top-0 rounded-sm bg-background/90 px-1 text-xs text-muted-foreground opacity-0 transition-opacity select-none group-hover/source:opacity-100",
          props.selected && "opacity-100",
        )}
      >
        {t("editor.source.hint")}
      </p>
    </NodeViewWrapper>
  );
}

/** `contentExtensions` with their node views. */
export const viewExtensions = contentExtensions.map((extension) =>
  extension === InlineImage
    ? InlineImage.extend({
        addNodeView: () => ReactNodeViewRenderer(ImageView),
      })
    : extension === SourceBlock
      ? SourceBlock.extend({
          addNodeView: () => ReactNodeViewRenderer(SourceBlockView),
        })
      : extension,
);
