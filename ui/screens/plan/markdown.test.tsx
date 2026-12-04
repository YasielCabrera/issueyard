// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { locatePlanAnchor, planThreads } from "@ticket-landia/plan-anchors";
import { afterEach, describe, expect, it } from "vitest";
import { ticketKey } from "../../lib/workspace.js";
import { project, ticket } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import type { MarkdownContext } from "../ticket/markdown.js";
import { draftAnchor, passageRange, selectionDraft } from "./anchors.js";
import { PlanMarkdown, type MarginBlock } from "./markdown.js";

afterEach(cleanup);

const REF = "attachment://v1:abc";

function context(): MarkdownContext {
  const tl = project({ key: "TL" });
  return {
    slug: "acme",
    ticketId: "x",
    projects: [tl],
    tickets: [ticket({ projectId: tl.header.id, number: 42 })],
    attachments: [{ ref: REF, name: "a.png", mimeType: "image/png" }],
    keyOf: (t) => ticketKey("TL", t.state.global.number, t.header.id),
  };
}

const BODY = [
  "Intro paragraph with **bold** words.",
  "",
  "## Heading for the rollout",
  "",
  "- first *item* here",
  "- second item there",
  "",
  "| Step | Owner |",
  "| ---- | ----- |",
  "| Ship | Alice |",
  "",
  "```sh",
  "pnpm test --run",
  "```",
  "",
  "```mermaid",
  "graph TD; A-->B",
  "```",
  "",
  `![Screenshot](${REF})`,
].join("\n");

async function rendered(body = BODY) {
  const asked: MarginBlock[] = [];
  const view = renderInRouter(
    <PlanMarkdown
      text={body}
      context={context()}
      onBlockComment={(block) => asked.push(block)}
    />,
  );
  await screen.findByText(/Intro paragraph/);
  const root = view.container.querySelector("[data-plan-document]")!;
  return { root, asked };
}

/** A range over `text` inside the element, across inline elements, as a reader's selection would be. */
function select(element: Element, text: string): Range {
  const walker = element.ownerDocument.createTreeWalker(element, 4);
  const nodes: { node: Text; from: number }[] = [];
  let all = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, from: all.length });
    all += (node as Text).data;
  }
  const at = all.indexOf(text);
  if (at < 0) throw new Error(`"${text}" is not in ${element.outerHTML}`);
  const point = (offset: number, end: boolean) => {
    const hit = nodes.findLast(({ from, node }) =>
      end ? from < offset : from <= offset && offset < from + node.data.length,
    )!;
    return [hit.node, offset - hit.from] as const;
  };
  const range = element.ownerDocument.createRange();
  range.setStart(...point(at, false));
  range.setEnd(...point(at + text.length, true));
  return range;
}

describe("the plan renderer", () => {
  // AC 07-8
  it.each([
    ["a paragraph", "p", "with bold words"],
    ["a heading", "h2", "for the rollout"],
    ["a list", "ul", "second item"],
    ["a table", "table", "Alice"],
    ["a code block", "pre", "test --run"],
  ])(
    "turns a selection in %s into a current anchor",
    async (_name, tag, text) => {
      const { root } = await rendered();
      const element = root.querySelector(tag)!;
      const draft = selectionDraft(root, select(element, text));
      if (!draft || draft === "tooLong") throw new Error(String(draft));
      const anchor = draftAnchor(BODY, 3, draft);
      expect(anchor.quote?.text).toBe(text);
      expect(anchor.revision).toBe(3);
      expect(locatePlanAnchor(BODY, anchor).status).toBe("current");
    },
  );

  // AC 07-8
  it("gives a code block, a diagram and an image a margin button with a quote-less current anchor", async () => {
    const { root, asked } = await rendered();
    for (const kind of ["code", "diagram", "image"]) {
      const button = root.querySelector<HTMLButtonElement>(
        `[data-plan-margin=${kind}]`,
      );
      expect(button, kind).not.toBeNull();
      button!.click();
    }
    expect(asked.map((block) => [block.kind, block.index])).toEqual([
      ["code", 1],
      ["diagram", 1],
      ["image", 1],
    ]);
    for (const block of asked) {
      const anchor = draftAnchor(BODY, 1, {
        span: { start: block.start, end: block.end },
      });
      expect(anchor.quote).toBeUndefined();
      expect(locatePlanAnchor(BODY, anchor).status).toBe("current");
    }
    expect(
      root.querySelector("[data-plan-margin=code]")?.getAttribute("aria-label"),
    ).toBe("Comment on code block 1");
  });

  it("stamps every top-level block with its offsets in the stored body", async () => {
    const { root } = await rendered();
    const spans = [...root.querySelectorAll("[data-plan-source-start]")].map(
      (element) =>
        BODY.slice(
          Number(element.getAttribute("data-plan-source-start")),
          Number(element.getAttribute("data-plan-source-end")),
        ),
    );
    expect(spans).toEqual(BODY.split("\n\n"));
  });

  it("refuses a selection over 8,000 characters", async () => {
    const long = "word ".repeat(1700);
    const { root } = await rendered(`Intro paragraph\n\n${long}`);
    const range = root.ownerDocument.createRange();
    range.selectNodeContents(root);
    expect(selectionDraft(root, range)).toBe("tooLong");
  });

  // AC 07-9
  it("highlights a moved passage where it is now and an outdated one nowhere", async () => {
    const before = "First block.\n\nThe passage to keep.";
    const anchor = draftAnchor(before, 1, {
      span: { start: 14, end: before.length },
      quote: { text: "passage to keep", prefix: "The ", suffix: "." },
    });
    const comment = { id: "c1", anchor };
    const moved = "The passage to keep, now longer.\n\nFirst block.";
    const { root } = await rendered(`Intro paragraph\n\n${moved}`);
    const body = `Intro paragraph\n\n${moved}`;
    const [thread] = planThreads({
      body,
      revision: 2,
      comments: [comment],
    }).threads;
    expect(thread.location?.status).toBe("moved");
    expect(passageRange(root, thread)?.toString()).toBe("passage to keep");

    cleanup();
    const gone = "Intro paragraph\n\nFirst block only.";
    const view = await rendered(gone);
    const [outdated] = planThreads({
      body: gone,
      revision: 3,
      comments: [comment],
    }).threads;
    expect(outdated.location?.status).toBe("outdated");
    expect(passageRange(view.root, outdated)).toBeNull();
  });
});
