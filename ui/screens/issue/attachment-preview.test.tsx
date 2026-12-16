// @vitest-environment happy-dom
// Seeing attachments (05 "Attachments"): a thumbnail opens the image viewer,
// the description's `@` picker inserts an attachment, and the editor shows
// previews of the attachments its text links to.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueAction } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { issue } from "../testing/documents.js";
import { referencedAttachments } from "../../components/markdown-editor/markdown-field.js";
import { AttachmentsSection } from "./attachments.js";
import { DescriptionEditor } from "./description-editor.js";
import { Markdown, type MarkdownContext } from "./markdown.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachmentPreview: (input: { ref: string | null }) => ({
    url: input.ref ? `blob:${input.ref}` : undefined,
    loading: false,
  }),
  useAttachments: () => undefined,
}));

afterEach(cleanup);

const SHOT = {
  id: "a1",
  ref: "attachment://v1:aaa",
  name: "screenshot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
};
const LOGS = {
  id: "a2",
  ref: "attachment://v1:bbb",
  name: "server.log",
  mimeType: "text/plain",
  sizeBytes: 100,
};
const DIAGRAM = {
  id: "a3",
  ref: "attachment://v1:ccc",
  name: "diagram.png",
  mimeType: "image/png",
  sizeBytes: 4096,
};
type Attachment = Parameters<
  typeof AttachmentsSection
>[0]["attachments"][number];
const attachments = [SHOT, LOGS, DIAGRAM] as unknown as Attachment[];

const context: MarkdownContext = {
  slug: "acme",
  issueId: "t",
  projects: [],
  issues: [],
  attachments,
  keyOf: () => "IY-1",
};

describe("the attachment viewer", () => {
  it("opens an image from its thumbnail and steps to the next previewable file", async () => {
    render(
      <AttachmentsSection
        context={context}
        attachments={attachments}
        editable
        onRemove={() => undefined}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("issue.attachment.view", { name: "screenshot.png" }),
      }),
    );
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByText("screenshot.png")).toBeTruthy();
    expect(
      within(viewer).getByAltText("screenshot.png").getAttribute("src"),
    ).toBe("blob:attachment://v1:aaa");
    expect(
      within(viewer).getByText(
        t("issue.attachment.position", { index: 1, count: 3 }),
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(viewer).getByRole("button", { name: t("issue.attachment.next") }),
    );
    expect(within(viewer).getByText("server.log")).toBeTruthy();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(viewer).getByAltText("diagram.png")).toBeTruthy();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(within(viewer).getByAltText("screenshot.png")).toBeTruthy();
  });
});

describe("an image in rendered Markdown", () => {
  it("opens in the viewer when clicked, and from its expand button", async () => {
    render(
      <Markdown text="![diagram](attachment://v1:ccc)" context={context} />,
    );
    await userEvent.click(screen.getByAltText("diagram"));
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByAltText("diagram.png")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      screen.getByRole("button", {
        name: t("issue.attachment.view", { name: "diagram.png" }),
      }),
    );
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});

describe("attachments in the description", () => {
  function editor(description = "") {
    const sent: IssueAction[] = [];
    render(
      <DescriptionEditor
        issue={issue({ description })}
        dispatch={(a) => void sent.push(...(Array.isArray(a) ? a : [a]))}
        editable
        context={context}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: t("editor.markdownMode") }),
    );
    return screen.getByLabelText<HTMLTextAreaElement>(
      t("issue.description.label"),
    );
  }

  it("inserts an attachment picked from the @ picker and previews it under the text", async () => {
    const box = editor("See ");
    expect(box.placeholder).toBe(t("issue.description.placeholderAttachments"));
    expect(
      screen.queryByLabelText(t("issue.description.attachments")),
    ).toBeNull();
    await userEvent.click(box);
    await userEvent.type(box, "@diagram.p");
    const picker = screen.getByRole("listbox");
    expect(within(picker).getAllByRole("option")).toHaveLength(1);
    expect(within(picker).getByText(t("issue.attachment.kind"))).toBeTruthy();
    await userEvent.keyboard("{Enter}");
    expect(box.value).toBe("See ![diagram.png](attachment://v1:ccc) ");
    const strip = screen.getByLabelText(t("issue.description.attachments"));
    expect(within(strip).getByAltText("diagram.png")).toBeTruthy();
    await userEvent.click(
      within(strip).getByRole("button", {
        name: t("issue.attachment.view", { name: "diagram.png" }),
      }),
    );
    expect(
      within(await screen.findByRole("dialog")).getByAltText("diagram.png"),
    ).toBeTruthy();
  });

  it("lists linked attachments once, in the order the text first links them", () => {
    expect(
      referencedAttachments(
        "[server.log](attachment://v1:bbb) ![a](attachment://v1:ccc) ![again](attachment://v1:bbb) ![gone](attachment://v1:zzz)",
        attachments,
      ).map((a) => a.name),
    ).toEqual(["server.log", "diagram.png"]);
  });
});
