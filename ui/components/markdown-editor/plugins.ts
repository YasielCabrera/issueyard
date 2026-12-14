import { Extension, type Editor, type Range } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import Suggestion, { type SuggestionProps } from "@tiptap/suggestion";
import { highlight, onGrammarLoaded, styleText } from "../../lib/highlight.js";
import { KEY_TOKEN } from "../../screens/issue/markdown.js";

export const issueRefsKey = new PluginKey<DecorationSet>("issueRefs");

/** A color that can't leave its declaration: no `;`, `:` or quotes, so no `url()` either. */
const SAFE_COLOR = /^[#a-z0-9(),.%\s/-]+$/i;

/** How Write mode draws a reference: its status, for the chip's icon. */
export type IssueRefLook = { category: string; color: string };

/**
 * 05 "Issue references": in Write mode a `KEY-n` of this workspace looks
 * like the read view's chip, and the text stays as typed. Hovering it shows
 * the preview card (EditorIssuePreview). Tokens in code and links stay
 * plain. A transaction with `issueRefsKey` meta redraws them after the
 * issues change.
 */
export function IssueRefs(
  lookOf: () => (token: string) => IssueRefLook | undefined,
) {
  const build = (doc: PMNode) => {
    const look = lookOf();
    const decorations: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.spec.code) return false;
      if (!node.isText) return true;
      if (node.marks.some((mark) => ["code", "link"].includes(mark.type.name)))
        return false;
      for (const match of (node.text ?? "").matchAll(KEY_TOKEN)) {
        const ref = look(match[0]);
        if (ref === undefined) continue;
        const from = pos + match.index;
        decorations.push(
          Decoration.inline(from, from + match[0].length, {
            class: "iy-issue-chip",
            style: SAFE_COLOR.test(ref.color)
              ? `--iy-status-color: ${ref.color}`
              : "",
            "data-issue-ref": match[0],
            "data-category": ref.category,
          }),
        );
      }
      return false;
    });
    return DecorationSet.create(doc, decorations);
  };
  return Extension.create({
    name: "issueRefs",
    addProseMirrorPlugins: () => [
      new Plugin<DecorationSet>({
        key: issueRefsKey,
        state: {
          init: (_, state) => build(state.doc),
          apply: (tr, set) =>
            tr.docChanged || tr.getMeta(issueRefsKey) ? build(tr.doc) : set,
        },
        props: { decorations: (state) => issueRefsKey.getState(state) },
      }),
    ],
  });
}

const codeHighlightKey = new PluginKey<DecorationSet>("codeHighlight");

function codeDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    const lines = highlight(node.textContent, node.attrs.language as string);
    let at = pos + 1;
    for (const line of lines ?? []) {
      for (const token of line) {
        const end = at + token.content.length;
        decorations.push(
          Decoration.inline(at, end, {
            class: "iy-token",
            style: styleText(token.style),
          }),
        );
        at = end;
      }
      at += 1;
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * Colors a code block in Write mode as the read view colors its fence, by
 * the block's language. A grammar that finishes loading redraws the blocks.
 */
export const CodeHighlight = Extension.create({
  name: "codeHighlight",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: codeHighlightKey,
      state: {
        init: (_, state) => codeDecorations(state.doc),
        apply: (tr, set) =>
          tr.docChanged || tr.getMeta(codeHighlightKey)
            ? codeDecorations(tr.doc)
            : set,
      },
      props: { decorations: (state) => codeHighlightKey.getState(state) },
      view: (view) => ({
        destroy: onGrammarLoaded(() => {
          if (!view.isDestroyed)
            view.dispatch(
              view.state.tr
                .setMeta(codeHighlightKey, true)
                .setMeta("addToHistory", false),
            );
        }),
      }),
    }),
  ],
});

/**
 * Refuses an edit that makes the Markdown longer than `limit()`, counted as
 * `measure` counts it; an edit that shortens text over the limit passes.
 * Markdown runs a little longer than the document's size, a few times
 * longer only where links and images crowd the text, so a document under a
 * quarter of the limit isn't measured.
 */
export function MaxLength(
  limit: () => number | undefined,
  measure: (doc: PMNode) => number,
) {
  return Extension.create({
    name: "maxLength",
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction(tr, state) {
          const max = limit();
          if (!tr.docChanged || max === undefined) return true;
          if (tr.doc.content.size * 4 < max) return true;
          const next = measure(tr.doc);
          return next <= max || next <= measure(state.doc);
        },
      }),
    ],
  });
}

/** An open picker: the items that match, the highlighted one, and where it renders. */
export type PickerState<T> = {
  items: T[];
  active: number;
  element: HTMLElement;
  choose: (item: T) => void;
};

/**
 * A menu that a character opens, such as `@` for mentions or `/` for
 * blocks, built on Tiptap's suggestion utility. The editor renders
 * `onState`'s state into its `element`, which the utility positions.
 */
export function Picker<T>(options: {
  name: string;
  char: string;
  items: (query: string) => T[];
  choose: (editor: Editor, range: Range, item: T) => void;
  onState: (state: PickerState<T> | null) => void;
}) {
  return Extension.create({
    name: options.name,
    // An open picker takes Enter before the keymaps that split blocks.
    priority: 200,
    addProseMirrorPlugins() {
      let open: {
        props: SuggestionProps<T, T>;
        active: number;
        element: HTMLElement;
        unmount: () => void;
      } | null = null;
      const publish = () => {
        const current = open;
        options.onState(
          current && {
            items: current.props.items,
            active: current.active,
            element: current.element,
            choose: (item) => current.props.command(item),
          },
        );
      };
      return [
        Suggestion<T, T>({
          editor: this.editor,
          char: options.char,
          pluginKey: new PluginKey(options.name),
          allowedPrefixes: [" ", "("],
          allow: ({ state, range }) =>
            !state.doc.resolve(range.from).parent.type.spec.code,
          items: ({ query }) => options.items(query),
          command: ({ editor, range, props }) =>
            options.choose(editor, range, props),
          render: () => ({
            onStart: (props) => {
              const element = document.createElement("div");
              element.className = "z-50";
              open = {
                props,
                active: 0,
                element,
                unmount: props.mount(element),
              };
              publish();
            },
            onUpdate: (props) => {
              if (!open) return;
              open = { ...open, props, active: 0 };
              publish();
            },
            onKeyDown: ({ event }) => {
              const items = open?.props.items ?? [];
              if (!open || items.length === 0) return false;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const step = event.key === "ArrowDown" ? 1 : items.length - 1;
                open = { ...open, active: (open.active + step) % items.length };
                publish();
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                open.props.command(items[open.active]);
                return true;
              }
              return false;
            },
            onExit: () => {
              open?.unmount();
              open = null;
              publish();
            },
          }),
        }),
      ];
    },
  });
}
