// @vitest-environment happy-dom
// The last project opened lives in the account (03 "Account preferences"),
// so `/$workspace` opens it on every device (12 §6).
import { cleanup, waitFor } from "@testing-library/react";
import { resetAccountSession } from "../../ui/lib/account.js";
import {
  ProjectScreen,
  WorkspaceHome,
} from "../../ui/screens/views/screens.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { ALICE, OPS } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
afterEach(() => {
  cleanup();
  resetReactor();
  resetAccountSession();
});

const account = (preferences: object) => ({
  header: { id: "account-1" },
  state: {
    global: { address: ALICE, preferences: JSON.stringify(preferences) },
  },
});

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
    reactor.accounts = [account({})];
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
