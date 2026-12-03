// @vitest-environment happy-dom
// 05 "Delete" from a view: a selection made only of GitHub-linked tickets is
// offered no Delete in the bulk bar, while a mixed one still is.
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { t } from "../../ui/strings/index.js";
import { row } from "../views/fixture.js";
import { renderView, stubLayout } from "../views/harness.js";
import { resetReactor } from "../views/reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../views/reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
});

async function bulkBar(titles: string[]) {
  for (const title of titles) {
    const card = await screen.findByRole("button", {
      name: new RegExp(title),
    });
    fireEvent.click(card, { ctrlKey: true });
  }
  return screen.findByTestId("bulk-bar");
}

describe("Delete in the bulk bar", () => {
  it("is left out when every selected ticket is linked to GitHub", async () => {
    const index = new FakeIndexApi();
    index.rows = [
      row({ title: "Issue one", source: "GITHUB", githubNumber: 4 }),
      row({ title: "Issue two", source: "GITHUB", githubNumber: 5 }),
      row({ title: "Native" }),
    ];
    renderView({ index });
    const linkedOnly = await bulkBar(["Issue one", "Issue two"]);
    expect(
      within(linkedOnly).queryByText(t("views.deleteTickets.menu")),
    ).toBeNull();

    const mixed = await bulkBar(["Native"]);
    expect(within(mixed).getByText(t("views.deleteTickets.menu"))).toBeTruthy();
  });
});
