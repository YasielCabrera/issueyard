// @vitest-environment happy-dom
// Write mode (05 "Description editor"): the rich editor opens Markdown
// without changing it, saves only what an edit touched, and shows links,
// images and blocks it can't edit the way the read view does.
import type { Editor, TiptapEditorHTMLElement } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Window as HappyWindow } from "happy-dom";
import { Activity, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { issueKey } from "../../lib/workspace.js";
import type { MarkdownContext } from "../../screens/issue/markdown.js";
import type { MentionCandidate } from "../../screens/issue/mention-picker.js";
import { project, issue } from "../../screens/testing/documents.js";
import { t } from "../../strings/index.js";
import { MarkdownField } from "./markdown-field.js";
import { after, typeAtEnd } from "./testing.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachmentPreview: (input: { ref: string | null }) => ({
    url: input.ref ? `blob:${input.ref}` : undefined,
    loading: false,
  }),
  useAttachments: () => undefined,
}));

afterEach(cleanup);

const iy = project({ key: "IY" });
const context: MarkdownContext = {
  slug: "acme",
  issueId: "t",
  projects: [iy],
  issues: [issue({ projectId: iy.header.id, number: 42, title: "Fix login" })],
  attachments: [
    { ref: "attachment://v1:aaa", name: "shot.png", mimeType: "image/png" },
  ],
  keyOf: (t) => issueKey("IY", t.state.global.number, t.header.id),
};

const BOB: MentionCandidate = {
  link: "[@Bob](mention:0xb0b)",
  name: "Bob",
  handle: "bob",
};

function Field(props: {
  value: string;
  onChange: (markdown: string) => void;
  maxLength?: number;
  onFiles?: (files: File[]) => Promise<string[]>;
}) {
  const [value, setValue] = useState(props.value);
  return (
    <MarkdownField
      value={value}
      onChange={(markdown) => {
        setValue(markdown);
        props.onChange(markdown);
      }}
      context={context}
      candidates={[BOB]}
      ariaLabel="Body"
      maxLength={props.maxLength ?? 1000}
      onFiles={props.onFiles}
    />
  );
}

function open(
  value: string,
  maxLength?: number,
  onFiles?: (files: File[]) => Promise<string[]>,
) {
  const onChange = vi.fn<(markdown: string) => void>();
  const view = render(
    <Field
      value={value}
      onChange={onChange}
      maxLength={maxLength}
      onFiles={onFiles}
    />,
  );
  const box = screen.getByRole("textbox", { name: "Body" });
  const editor = (box as TiptapEditorHTMLElement).editor;
  if (!editor) throw new Error("The textbox has no editor");
  return { box, editor, onChange, view };
}

function type(editor: Editor, at: number, text: string) {
  act(() => {
    editor.chain().setTextSelection(at).insertContent(text).run();
  });
}

