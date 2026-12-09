// @vitest-environment happy-dom
// Escape in the side panel (05 "Editing", "Issue detail layout"): in the
// title it reverts the edit and leaves the field; the next Escape, with
// focus out of the field, closes the panel.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { TooltipProvider } from "../../ui/components/ui/tooltip.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { WorkspaceProvider } from "../../ui/lib/workspace-context.js";
import type { IssueAction, WorkspaceData } from "../../ui/lib/workspace.js";
import {
  ALICE,
  project,
  issue,
  workspace,
} from "../../ui/screens/testing/documents.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { IssuePanelHost } from "../../ui/screens/issue/issue-panel.js";
import { t } from "../../ui/strings/index.js";
import { resetReactor } from "../views/reactor-mock.js";

const dispatched: IssueAction[] = [];

vi.mock("@powerhousedao/reactor-browser", async (orig) => {
  const base = await (
    await import("../views/reactor-mock.js")
  ).mockReactorBrowser(orig);
  return {
    ...base,
    useDispatch: (document: unknown) => [
      document,
      (actions: IssueAction | IssueAction[]) => {
        dispatched.push(...(Array.isArray(actions) ? actions : [actions]));
      },
    ],
    useDocumentOperations: () => ({
      operations: [],
      hasNextPage: false,
      isLoading: false,
      fetchNextPage: () => undefined,
    }),
  };
});

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  resetReactor();
  dispatched.length = 0;
});

function renderPanel() {
  const iy = project({ key: "IY" });
  const document = issue({
    projectId: iy.header.id,
    number: 1,
    title: "Fix login redirect",
  });
  const ws = workspace();
  const data: WorkspaceData = {
    driveId: "drive",
    slug: "acme",
    workspace: ws,
    projects: [iy],
    issues: [document],
    plans: [],
    me: ALICE,
    role: "owner",
    roleFor: () => "owner",
    folders: new Map(),
  };
  const page = () => (
    <WorkspaceProvider data={data}>
      <IndexApiProvider api={new FakeIndexApi()}>
        <TooltipProvider>
          <IssuePanelHost />
        </TooltipProvider>
      </IndexApiProvider>
    </WorkspaceProvider>
  );
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "$", component: page }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/acme/IY?issue=IY-1"] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

const panel = () =>
  document.querySelector<HTMLElement>("[data-slot=issue-panel]");

describe("Escape in the panel's title", () => {
  it("reverts the title and leaves the field, and the next Escape closes the panel", async () => {
    const router = renderPanel();
    const title = await screen.findByLabelText<HTMLTextAreaElement>(
      t("issue.title"),
    );
    await userEvent.click(title);
    await userEvent.type(title, " now");
    expect(title.value).toBe("Fix login redirect now");

    await userEvent.keyboard("{Escape}");
    expect(title.value).toBe("Fix login redirect");
    expect(document.activeElement).not.toBe(title);
    expect(panel()).not.toBeNull();
    expect(dispatched.filter((a) => a.type === "SET_TITLE")).toEqual([]);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(panel()).toBeNull());
    expect(
      new URLSearchParams(router.state.location.searchStr).get("issue"),
    ).toBeNull();
    expect(dispatched.filter((a) => a.type === "SET_TITLE")).toEqual([]);
  });

  it("still commits the title on Enter", async () => {
    renderPanel();
    const title = await screen.findByLabelText(t("issue.title"));
    await userEvent.click(title);
    await userEvent.type(title, " now{Enter}");
    expect(dispatched.filter((a) => a.type === "SET_TITLE")).toMatchObject([
      { input: { title: "Fix login redirect now" } },
    ]);
  });
});
