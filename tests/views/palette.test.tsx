// @vitest-environment happy-dom
// The palette's Ticket actions and Recent sections (06 "Command palette").
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  resetSessionPrefs,
  throttled,
} from "../../ui/screens/views/prefs/account-prefs.js";
import { CommandLayer } from "../../ui/shell/command-palette.js";
import { t } from "../../ui/strings/index.js";
import { FakeIndex } from "./fake-index.js";
import { ALICE, row } from "./fixture.js";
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
  resetSessionPrefs();
});

const withPalette = (view: React.ReactNode) => (
  <>
    {view}
    <CommandLayer />
  </>
);

function openPalette() {
  fireEvent.keyDown(window, { key: "k", ctrlKey: true, metaKey: true });
  return screen.findByRole("dialog");
}

describe("ticket actions in the palette", () => {
  it("act on the selection, with a second list for a value and Backspace back", async () => {
    const index = new FakeIndex();
    const a = row({ title: "Alpha" });
    const b = row({ title: "Beta" });
    index.rows = [a, b];
    renderView({ index, around: withPalette });
    for (const name of [/Alpha/, /Beta/])
      fireEvent.click(await screen.findByRole("button", { name }), {
        ctrlKey: true,
      });
    const palette = await openPalette();
    expect(
      within(palette).getByText(
        t("palette.ticketActions", {
          target: t("views.bulk.count", { count: 2 }),
        }),
      ),
    ).toBeTruthy();
    fireEvent.click(within(palette).getByText(t("palette.action.priority")));
    const input = within(palette).getByRole("combobox");
    expect(within(palette).queryByText(t("palette.action.status"))).toBeNull();
    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.click(within(palette).getByText(t("palette.action.priority")));
    fireEvent.click(within(palette).getByText(t("priority.HIGH")));
    await waitFor(() =>
      expect(
        reactor.writes.map((w) => [w.documentId, w.actions[0].type]),
      ).toEqual([
        [a.id, "SET_PRIORITY"],
        [b.id, "SET_PRIORITY"],
      ]),
    );
  });

  it("act on the ticket open in the panel and list it under Recent", async () => {
    const index = new FakeIndex();
    const open = row({ title: "Opened" });
    index.rows = [open, row({ title: "Other" })];
    renderView({
      index,
      around: withPalette,
      path: `/acme/TL?ticket=${open.key}`,
    });
    await screen.findByRole("button", { name: /Other/ });
    const palette = await openPalette();
    expect(
      await within(palette).findByText(
        t("palette.ticketActions", { target: open.key! }),
      ),
    ).toBeTruthy();
    const recent = await within(palette).findByText(t("palette.recent"));
    expect(
      within(recent.closest("[cmdk-group]")!).getByText("Opened"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(reactor.writes.at(-1)).toMatchObject({
        documentId: "account-1",
        actions: [
          {
            type: "SET_PREFERENCE",
            input: {
              key: "recentTickets",
              scope: "workspace-1",
              itemId: open.id,
            },
          },
        ],
      }),
    );
  });
});

describe("navigation preferences", () => {
  it("are written at most once a minute per key, with the latest value", async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const send = (value: string) => () => {
      sent.push(value);
      return Promise.resolve();
    };
    throttled("lastProject:w", send("a"));
    throttled("lastProject:w", send("b"));
    throttled("lastProject:w", send("c"));
    expect(sent).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual(["a", "c"]);
    vi.useRealTimers();
  });
});
