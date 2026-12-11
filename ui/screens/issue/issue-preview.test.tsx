// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { issueKey } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { issue, project } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { Markdown, type MarkdownContext } from "./markdown.js";

afterEach(cleanup);

const BOB = "0x0000000000000000000000000000000000000b0b";

function context(): MarkdownContext {
  const iy = project({ key: "IY", name: "Issueyard" });
  iy.state.global.labels.push(
    {
      id: "l-bug",
      name: "bug",
      color: "#eb5757",
      groupId: null,
      description: null,
    },
    {
      id: "l-ui",
      name: "ui",
      color: "#bb87fc",
      groupId: null,
      description: null,
    },
    {
      id: "l-sync",
      name: "sync",
      color: "#26b5ce",
      groupId: null,
      description: null,
    },
    {
      id: "l-perf",
      name: "performance",
      color: "#4cb782",
      groupId: null,
      description: null,
    },
  );
  const fix = issue({
    projectId: iy.header.id,
    number: 42,
    title: "Fix login",
    statusId: "iy-in-progress",
    priority: "HIGH",
  });
  fix.state.global.assignees = [{ address: BOB, githubLogin: null }];
  fix.state.global.labelIds = ["l-bug", "l-ui", "l-sync", "l-perf"];
  return {
    slug: "acme",
    issueId: "x",
    projects: [iy],
    issues: [fix],
    attachments: [],
    members: [{ address: BOB, handle: "bob", displayName: "Bob Ray" }],
    keyOf: (t) => issueKey("IY", t.state.global.number, t.header.id),
  };
}

async function chip() {
  renderInRouter(<Markdown text="See IY-42 first." context={context()} />);
  return screen.findByRole("link", { name: "IY-42" });
}

const hover = (element: Element) =>
  fireEvent.pointerOver(element, { pointerType: "mouse" });
const leave = (element: Element) =>
  fireEvent.pointerOut(element, { pointerType: "mouse" });

describe("issue reference preview (05 Issue references)", () => {
  it("shows the issue's key, title, status, priority, assignees and labels on hover", async () => {
    const link = await chip();
    hover(link);
    expect(document.querySelector("[data-issue-preview]")).toBeNull();
    const card = await screen.findByRole("dialog", {
      name: t("issue.preview.label", { key: "IY-42" }),
    });
    const text = card.textContent;
    expect(text).toContain("IY-42");
    expect(text).toContain("Issueyard");
    expect(text).toContain("Fix login");
    expect(text).toContain("In Progress");
    expect(text).toContain(t("priority.high"));
    expect(within(card).getByLabelText("Bob Ray")).toBeTruthy();
    expect(text).toContain("bug");
    expect(text).toContain("+1");
    expect(
      within(card).getByRole("button", { name: t("issue.preview.copyKey") }),
    ).toBeTruthy();
    const open = within(card).getByRole("button", {
      name: t("issue.preview.open"),
    });
    expect(document.activeElement).not.toBe(open);
  });

  it("closes when the pointer leaves, and stays while it is over the card", async () => {
    const link = await chip();
    hover(link);
    const card = await screen.findByRole("dialog");
    leave(link);
    hover(card);
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    leave(card);
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("pins the card on click with focus on Open issue, and Escape returns to the chip", async () => {
    const link = await chip();
    fireEvent.click(link);
    const card = await screen.findByRole("dialog");
    expect(link.getAttribute("aria-expanded")).toBe("true");
    expect(card.textContent).toContain(t("issue.preview.pinned"));
    const open = within(card).getByRole("button", {
      name: t("issue.preview.open"),
    });
    expect(document.activeElement).toBe(open);
    fireEvent.keyDown(open, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("opens the issue from a hover card", async () => {
    const { router } = renderInRouter(
      <Markdown text="See IY-42 first." context={context()} />,
    );
    hover(await screen.findByRole("link", { name: "IY-42" }));
    const card = await screen.findByRole("dialog");
    fireEvent.click(
      within(card).getByRole("button", { name: t("issue.preview.open") }),
    );
    await waitFor(() =>
      expect(router.state.location.href).toBe("/acme?issue=IY-42"),
    );
  });

  it("leaves a modified click to the browser", async () => {
    const link = await chip();
    fireEvent.click(link, { metaKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
