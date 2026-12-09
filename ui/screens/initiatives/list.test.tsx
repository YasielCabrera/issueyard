// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { reactor, resetReactor } from "../../../tests/views/reactor-mock.js";
import { t } from "../../strings/index.js";
import { resetAccountSession } from "../../lib/account.js";
import { InitiativesList, resetInitiativesSession } from "./list.js";
import {
  FakeInitiativesApi,
  initiativeRow,
  progress,
} from "./testing/fake-initiatives-api.js";
import { renderInitiatives } from "../../../tests/harness/i/render.js";

vi.mock("@powerhousedao/reactor-browser", async (orig) =>
  (await import("../../../tests/views/reactor-mock.js")).mockReactorBrowser(
    orig,
  ),
);

afterEach(() => {
  cleanup();
  resetReactor();
  resetAccountSession();
  resetInitiativesSession();
});

const ALICE = "0xa11ce00000000000000000000000000000000001";

const account = (preferences: Record<string, unknown>) => ({
  header: { id: "account-1" },
  state: {
    global: { address: ALICE, preferences: JSON.stringify(preferences) },
  },
});

function world() {
  const api = new FakeInitiativesApi();
  api.rows = [
    initiativeRow({ id: "a1", title: "Ship v2", status: "ACTIVE" }),
    initiativeRow({ id: "p1", title: "Plan Q1", status: "PLANNED" }),
    initiativeRow({ id: "p2", title: "Plan Q2", status: "PLANNED" }),
    initiativeRow({ id: "c1", title: "Old goal", status: "COMPLETED" }),
    initiativeRow({ id: "x1", title: "Dropped", status: "CANCELED" }),
  ];
  return api;
}

const selected = () =>
  screen
    .getAllByRole("tab")
    .find((tab) => tab.getAttribute("aria-selected") === "true");

