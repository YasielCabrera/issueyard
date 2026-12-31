// @vitest-environment happy-dom
// A new issue lands at the top of its column though most of the column
// isn't loaded (06 "Top of a column").
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { row } from "./fixture.js";
import { allTab, renderView, setupViews } from "./harness.js";
import { reactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

setupViews(4000);

describe("a new issue in a long column", () => {
  // AC 06-35
  it("lands above the first card of 1,500 when 50 are loaded", async () => {
    const index = new FakeIndexApi();
    index.rows = Array.from({ length: 1500 }, (_, i) =>
      row({ sortKey: `a${String(i).padStart(4, "0")}` }),
    );
    renderView({
      index,
      fixed: allTab({ ...fixedBase("board"), layout: "table" }),
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("issue-row")).toHaveLength(50),
    );
    const input = screen.getByLabelText(t("views.table.quickAdd"));
    fireEvent.change(input, { target: { value: "Brand new" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() =>
      expect(screen.getAllByTestId("issue-row")[0].dataset.issue).toBe(
        "created-1",
      ),
    );
    expect(screen.getByTestId("table-group").textContent).toContain("1501");
    const init = reactor.writes[0].actions[0];
    expect(init.type).toBe("INIT_ISSUE");
    const { sortKey } = init.input as { sortKey: string };
    expect(index.rows.every((r) => sortKey < r.sortKey)).toBe(true);
  });
});
