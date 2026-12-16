// @vitest-environment happy-dom
// Untrusted Markdown in an issue (14 §8): raw HTML stays source text, script
// links are inert, and a remote image waits for the reader's click.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { project, issue, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { renderIssue } from "../testing/issue-harness.js";
import { Markdown, type MarkdownContext } from "./markdown.js";

const previews = vi.hoisted(() => [] as (string | null)[]);
vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachmentPreview: (input: { ref: string | null }) => {
    previews.push(input.ref);
    return { url: input.ref ? "blob:attachment" : null, loading: false };
  },
}));

afterEach(() => {
  cleanup();
  previews.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const HOSTILE =
  'Before <img src=x onerror=alert(1)> [click](javascript:alert(1)) <iframe src="https://evil.example"></iframe> after';

describe("a hostile description", () => {
  // AC 14-8
  it.each(["panel", "page"] as const)(
    "renders the img and iframe tags as text and the javascript: link inert in the %s",
    async (container) => {
      const alert = vi.fn();
      vi.stubGlobal("alert", alert);
      const iy = project({ key: "IY" });
      renderIssue({
        issue: issue({
          projectId: iy.header.id,
          number: 1,
          description: HOSTILE,
        }),
        projects: [iy],
        workspace: workspace(),
        container,
      });
      // Write mode shows the paragraph as the read view renders it.
      const editor = await screen.findByRole("textbox", {
        name: t("issue.description.label"),
      });
      const body = (await within(editor).findByText(/onerror=alert/)).closest(
        ".iy-md",
      )!;
      expect(editor.querySelector("img, iframe, script")).toBeNull();
      expect(body.textContent).toContain("<img src=x onerror=alert(1)>");
      expect(body.textContent).toContain('<iframe src="https://evil.example">');
      expect(body.querySelector("img, iframe, script")).toBeNull();
      // The javascript: link keeps its text but is no link at all.
      expect(body.textContent).toContain("click");
      expect(body.querySelector("a")).toBeNull();
      fireEvent.click(screen.getByText("click"));
      expect(alert).not.toHaveBeenCalled();
    },
  );
});

describe("images in Markdown", () => {
  // AC 14-10
  it("requests a remote image only after its placeholder is clicked, and an attachment image at once", async () => {
    const fetch = vi.spyOn(window, "fetch");
    const context: MarkdownContext = {
      slug: "acme",
      issueId: "t",
      projects: [],
      issues: [],
      attachments: [
        { ref: "attachment://v1:abc", name: "a.png", mimeType: "image/png" },
      ],
      keyOf: () => "IY-1",
    };
    const { container } = renderInRouter(
      <Markdown
        text={
          "![remote](https://images.example/cat.png)\n\n![local](attachment://v1:abc)"
        }
        context={context}
      />,
    );
    const placeholder = await screen.findByRole("button", {
      name: t("issue.image.remote", { host: "images.example" }),
    });
    // The attachment's preview is asked for and shown on first render.
    expect(previews).toContain("attachment://v1:abc");
    expect(screen.getByAltText("local").getAttribute("src")).toBe(
      "blob:attachment",
    );
    // Nothing points at the remote host until the click.
    expect(container.innerHTML).not.toContain("images.example/cat.png");
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(placeholder);
    const remote = screen.getByAltText("remote");
    expect(remote.getAttribute("src")).toBe("https://images.example/cat.png");
    expect(remote.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  it("asks again when an edit puts another remote image in the place of a loaded one", () => {
    const context: MarkdownContext = {
      slug: "acme",
      issueId: "t",
      projects: [],
      issues: [],
      attachments: [],
      keyOf: () => "IY-1",
    };
    const { rerender } = render(
      <Markdown text="![a](https://one.example/a.png)" context={context} />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: t("issue.image.remote", { host: "one.example" }),
      }),
    );
    expect(screen.getByAltText("a")).toBeTruthy();
    rerender(
      <Markdown text="![a](https://two.example/a.png)" context={context} />,
    );
    expect(screen.queryByAltText("a")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: t("issue.image.remote", { host: "two.example" }),
      }),
    ).toBeTruthy();
  });
});
