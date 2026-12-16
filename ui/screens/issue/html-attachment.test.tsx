// @vitest-environment happy-dom
// HTML attachments (05 "Attachments", 14 §8): a live thumbnail that opens
// the viewer, an embed in descriptions, comments and plans, the Markdown
// they are inserted as, and the sandboxed frame they render in.
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { useState } from "react";
import { MarkdownField } from "../../components/markdown-editor/markdown-field.js";
import { ATTACHMENT_DRAG } from "../../lib/attachment-drag.js";
import { t } from "../../strings/index.js";
import { renderInRouter } from "../testing/render.js";
import { PlanBodyEditor } from "../plan/editor.js";
import { PlanMarkdown } from "../plan/markdown.js";
import { plan } from "../testing/plan-harness.js";
import {
  AttachmentsSection,
  attachFiles,
  attachmentMarkdown,
  type AttachmentService,
} from "./attachments.js";
import { clearAttachmentTextCache } from "./attachment-text.js";
import { HTML_PREVIEW_MAX } from "./html-preview.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { attachmentCandidates } from "./mention-picker.js";

const PAGE = `<h1 id="t">Load report</h1><p title="a&amp;b">"quoted"</p>`;

const state = vi.hoisted(() => ({
  client: undefined as
    | undefined
    | {
        downloadBlob: (...args: never[]) => unknown;
        saveAttachment: () => void;
      },
  desktop: false,
}));

vi.mock("@powerhousedao/reactor-browser", async (orig) => ({
  ...(await orig<object>()),
  useAttachmentPreview: (input: { ref: string | null }) => ({
    url: input.ref ? `blob:${input.ref}` : undefined,
    loading: false,
  }),
  useAttachments: () => state.client,
  desktopShell: () => (state.desktop ? {} : undefined),
}));

// happy-dom would load each srcdoc frame and run its scripts.
beforeAll(() => {
  const { settings } = (
    window as unknown as {
      happyDOM: { settings: { disableIframePageLoading: boolean } };
    }
  ).happyDOM;
  settings.disableIframePageLoading = true;
});

/**
 * Frames mount when they near the viewport. Each observed element counts as
 * in view at once, unless a test holds them back to scroll them in itself.
 */
const observed: { target: Element; notify: (inView: boolean) => void }[] = [];
let autoInView = true;
class FakeIntersectionObserver {
  constructor(
    private readonly callback: (entries: { isIntersecting: boolean }[]) => void,
  ) {}
  observe(target: Element) {
    const notify = (inView: boolean) =>
      this.callback([{ isIntersecting: inView }]);
    observed.push({ target, notify });
    if (autoInView) queueMicrotask(() => notify(true));
  }
  disconnect() {}
  unobserve() {}
}

const client = {
  downloadBlob: vi.fn((_input: { ref: string }, _options?: unknown) =>
    Promise.resolve({ blob: new Blob([PAGE]), header: {} }),
  ),
  saveAttachment: () => undefined,
};