describe("the initiatives list", () => {
  // AC 09-20
  it("opens on the tab last used in the workspace", async () => {
    reactor.accounts = [
      account({ "initiatives.lastTab": { "workspace-1": "planned" } }),
    ];
    const api = world();
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Plan Q1");
    expect(selected()?.getAttribute("data-tab")).toBe("planned");
    expect(screen.queryByText("Ship v2")).toBeNull();
    expect(api.calls.at(-1)?.status).toEqual(["PLANNED"]);
  });

  // AC 09-20
  it("opens on the tab of ?status=, over the last one used", async () => {
    reactor.accounts = [
      account({ "initiatives.lastTab": { "workspace-1": "planned" } }),
    ];
    const api = world();
    renderInitiatives({
      ui: <InitiativesList />,
      api,
      path: "/acme/initiatives?status=completed",
    });
    await screen.findByText("Old goal");
    expect(selected()?.getAttribute("data-tab")).toBe("completed");
    expect(screen.queryByText("Plan Q1")).toBeNull();
  });

  it("opens on the first non-empty of Active, Planned, Proposed and All", async () => {
    reactor.accounts = [account({})];
    const api = world();
    api.rows = api.rows.filter((row) => row.status !== "ACTIVE");
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Plan Q1");
    expect(selected()?.getAttribute("data-tab")).toBe("planned");
  });

  it("shows a count per tab and Canceled only under All", async () => {
    reactor.accounts = [account({})];
    const api = world();
    renderInitiatives({
      ui: <InitiativesList />,
      api,
      path: "/acme/initiatives?status=all",
    });
    await screen.findByText("Dropped");
    const label = (name: string) =>
      screen.getByRole("tab", {
        name: new RegExp(t(`initiatives.tab.${name}` as never)),
      });
    expect(label("all").textContent).toContain("5");
    expect(label("planned").textContent).toContain("2");
    expect(label("completed").textContent).toContain("1");
    fireEvent.click(label("completed"));
    await waitFor(() => expect(screen.queryByText("Dropped")).toBeNull());
  });

  it("saves the tab it opens on, and the dragged tab order", async () => {
    reactor.accounts = [account({})];
    const api = world();
    const view = renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Ship v2");
    fireEvent.click(screen.getByRole("tab", { name: /Completed/ }));
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        status: "completed",
      }),
    );
    expect(view.router.state.location.pathname).toBe("/acme/initiatives");
    const written = reactor.writes.flatMap((w) => w.actions);
    expect(written.at(-1)).toMatchObject({
      type: "SET_PREFERENCE",
      input: { key: "initiatives.lastTab", scope: "workspace-1" },
    });
    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(type: string, value: string) {
        this.data[type] = value;
      },
      getData(type: string) {
        return this.data[type];
      },
    };
    fireEvent.dragStart(screen.getByRole("tab", { name: /Completed/ }), {
      dataTransfer,
    });
    fireEvent.drop(screen.getByRole("tab", { name: /^All/ }), { dataTransfer });
    await waitFor(() =>
      expect(reactor.writes.flatMap((w) => w.actions).at(-1)).toMatchObject({
        input: { key: "initiatives.tabOrder" },
      }),
    );
    const order = JSON.parse(
      (
        reactor.writes.flatMap((w) => w.actions).at(-1)!.input as {
          value: string;
        }
      ).value,
    ) as string[];
    expect(order[0]).toBe("completed");
  });

  // AC 09-20
  it("writes the last tab at most once a minute and keeps this session's value", async () => {
    reactor.accounts = [account({})];
    const api = world();
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Ship v2");
    const lastTabWrites = () =>
      reactor.writes
        .flatMap((w) => w.actions)
        .filter(
          (a) => (a.input as { key?: string }).key === "initiatives.lastTab",
        );
    fireEvent.click(screen.getByRole("tab", { name: /Completed/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Planned/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Completed/ }));
    await waitFor(() => expect(lastTabWrites()).toHaveLength(1));
    expect(lastTabWrites()).toHaveLength(1);
    cleanup();
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Old goal");
    expect(selected()?.getAttribute("data-tab")).toBe("completed");
  });

  it("orders the columns Name, Priority, Owner, Projects, Target, Progress, Health", async () => {
    reactor.accounts = [account({})];
    renderInitiatives({ ui: <InitiativesList />, api: world() });
    await screen.findByText("Ship v2");
    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(
      [
        "name",
        "priority",
        "owner",
        "projects",
        "target",
        "progress",
        "health",
      ].map((column) => t(`initiatives.col.${column}` as never)),
    );
  });

  it("drops the pages it appended when the first page reloads", async () => {
    reactor.accounts = [account({})];
    const api = new FakeInitiativesApi();
    api.rows = Array.from({ length: 60 }, (_, i) =>
      initiativeRow({
        id: `i${String(i).padStart(2, "0")}`,
        title: `Initiative ${String(i).padStart(2, "0")}`,
        status: "ACTIVE",
      }),
    );
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Initiative 00");
    fireEvent.click(
      screen.getByRole("button", { name: t("initiatives.loadMore") }),
    );
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(61));
    api.rows = api.rows.slice(5);
    api.emit();
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(51), {
      timeout: 4000,
    });
    expect(screen.queryByText("Initiative 00")).toBeNull();
    expect(screen.getByText("Initiative 05")).toBeTruthy();
  });

  it("sends one request for Load more however often it is clicked, and survives one that fails", async () => {
    reactor.accounts = [account({})];
    const api = new FakeInitiativesApi();
    api.rows = Array.from({ length: 60 }, (_, i) =>
      initiativeRow({
        id: `i${String(i).padStart(2, "0")}`,
        title: `Initiative ${i}`,
        status: "ACTIVE",
        progress: progress({ total: 2, completed: 1 }),
      }),
    );
    const list = api.list.bind(api);
    let failNext = true;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    api.list = async (input) => {
      if (!input.after) return list(input);
      await gate;
      if (failNext) {
        failNext = false;
        throw new Error("offline");
      }
      return list(input);
    };
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Initiative 0");
    const more = () =>
      screen.getByRole("button", { name: t("initiatives.loadMore") });
    fireEvent.click(more());
    fireEvent.click(more());
    await waitFor(() => expect(more().hasAttribute("disabled")).toBe(true));
    release();
    await waitFor(() => expect(more().hasAttribute("disabled")).toBe(false));
    expect(screen.getAllByRole("row")).toHaveLength(51);
    fireEvent.click(more());
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(61));
  });

  it("sorts by a header and pages 50 at a time", async () => {
    reactor.accounts = [account({})];
    const api = new FakeInitiativesApi();
    api.rows = Array.from({ length: 60 }, (_, i) =>
      initiativeRow({
        id: `i${String(i).padStart(2, "0")}`,
        title: `Initiative ${i}`,
        status: "ACTIVE",
        progress: progress({ total: 2, completed: 1 }),
      }),
    );
    renderInitiatives({ ui: <InitiativesList />, api });
    await screen.findByText("Initiative 0");
    expect(screen.getAllByRole("row")).toHaveLength(51);
    fireEvent.click(
      screen.getByRole("button", { name: t("initiatives.loadMore") }),
    );
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(61));
    fireEvent.click(
      screen.getByRole("button", {
        name: t("initiatives.sort", { column: t("initiatives.col.target") }),
      }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toMatchObject({
        sort: "TARGET",
        direction: "ASC",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: t("initiatives.sort", { column: t("initiatives.col.target") }),
      }),
    );
    await waitFor(() =>
      expect(api.calls.at(-1)).toMatchObject({ direction: "DESC" }),
    );
  });

  it("fills a row: projects up to three then +n, an overdue target, progress and a link", async () => {
    reactor.accounts = [
      account({ "initiatives.lastTab": { "workspace-1": "all" } }),
    ];
    const api = new FakeInitiativesApi();
    api.rows = [
      initiativeRow({
        id: "late",
        title: "Late goal",
        status: "ACTIVE",
        ownerAddress: ALICE,
        targetDate: "2020-01-01",
        projectIds: ["project-iy", "project-ops", "unreadable"],
        progress: progress({ total: 4, completed: 1, canceled: 0 }),
      }),
    ];
    renderInitiatives({ ui: <InitiativesList />, api });
    const row = (await screen.findByText("Late goal")).closest("tr")!;
    expect(row.textContent).toContain("IY");
    expect(row.textContent).toContain("OPS");
    expect(row.textContent).not.toContain("unreadable");
    expect(row.textContent).toContain("Alice");
    expect(row.querySelector("[data-overdue]")).not.toBeNull();
    expect(
      row.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow"),
    ).toBe("25");
    expect(screen.getByText("Late goal").getAttribute("href")).toBe(
      "/acme/initiatives/late",
    );
  });

  it("filters to a project and shows an empty state", async () => {
    reactor.accounts = [account({})];
    const api = world();
    renderInitiatives({
      ui: <InitiativesList projectId="project-iy" />,
      api,
      path: "/acme/IY/initiatives",
    });
    await screen.findByText(t("initiatives.empty.filtered"));
    expect(api.calls.every((call) => call.projectId === "project-iy")).toBe(
      true,
    );
  });
});
