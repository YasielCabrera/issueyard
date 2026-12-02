// @vitest-environment happy-dom
import { act, cleanup, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  signed,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";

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
  const tl = project({ key: "TL" });
  const harness = renderTicket({
    ticket: ticket({ projectId: tl.header.id, number: 7 }),
    projects: [tl],
    workspace: ws,
    role,
  });
  await screen.findByRole("region", { name: t("ticket.activity.title") });
  return harness;
}

const comment = (text: string) =>
  screen.getAllByText(text)[0].closest("[data-comment]") as HTMLElement;

describe("comments", () => {
  // AC 05-13
  it("attaches a reply to a reply to the top-level comment, lets only the author edit or delete, and refuses a body of spaces", async () => {
    const h = await setup("member");
    const composer = screen
      .getAllByLabelText(t("ticket.comment.label"))
      .at(-1)!;
    await userEvent.type(composer, "Top level{Meta>}{Enter}{/Meta}");
    await userEvent.click(
      within(comment("Top level")).getByRole("button", {
        name: t("ticket.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("ticket.comment.label"))[0],
      "First reply",
    );
    await userEvent.click(
      within(comment("Top level").parentElement!)
        .getAllByRole("button", { name: t("ticket.comment.reply") })
        .at(-1)!,
    );
    await userEvent.click(
      within(comment("First reply")).getByRole("button", {
        name: t("ticket.comment.reply"),
      }),
    );
    await userEvent.type(
      screen.getAllByLabelText(t("ticket.comment.label"))[0],
      "Reply to the reply",
    );
    await userEvent.click(
      within(comment("First reply").parentElement!)
        .getAllByRole("button", { name: t("ticket.comment.reply") })
        .at(-1)!,
    );
    const comments = h.ticket().state.global.comments;
    const top = comments.find((c) => c.body === "Top level")!;
    expect(
      comments.find((c) => c.body === "Reply to the reply")?.parentId,
    ).toBe(top.id);

    act(() =>
      h.remote(
        h.ticket().header.id,
        Ticket.actions.addComment({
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
        name: t("ticket.comment.menu"),
      }),
    ).toBeNull();
    expect(
      within(comment("Top level")).getByRole("button", {
        name: t("ticket.comment.menu"),
      }),
    ).toBeTruthy();
    const refused = Ticket.reducer(
      h.ticket(),
      signed(
        Ticket.actions.editComment({ id: "bobs", body: "Mine now", at: AT }),
        ALICE,
      ),
    );
    expect(
      (refused.operations.global.at(-1) as { errorCode?: string }).errorCode,
    ).toBe("NOT_COMMENT_AUTHOR");

    await userEvent.type(
      screen.getAllByLabelText(t("ticket.comment.label")).at(-1)!,
      "   ",
    );
    expect(
      screen
        .getByRole("button", { name: t("ticket.comment.send") })
        .hasAttribute("disabled"),
    ).toBe(true);
    const empty = Ticket.reducer(
      h.ticket(),
      signed(
        Ticket.actions.addComment({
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
      screen.getAllByLabelText(t("ticket.comment.label")).at(-1)!,
      "Nice{Meta>}{Enter}{/Meta}",
    );
    await userEvent.click(
      within(comment("Nice")).getByRole("button", {
        name: t("ticket.reaction.add"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("ticket.reaction.react", { emoji: "🎉" }),
      }),
    );
    const chip = within(comment("Nice")).getByRole("button", {
      name: t("ticket.reaction.chip", { emoji: "🎉", count: 1 }),
    });
    await userEvent.click(chip);
    expect(h.ticket().state.global.comments[0].reactions).toEqual([]);
  });
});
