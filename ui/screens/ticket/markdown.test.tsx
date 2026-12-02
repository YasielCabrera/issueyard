// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ticketKey } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { project, ticket } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { Markdown, type MarkdownContext } from "./markdown.js";

afterEach(cleanup);

function context(): MarkdownContext {
  const tl = project({ key: "TL" });
  const tickets = [
    ticket({ projectId: tl.header.id, number: 42, title: "Fix login" }),
  ];
  return {
    slug: "acme",
    ticketId: "x",
    projects: [tl],
    tickets,
    attachments: [
      { ref: "attachment://v1:abc", name: "a.png", mimeType: "image/png" },
    ],
    keyOf: (t) => ticketKey("TL", t.state.global.number, t.header.id),
  };
}

describe("rendered Markdown", () => {
  // AC 05-22
  it("renders TL-42 in a comment as a chip, and leaves tl-42 and TL-42 in a code span as text", async () => {
    const { container } = renderInRouter(
      <Markdown
        text={"See TL-42, tl-42 and `TL-42`. TL-99 is unknown."}
        context={context()}
      />,
    );
    await screen.findByText(/is unknown/);
    const chips = container.querySelectorAll("[data-ticket-chip]");
    expect([...chips].map((c) => c.textContent)).toEqual(["TL-42"]);
    expect(container.querySelector("code")?.textContent).toBe("TL-42");
    expect(container.textContent).toContain("tl-42");
    expect(container.textContent).toContain("TL-99 is unknown");
  });

  it("shows raw HTML as escaped source and drops javascript: links", async () => {
    const { container } = renderInRouter(
      <Markdown
        text={"<b>bold</b> [x](javascript:alert(1))"}
        context={context()}
      />,
    );
    await screen.findByText(/<b>/);
    expect(container.querySelector("b")).toBeNull();
    expect(
      container.querySelector("a")?.getAttribute("href") ?? "",
    ).not.toContain("javascript");
  });

  it("renders a removed attachment as Removed attachment", async () => {
    renderInRouter(
      <Markdown text={"![gone](attachment://v1:zzz)"} context={context()} />,
    );
    expect(
      await screen.findByText(t("ticket.attachment.removed")),
    ).toBeTruthy();
  });
});
