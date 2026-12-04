/**
 * Between the rendered plan and its Markdown source (07 "Anchors"): a
 * selection becomes an anchor through the blocks' source offsets, and a
 * located passage becomes a DOM range to highlight.
 */
import {
  anchorFromRenderedSelection,
  type PlanAnchor,
  type PlanCommentThread,
  type PlanThreadComment,
} from "@ticket-landia/plan-anchors";

/** 07 "Model behavior": a quote is at most 8,000 characters. */
export const QUOTE_MAX = 8_000;
const CONTEXT = 32;
const STAMPED = "[data-plan-source-start]";

type Span = { start: number; end: number };

const spanOf = (element: Element): Span => ({
  start: Number(element.getAttribute("data-plan-source-start")),
  end: Number(element.getAttribute("data-plan-source-end")),
});

function stamped(root: Element): Element[] {
  return [...root.querySelectorAll(STAMPED)];
}

/** The top-level blocks a range touches, in document order. */
function blocksOf(root: Element, range: Range): Element[] {
  return stamped(root).filter((element) => range.intersectsNode(element));
}

function textBetween(root: Element, from: "start" | "end", range: Range) {
  const outer = root.ownerDocument.createRange();
  outer.selectNodeContents(root);
  if (from === "start") outer.setEnd(range.startContainer, range.startOffset);
  else outer.setStart(range.endContainer, range.endOffset);
  return outer.toString();
}

/**
 * The comment draft for a selection in the rendered plan: the source span of
 * the blocks it touches and the quote with 32 characters of rendered text on
 * each side. Null when it touches no block; "tooLong" past 8,000 characters.
 */
export function selectionDraft(
  root: Element,
  range: Range,
): { span: Span; quote: NonNullable<PlanAnchor["quote"]> } | "tooLong" | null {
  const selected = range.toString();
  if (!selected.trim()) return null;
  if (selected.length > QUOTE_MAX) return "tooLong";
  const blocks = blocksOf(root, range);
  if (blocks.length === 0) return null;
  const spans = blocks.map(spanOf);
  return {
    span: {
      start: Math.min(...spans.map((s) => s.start)),
      end: Math.max(...spans.map((s) => s.end)),
    },
    quote: {
      text: selected.replace(/\n[ \t]*(?:\n[ \t]*)+/g, "\n"),
      prefix: textBetween(root, "start", range).slice(-CONTEXT),
      suffix: textBetween(root, "end", range).slice(0, CONTEXT),
    },
  };
}

/** The anchor a draft stores against the body and revision on screen. */
export function draftAnchor(
  body: string,
  revision: number,
  draft: { span: Span; quote?: PlanAnchor["quote"] },
): PlanAnchor {
  return anchorFromRenderedSelection(body, draft.span, draft.quote, revision);
}

type TextIndex = { text: string; at: { node: Text; offset: number }[] };

/** The blocks' text with whitespace runs collapsed, and where each character is. */
function indexText(blocks: Element[]): TextIndex {
  const index: TextIndex = { text: "", at: [] };
  let space = true;
  for (const block of blocks) {
    const walker = block.ownerDocument.createTreeWalker(block, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      for (let offset = 0; offset < text.data.length; offset += 1) {
        const white = /\s/.test(text.data[offset]);
        if (white && space) continue;
        index.text += white ? " " : text.data[offset];
        index.at.push({ node: text, offset });
        space = white;
      }
    }
    if (!space) {
      index.text += " ";
      index.at.push(index.at[index.at.length - 1]);
      space = true;
    }
  }
  return index;
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Where a thread's passage is on screen: its quote inside the blocks of the
 * located span, or those whole blocks for a comment without a quote. Null for
 * an outdated or whole-plan comment.
 */
export function passageRange<C extends PlanThreadComment>(
  root: Element,
  thread: PlanCommentThread<C>,
): Range | null {
  const location = thread.location;
  if (!location || location.status === "outdated") return null;
  const blocks = stamped(root).filter((element) => {
    const span = spanOf(element);
    return (
      span.start < Math.max(location.end, location.start + 1) &&
      span.end > location.start
    );
  });
  if (blocks.length === 0) return null;
  const range = root.ownerDocument.createRange();
  const quote = collapse(thread.comment.anchor?.quote?.text ?? "");
  if (quote) {
    const index = indexText(blocks);
    const found = index.text.indexOf(quote);
    if (found >= 0) {
      const first = index.at[found];
      const last = index.at[found + quote.length - 1];
      range.setStart(first.node, first.offset);
      range.setEnd(last.node, last.offset + 1);
      return range;
    }
  }
  range.setStartBefore(blocks[0]);
  range.setEndAfter(blocks[blocks.length - 1]);
  return range;
}
