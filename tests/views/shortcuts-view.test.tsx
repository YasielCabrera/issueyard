// @vitest-environment happy-dom
// The shortcuts of 06 "Keyboard shortcuts" as they act on a rendered view
// with the shell's command layer. `3` and `4` arrived in M5; `I` is the initiatives lane's. The new-
// ticket dialog's Enter and the composer's ⌘Enter belong to the ticket
// screens (tests/e2e/desktop/walkthrough.e2e.ts on that lane).
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { CommandLayer } from "../../ui/shell/command-palette.js";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row, workspace } from "./fixture.js";
import { renderView, stubLayout, type Rendered } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
  document.cookie = "sidebar_state=; max-age=0";
});

function press(
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}
const mod = { ctrlKey: true, metaKey: true };

async function setup(): Promise<Rendered & { index: FakeIndexApi }> {
  const index = new FakeIndexApi();
  index.rows = [
    row({ title: "First", sortKey: "a1" }),
    row({ title: "Second", sortKey: "a2" }),
    row({
      title: "Done one",
      statusId: "tl-done",
      statusCategory: "COMPLETED",
    }),
  ];
  const rendered = renderView({
    index,
    data: { ...workspace, role: "admin" },
    around: (view) => (
      <>
        {view}
        <CommandLayer />
      </>
    ),
  });
  await screen.findByRole("button", { name: /First/ });
  return { ...rendered, index };
}

const focusedTicket = () =>
  (document.activeElement as HTMLElement | null)?.dataset.ticket;
const search = (r: Rendered) =>
  r.router.state.location.search as Record<string, unknown>;

describe("keyboard shortcuts in a view", () => {
  // AC 06-39
  it("3 and 4 open the timeline and the calendar, and 1 returns to the board", async () => {
    await setup();
    press("3");
    await screen.findByTestId("timeline");
    press("4");
    await screen.findByTestId("calendar");
    press("1");
    await screen.findByTestId("board");
  });

  // AC 06-39
  it("3 and 4 are typed text in the search field", async () => {
    await setup();
    const field = screen.getByRole("searchbox");
    field.focus();
    press("3", {}, field);
    press("4", {}, field);
    expect(screen.queryByTestId("timeline")).toBeNull();
    expect(screen.queryByTestId("calendar")).toBeNull();
    expect(screen.getByTestId("board")).toBeTruthy();
  });

  // AC 06-20
  it("open the palette, new tickets, the filter, search, layouts, settings and the list", async () => {
    const r = await setup();
    press("k", mod);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    press("Escape", {}, document.activeElement!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    press("k", { ...mod, altKey: true });
    await waitFor(() => expect(search(r).newTicket).toBe("1"));
    await act(() => r.router.navigate({ to: "/acme/TL" } as never));
    press("n");
    await waitFor(() => expect(search(r).newTicket).toBe("1"));
    await act(() => r.router.navigate({ to: "/acme/TL" } as never));

    press("b", mod);
    expect(document.cookie).toContain("sidebar_state=false");

    press("f");
    expect(
      await screen.findByPlaceholderText(t("views.filter.searchFields")),
    ).toBeTruthy();
    press("Escape", {}, document.activeElement!);
    await waitFor(() =>
      expect(
        screen.queryByPlaceholderText(t("views.filter.searchFields")),
      ).toBeNull(),
    );

    press("/");
    expect(document.activeElement).toBe(screen.getByRole("searchbox"));
    press("f", {}, document.activeElement!);
    expect(
      screen.queryByPlaceholderText(t("views.filter.searchFields")),
    ).toBeNull();
    (document.activeElement as HTMLElement).blur();

    press("2");
    await screen.findByTestId("ticket-table");
    press("1");
    await screen.findByTestId("board");

    press("?");
    expect(
      await screen.findByRole("dialog", { name: t("shortcuts.title") }),
    ).toBeTruthy();
    press("Escape", {}, document.activeElement!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    press("s");
    await waitFor(() =>
      expect(r.router.state.location.pathname).toBe("/acme/TL/settings"),
    );
    await act(() => r.router.navigate({ to: "/acme/TL" } as never));
    press("b");
    await waitFor(() =>
      expect(r.router.state.location.pathname).toBe("/acme/settings/projects"),
    );
  });

  // AC 06-20
  it("move focus between cards and columns, open, select all, clear and undo", async () => {
    const r = await setup();
    press("ArrowDown");
    expect(focusedTicket()).toBe(r.index.rows[0].key);
    press("ArrowDown");
    expect(focusedTicket()).toBe(r.index.rows[1].key);
    press("ArrowUp");
    expect(focusedTicket()).toBe(r.index.rows[0].key);
    press("ArrowRight");
    expect(focusedTicket()).toBe(r.index.rows[2].key);
    press("ArrowLeft");
    expect(focusedTicket()).toBe(r.index.rows[0].key);

    press("Enter", {}, document.body);
    await waitFor(() => expect(search(r).ticket).toBe(r.index.rows[0].key));

    press("a", mod);
    expect(
      await screen.findByText(t("views.bulk.count", { count: 3 })),
    ).toBeTruthy();
    press("Escape");
    await waitFor(() => expect(screen.queryByTestId("bulk-bar")).toBeNull());

    for (const ticket of r.index.rows) reactor.seed(ticket);
    press("a", mod);
    fireEvent.click(await screen.findByText(t("views.menu.archive")));
    await waitFor(() => expect(reactor.writes).toHaveLength(3));
    press("z", mod);
    await waitFor(() => expect(reactor.writes).toHaveLength(6));
    expect(reactor.writes.slice(3).map((w) => w.actions[0].type)).toEqual([
      "RESTORE",
      "RESTORE",
      "RESTORE",
    ]);
  });

  it("leaves ⌘N, ⌘T and ⌘W to the browser", async () => {
    await setup();
    expect(
      ["n", "t", "w"].map((key) => press(key, mod).defaultPrevented),
    ).toEqual([false, false, false]);
  });
});
