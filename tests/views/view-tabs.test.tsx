// @vitest-environment happy-dom
// Reordering saved view tabs by dragging (06 "Tabs"): the order is per
// person, in the account's `viewTabs:<scope>` preference.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { reorderTabs } from "../../ui/screens/views/view-tabs.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { account, IY, savedView } from "./fixture.js";
import { renderView, setupViews } from "./harness.js";
import { reactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

setupViews();

describe("reordering view tabs", () => {
  it("places a dropped tab where the target tab was", () => {
    expect(reorderTabs(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorderTabs(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
  });

  it("stores the dragged order in the account's viewTabs preference", async () => {
    reactor.accounts = [account()];
    renderView({
      index: new FakeIndexApi(),
      views: [
        savedView("v-a", "Bugs", IY.id, 1),
        savedView("v-b", "Mine", IY.id, 2),
        savedView("v-c", "Next", IY.id, 3),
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
