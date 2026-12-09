// @vitest-environment happy-dom
import type * as Sonner from "sonner";
import { cleanup, renderHook, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  apply,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { renderInRouter } from "../testing/render.js";
import { Markdown, type MarkdownContext } from "./markdown.js";
import { useTicketEdit, type TicketScope } from "./scope.js";

const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", async (original) => ({
  ...(await original<typeof Sonner>()),
  toast: Object.assign(vi.fn(), toasts),
}));

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  toasts.error.mockClear();
});

const AT = "2026-12-01T10:00:00.000Z";
const ws = workspace({
  members: [
    { address: ALICE, handle: "alice" },
    { address: BOB, handle: "bob" },
  ],
});

async function open(role: Role, options: { restricted?: boolean } = {}) {
  const iy = project({ key: "IY" });
  if (options.restricted) iy.state.global.restricted = true;
  const subject = apply(
    Ticket,
    ticket({ projectId: iy.header.id, number: 7, title: "Rotate the key" }),
    [
      Ticket.actions.addComment({
        id: "c1",
        body: "Please look at this",
        parentId: null,
        internal: false,
        at: AT,
      }),
    ],
  );
  const harness = renderTicket({
    ticket: subject,
    projects: [iy],
    workspace: ws,
    role,
    me: BOB,
  });
  await screen.findByRole("region", { name: t("ticket.activity.title") });
  return harness;
}

async function menuItems() {
  await userEvent.click(
    await screen.findByRole("button", { name: t("ticket.menu") }),
  );
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem");
}

describe("a guest on a ticket", () => {
  // AC 05-24
  it("sees values without edit controls, and can comment and react", async () => {
    const harness = await open("guest");
    expect(
      screen.queryByRole("textbox", { name: t("ticket.title") }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Rotate the key" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText(t("ticket.addBar"))).toBeNull();
    for (const button of screen.getAllByRole("button")) {
      const name = button.getAttribute("aria-label") ?? "";
      if (/status|priority|assignee|label|estimate/i.test(name))
        expect((button as HTMLButtonElement).disabled, name).toBe(true);
    }
    const items = (await menuItems()).map((item) => item.textContent);
    expect(items).not.toContain(t("ticket.move.open"));
    expect(items).not.toContain(t("ticket.archive"));
    expect(items).not.toContain(t("ticket.delete.open"));

    await userEvent.keyboard("{Escape}");
    await userEvent.type(
      screen.getAllByLabelText(t("ticket.comment.label")).at(-1)!,
      "Seen{Meta>}{Enter}{/Meta}",
    );
    await userEvent.click(
      screen.getAllByRole("button", { name: t("ticket.reaction.add") })[0],
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("ticket.reaction.react", { emoji: "👍" }),
      }),
    );
    expect(harness.dispatched.map((d) => d.action.type)).toEqual(
      expect.arrayContaining(["ADD_COMMENT", "ADD_REACTION"]),
    );
    expect(
      harness.dispatched.filter(
        (d) => !["ADD_COMMENT", "ADD_REACTION"].includes(d.action.type),
      ),
    ).toEqual([]);
  });

  it("offers a member the controls a guest lacks", async () => {
    await open("member");
    expect(
      screen.getByRole("textbox", { name: t("ticket.title") }),
    ).toBeTruthy();
    expect(screen.getByLabelText(t("ticket.addBar"))).toBeTruthy();
  });
});

describe("a refused field operation", () => {
  const scopeOf = (role: Role): TicketScope => {
    const iy = project({ key: "IY" });
    return {
      ticket: ticket({ projectId: iy.header.id, number: 7 }),
      dispatch: (_actions: unknown, onErrors?: (errors: unknown[]) => void) =>
        onErrors?.([{ kind: "denied" }]),
      role,
    } as unknown as TicketScope;
  };
  const attempt = async (role: Role) => {
    const { result } = renderHook(() => useTicketEdit(scopeOf(role)));
    await expect(
      result.current.edit(Ticket.actions.setTitle({ title: "New", at: AT })),
    ).rejects.toBeDefined();
  };

  // AC 05-24
  it("tells a guest that guests can comment and react only", async () => {
    await attempt("guest");
    expect(toasts.error).toHaveBeenCalledWith(t("ticket.guestDenied"));
    expect(t("ticket.guestDenied")).toBe("Guests can comment and react only.");
  });

  it("gives a member the plain refusal", async () => {
    await attempt("member");
    expect(toasts.error).toHaveBeenCalledWith(t("error.denied"));
  });
});

describe("a restricted project's ticket", () => {
  // AC 05-27
  it("offers Move disabled, with the reason", async () => {
    await open("owner", { restricted: true });
    const move = (await menuItems()).find(
      (item) => item.textContent === t("ticket.move.open"),
    )!;
    expect(move.getAttribute("aria-disabled")).toBe("true");
    expect(move.getAttribute("title")).toBe(t("ticket.move.restricted"));
    await userEvent.click(move);
    expect(screen.queryByRole("dialog", { name: /Move/ })).toBeNull();
  });

  it("offers Move on an ordinary project's ticket", async () => {
    await open("owner");
    const move = (await menuItems()).find(
      (item) => item.textContent === t("ticket.move.open"),
    )!;
    expect(move.getAttribute("aria-disabled")).toBeNull();
  });

  // AC 05-27
  it("leaves the key of a restricted project the reader can't see as plain text", async () => {
    const iy = project({ key: "IY" });
    const context: MarkdownContext = {
      slug: "acme",
      ticketId: "x",
      projects: [iy],
      tickets: [ticket({ projectId: iy.header.id, number: 42 })],
      attachments: [],
      keyOf: () => "IY-42",
    };
    const { container } = renderInRouter(
      <Markdown text="Blocked by SEC-1 and IY-42." context={context} />,
    );
    await screen.findByText(/Blocked by SEC-1/);
    const chips = [...container.querySelectorAll("[data-ticket-chip]")];
    expect(chips.map((chip) => chip.textContent)).toEqual(["IY-42"]);
    expect(container.textContent).toContain("Blocked by SEC-1 and ");
    expect(within(container).queryByRole("link", { name: "SEC-1" })).toBeNull();
  });
});
