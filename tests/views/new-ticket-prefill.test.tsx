// @vitest-environment happy-dom
// The new-ticket dialog opened from a view (05 "Prefill"): the view's filters
// when its set matches all, then the board column `+` was clicked in.
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import type { TicketAction } from "../../ui/lib/workspace.js";
import { noAttachments } from "../../ui/screens/testing/ticket-harness.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { AttachmentServiceProvider } from "../../ui/screens/ticket/attachments.js";
import { NewTicketHost } from "../../ui/screens/ticket/new-ticket-host.js";
import {
  TicketWriterProvider,
  type TicketWriter,
} from "../../ui/screens/ticket/writer.js";
import { fixedBase } from "../../ui/screens/views/model/view-state.js";
import type { FilterSet } from "../../ui/screens/views/model/filters.js";
import { CommandLayer } from "../../ui/shell/command-palette.js";
import { t } from "../../ui/strings/index.js";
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
  localStorage.clear();
});

const condition = (field: string, values: unknown[], id = field) => ({
  id,
  field,
  op: "is",
  values,
});
const filtered = (match: "all" | "any", conditions: unknown[]) =>
  ({ version: 1, match, conditions }) as unknown as FilterSet;

/** Renders the TL board with `filters`, the dialog's host and the shell's shortcuts. */
function setup(filters: FilterSet) {
  const created: TicketAction[][] = [];
  const writer: TicketWriter = {
    newTicketId: () => Promise.resolve(`new-${created.length + 1}`),
    createTicket: (input) => {
      created.push(input.actions);
      return Promise.resolve();
    },
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  const index = new FakeIndexApi();
  index.rows = [
    row({ title: "Todo one" }),
    row({
      title: "Review one",
      statusId: "tl-review",
      statusCategory: "STARTED",
    }),
  ];
  const around = (view: ReactNode) => (
    <TicketWriterProvider writer={writer}>
      <AttachmentServiceProvider service={noAttachments}>
        <NewTicketHost>
          {view}
          <CommandLayer />
        </NewTicketHost>
      </AttachmentServiceProvider>
    </TicketWriterProvider>
  );
  const { router } = renderView({
    index,
    around,
    fixed: [
      {
        id: "all",
        label: "All",
        base: fixedBase("board"),
        fixedFilters: [filters],
      },
    ],
  });
  /** Creates a ticket from the open dialog and returns its INIT_TICKET input. */
  const create = async (title: string) => {
    const before = created.length;
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByPlaceholderText(
      t("ticket.new.titlePlaceholder"),
    );
    fireEvent.change(input, { target: { value: title } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(created).toHaveLength(before + 1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    return created.at(-1)![0].input as {
      priority: string;
      labelIds: string[];
      statusId: string;
    };
  };
  return { create, router };
}

const column = (status: string) =>
  screen
    .getAllByTestId("board-column")
    .find((c) => c.dataset.group === `status:${status}`)!;

describe("the new-ticket prefill in a view", () => {
  // AC 05-2
  it("takes priority and label from an all-match filter set, a clicked column's status over a status filter, and defaults for any-match", async () => {
    const { create, router } = setup(
      filtered("all", [
        condition("priority", ["HIGH"]),
        condition("labels", ["tl-bug"]),
        condition("status", ["tl-todo"]),
      ]),
    );
    await screen.findByRole("button", { name: /Review one/ });

    // N opens the dialog with the view's filters.
    fireEvent.keyDown(document.body, { key: "n" });
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ newTicket: "1" }),
    );
    expect(await create("From the filters")).toMatchObject({
      priority: "HIGH",
      labelIds: ["tl-bug"],
      statusId: "tl-todo",
    });

    // `+` on In Review sets that status, overriding the status filter.
    fireEvent.click(
      within(column("tl-review")).getByRole("button", {
        name: t("views.board.newTicket"),
      }),
    );
    expect(await create("From the column")).toMatchObject({
      priority: "HIGH",
      labelIds: ["tl-bug"],
      statusId: "tl-review",
    });
    cleanup();

    const any = setup(
      filtered("any", [
        condition("priority", ["HIGH"]),
        condition("labels", ["tl-bug"]),
      ]),
    );
    await screen.findByRole("button", { name: /Review one/ });
    fireEvent.keyDown(document.body, { key: "n" });
    expect(await any.create("Any match")).toMatchObject({
      priority: "NONE",
      labelIds: [],
      statusId: "tl-todo",
    });
  });
});
