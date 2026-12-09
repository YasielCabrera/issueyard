// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { issueKey } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { project, issue } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { Markdown, type MarkdownContext } from "./markdown.js";

afterEach(cleanup);

function context(): MarkdownContext {
  const iy = project({ key: "IY" });
  const issues = [
    issue({ projectId: iy.header.id, number: 42, title: "Fix login" }),
  ];
  return {
    slug: "acme",
    issueId: "x",
    projects: [iy],
    issues,
    attachments: [
      { ref: "attachment://v1:abc", name: "a.png", mimeType: "image/png" },
    ],
    keyOf: (t) => issueKey("IY", t.state.global.number, t.header.id),
  };
}

describe("rendered Markdown", () => {
  // AC 05-22
  it("renders IY-42 in a comment as a chip, and leaves iy-42 and IY-42 in a code span as text", async () => {
    const { container } = renderInRouter(
      <Markdown
        text={"See IY-42, iy-42 and `IY-42`. IY-99 is unknown."}
        context={context()}
      />,
    );
    await screen.findByText(/is unknown/);
    const chips = container.querySelectorAll("[data-issue-chip]");
    expect([...chips].map((c) => c.textContent)).toEqual(["IY-42"]);
    expect(container.querySelector("code")?.textContent).toBe("IY-42");
    expect(container.textContent).toContain("iy-42");
    expect(container.textContent).toContain("IY-99 is unknown");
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
    expect(await screen.findByText(t("issue.attachment.removed"))).toBeTruthy();
  });
});
