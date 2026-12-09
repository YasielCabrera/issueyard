// @vitest-environment happy-dom
// Reordering saved view tabs by dragging (06 "Tabs"): the order is per
// person, in the account's `viewTabs:<scope>` preference.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { PHDocument } from "document-model";
import { reorderTabs } from "../../ui/screens/views/view-tabs.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { ALICE, IY } from "./fixture.js";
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

const view = (id: string, name: string, position: number) =>
  ({
    header: { id },
    state: {
      global: {
        name,
        icon: null,
        scope: { kind: "PROJECT", projectId: IY.id },
        private: false,
        ownerAddress: ALICE,
        position,
        layout: "BOARD",
        filters: JSON.stringify({ version: 1, match: "all", conditions: [] }),
        display: "{}",
      },
    },
    operations: { global: [] },
  }) as unknown as PHDocument;

describe("reordering view tabs", () => {
  it("places a dropped tab where the target tab was", () => {
    expect(reorderTabs(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorderTabs(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
  });

  it("stores the dragged order in the account's viewTabs preference", async () => {
    reactor.accounts = [
      {
        header: { id: "account-1" },
        state: { global: { address: ALICE, preferences: "{}" } },
      },
    ];
    renderView({
      index: new FakeIndexApi(),
      views: [
        view("v-a", "Bugs", 1),
        view("v-b", "Mine", 2),
        view("v-c", "Next", 3),
      ],
    });
    const tab = async (name: string) =>
      (await screen.findByText(name)).closest("[role=tab]")!;
    const dragged = await tab("Next");
    const target = await tab("Bugs");
    fireEvent.dragStart(dragged);
    fireEvent.dragOver(target);
    fireEvent.drop(target);
    await waitFor(() =>
      expect(reactor.writes.at(-1)).toMatchObject({
        documentId: "account-1",
        actions: [
          {
            type: "SET_PREFERENCE",
            input: {
              key: `viewTabs:${IY.id}`,
              scope: "workspace-1",
              value: JSON.stringify({
                order: ["v-c", "v-a", "v-b"],
                hidden: [],
              }),
            },
          },
        ],
      }),
    );
  });
});
