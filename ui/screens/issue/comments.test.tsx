// @vitest-environment happy-dom
import { act, cleanup, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  signed,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

async function setup(role: "owner" | "member" = "owner") {
  const ws = workspace({
    members: [
      { address: ALICE, handle: "alice" },
      { address: BOB, handle: "bob" },
    ],
  });
  const iy = project({ key: "IY" });
  const harness = renderIssue({
    issue: issue({ projectId: iy.header.id, number: 7 }),
    projects: [iy],
    workspace: ws,
    role,
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  return harness;
}

const comment = (text: string) =>
  screen.getAllByText(text)[0].closest("[data-comment]") as HTMLElement;

describe("comments", () => {
  // AC 05-13
  it("attaches a reply to a reply to the top-level comment, lets only the author edit or delete, and refuses a body of spaces", async () => {
    const h = await setup("member");
    const composer = screen.getAllByLabelText(t("issue.comment.label")).at(-1)!;
    await userEvent.type(composer, "Top level{Meta>}{Enter}{/Meta}");
    await userEvent.click(
      within(comment("Top level")).getByRole("button", {
        name: t("issue.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label"))[0],
      "First reply",
    );
    await userEvent.click(
      within(comment("Top level").parentElement!)
        .getAllByRole("button", { name: t("issue.comment.reply") })
        .at(-1)!,
    );
    await userEvent.click(
      within(comment("First reply")).getByRole("button", {
        name: t("issue.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label"))[0],
      "Reply to the reply",
    );
    await userEvent.click(
      within(comment("First reply").parentElement!)
        .getAllByRole("button", { name: t("issue.comment.reply") })
        .at(-1)!,
    );
    const comments = h.issue().state.global.comments;
    const top = comments.find((c) => c.body === "Top level")!;
    expect(
      comments.find((c) => c.body === "Reply to the reply")?.parentId,
    ).toBe(top.id);

    act(() =>
      h.remote(
        h.issue().header.id,
        Issue.actions.addComment({
          id: "bobs",
          body: "Bob's note",
          internal: false,
          at: AT,
        }),
        BOB,
      ),
    );
    expect(
      within(comment("Bob's note")).queryByRole("button", {
        name: t("issue.comment.menu"),
      }),
    ).toBeNull();
    expect(
      within(comment("Top level")).getByRole("button", {
        name: t("issue.comment.menu"),
      }),
    ).toBeTruthy();
    const refused = Issue.reducer(
      h.issue(),
      signed(
        Issue.actions.editComment({ id: "bobs", body: "Mine now", at: AT }),
        ALICE,
      ),
    );
    expect(
      (refused.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("NOT_COMMENT_AUTHOR");

    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label")).at(-1)!,
      "   ",
    );
    expect(
      screen
        .getByRole("button", { name: t("issue.comment.send") })
        .hasAttribute("disabled"),
    ).toBe(true);
    const empty = Issue.reducer(
      h.issue(),
      signed(
        Issue.actions.addComment({
          id: "e",
          body: "   ",
          internal: false,
          at: AT,
        }),
      ),
    );
    expect(
      (empty.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("COMMENT_EMPTY");
  });

  it("toggles a reaction chip with its count", async () => {
    const h = await setup();
    await userEvent.type(
      screen.getAllByLabelText(t("issue.comment.label")).at(-1)!,
      "Nice{Meta>}{Enter}{/Meta}",
    );
    await userEvent.click(
      within(comment("Nice")).getByRole("button", {
        name: t("issue.reaction.add"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.reaction.react", { emoji: "🎉" }),
      }),
    );
    const chip = within(comment("Nice")).getByRole("button", {
      name: t("issue.reaction.chip", { emoji: "🎉", count: 1 }),
    });
    await userEvent.click(chip);
    expect(h.issue().state.global.comments[0].reactions).toEqual([]);
  });
});
