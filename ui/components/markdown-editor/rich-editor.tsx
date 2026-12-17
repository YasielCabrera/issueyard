import {
  Extension,
  type Editor,
  type Range,
  type TiptapEditorHTMLElement,
} from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import type { ResolvedPos } from "@tiptap/pm/model";
import { EditorState, Selection, TextSelection } from "@tiptap/pm/state";
import { cellAround, nextCell } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor, type UseEditorOptions } from "@tiptap/react";
import {
  Image as ImageIcon,
  ListTodo,
  Paperclip,
  SquareCode,
  Table,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { shownStatus } from "../../lib/statuses.js";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import { cn } from "../../lib/utils.js";
import { EditorIssuePreview } from "../../screens/issue/issue-preview.js";
import {
  issueRefMatcher,
  type MarkdownContext,
} from "../../screens/issue/markdown.js";
import {
  matchCandidates,
  MentionList,
  type MentionCandidate,
} from "../../screens/issue/mention-picker.js";
import { t, type MessageKey } from "../../strings/index.js";
import { FormatBubble, PickerList } from "./menus.js";
import { EditorMarkdownContext, viewExtensions } from "./node-views.js";
import {
  CodeHighlight,
  IssueRefs,
  issueRefsKey,
  MaxLength,
  Picker,
  type PickerState,
} from "./plugins.js";
import {
  openMarkdown,
  parseMarkdown,
  reopened,
  saveMarkdown,
  type MarkdownSource,
} from "./source.js";

export type RichMarkdownEditorProps = {
  /** The Markdown to show. A value other than the last one emitted reopens the text. */
  value: string;
  /** The Markdown after a user's edit; loading a value never calls it. */
  onChange: (markdown: string) => void;
  context: MarkdownContext;
  /** The `@` picker's members, agents and attachments. */
  candidates?: MentionCandidate[];
  ariaLabel: string;
  placeholder?: string;
  /** Characters of Markdown; an edit past it doesn't apply. */
  maxLength?: number;
  className?: string;
  onBlur?: () => void;
  /** Turns files into Markdown to insert; the `/` menu offers files only with it. */
  onFiles?: (files: File[]) => Promise<string[]>;
  /** The value couldn't open in Write mode. */
  onOpenFailed?: () => void;
};

type Block = "taskList" | "codeBlock" | "table" | "image" | "file";

const BLOCKS: Record<Block, { label: MessageKey; icon: LucideIcon }> = {
  taskList: { label: "editor.format.taskList", icon: ListTodo },
  codeBlock: { label: "editor.format.codeBlock", icon: SquareCode },
  table: { label: "editor.insert.table", icon: Table },
  image: { label: "editor.insert.image", icon: ImageIcon },
  file: { label: "editor.insert.file", icon: Paperclip },
};

function editorOf(view: EditorView): Editor {
  const editor = (view.dom as TiptapEditorHTMLElement).editor;
  if (!editor) throw new Error("The view has no editor");
  return editor;
}

/** Whether `$pos` is in a heading or table cell, which hold one line of text. */
function oneLine($pos: ResolvedPos): boolean {
  const { parent } = $pos;
  const at = $pos.index();
  return (
    !parent.type.spec.code &&
    !parent.canReplaceWith(at, at, parent.type.schema.nodes.hardBreak)
  );
}

/**
 * Markdown inserted at `range`: inline when it is one paragraph or the range
 * holds one line, where a line break becomes a space, else as blocks.
 */
function insertMarkdown(
  editor: Editor,
  range: Range,
  markdown: string,
  after = "",
) {
  const nodes = parseMarkdown(markdown, editor.schema);
  const line = oneLine(editor.state.doc.resolve(range.from));
  const content =
    nodes.length === 1 && nodes[0].type.name === "paragraph"
      ? [
          ...nodes[0].content.content.map((node) =>
            line && node.type.name === "hardBreak"
              ? { type: "text", text: " " }
              : (node.toJSON() as object),
          ),
          ...(after ? [{ type: "text", text: after }] : []),
        ]
      : line
        ? [{ type: "text", text: markdown.replace(/\s*\n\s*/g, " ").trim() }]
        : nodes.map((node) => node.toJSON() as object);
  editor.chain().insertContentAt(range, content).run();
}

/**
 * Uploads `files` and inserts the Markdown `onFiles` makes of them at the
 * caret as it is when the upload ends, as Markdown mode does; false without
 * either.
 */
function insertFiles(
  editor: Editor,
  files: File[],
  onFiles: ((files: File[]) => Promise<string[]>) | undefined,
): boolean {
  if (!onFiles || files.length === 0) return false;
  void onFiles(files).then((snippets) => {
    if (snippets.length === 0 || editor.isDestroyed) return;
    const at = editor.state.selection.from;
    insertMarkdown(editor, { from: at, to: at }, snippets.join("\n"));
  });
  return true;
}

/** VS Code modes whose text is Markdown; text in any other mode pastes as code. */
const MARKDOWN_MODES = new Set(["markdown", "plaintext"]);

function vscodeMode(transfer: DataTransfer): string | undefined {
  try {
    const data: unknown = JSON.parse(transfer.getData("vscode-editor-data"));
    return typeof data === "object" && data && "mode" in data
      ? String(data.mode)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A heading or GFM cell holds one line: Shift+Enter and Mod+Enter, which
 * would add a line break, do nothing there, and Enter in a cell moves to the
 * cell below.
 */
const OneLineKeys = Extension.create({
  name: "oneLineKeys",
  // Before the core keymap and hard break, after the pickers.
  priority: 150,
  addKeyboardShortcuts() {
    const cell = () => cellAround(this.editor.state.selection.$head);
    const noBreak = () => oneLine(this.editor.state.selection.$head);
    return {
      Enter: () => {
        const $cell = cell();
        if (!$cell) return false;
        const $below = nextCell($cell, "vert", 1);
        const below = $below?.nodeAfter;
        if ($below && below)
          this.editor.view.dispatch(
            this.editor.state.tr.setSelection(
              TextSelection.create(
                this.editor.state.doc,
                $below.pos + below.nodeSize - 1,
              ),
            ),
          );
        return true;
      },
      "Shift-Enter": noBreak,
      "Mod-Enter": noBreak,
    };
  },
});

/**
 * Write mode (05 "Description editor"): Markdown edited as rich text with
 * Tiptap. It opens the value block by block and saves untouched blocks as
 * their source bytes (./source.ts), so loading never changes the text and
 * an edit changes only the blocks it touched.
 */
export function RichMarkdownEditor(props: RichMarkdownEditorProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const source = useRef<MarkdownSource | null>(null);
  const emitted = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [mentions, setMentions] =
    useState<PickerState<MentionCandidate> | null>(null);
  const [blocks, setBlocks] = useState<PickerState<Block> | null>(null);

  // oxlint-disable-next-line react/refs -- the editor calls these closures from its events, never during render.
  const [options] = useState((): UseEditorOptions => ({
    extensions: [
      ...viewExtensions,
      CodeHighlight,
      OneLineKeys,
      Placeholder.configure({
        placeholder: ({ editor }) =>
          editor.isEmpty ? (latest.current.placeholder ?? "") : "",
      }),
      MaxLength(
        () => latest.current.maxLength,
        (doc) =>
          source.current ? saveMarkdown(doc, source.current).length : 0,
      ),
      IssueRefs(() => {
        const { context } = latest.current;
        const match = issueRefMatcher(context);
        return (token) => {
          const issue = match(token);
          if (!issue) return undefined;
          const project = context.projects.find(
            (p) => p.header.id === issue.state.global.projectId,
          );
          const status = project
            ? shownStatus(project.state.global, issue.state.global.statusId)
            : undefined;
          return {
            category: status?.category ?? "",
            color: status?.color ?? "",
          };
        };
      }),
      Picker<MentionCandidate>({
        name: "mentions",
        char: "@",
        items: (query) =>
          matchCandidates(latest.current.candidates ?? [], query),
        choose: (editor, range, candidate) =>
          insertMarkdown(editor, range, candidate.link, " "),
        onState: setMentions,
      }),
      Picker<Block>({
        name: "blocks",
        char: "/",
        items: (query) =>
          (Object.keys(BLOCKS) as Block[]).filter(
            (block) =>
              (latest.current.onFiles !== undefined ||
                (block !== "image" && block !== "file")) &&
              t(BLOCKS[block].label)
                .toLowerCase()
                .includes(query.toLowerCase()),
          ),
        choose: (editor, range, block) => {
          const run = editor.chain().focus().deleteRange(range);
          if (block === "taskList") run.toggleTaskList().run();
          else if (block === "codeBlock") run.setCodeBlock().run();
          else if (block === "table")
            run.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          else {
            run.run();
            const input = fileInput.current;
            if (!input) return;
            input.accept = block === "image" ? "image/*" : "";
            input.click();
          }
        },
        onState: setBlocks,
      }),
    ],
    editorProps: {
      attributes: () => ({
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": latest.current.ariaLabel,
        spellcheck: "true",
        class: cn(
          "iy-md rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          latest.current.className,
        ),
      }),
      handlePaste(view, event) {
        const editor = editorOf(view);
        const { selection } = view.state;
        const transfer = event.clipboardData;
        if (!transfer) return false;
        if (insertFiles(editor, [...transfer.files], latest.current.onFiles)) {
          event.preventDefault();
          return true;
        }
        // Pasted Markdown, plain text or VS Code's Markdown, stays Markdown;
        // other HTML, code from VS Code and text in code paste as usual.
        const text = transfer.getData("text/plain");
        const mode = vscodeMode(transfer);
        if (
          !text ||
          selection.$from.parent.type.spec.code ||
          (mode !== undefined
            ? !MARKDOWN_MODES.has(mode)
            : transfer.types.includes("text/html"))
        )
          return false;
        event.preventDefault();
        insertMarkdown(editor, selection, text);
        return true;
      },
      transformPasted: (slice, view) => reopened(slice, view.state.doc),
      handleDrop(view, event, _slice, moved) {
        if (moved) return false;
        const caretAtDrop = () => {
          const at = view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          })?.pos;
          if (at !== undefined)
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.near(view.state.doc.resolve(at)),
              ),
            );
        };
        // A card dragged from the Attachments section: its Markdown, parsed.
        const attachment = event.dataTransfer?.getData(ATTACHMENT_DRAG);
        if (attachment) {
          caretAtDrop();
          insertMarkdown(editorOf(view), view.state.selection, attachment);
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        const files = [...(event.dataTransfer?.files ?? [])];
        if (!latest.current.onFiles || files.length === 0) return false;
        caretAtDrop();
        insertFiles(editorOf(view), files, latest.current.onFiles);
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
      handleDOMEvents: {
        // Write mode edits links; it never follows one.
        click: (_view, event) => {
          if (event.target instanceof Element && event.target.closest("a"))
            event.preventDefault();
          return false;
        },
      },
    },
    onUpdate: ({ editor }) => {
      if (!source.current) return;
      const markdown = saveMarkdown(editor.state.doc, source.current);
      if (markdown === emitted.current) return;
      emitted.current = markdown;
      latest.current.onChange(markdown);
    },
    onBlur: () => latest.current.onBlur?.(),
  }));
  // Tiptap destroys its editor while a hidden <Activity> holds this one (the
  // login page covers the app), and makes an empty one when it shows again.
  const editor = useEditor(options) as Editor | null;
  const openedIn = useRef<Editor | null>(null);

  // A value the editor didn't emit, such as a remote change or Reload,
  // reopens the text and keeps the caret where the new text allows.
  useLayoutEffect(() => {
    if (!editor) return;
    if (props.value === emitted.current && openedIn.current === editor) return;
    let opened: ReturnType<typeof openMarkdown>;
    try {
      opened = openMarkdown(props.value, editor.schema);
    } catch {
      latest.current.onOpenFailed?.();
      return;
    }
    source.current = opened.source;
    emitted.current = props.value;
    openedIn.current = editor;
    const previous = editor.state;
    const at = Math.min(previous.selection.from, opened.doc.content.size);
    editor.view.updateState(
      EditorState.create({
        doc: opened.doc,
        plugins: previous.plugins,
        selection: Selection.near(opened.doc.resolve(at)),
      }),
    );
  }, [editor, props.value]);

  // Redraws the attributes after the label or classes change, and the issue
  // chips after the issues do.
  const { issues, projects } = props.context;
  useEffect(() => {
    if (editor && !editor.isDestroyed)
      editor.view.dispatch(editor.state.tr.setMeta(issueRefsKey, true));
  }, [editor, issues, projects, props.ariaLabel, props.className]);

  const editorRoot = useCallback(
    () => (!editor || editor.isDestroyed ? null : editor.view.dom),
    [editor],
  );
  if (!editor) return null;

  return (
    <EditorMarkdownContext.Provider value={props.context}>
      <EditorContent editor={editor} />
      <FormatBubble editor={editor} />
      <EditorIssuePreview
        root={editorRoot}
        context={props.context}
        find={issueRefMatcher(props.context)}
      />
      {mentions &&
        mentions.items.length > 0 &&
        createPortal(
          <MentionList
            candidates={mentions.items}
            active={mentions.active}
            onPick={mentions.choose}
          />,
          mentions.element,
        )}
      {blocks &&
        blocks.items.length > 0 &&
        createPortal(
          <PickerList
            label={t("editor.insert")}
            items={blocks.items}
            active={blocks.active}
            onPick={blocks.choose}
            render={(block) => ({
              key: block,
              label: t(BLOCKS[block].label),
              icon: BLOCKS[block].icon,
            })}
          />,
          blocks.element,
        )}
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          insertFiles(editor, files, props.onFiles);
        }}
      />
    </EditorMarkdownContext.Provider>
  );
}