beforeEach(() => {
  clearAttachmentTextCache();
  client.downloadBlob.mockClear();
  client.downloadBlob.mockImplementation(() =>
    Promise.resolve({ blob: new Blob([PAGE]), header: {} }),
  );
  state.client = client;
  state.desktop = false;
  observed.length = 0;
  autoInView = true;
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const hex = (c: string) => c.repeat(64);
const SHOT = {
  id: "a1",
  ref: `attachment://v1:${hex("a")}`,
  name: "screenshot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
};
const REPORT = {
  id: "a2",
  ref: `attachment://v1:${hex("b")}`,
  name: "report.html",
  mimeType: "text/html",
  sizeBytes: PAGE.length,
};
const LOGS = {
  id: "a3",
  ref: `attachment://v1:${hex("c")}`,
  name: "server.log",
  mimeType: "text/plain",
  sizeBytes: 100,
};
// The agent bridge used to declare `.html` as octet-stream.
const MOCKUP = {
  id: "a4",
  ref: `attachment://v1:${hex("d")}`,
  name: "mockup.html",
  mimeType: "application/octet-stream",
  sizeBytes: 300,
};
const HUGE = {
  id: "a5",
  ref: `attachment://v1:${hex("e")}`,
  name: "dump.html",
  mimeType: "text/html",
  sizeBytes: HTML_PREVIEW_MAX + 1,
};
type Attachment = Parameters<
  typeof AttachmentsSection
>[0]["attachments"][number];
const attachments = [
  SHOT,
  REPORT,
  LOGS,
  MOCKUP,
  HUGE,
] as unknown as Attachment[];

const context: MarkdownContext = {
  slug: "acme",
  issueId: "issue-1",
  projects: [],
  issues: [],
  attachments,
  keyOf: () => "IY-1",
};

/** The frame's attributes: sandboxed scripts only, srcdoc, no src, no referrer. */
function expectSandboxed(frame: HTMLIFrameElement) {
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.hasAttribute("src")).toBe(false);
  expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
  const wrapper = frame.getAttribute("srcdoc")!;
  expect(wrapper).toContain("frame-src 'none'");
  expect(wrapper).toContain(
    `<h1 id=&quot;t&quot;>Load report</h1><p title=&quot;a&amp;amp;b&quot;>&quot;quoted&quot;</p>`,
  );
}

const frameIn = (element: HTMLElement) =>
  element.querySelector<HTMLIFrameElement>("iframe[data-html-frame]");

describe("an HTML attachment in the Attachments section", () => {
  // AC 05-37
  it("shows a live thumbnail that opens the page in the viewer, stepping through the previewable files", async () => {
    render(
      <AttachmentsSection
        context={context}
        attachments={attachments}
        editable
        onRemove={() => undefined}
      />,
    );
    const thumb = await screen.findByRole("button", {
      name: t("issue.attachment.view", { name: "report.html" }),
    });
    const inert = await vi.waitFor(() => {
      const frame = frameIn(thumb);
      if (!frame) throw new Error("no thumbnail frame yet");
      return frame;
    });
    expectSandboxed(inert);
    expect(inert.getAttribute("tabindex")).toBe("-1");
    expect(inert.getAttribute("aria-hidden")).toBe("true");
    expect(within(thumb).getByText(t("issue.attachment.html"))).toBeTruthy();
    // The octet-stream page is a page by its name; the 10 MiB one isn't previewed.
    expect(
      screen.getByRole("button", {
        name: t("issue.attachment.view", { name: "mockup.html" }),
      }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: t("issue.attachment.view", { name: "dump.html" }),
      }),
    ).toBeNull();

    await userEvent.click(thumb);
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByText("report.html")).toBeTruthy();
    expect(
      within(viewer).getByText(
        t("issue.attachment.position", { index: 2, count: 4 }),
      ),
    ).toBeTruthy();
    expectSandboxed(frameIn(viewer)!);
    expect(
      within(viewer).getByRole("button", {
        name: t("issue.attachment.openWindow", { name: "report.html" }),
      }),
    ).toBeTruthy();
    expect(
      within(viewer).getByRole("button", {
        name: t("issue.attachment.download", { name: "report.html" }),
      }),
    ).toBeTruthy();
    // The thumbnail and the viewer share one download.
    expect(
      client.downloadBlob.mock.calls.filter(
        ([input]) => input.ref === REPORT.ref,
      ),
    ).toHaveLength(1);

    await userEvent.click(
      within(viewer).getByRole("button", {
        name: t("issue.attachment.previous"),
      }),
    );
    expect(within(viewer).getByAltText("screenshot.png")).toBeTruthy();
    await userEvent.keyboard("{ArrowLeft}");
    expect(within(viewer).getByText("mockup.html")).toBeTruthy();
  });

  // AC 05-39
  it("keeps a page over 10 MiB a file to download, and downloads nothing to preview it", async () => {
    render(
      <AttachmentsSection
        context={context}
        attachments={[HUGE] as unknown as Attachment[]}
        editable
        onRemove={() => undefined}
      />,
    );
    const card = document.querySelector<HTMLElement>(
      "[data-attachment='dump.html']",
    )!;
    expect(card.querySelector("iframe")).toBeNull();
    await userEvent.click(
      within(card).getByRole("button", {
        name: t("issue.attachment.actions", { name: "dump.html" }),
      }),
    );
    expect(
      await screen.findByRole("menuitem", {
        name: t("issue.attachment.downloadItem"),
      }),
    ).toBeTruthy();
    expect(client.downloadBlob).not.toHaveBeenCalled();
  });
});

