import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Italic,
  Link,
  List,
  ListOrdered,
  ListTodo,
  SquareCode,
  Strikethrough,
  TextQuote,
  Unlink,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { cn } from "../../lib/utils.js";
import { t, type MessageKey } from "../../strings/index.js";

type Format = {
  label: MessageKey;
  icon: LucideIcon;
  active: (editor: Editor) => boolean;
  run: (editor: Editor) => void;
};

const chain = (editor: Editor) => editor.chain().focus();

/** The selection bubble's buttons (05 "Description editor"). */
const FORMATS: Format[] = [
  {
    label: "editor.format.heading1",
    icon: Heading1,
    active: (e) => e.isActive("heading", { level: 1 }),
    run: (e) => chain(e).toggleHeading({ level: 1 }).run(),
  },
  {
    label: "editor.format.heading2",
    icon: Heading2,
    active: (e) => e.isActive("heading", { level: 2 }),
    run: (e) => chain(e).toggleHeading({ level: 2 }).run(),
  },
  {
    label: "editor.format.bold",
    icon: Bold,
    active: (e) => e.isActive("bold"),
    run: (e) => chain(e).toggleBold().run(),
  },
  {
    label: "editor.format.italic",
    icon: Italic,
    active: (e) => e.isActive("italic"),
    run: (e) => chain(e).toggleItalic().run(),
  },
  {
    label: "editor.format.strike",
    icon: Strikethrough,
    active: (e) => e.isActive("strike"),
    run: (e) => chain(e).toggleStrike().run(),
  },
  {
    label: "editor.format.code",
    icon: Code,
    active: (e) => e.isActive("code"),
    run: (e) => chain(e).toggleCode().run(),
  },
  {
    label: "editor.format.codeBlock",
    icon: SquareCode,
    active: (e) => e.isActive("codeBlock"),
    run: (e) => chain(e).toggleCodeBlock().run(),
  },
  {
    label: "editor.format.quote",
    icon: TextQuote,
    active: (e) => e.isActive("blockquote"),
    run: (e) => chain(e).toggleBlockquote().run(),
  },
  {
    label: "editor.format.bulletList",
    icon: List,
    active: (e) => e.isActive("bulletList"),
    run: (e) => chain(e).toggleBulletList().run(),
  },
  {
    label: "editor.format.orderedList",
    icon: ListOrdered,
    active: (e) => e.isActive("orderedList"),
    run: (e) => chain(e).toggleOrderedList().run(),
  },
  {
    label: "editor.format.taskList",
    icon: ListTodo,
    active: (e) => e.isActive("taskList"),
    run: (e) => chain(e).toggleTaskList().run(),
  },
];

const BUTTON =
  "flex size-7 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-accent aria-pressed:text-foreground [&_svg]:size-4";

/** Formatting for selected text: headings, marks, blocks and links. */
export function FormatBubble(props: { editor: Editor }) {
  const { editor } = props;
  const [linking, setLinking] = useState<string | null>(null);
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      formats: FORMATS.map((format) => format.active(editor)),
      link: editor.isActive("link"),
      href: String(editor.getAttributes("link").href ?? ""),
    }),
  });
  const applyLink = (event: FormEvent) => {
    event.preventDefault();
    const href = (linking ?? "").trim();
    const link = chain(editor).extendMarkRange("link");
    if (href === "") link.unsetLink().run();
    else link.setLink({ href }).run();
    setLinking(null);
  };
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top", offset: 8 }}
      className="z-50 flex flex-col gap-1 rounded-lg border bg-popover p-1 text-popover-foreground elevation-overlay"
    >
      <div role="toolbar" aria-label={t("editor.format")} className="flex">
        {FORMATS.map((format, index) => (
          <button
            key={format.label}
            type="button"
            className={BUTTON}
            aria-label={t(format.label)}
            title={t(format.label)}
            aria-pressed={active.formats[index]}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format.run(editor)}
          >
            <format.icon aria-hidden />
          </button>
        ))}
        <button
          type="button"
          className={BUTTON}
          aria-label={t("editor.format.link")}
          title={t("editor.format.link")}
          aria-pressed={active.link}
          aria-expanded={linking !== null}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setLinking(linking === null ? active.href : null)}
        >
          <Link aria-hidden />
        </button>
      </div>
      {linking !== null && (
        <form onSubmit={applyLink} className="flex items-center gap-1">
          <input
            autoFocus
            aria-label={t("editor.link.url")}
            placeholder={t("editor.link.placeholder")}
            value={linking}
            onChange={(event) => setLinking(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              setLinking(null);
              editor.commands.focus();
            }}
            className="h-7 min-w-0 flex-1 rounded-sm bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
          />
          {active.link && (
            <button
              type="button"
              className={BUTTON}
              aria-label={t("editor.link.remove")}
              title={t("editor.link.remove")}
              onClick={() => {
                chain(editor).extendMarkRange("link").unsetLink().run();
                setLinking(null);
              }}
            >
              <Unlink aria-hidden />
            </button>
          )}
        </form>
      )}
    </BubbleMenu>
  );
}

/** A picker's options as a listbox, the highlighted one first to choose with Enter. */
export function PickerList<T>(props: {
  label: string;
  items: T[];
  active: number;
  onPick: (item: T) => void;
  render: (item: T) => {
    key: string;
    label: string;
    icon: LucideIcon;
  };
}) {
  return (
    <ul
      role="listbox"
      aria-label={props.label}
      className="w-56 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
    >
      {props.items.map((item, index) => {
        const shown = props.render(item);
        return (
          <li
            key={shown.key}
            role="option"
            aria-selected={index === props.active}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded px-2 py-1",
              index === props.active && "bg-accent",
            )}
            onMouseDown={(event) => {
              event.preventDefault();
              props.onPick(item);
            }}
          >
            <shown.icon aria-hidden className="size-4 text-muted-foreground" />
            {shown.label}
          </li>
        );
      })}
    </ul>
  );
}
