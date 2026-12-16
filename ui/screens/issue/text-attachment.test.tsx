// @vitest-environment happy-dom
// Text attachments (05 "Attachments"): a thumbnail of the first lines, the
// viewer with rendered Markdown, highlighted code or plain text, and the
// links and editor previews that open it.
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownField } from "../../components/markdown-editor/markdown-field.js";
import { t } from "../../strings/index.js";
import { clearAttachmentTextCache } from "./attachment-text.js";
import { AttachmentsSection } from "./attachments.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { TEXT_PREVIEW_MAX } from "./text-preview.js";

const state = vi.hoisted(() => ({
  client: undefined as undefined | { downloadBlob: unknown },
}));

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachmentPreview: (input: { ref: string | null }) => ({
    url: input.ref ? `blob:${input.ref}` : undefined,
    loading: false,
  }),
  useAttachments: () => state.client,
}));

const CODE = `const answer: number = 42;\n\nexport { answer };\n`;
const FILES: Record<string, { mimeType: string; body: BlobPart }> = {
  "win-notes.md": {
    mimeType: "text/markdown",
    body: `# Windows notes\r\n\r\n- [x] signed\r\n\r\n<img src=x onerror="alert(1)">\r\n\r\n[bad](javascript:alert(1)) [next](./linux-notes.md) [ref][r] [site](https://example.com)\r\n\r\n[r]: ../up.md\r\n`,
  },
  "client.ts": { mimeType: "video/mp2t", body: CODE },
  "server.log": { mimeType: "text/plain", body: "<b>GET</b> /health 200\n" },
  "clip.ts": {
    mimeType: "video/mp2t",
    body: new Uint8Array([0x47, 0, 0x11, 0]),
  },
  "shot.png": { mimeType: "image/png", body: "png" },
  "bundle.zip": { mimeType: "application/zip", body: "PK" },
};
const refOf = (name: string) =>
  `attachment://v1:${Buffer.from(name).toString("hex")}`;

const downloadBlob = vi.fn(({ ref }: { ref: string }) => {
  const name = Object.keys(FILES).find((file) => refOf(file) === ref)!;
  return Promise.resolve({ blob: new Blob([FILES[name].body]), header: {} });
});

const contextOf = (...names: string[]): MarkdownContext => ({
  slug: "acme",
  issueId: "issue-1",
  projects: [],
  issues: [],
  attachments: names.map((name) => ({
    id: name,
    ref: refOf(name),
    name,
    mimeType: FILES[name].mimeType,
    sizeBytes: 100,
  })),
  keyOf: () => "IY-1",
});

type Attachments = Parameters<typeof AttachmentsSection>[0]["attachments"];
const section = (context: MarkdownContext) =>
  render(
    <AttachmentsSection
      context={context}
      attachments={context.attachments as unknown as Attachments}
      editable
      onRemove={() => undefined}
    />,
  );
const view = (name: string) =>
  screen.getByRole("button", { name: t("issue.attachment.view", { name }) });
const regionOf = (name: string) =>
  screen.findByRole("region", { name: t("issue.attachment.frame", { name }) });

