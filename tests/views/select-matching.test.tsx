// @vitest-environment happy-dom
// "Select all N matching" (06 "Selection and bulk edit").
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

describe("selecting every matching ticket", () => {
  it("selects the tickets the list hasn't loaded through listTicketIds and edits them all", async () => {
    const index = new FakeIndexApi();
    index.rows = Array.from({ length: 60 }, (_, i) =>
      row({ title: `Card ${i}`, sortKey: `a${String(i).padStart(3, "0")}` }),
    );
    renderView({ index });
    fireEvent.click(await screen.findByRole("button", { name: /Card 0$/ }), {
      ctrlKey: true,
    });
    const bar = await screen.findByTestId("bulk-bar");
    fireEvent.click(
      within(bar).getByText(t("views.bulk.selectMatching", { count: 60 })),
    );
    await within(bar).findByText(t("views.bulk.count", { count: 60 }));
    expect(
      (
        index.calls.find((c) => c.method === "listTicketIds")!.input as {
          limit: number;
        }
      ).limit,
    ).toBe(5000);
    expect(
      (
        index.calls.find((c) => c.method === "ticketsByIds")!.input as {
          ids: string[];
        }
      ).ids.length,
    ).toBe(10);
    expect(
      within(bar).queryByText(t("views.bulk.selectMatching", { count: 60 })),
    ).toBeNull();
    fireEvent.click(within(bar).getByText(t("views.menu.archive")));
    await waitFor(() => expect(reactor.writes).toHaveLength(60));
    expect(new Set(reactor.writes.map((w) => w.actions[0].type))).toEqual(
      new Set(["ARCHIVE"]),
    );
  });
});