describe("an HTML attachment in rendered Markdown", () => {
  // AC 05-38
  it("embeds a page in a description and a comment, and keeps the link form a link", async () => {
    render(
      <>
        <section aria-label="description">
          <Markdown
            text={`Intro ![report.html](${REPORT.ref}) and [report.html](${REPORT.ref})`}
            context={context}
          />
        </section>
        <section aria-label="comment">
          <Markdown
            text={`![report.html](${REPORT.ref})`}
            context={context}
            compact
          />
        </section>
      </>,
    );
    const description = screen.getByRole("region", { name: "description" });
    const embed = await within(description).findByRole("figure", {
      name: "report.html",
    });
    expectSandboxed(
      await vi.waitFor(() => {
        const frame = frameIn(embed);
        if (!frame) throw new Error("no frame yet");
        return frame;
      }),
    );
    expect(embed.style.maxWidth).toBe("720px");
    // The link form renders the name, not a frame.
    expect(description.querySelectorAll("iframe")).toHaveLength(1);
    expect(description.textContent).toContain("and report.html");

    const comment = screen.getByRole("region", { name: "comment" });
    const compact = within(comment).getByRole("figure", {
      name: "report.html",
    });
    expect(compact.style.maxWidth).toBe("560px");
    await vi.waitFor(() => expect(frameIn(compact)).toBeTruthy());

    await userEvent.click(
      within(embed).getByRole("button", {
        name: t("issue.attachment.view", { name: "report.html" }),
      }),
    );
    const viewer = await screen.findByRole("dialog");
    expectSandboxed(frameIn(viewer)!);
  });

  // AC 05-38
  it("resizes the embed with the arrow keys on its handle, in 40px steps within 160 to 1200", async () => {
    render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    const handle = await screen.findByRole("separator", {
      name: t("issue.attachment.resize", { name: "report.html" }),
    });
    expect(handle.getAttribute("aria-orientation")).toBe("horizontal");
    const box = () =>
      screen.getByRole("figure").querySelector<HTMLElement>("iframe")
        ?.parentElement;
    await vi.waitFor(() => expect(box()).toBeTruthy());
    const start = Number(handle.getAttribute("aria-valuenow"));
    handle.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(Number(handle.getAttribute("aria-valuenow"))).toBe(start + 40);
    expect(box()!.style.height).toBe(`${start + 40}px`);
    await userEvent.keyboard("{ArrowUp}{ArrowUp}");
    expect(box()!.style.height).toBe(`${start - 40}px`);
    for (let i = 0; i < 40; i++) await userEvent.keyboard("{ArrowUp}");
    expect(box()!.style.height).toBe("160px");
    for (let i = 0; i < 40; i++) await userEvent.keyboard("{ArrowDown}");
    expect(box()!.style.height).toBe("1200px");

    await userEvent.click(
      screen.getByRole("button", { name: t("issue.attachment.taller") }),
    );
    expect(box()!.style.height).toBe("640px");
    expect(
      screen
        .getByRole("button", { name: t("issue.attachment.shorter") })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  // AC 05-39
  it("shows Available when online without an attachment service, or once its downloads keep failing", async () => {
    state.client = undefined;
    const { unmount } = render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    expect(
      await screen.findByText(t("issue.attachment.unavailable")),
    ).toBeTruthy();
    expect(screen.queryByRole("figure")).toBeNull();
    unmount();

    vi.useFakeTimers();
    state.client = client;
    client.downloadBlob.mockImplementation(() =>
      Promise.reject(new TypeError("owner unreachable")),
    );
    render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    expect(screen.getByText(t("issue.attachment.loading"))).toBeTruthy();
    for (let step = 0; step < 4; step++)
      await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText(t("issue.attachment.unavailable"))).toBeTruthy();
    // One try and three retries, three seconds apart.
    expect(client.downloadBlob).toHaveBeenCalledTimes(4);
  });

  it("mounts the frame and downloads the page only once the embed nears the viewport", async () => {
    autoInView = false;
    render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    const embed = screen.getByRole("figure", { name: "report.html" });
    await act(() => Promise.resolve());
    expect(client.downloadBlob).not.toHaveBeenCalled();
    expect(frameIn(embed)).toBeNull();
    const entry = observed.find(({ target }) => target === embed)!;
    act(() => entry.notify(true));
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
    expect(client.downloadBlob).toHaveBeenCalledTimes(1);
  });

  // AC 05-39
  it("names a page over 10 MiB instead of embedding it", () => {
    render(<Markdown text={`![dump](${HUGE.ref})`} context={context} />);
    expect(screen.getByText("dump.html")).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
    expect(client.downloadBlob).not.toHaveBeenCalled();
  });

  // AC 05-37
  it("opens the page in a new window that holds only the wrapper, and offers no window in the desktop app", async () => {
    const written: string[] = [];
    const opened = {
      closed: false,
      opener: window as unknown,
      document: {
        title: "",
        body: { textContent: "" },
        open: vi.fn(),
        write: (markup: string) => written.push(markup),
        close: vi.fn(),
      },
    };
    const open = vi
      .spyOn(window, "open")
      .mockReturnValue(opened as unknown as Window);
    render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.attachment.openWindow", { name: "report.html" }),
      }),
    );
    expect(open).toHaveBeenCalledWith("", "_blank");
    await vi.waitFor(() => expect(written).toHaveLength(1));
    expect(opened.opener).toBeNull();
    expect(opened.document.title).toBe("report.html");
    const doc = new DOMParser().parseFromString(written[0], "text/html");
    expect(doc.body.children).toHaveLength(1);
    expect(doc.querySelector("iframe")?.getAttribute("sandbox")).toBe(
      "allow-scripts",
    );
    expect(doc.querySelector("iframe")?.getAttribute("srcdoc")).toContain(PAGE);
    open.mockRestore();
    cleanup();

    state.desktop = true;
    render(
      <Markdown text={`![report.html](${REPORT.ref})`} context={context} />,
    );
    await screen.findByRole("figure");
    expect(
      screen.queryByRole("button", {
        name: t("issue.attachment.openWindow", { name: "report.html" }),
      }),
    ).toBeNull();
  });
});

