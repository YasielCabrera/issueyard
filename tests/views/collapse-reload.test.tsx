// @vitest-environment happy-dom
// Group collapse survives a reload and follows the status default when the
// user never toggled it (06 "Display schema", groupCollapse).
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { IY, row, workspace } from "./fixture.js";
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

const column = (group: string) =>
  screen
    .getAllByTestId("board-column")
    .find((c) => c.dataset.group === `status:${group}`)!;
const collapsed = (group: string) =>
  column(group).getAttribute("aria-expanded") === "false";

describe("collapsed groups after a reload", () => {
  // AC 06-31
  it("keeps an expanded default-collapsed group expanded, and follows a later default with no entry", async () => {
    const index = new FakeIndexApi();
    index.rows = [row()];
    const first = renderView({ index });
    await screen.findAllByTestId("board-column");
    expect(collapsed("iy-canceled")).toBe(true);
    fireEvent.click(column("iy-canceled"));
    await waitFor(() => expect(collapsed("iy-canceled")).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.unmount();

    const doneFolds = {
      ...workspace,
      projects: workspace.projects.map((p) =>
        p.id === IY.id
          ? {
              ...p,
              statuses: p.statuses.map((s) =>
                s.id === "iy-done" ? { ...s, collapsedByDefault: true } : s,
              ),
            }
          : p,
      ),
    };
    renderView({ index, data: doneFolds });
    await waitFor(() => expect(collapsed("iy-done")).toBe(true));
    expect(collapsed("iy-canceled")).toBe(false);
  });
});
