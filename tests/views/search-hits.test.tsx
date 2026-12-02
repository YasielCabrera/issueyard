// @vitest-environment happy-dom
// Search hits marked in results (06 "Search", "Degraded search").
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import {
  markTerms,
  parseMarked,
  searchTerms,
} from "../../ui/screens/views/search/hits.js";
import { CommandLayer } from "../../ui/shell/command-palette.js";
import { FakeIndex } from "./fake-index.js";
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

const marks = () => screen.queryAllByRole("mark").map((m) => m.textContent);

describe("hit marks", () => {
  it("splits the index's U+E000 and U+E001 marks into hits", () => {
    expect(parseMarked("Fix login now")).toEqual([
      { text: "Fix ", hit: false },
      { text: "login", hit: true },
      { text: " now", hit: false },
    ]);
  });

  it("marks words and quoted phrases, ignoring case and exclusions", () => {
    expect(searchTerms('Log "the page" -draft')).toEqual(["log", "the page"]);
    expect(
      markTerms("The Catalog page", "log")
        .filter((s) => s.hit)
        .map((s) => s.text),
    ).toEqual(["log"]);
  });
});

async function searchPalette(index: FakeIndex, text: string) {
  renderView({
    index,
    around: (view) => (
      <>
        {view}
        <CommandLayer />
      </>
    ),
  });
  await screen.findByTestId("board");
  fireEvent.keyDown(window, { key: "k", ctrlKey: true, metaKey: true });
  fireEvent.change(await screen.findByRole("combobox"), {
    target: { value: text },
  });
}

describe("search results in the palette", () => {
  // AC 06-19
  it("keeps the index's order, title match first, and shows the marked title and snippet", async () => {
    const index = new FakeIndex();
    const title = row({ title: "Fix login redirect" });
    const comment = row({ title: "Session expiry" });
    index.hits = [
      { row: title, rank: 2, titleMarked: "Fix login redirect" },
      {
        row: comment,
        rank: 1,
        titleMarked: "Session expiry",
        snippet: "after the login page loads",
        snippetSource: "COMMENT",
      },
    ];
    await searchPalette(index, "login");
    await waitFor(() => expect(marks()).toEqual(["login", "login"]));
    const items = screen
      .getAllByRole("option")
      .map((o) => o.textContent ?? "")
      .filter((text) => text.includes("login"));
    expect(items[0]).toContain("Fix login redirect");
    expect(items[1]).toContain("after the login page loads");
  });

  it("marks the query's words itself when the index returns no marks", async () => {
    const index = new FakeIndex();
    index.hits = [
      {
        row: row({ title: "Login form" }),
        rank: 1,
        titleMarked: null,
        snippet: "the LOGIN button",
        snippetSource: "DESCRIPTION",
      },
    ];
    await searchPalette(index, "login");
    await waitFor(() => expect(marks()).toEqual(["Login", "LOGIN"]));
  });
});

describe("the view's search field", () => {
  it("marks the searched words in card titles", async () => {
    const index = new FakeIndex();
    index.rows = [row({ title: "Broken login" })];
    renderView({ index });
    fireEvent.change(await screen.findByRole("searchbox"), {
      target: { value: "login" },
    });
    await waitFor(() => expect(marks()).toEqual(["login"]));
  });
});
