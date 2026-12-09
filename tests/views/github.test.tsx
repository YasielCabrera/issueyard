// @vitest-environment happy-dom
// GitHub in the views (06 "Selection and bulk edit", "Command palette"):
// one question for a gesture that closes GitHub issues, and GitHub issue refs in the palette.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { Toaster } from "../../ui/components/ui/sonner.js";
import { resetAccountSession } from "../../ui/lib/account.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { CommandLayer } from "../../ui/shell/command-palette.js";
import { useTicketList } from "../../ui/screens/views/data/use-ticket-list.js";
import { matchContext } from "../../ui/screens/views/model/filters.js";
import { clearGestures } from "../../ui/screens/views/undo/undo-stack.js";
import { useViewEdits } from "../../ui/screens/views/undo/use-view-edits.js";
import { t } from "../../ui/strings/index.js";
import { ALICE, TL, row, workspace } from "./fixture.js";
import { renderView, stubLayout } from "./harness.js";
import { reactor, resetReactor } from "./reactor-mock.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("./reactor-mock.js")).mockReactorBrowser(orig),
);

beforeAll(() => stubLayout());
beforeEach(() => {
  reactor.accounts = [
    {
      header: { id: "account-1" },
      state: { global: { address: ALICE, preferences: "{}" } },
    },
  ];
});
afterEach(() => {
  cleanup();
  resetReactor();
  resetAccountSession();
  clearGestures();
});

describe("GitHub in the views", () => {
  // AC 06-27
  it("asks once before three cards move to Done when one is GitHub-linked", async () => {
    const index = new FakeIndexApi();
    const plain = [row(), row()];
    const linked = row({ githubRepo: "acme/api", githubNumber: 12 });
    const rows = [...plain, linked];
    index.rows = rows;
    for (const item of rows) reactor.seed(item);
    let edits!: ReturnType<typeof useViewEdits>;
    function Host(props: {
      onEdits: (value: ReturnType<typeof useViewEdits>) => void;
    }) {
      const value = useViewEdits({
        data: workspace,
        list: useTicketList(null),
        scope: { kind: "project", projectId: TL.id },
      });
      useEffect(() => {
        props.onEdits(value);
      });
      return value.dialog;
    }
    render(
      <IndexApiProvider api={index}>
        <Host
          onEdits={(value) => {
            edits = value;
          }}
        />
        <Toaster />
      </IndexApiProvider>,
    );
    let done!: Promise<void>;
    act(() => {
      done = edits.bulk(rows, { kind: "status", value: "tl-done" });
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getAllByText(
        t("ticket.github.closes", { ref: "acme/api#12" }),
      ),
    ).toHaveLength(1);
    expect(reactor.writes).toHaveLength(0);
    fireEvent.click(within(dialog).getByText(t("ticket.github.stateContinue")));
    await act(() => done);
    await waitFor(() => expect(reactor.writes).toHaveLength(3));
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() => {
      done = edits.bulk(plain, { kind: "status", value: "tl-todo" });
    });
    await act(() => done);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // AC 06-27
  it("matches Assigned to me on the viewer's mapped GitHub login", () => {
    const context = matchContext(
      {
        ...workspace,
        viewer: ALICE,
        members: workspace.members.map((m) =>
          m.address === ALICE ? { ...m, githubLogin: "alice-gh" } : m,
        ),
      },
      { kind: "project", projectId: TL.id },
    );
    expect(context.viewerGithubLogins).toEqual(["alice-gh"]);
  });

  // AC 06-27
  it("shows the linked ticket first for acme/api#12 and its GitHub URL in the palette", async () => {
    const index = new FakeIndexApi();
    const wanted = row({
      title: "Linked ticket",
      githubRepo: "acme/api",
      githubNumber: 12,
    });
    const other = row({ title: "Mentions acme/api#12" });
    index.rows = [other, wanted];
    index.hits = [{ row: other, rank: 1, titleMarked: null }];
    renderView({
      index,
      around: (view) => (
        <>
          {view}
          <CommandLayer />
        </>
      ),
    });
    await screen.findByRole("button", { name: /Linked ticket/ });
    for (const typed of [
      "acme/api#12",
      "https://github.com/acme/api/issues/12",
    ]) {
      fireEvent.keyDown(window, { key: "k", ctrlKey: true, metaKey: true });
      const palette = await screen.findByRole("dialog");
      fireEvent.change(within(palette).getByRole("combobox"), {
        target: { value: typed },
      });
      await waitFor(() =>
        expect(within(palette).getAllByRole("option")[0].textContent).toContain(
          "Linked ticket",
        ),
      );
      fireEvent.keyDown(window, { key: "k", ctrlKey: true, metaKey: true });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });
});
