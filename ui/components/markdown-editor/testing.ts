import type { TiptapEditorHTMLElement } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { act } from "@testing-library/react";

/** The position just after the first `text` in `doc`. */
export function after(doc: PMNode, text: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    const index = node.isText ? (node.text ?? "").indexOf(text) : -1;
    if (index >= 0 && at < 0) at = pos + index + text.length;
  });
  if (at < 0) throw new Error(`No "${text}" in the document`);
  return at;
}

/** Types `text` at the end of the Write mode editor `box`. */
export function typeAtEnd(box: HTMLElement, text: string) {
  const editor = (box as TiptapEditorHTMLElement).editor;
  if (!editor) throw new Error("The field isn't in Write mode");
  act(() => {
    editor
      .chain()
      .setTextSelection(Selection.atEnd(editor.state.doc).from)
      .insertContent(text)
      .run();
  });
}