describe("opening and saving", () => {
  it("opens a value without emitting it", () => {
    const { box, onChange } = open("# Plan\n\nShip *it*.\n");
    expect(within(box).getByRole("heading", { level: 1 }).textContent).toBe(
      "Plan",
    );
    expect(box.querySelector("em")?.textContent).toBe("it");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("saves an edit and keeps the blocks it didn't touch byte for byte", () => {
    const { editor, onChange } = open(
      "* one\n* two\n\n| a |  b |\n|---|---|\n| 1 |  2 |\n\n\nLast line.\n",
    );
    type(editor, after(editor.state.doc, "Last line"), ", edited");
    expect(onChange).toHaveBeenLastCalledWith(
      "* one\n* two\n\n| a |  b |\n|---|---|\n| 1 |  2 |\n\n\nLast line, edited.\n",
    );
  });

  it("reopens a value it didn't emit, such as a remote change, without emitting", () => {
    const onChange = vi.fn<(markdown: string) => void>();
    const props = { context, ariaLabel: "Body", maxLength: 1000, onChange };
    const { rerender } = render(<MarkdownField {...props} value="Old." />);
    rerender(<MarkdownField {...props} value={"New **bold**."} />);
    const box = screen.getByRole("textbox", { name: "Body" });
    expect(box.textContent).toBe("New bold.");
    expect(box.querySelector("strong")?.textContent).toBe("bold");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("colors a code block by its language without emitting a change", async () => {
    const { box, onChange } = open("```ts\nconst answer = 42;\n```\n");
    await waitFor(() => expect(box.querySelector(".iy-token")).not.toBeNull());
    const code = box.querySelector("pre");
    expect(code?.textContent).toBe("const answer = 42;");
    const keyword = [...code!.querySelectorAll<HTMLElement>(".iy-token")].find(
      (span) => span.textContent === "const",
    );
    expect(keyword?.style.getPropertyValue("--shiki-dark")).toMatch(/^#/);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("saves an emptied field as empty", () => {
    const { editor, onChange } = open("Gone.\n");
    act(() => {
      editor.commands.clearContent(true);
    });
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("refuses an edit that takes the Markdown past the limit", () => {
    const { editor, onChange } = open("abc", 5);
    type(editor, after(editor.state.doc, "abc"), "defgh");
    expect(onChange).not.toHaveBeenCalled();
    type(editor, after(editor.state.doc, "abc"), "de");
    expect(onChange).toHaveBeenLastCalledWith("abcde");
  });

  it("opens raw HTML without fetching what it names", async () => {
    const requested: string[] = [];
    const { settings } = (window as unknown as HappyWindow).happyDOM;
    settings.fetch.interceptor = {
      beforeAsyncRequest: ({ request }) => {
        requested.push(request.url);
        return Promise.resolve();
      },
    };
    open(
      '<iframe src="https://evil.example/"></iframe>\n\nSee <img src="https://evil.example/x.png">.\n',
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    settings.fetch.interceptor = null;
    expect(requested).toEqual([]);
  });
});

describe("switching modes", () => {
  it("shows the same Markdown in either mode and keeps a Markdown mode edit", () => {
    const { onChange } = open("Keep  *this*\n\n\nas is.\n");
    const toggle = screen.getByRole("button", {
      name: t("editor.markdownMode"),
    });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const area = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Body",
    });
    expect(area.value).toBe("Keep  *this*\n\n\nas is.\n");
    fireEvent.change(area, { target: { value: "Now **bold**.\n" } });
    fireEvent.click(toggle);
    const box = screen.getByRole("textbox", { name: "Body" });
    expect(box.querySelector("strong")?.textContent).toBe("bold");
    expect(onChange.mock.calls).toEqual([["Now **bold**.\n"]]);
  });
});

describe("what Write mode shows", () => {
  it("ticks a to-do from its checkbox", () => {
    const { box, onChange } = open("- [ ] ship it\n");
    fireEvent.click(within(box).getByRole("checkbox"));
    expect(onChange).toHaveBeenLastCalledWith("- [x] ship it\n");
  });

  it("shows a block it can't edit rendered, with a hint, and deletes it whole", () => {
    const { box, editor, onChange } = open(
      '<div align="center">Raw.</div>\n\nOutro.\n',
    );
    expect(within(box).getByText(t("editor.source.hint"))).toBeTruthy();
    act(() => {
      editor.view.dispatch(
        editor.state.tr
          .setSelection(NodeSelection.create(editor.state.doc, 0))
          .deleteSelection(),
      );
    });
    expect(onChange).toHaveBeenLastCalledWith("Outro.\n");
  });

  it("draws a mention as a chip and drops a link it doesn't allow", () => {
    const { box } = open(
      "Ask [@Bob](mention:0xb0b) or [run](javascript:alert(1)).",
    );
    const mention = within(box).getByText("@Bob").closest("a");
    expect(mention?.getAttribute("data-slot")).toBe("mention");
    expect(
      within(box).getByText("run").closest("a")?.getAttribute("href"),
    ).toBe("");
  });

  it("asks before loading a remote image, and shows an attachment's", () => {
    const { box } = open(
      "![logo](https://cdn.example/logo.png)\n\n![shot](attachment://v1:aaa)\n",
    );
    expect(
      within(box).getByRole("button", {
        name: t("issue.image.remote", { host: "cdn.example" }),
      }),
    ).toBeTruthy();
    expect(box.querySelector('img[src^="https:"]')).toBeNull();
    expect(
      box.querySelector('img[src="blob:attachment://v1:aaa"]'),
    ).toBeTruthy();
  });

  it("resolves a reference link in a block it can't edit, and shows a definition as its source", () => {
    const { box } = open(
      "See [the docs][d] here.\n\n[d]: https://example.com\n\nA claim.[^1]\n\n[^1]: The source.\n",
    );
    expect(
      within(box).getByText("the docs").closest("a")?.getAttribute("href"),
    ).toBe("https://example.com");
    const sources = [...box.querySelectorAll("[data-source-block] pre")].map(
      (pre) => pre.textContent,
    );
    expect(sources).toEqual(["[d]: https://example.com", "[^1]: The source."]);
  });

  it("draws an issue key as a chip with its status, and previews it on hover", async () => {
    const { box } = open("See IY-42 and IY-99.");
    const refs = [...box.querySelectorAll("[data-issue-ref]")];
    expect(refs.map((ref) => ref.getAttribute("data-issue-ref"))).toEqual([
      "IY-42",
    ]);
    expect(refs[0]?.getAttribute("data-category")).toBe("UNSTARTED");
    fireEvent.pointerOver(refs[0], { pointerType: "mouse" });
    const card = await screen.findByRole("dialog");
    expect(card.textContent).toContain("Fix login");
    expect(
      within(card).getByRole("button", { name: t("issue.preview.open") }),
    ).toBeTruthy();
    expect(card.contains(document.activeElement)).toBe(false);
  });
});

describe("typing helpers", () => {
  it("inserts a mention picked with @", async () => {
    const { box, editor, onChange } = open("Hi\n");
    type(editor, after(editor.state.doc, "Hi"), " @bo");
    expect(await screen.findByRole("option", { name: /Bob/ })).toBeTruthy();
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    // A space that ends a paragraph means nothing in Markdown, so it isn't saved.
    expect(onChange).toHaveBeenLastCalledWith("Hi [@Bob](mention:0xb0b)\n");
  });

  it("turns a line into a to-do from the / menu", async () => {
    const { box, editor, onChange } = open("Buy milk\n");
    type(editor, after(editor.state.doc, "milk"), " /to-do");
    expect(
      await screen.findByRole("option", { name: t("editor.format.taskList") }),
    ).toBeTruthy();
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(onChange).toHaveBeenLastCalledWith("- [ ] Buy milk\n");
  });

  it("keeps a table cell to one line: Enter moves down a row, Shift+Enter adds nothing", () => {
    const { box, editor, onChange } = open("| a | b |\n|---|---|\n| 1 | 2 |\n");
    type(editor, after(editor.state.doc, "a"), "x");
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    type(editor, editor.state.selection.from, "y");
    act(() => {
      fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(onChange).toHaveBeenLastCalledWith(
      "| ax | b |\n| - | - |\n| 1y | 2 |\n",
    );
  });

  it("inserts an uploaded file where the caret is once the upload ends", async () => {
    let finish: (snippets: string[]) => void = () => {};
    const onFiles = vi.fn(
      () =>
        new Promise<string[]>((resolve) => {
          finish = resolve;
        }),
    );
    const { box, editor, onChange } = open("One two.\n", 1000, onFiles);
    act(() => {
      editor.commands.setTextSelection(after(editor.state.doc, "One"));
    });
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["x"], "shot.png", { type: "image/png" }));
    act(() => {
      fireEvent.paste(box, { clipboardData });
    });
    expect(onFiles).toHaveBeenCalledOnce();
    type(editor, after(editor.state.doc, "two."), " Typed meanwhile.");
    act(() => {
      editor.commands.setTextSelection(after(editor.state.doc, "meanwhile."));
    });
    await act(async () => {
      finish(["![shot.png](attachment://v1:aaa)"]);
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenLastCalledWith(
      "One two. Typed meanwhile.![shot.png](attachment://v1:aaa)\n",
    );
  });

  it("inserts an uploaded file after the text it was dropped in shrank, without throwing", async () => {
    let finish: (snippets: string[]) => void = () => {};
    const onFiles = () =>
      new Promise<string[]>((resolve) => {
        finish = resolve;
      });
    const { box, editor, onChange } = open(
      "A long first paragraph of text.\n",
      1000,
      onFiles,
    );
    act(() => {
      editor.commands.setTextSelection(after(editor.state.doc, "paragraph"));
    });
    const clipboardData = new DataTransfer();
    clipboardData.items.add(
      new File(["x"], "a.pdf", { type: "application/pdf" }),
    );
    act(() => {
      fireEvent.paste(box, { clipboardData });
    });
    act(() => {
      editor.commands.clearContent(true);
    });
    await act(async () => {
      finish(["[a.pdf](attachment://v1:bbb)"]);
      await Promise.resolve();
    });
    expect(onChange).toHaveBeenLastCalledWith("[a.pdf](attachment://v1:bbb)\n");
  });

  it("parses Markdown or plain text copied from VS Code, and pastes code as a code block", () => {
    const { box, editor, onChange } = open("Start.\n");
    const paste = (text: string, mode: string) => {
      act(() => {
        editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      });
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      clipboardData.setData("text/html", `<div><span>${text}</span></div>`);
      clipboardData.setData(
        "vscode-editor-data",
        JSON.stringify({ version: 1, isFromEmptySelection: false, mode }),
      );
      act(() => {
        fireEvent.paste(box, { clipboardData });
      });
    };
    paste("\n\n## Notes\n\n- **one**", "markdown");
    expect(onChange).toHaveBeenLastCalledWith(
      "Start.\n\n## Notes\n\n- **one**\n",
    );
    paste("\n\nplain *words*", "plaintext");
    expect(onChange).toHaveBeenLastCalledWith(
      "Start.\n\n## Notes\n\n- **one**\n\nplain *words*\n",
    );
    paste("const a = 1;", "typescript");
    expect(onChange.mock.lastCall?.[0]).toContain(
      "```typescript\nconst a = 1;\n```",
    );
  });

  it("parses pasted Markdown", () => {
    const { box, editor, onChange } = open("Start.\n");
    act(() => {
      editor.commands.setTextSelection(after(editor.state.doc, "Start."));
    });
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "\n\n- [ ] new task");
    act(() => {
      fireEvent.paste(box, { clipboardData });
    });
    expect(onChange).toHaveBeenLastCalledWith("Start.\n\n- [ ] new task\n");
  });
});

/** The sources of the locked blocks in the editor's document. */
function locked(editor: Editor): string[] {
  const sources: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "sourceBlock")
      sources.push(String(node.attrs.source));
  });
  return sources;
}

/** Pastes plain `text` over `range`, as a paste from a text editor arrives. */
function pastePlain(
  box: HTMLElement,
  editor: Editor,
  range: { from: number; to: number },
  text: string,
) {
  act(() => {
    editor.commands.setTextSelection(range);
  });
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  act(() => {
    fireEvent.paste(box, { clipboardData });
  });
}

describe("what Write mode keeps out of a block", () => {
  it("shows a hard-wrapped paragraph on one line", () => {
    const { box } = open("Ship to:\nAna Ruiz\n12 Main St\n");
    expect(box.querySelector("p")?.textContent).toBe(
      "Ship to: Ana Ruiz 12 Main St",
    );
  });

  it.each([
    [
      "a list item",
      "- item one TEXT\n- item two\n",
      "use Vec<String> here",
      "- item one use Vec\\<String> here\n- item two\n",
    ],
    [
      "a quote",
      "> quoted TEXT\n",
      "Expected <Foo> but got <Bar>",
      "> quoted Expected \\<Foo> but got \\<Bar>\n",
    ],
    [
      "a paragraph",
      "Top TEXT\n\npara.\n",
      "use Vec<String> here",
      "Top use Vec\\<String> here\n\npara.\n",
    ],
  ])(
    "pastes text with raw HTML into %s as literal text",
    (_, value, text, expected) => {
      const { box, editor, onChange } = open(value);
      const to = after(editor.state.doc, "TEXT");
      pastePlain(box, editor, { from: to - 4, to }, text);
      expect(onChange).toHaveBeenLastCalledWith(expected);
      expect(locked(editor)).toEqual([]);
    },
  );

  it("wraps nothing in a quote when the selection holds a locked block", () => {
    const { editor, onChange } = open("<div>x</div>\n\nText.\n\n- a\n");
    act(() => {
      editor.chain().selectAll().toggleBlockquote().run();
    });
    type(editor, after(editor.state.doc, "Text"), "!");
    expect(onChange).toHaveBeenLastCalledWith(
      "<div>x</div>\n\nText!.\n\n- a\n",
    );
  });

  it.each([
    ["Backspace at the start of the block after it", "Backspace", "After"],
    ["Delete at the end of the block before it", "Delete", "Intro"],
  ])(
    "selects a locked block on %s, and removes it on the next press",
    (_, key, block) => {
      const { box, editor, onChange } = open(
        "Intro\n\n<div>x</div>\n\nAfter\n",
      );
      const end = after(editor.state.doc, block);
      act(() => {
        editor.commands.setTextSelection(
          key === "Backspace" ? end - block.length : end,
        );
      });
      act(() => {
        fireEvent.keyDown(box, { key });
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(editor.state.selection.toJSON()).toMatchObject({ type: "node" });
      act(() => {
        fireEvent.keyDown(box, { key });
      });
      expect(onChange).toHaveBeenLastCalledWith("Intro\n\nAfter\n");
    },
  );

  it("adds no line break to a heading: Shift+Enter and Mod+Enter do nothing", () => {
    const { box, editor, onChange } = open("### Third level\n");
    act(() => {
      editor.commands.setTextSelection(after(editor.state.doc, "Third"));
    });
    act(() => {
      fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
      fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
      fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    });
    expect(box.querySelector("h3 br")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["a two-line text", "one\ntwo", "| a | b |\n| - | - |\n| 1one two | 2 |\n"],
    ["a hard break", "one  \ntwo", "| a | b |\n| - | - |\n| 1one two | 2 |\n"],
  ])("pastes %s into a table cell on one line", (_, text, expected) => {
    const { box, editor, onChange } = open("| a | b |\n|---|---|\n| 1 | 2 |\n");
    const at = after(editor.state.doc, "1");
    pastePlain(box, editor, { from: at, to: at }, text);
    expect(onChange).toHaveBeenLastCalledWith(expected);
  });

  it("opens a pasted block that claims to be locked from its source", () => {
    const { editor, onChange } = open("Start.\n");
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size);
      editor.view.pasteHTML(
        '<div data-markdown-source="# Title"></div><div data-markdown-source="<b>x</b>"></div>',
      );
    });
    expect(onChange).toHaveBeenLastCalledWith(
      "Start.\n\n# Title\n\n<b>x</b>\n",
    );
    expect(locked(editor)).toEqual(["<b>x</b>"]);
  });

  it("keeps a locked block byte for byte through cut and paste", () => {
    const { editor, onChange } = open(
      "Intro.\n\nSee [the docs][d] here.\n\n[d]: https://example.com\n\nEnd.\n",
    );
    let html = "";
    act(() => {
      const { doc } = editor.state;
      const at = doc.child(0).nodeSize;
      editor.view.dispatch(
        editor.state.tr.setSelection(NodeSelection.create(doc, at)),
      );
      html = editor.view.serializeForClipboard(editor.state.selection.content())
        .dom.innerHTML;
      editor.view.dispatch(editor.state.tr.deleteSelection());
      editor.commands.setTextSelection(after(editor.state.doc, "End."));
      editor.view.pasteHTML(html);
    });
    expect(onChange).toHaveBeenLastCalledWith(
      "Intro.\n\n[d]: https://example.com\n\nEnd.\n\nSee [the docs][d] here.\n",
    );
  });
});

describe("an editor the login page covered", () => {
  it("shows the typed text again and goes on saving it", async () => {
    const onChange = vi.fn();
    const at = (mode: "hidden" | "visible") => (
      <Activity mode={mode}>
        <Field value={"First line\n"} onChange={onChange} />
      </Activity>
    );
    const view = render(at("visible"));
    const box = () => screen.getByRole("textbox", { name: "Body" });
    typeAtEnd(box(), " typed");
    expect(onChange).toHaveBeenLastCalledWith("First line typed\n");

    view.rerender(at("hidden"));
    // Tiptap destroys the editor a moment after its effects stop.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    onChange.mockClear();
    view.rerender(at("visible"));
    await waitFor(() => expect(box().textContent).toBe("First line typed"));
    expect(onChange).not.toHaveBeenCalled();
    typeAtEnd(box(), " more");
    expect(onChange).toHaveBeenLastCalledWith("First line typed more\n");
  });
});
