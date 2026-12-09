// @vitest-environment happy-dom
// A restricted project the viewer isn't in (06 "Restricted projects"): its
// issues are in none of the viewer's lists, and opening one of its keys
// shows the same "Issue not found" a missing key shows.
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { t } from "../../ui/strings/index.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { IssuePanelHost } from "../../ui/screens/issue/issue-panel.js";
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

describe("a key of a restricted project the viewer isn't in", () => {
  // AC 06-22
  it("opens as Issue not found from ?issue=, beside a list that holds only readable issues", async () => {
    const index = new FakeIndexApi();
    index.rows = [row({ title: "Fix the login page", sortKey: "a1" })];
    const around = (view: ReactNode) => (
      <>
        {view}
        <IssuePanelHost />
      </>
    );
    renderView({ index, around, path: "/acme/IY?issue=SEC-7" });

    expect(await screen.findByText(t("issue.notFound"))).toBeTruthy();
    expect(screen.getByText(t("issue.notFound.body"))).toBeTruthy();
    const asked = index.calls.filter((call) => call.method === "resolveRef");
    expect(asked.length).toBeGreaterThan(0);
    expect(
      asked.every((call) => (call.input as { ref: string }).ref === "SEC-7"),
    ).toBe(true);
    expect(await screen.findByText("Fix the login page")).toBeTruthy();
    expect(screen.queryByText(/SEC-7 was deleted/)).toBeNull();
  });
});