describe("an HTML attachment in a plan", () => {
  // AC 07-20
  // AC 05-38
  it("renders the embed in the plan body", async () => {
    const view = renderInRouter(
      <PlanMarkdown
        text={`The rollout:\n\n![report.html](${REPORT.ref})`}
        context={context}
        onBlockComment={() => undefined}
      />,
    );
    const embed = await screen.findByRole("figure", { name: "report.html" });
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
    expectSandboxed(frameIn(embed)!);
    view.unmount();
  });
});

/** A description or plan body in Write mode, the rich editor. */
function WriteMode(props: {
  value: string;
  onChange: (markdown: string) => void;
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
      ariaLabel="Body"
      maxLength={10_000}
      onFiles={props.onFiles}
    />
  );
}

function openWriteMode(
  value: string,
  onFiles?: (files: File[]) => Promise<string[]>,
) {
  const onChange = vi.fn<(markdown: string) => void>();
  render(<WriteMode value={value} onChange={onChange} onFiles={onFiles} />);
  const box = screen.getByRole("textbox", { name: "Body" });
  const editor = (box as TiptapEditorHTMLElement).editor!;
  return { box, editor, onChange };
}

describe("an HTML attachment in the rich editor", () => {
  // AC 05-38
  it("shows the live embed as a block in Write mode and saves the Markdown untouched", async () => {
    const markdown = `Before\n\n![report.html](${REPORT.ref})\n\nAfter\n`;
    const { box, editor, onChange } = openWriteMode(markdown);
    const embed = await within(box).findByRole("figure", {
      name: "report.html",
    });
    expect(embed.closest("[data-page-embed]")?.className).toBe("block");
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
    expectSandboxed(frameIn(embed)!);
    expect(onChange).not.toHaveBeenCalled();

    // Typing after the embed keeps its line byte for byte.
    act(() => {
      editor.chain().focus("end").insertContent(" today").run();
    });
    expect(onChange).toHaveBeenLastCalledWith(
      `Before\n\n![report.html](${REPORT.ref})\n\nAfter today\n`,
    );
  });

  // AC 05-38
  it("resizes the embed from the keyboard without moving the caret", async () => {
    const { box, editor, onChange } = openWriteMode(
      `![report.html](${REPORT.ref})\n`,
    );
    const handle = await within(box).findByRole("separator", {
      name: t("issue.attachment.resize", { name: "report.html" }),
    });
    const selection = editor.state.selection.toJSON() as unknown;
    const before = Number(handle.getAttribute("aria-valuenow"));
    handle.focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(Number(handle.getAttribute("aria-valuenow"))).toBe(before + 80);
    expect(editor.state.selection.toJSON()).toEqual(selection);
    expect(onChange).not.toHaveBeenCalled();
  });

  // AC 05-38
  it("inserts a pasted .html file as the embed where the caret is", async () => {
    const onFiles = vi.fn(() =>
      Promise.resolve([`![report.html](${REPORT.ref})`]),
    );
    const { box, onChange } = openWriteMode("Notes\n", onFiles);
    // As a browser hands over a copied file: no text, one file. happy-dom's
    // DataTransfer would answer getData("text/html") with the File itself.
    const clipboardData = {
      files: [new File([PAGE], "report.html", { type: "text/html" })],
      types: ["Files"],
      getData: () => "",
    };
    act(() => {
      fireEvent.paste(box, { clipboardData });
    });
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        expect.stringContaining(`![report.html](${REPORT.ref})`),
      ),
    );
    const embed = await within(box).findByRole("figure", {
      name: "report.html",
    });
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
  });
});

