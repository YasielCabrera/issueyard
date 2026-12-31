// @vitest-environment happy-dom
// The last project opened lives in the account (03 "Account preferences"),
// so `/$workspace` opens it on every device (12 §6).
import { waitFor } from "@testing-library/react";
import {
  ProjectScreen,
  WorkspaceHome,
} from "../../ui/screens/views/screens.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { account, OPS } from "./fixture.js";
import { renderView, setupViews } from "./harness.js";
import { reactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

setupViews();

describe("the last project", () => {
  it("opens the project stored in the account on /$workspace", async () => {
    reactor.accounts = [account({ lastProject: { "workspace-1": OPS.id } })];
    const { router } = renderView({
      index: new FakeIndexApi(),
      path: "/acme",
      around: () => <WorkspaceHome />,
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/OPS"),
    );
  });

  it("stores the project opened in the account, not on the device", async () => {
    reactor.accounts = [account()];
    renderView({
      index: new FakeIndexApi(),
      path: "/acme/OPS",
      around: () => <ProjectScreen projectKey="OPS" />,
    });
    await waitFor(() =>
      expect(reactor.writes.at(-1)).toMatchObject({
        documentId: "account-1",
        actions: [
          {
            type: "SET_PREFERENCE",
            input: {
              key: "lastProject",
              scope: "workspace-1",
              value: JSON.stringify(OPS.id),
            },
          },
        ],
      }),
    );
    expect(localStorage.length).toBe(0);
  });
});
