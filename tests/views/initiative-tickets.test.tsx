// @vitest-environment happy-dom
// An initiative's Tickets tab (09 "Initiative detail"): New ticket opens with
// the initiative and its first linked project.
import { cleanup, configure, waitFor } from "@testing-library/react";
import { InitiativesApiProvider } from "../../ui/screens/initiatives/api.js";
import { InitiativeTickets } from "../../ui/screens/initiatives/tickets-tab.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "../../ui/screens/initiatives/testing/fake-initiatives-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { viewPrefill } from "../../ui/screens/ticket/prefill-source.js";
import { OPS, TL } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => {
  stubLayout();
  // The first render of a view is slow on a busy machine.
  configure({ asyncUtilTimeout: 10_000 });
});
afterEach(() => {
  cleanup();
  resetReactor();
});

describe("the Tickets tab of an initiative", () => {
  // AC 09-13
  it("opens New ticket in the initiative's first linked project, with the initiative", async () => {
    const api = new FakeInitiativesApi();
    api.rows = [initiativeRow({ id: "launch", projectIds: [OPS.id, TL.id] })];
    renderView({
      index: new FakeIndexApi(),
      scope: { kind: "workspace" },
      path: "/acme/initiatives/launch",
      screen: (
        <InitiativesApiProvider api={api}>
          <InitiativeTickets initiativeId="launch" />
        </InitiativesApiProvider>
      ),
    });
    await waitFor(() =>
      expect(viewPrefill(null)).toMatchObject({
        projectId: OPS.id,
        initiativeId: "launch",
      }),
    );
  });
});