beforeEach(() => {
  clearAttachmentTextCache();
  downloadBlob.mockClear();
  state.client = { downloadBlob };
  // happy-dom's never reports; without one, everything counts as in view.
  vi.stubGlobal("IntersectionObserver", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a text attachment in the Attachments section", () => {
  // AC 05-41
  it("shows its first lines, and opens Markdown rendered by the same sanitizer", async () => {
    section(contextOf("win-notes.md"));
    const card = view("win-notes.md");
    await vi.waitFor(() =>
      expect(card.textContent).toContain("# Windows notes"),
    );
    await userEvent.click(card);
    const region = await regionOf("win-notes.md");
    expect(
      within(region).getByRole("heading", { name: "Windows notes" }),
    ).toBeTruthy();
    expect(within(region).getByRole("checkbox")).toBeTruthy();
    // Raw HTML stays text, and a script or relative URL makes no link.
    expect(region.querySelector("img")).toBeNull();
    expect(region.textContent).toContain("<img src=x");
    expect(
      within(region)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["https://example.com"]);
    expect(region.textContent).toContain("next ref site");
    // The thumbnail and the viewer share one download.
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  // AC 05-41
  it("colors code and numbers its lines, whatever type the browser declared", async () => {
    section(contextOf("client.ts"));
    await userEvent.click(view("client.ts"));
    const region = await regionOf("client.ts");
    expect(region.querySelector("pre[aria-hidden]")?.textContent).toBe(
      "1\n2\n3",
    );
    expect(region.querySelector("code")?.textContent).toBe(CODE);
    await vi.waitFor(() =>
      expect(region.querySelector(".iy-token")).toBeTruthy(),
    );
    const keyword = [...region.querySelectorAll<HTMLElement>(".iy-token")].find(
      (token) => token.textContent.trim() === "const",
    );
    expect(keyword?.style.getPropertyValue("--shiki-light")).toMatch(/^#/);
    expect(keyword?.style.getPropertyValue("--shiki-dark")).toMatch(/^#/);
    expect(region.querySelector("code")?.textContent).toBe(CODE);
  });

  // AC 05-41
  it("shows other text as it is, and steps on through the images", async () => {
    section(contextOf("server.log", "bundle.zip", "shot.png"));
    await userEvent.click(view("server.log"));
    const region = await regionOf("server.log");
    expect(region.textContent).toBe("<b>GET</b> /health 200");
    expect(region.querySelector("b")).toBeNull();
    const viewer = screen.getByRole("dialog");
    // The archive has no preview, so the viewer counts two.
    expect(
      within(viewer).getByText(
        t("issue.attachment.position", { index: 1, count: 2 }),
      ),
    ).toBeTruthy();
    await userEvent.keyboard("{ArrowRight}");
    expect(within(viewer).getByAltText("shot.png")).toBeTruthy();
  });

  // AC 05-42
  it("says so when a file under a text name is binary", async () => {
    section(contextOf("clip.ts"));
    await userEvent.click(view("clip.ts"));
    const region = await regionOf("clip.ts");
    expect(
      await within(region).findByText(t("issue.attachment.notText")),
    ).toBeTruthy();
  });

  // AC 05-42
  it("keeps text over 2 MiB a file to download, and downloads nothing for it", () => {
    const context = contextOf("server.log");
    context.attachments[0].sizeBytes = TEXT_PREVIEW_MAX + 1;
    section(context);
    expect(
      screen.queryByRole("button", {
        name: t("issue.attachment.view", { name: "server.log" }),
      }),
    ).toBeNull();
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  // AC 05-42
  it("shows Available when online without an attachment service", async () => {
    state.client = undefined;
    section(contextOf("server.log"));
    await userEvent.click(view("server.log"));
    expect((await regionOf("server.log")).textContent).toBe(
      t("issue.attachment.unavailable"),
    );
  });
});

describe("a text attachment in Markdown", () => {
  // AC 05-41
  it("opens from its link, and leaves the link of a file without a preview a name", async () => {
    render(
      <Markdown
        text={`See [win-notes.md](${refOf("win-notes.md")}) and [bundle.zip](${refOf("bundle.zip")})`}
        context={contextOf("win-notes.md", "bundle.zip")}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "win-notes.md" }));
    expect(
      within(await regionOf("win-notes.md")).getByRole("heading", {
        name: "Windows notes",
      }),
    ).toBeTruthy();
  });

  it("stays open while its grammar loads and the issue renders again", async () => {
    FILES["main.go"] = {
      mimeType: "application/octet-stream",
      body: "package main\n",
    };
    const body = () => (
      <Markdown
        text={`[main.go](${refOf("main.go")})`}
        context={contextOf("main.go")}
      />
    );
    const { rerender } = render(body());
    await userEvent.click(screen.getByRole("button", { name: "main.go" }));
    await regionOf("main.go");
    await vi.waitFor(() =>
      expect(document.querySelector(".iy-token")).toBeTruthy(),
    );
    rerender(body());
    expect(await regionOf("main.go")).toBeTruthy();
  });

  it("steps only the viewer on top when a Markdown file opens another", async () => {
    FILES["index.md"] = {
      mimeType: "text/markdown",
      body: `[log](${refOf("server.log")})`,
    };
    render(
      <Markdown
        text={`[index.md](${refOf("index.md")})`}
        context={contextOf("index.md", "server.log", "shot.png")}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "index.md" }));
    await userEvent.click(
      within(await regionOf("index.md")).getByRole("button", { name: "log" }),
    );
    await regionOf("server.log");
    await userEvent.keyboard("{ArrowRight}");
    expect(await screen.findByAltText("shot.png")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(await regionOf("index.md")).toBeTruthy();
  });

  it("previews under the text in Markdown mode", async () => {
    render(
      <MarkdownField
        value={`[client.ts](${refOf("client.ts")})`}
        onChange={() => undefined}
        context={contextOf("client.ts")}
        ariaLabel="Body"
        maxLength={1000}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("editor.markdownMode") }),
    );
    await userEvent.click(view("client.ts"));
    expect((await regionOf("client.ts")).textContent).toContain("answer");
  });
});
