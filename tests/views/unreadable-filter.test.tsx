// @vitest-environment happy-dom
// A saved view whose stored filters hold an unknown field (06 "Filter
// schema"): it loads without that condition and the bar says so.
import { cleanup, screen, waitFor } from "@testing-library/react";
import type { PHDocument } from "document-model";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { ALICE, TL } from "./fixture.js";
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

const saved = {
  header: { id: "view-1" },
  state: {
    global: {
      name: "Urgent work",
      icon: null,
      scope: { kind: "PROJECT", projectId: TL.id },
      private: false,
      ownerAddress: ALICE,
      position: 1,
      layout: "BOARD",
      filters: JSON.stringify({
        version: 1,
        match: "all",
        conditions: [
          { id: "c1", field: "mood", op: "is", values: ["grumpy"] },
          { id: "c2", field: "priority", op: "is", values: ["URGENT"] },
        ],
      }),
      display: "{}",
    },
  },
  operations: { global: [] },
} as unknown as PHDocument;

describe("a stored filter with an unknown field", () => {
  // AC 06-10
  it("loads the view without that condition and shows that one filter couldn't be read", async () => {
    const index = new FakeIndexApi();
    renderView({ index, views: [saved], savedViewId: "view-1" });
    expect(
      await screen.findByText(t("views.filter.unreadable", { count: 1 })),
    ).toBeTruthy();
    await waitFor(() =>
      expect(index.calls.some((c) => c.method === "ticketGroups")).toBe(true),
    );
    const query = (
      index.calls.find((c) => c.method === "ticketGroups")!.input as {
        query: { filters: { conditions: { field: string }[] }[] };
      }
    ).query;
    expect(
      query.filters.flatMap((set) => set.conditions.map((c) => c.field)),
    ).toEqual(["priority"]);
  });
});