describe("a card dragged into the text, and the @ picker", () => {
  // AC 05-40
  it("drags a card as its Markdown, for Write mode and for text boxes", () => {
    render(
      <AttachmentsSection
        context={context}
        attachments={[REPORT, LOGS] as unknown as Attachment[]}
        editable
        onRemove={() => undefined}
      />,
    );
    const dragged = (name: string) => {
      const data = new Map<string, string>();
      const card = document.querySelector<HTMLElement>(
        `[data-attachment='${name}']`,
      )!;
      expect(card.getAttribute("draggable")).toBe("true");
      fireEvent.dragStart(card, {
        dataTransfer: {
          clearData: () => data.clear(),
          setData: (type: string, value: string) => data.set(type, value),
          effectAllowed: "all",
        },
      });
      return Object.fromEntries(data);
    };
    expect(dragged("report.html")).toEqual({
      [ATTACHMENT_DRAG]: `![report.html](${REPORT.ref})`,
      "text/plain": `![report.html](${REPORT.ref})`,
    });
    expect(dragged("server.log")[ATTACHMENT_DRAG]).toBe(
      `[server.log](${LOGS.ref})`,
    );
  });

  // AC 05-40
  it("drops a card into Write mode as the live embed where it lands", async () => {
    const { box, editor, onChange } = openWriteMode("Notes\n");
    const end = editor.state.doc.content.size - 1;
    vi.spyOn(editor.view, "posAtCoords").mockReturnValue({
      pos: end,
      inside: -1,
      affinity: 0,
    });
    const markdown = `![report.html](${REPORT.ref})`;
    act(() => {
      fireEvent.drop(box, {
        clientX: 10,
        clientY: 10,
        dataTransfer: {
          files: [],
          types: [ATTACHMENT_DRAG, "text/plain"],
          getData: (type: string) =>
            type === ATTACHMENT_DRAG || type === "text/plain" ? markdown : "",
        },
      });
    });
    expect(onChange).toHaveBeenLastCalledWith(`Notes${markdown}\n`);
    const embed = await within(box).findByRole("figure", {
      name: "report.html",
    });
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
  });

  // AC 05-40
  it("offers the issue's attachments to @ in the plan body", async () => {
    render(
      <PlanBodyEditor
        plan={plan("issue-1", { number: 1, body: "Rollout\n" })}
        dispatch={() => undefined}
        context={context}
      />,
    );
    const box = screen.getByRole("textbox", { name: t("plan.body.label") });
    const editor = (box as TiptapEditorHTMLElement).editor!;
    act(() => {
      editor.chain().focus("end").insertContent(" @repo").run();
    });
    expect(
      await screen.findByRole("option", { name: /report\.html/ }),
    ).toBeTruthy();
    act(() => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    const embed = await within(box).findByRole("figure", {
      name: "report.html",
    });
    await vi.waitFor(() => expect(frameIn(embed)).toBeTruthy());
  });
});

describe("the Markdown an HTML attachment is inserted as", () => {
  // AC 05-38
  it("is the embed form for a page by type or by name, and a link for other files", () => {
    expect(attachmentMarkdown("r.html", REPORT.ref, "text/html")).toBe(
      `![r.html](${REPORT.ref})`,
    );
    expect(
      attachmentMarkdown("r.html", REPORT.ref, "application/octet-stream"),
    ).toBe(`![r.html](${REPORT.ref})`);
    expect(attachmentMarkdown("r.txt", REPORT.ref, "text/plain")).toBe(
      `[r.txt](${REPORT.ref})`,
    );
    expect(
      attachmentCandidates("issue-1", [REPORT]).map((c) => c.link),
    ).toEqual([`![report.html](${REPORT.ref})`]);
  });

  // AC 05-38
  it("inserts a dropped .html file as an embed", async () => {
    const service: AttachmentService = {
      available: true,
      prepare: (file) =>
        Promise.resolve({
          ref: REPORT.ref as `attachment://v1:${string}`,
          sizeBytes: file.size,
          mimeType: file.type,
          name: file.name,
          upload: () => Promise.resolve(),
        }),
    };
    const snippets = await attachFiles(
      [new File([PAGE], "report.html", { type: "text/html" })],
      { documentId: "issue-1", service, dispatch: () => Promise.resolve() },
    );
    expect(snippets).toEqual([`![report.html](${REPORT.ref})`]);
  });
});
