// @vitest-environment happy-dom
// The ticket side panel from a view (06 "Opening a ticket"): opening sets
// `?ticket=`, ↑/↓ step through the view's order, and Back closes it.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { TicketPanelHost } from "../../ui/screens/ticket/ticket-panel.js";
import { row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

const panel = () =>
  document.querySelector<HTMLElement>("[data-slot=ticket-panel]");

describe("the ticket panel in a view", () => {
  // AC 06-21
  it("sets ?ticket= on open, steps with the arrow keys and closes on Back", async () => {
    const index = new FakeIndexApi();
    const rows = [
      row({ title: "First", sortKey: "a1" }),
      row({ title: "Second", sortKey: "a2" }),
      row({ title: "Third", sortKey: "a3" }),
    ];
    index.rows = rows;
    const around = (view: ReactNode) => (
      <>
        {view}
        <TicketPanelHost />
      </>
    );
    const { router } = renderView({ index, around });
    const search = () =>
      new URLSearchParams(router.state.location.searchStr).get("ticket");
    // The preference is unset, so the default mode, the panel, applies.
    fireEvent.click(await screen.findByRole("button", { name: /First/ }));
    await waitFor(() => expect(search()).toBe(rows[0].key));
    await waitFor(() =>
      expect(panel()?.getAttribute("aria-label")).toBe(rows[0].key),
    );

    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    await waitFor(() =>
      expect(panel()?.getAttribute("aria-label")).toBe(rows[1].key),
    );
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    await waitFor(() =>
      expect(panel()?.getAttribute("aria-label")).toBe(rows[2].key),
    );
    // Past the last ticket the panel stays where it is.
    fireEvent.keyDown(document.body, { key: "ArrowDown" });
    expect(search()).toBe(rows[2].key);
    fireEvent.keyDown(document.body, { key: "ArrowUp" });
    await waitFor(() => expect(search()).toBe(rows[1].key));

    // Stepping replaced the history entry, so one Back closes the panel.
    act(() => (router.history as { back: () => void }).back());
    await waitFor(() => expect(panel()).toBeNull());
    expect(search()).toBeNull();
  });
});
