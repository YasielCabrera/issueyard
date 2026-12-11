// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { InitiativeV1 } from "../../../document-models/index.js";
import { workspace } from "../../../tests/views/fixture.js";
import { reactor, resetReactor } from "../../../tests/views/reactor-mock.js";
import type { Dispatch } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, signed, issue } from "../testing/documents.js";
import { FakeDashboardsApi } from "../dashboards/testing/fake-dashboards-api.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { InitiativeDetail } from "./detail.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";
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

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  resetReactor();
});

const AT = "2026-12-01T10:00:00.000Z";
const { actions, reducer, utils } = InitiativeV1;

function initiative(input: Record<string, unknown> = {}): InitiativeDocument {
  const document = utils.createDocument();
  document.header.id = "i1";
  return reducer(
    document,
    signed(
      actions.initInitiative({
        title: "Launch",
        revisionId: "rev-1",
        projectIds: ["project-iy", "project-ops"],
        at: AT,
        ...input,
      }),
      ALICE,
    ),
  );
}

function setup(
  options: {
    document?: InitiativeDocument;
    path?: string;
    issues?: Parameters<typeof renderInitiatives>[0]["issues"];
    role?: "member" | "guest";
    feed?: FakeInitiativesApi["feed"];
  } = {},
) {
  const api = new FakeInitiativesApi();
  const document = options.document ?? initiative();
  api.rows = [
    initiativeRow({
      id: "i1",
      title: "Launch",
      status: "ACTIVE",
      targetDate: "2026-12-31",
      health: "AT_RISK",
      noHealth: null,
      elapsed: 0.5,
      projectIds: ["project-iy", "project-ops"],
      progress: progress({ total: 4, completed: 1, started: 2, canceled: 1 }),
    }),
  ];
  api.feed = options.feed ?? [];
  api.byProject = [
    { projectId: "project-iy", progress: progress({ total: 3, completed: 1 }) },
    { projectId: "project-ops", progress: progress({ total: 1, canceled: 1 }) },
  ];
  const index = new FakeIndexApi();
  const sent: InitiativeAction[] = [];
  let state = document;
  function Host() {
    const [current, set] = useState(document);
    const dispatch: Dispatch<InitiativeAction> = (
      list,
      onErrors,
      onSuccess,
    ) => {
      const rejected: Error[] = [];
      for (const action of Array.isArray(list) ? list : [list]) {
        sent.push(action);
        state = reducer(state, signed(action, ALICE));
        const last = state.operations.global.at(-1);
        if (last?.error) rejected.push(new Error(last.error));
      }
      set(state);
      if (rejected.length) onErrors?.(rejected);
      onSuccess?.(state, { rejected });
    };
    return <InitiativeDetail document={current} dispatch={dispatch} />;
  }
  const dashboards = new FakeDashboardsApi();
  dashboards.burn = {
    ...dashboards.burn,
    days: [
      { date: "2026-11-29", scope: 4, started: 1, completed: 0 },
      { date: "2026-11-30", scope: 4, started: 2, completed: 1 },
    ],
  };
  const view = renderInitiatives({
    ui: <Host />,
    api,
    index,
    dashboards,
    issues: options.issues,
    path: options.path ?? "/acme/initiatives/i1",
    data: options.role ? { ...workspace, role: options.role } : undefined,
  });
  return { ...view, api, index, sent, document: () => state };
}

describe("the initiative detail", () => {
  it("shows the title, the pills and the health badge, and renames inline", async () => {
    const h = setup();
    const title = await screen.findByLabelText<HTMLInputElement>(
      t("initiatives.detail.titleLabel"),
    );
    expect(title.value).toBe("Launch");
    expect(
      screen.getByLabelText<HTMLSelectElement>(t("initiatives.detail.status"))
        .value,
    ).toBe("PLANNED");
    await screen.findByText(t("initiatives.health.AT_RISK"));
    fireEvent.change(title, { target: { value: "  Launch v2 " } });
    fireEvent.blur(title);
    await waitFor(() =>
      expect(h.document().state.global.title).toBe("Launch v2"),
    );
  });

  it("changes the status, priority and owner from the pills", async () => {
    const h = setup();
    fireEvent.change(
      await screen.findByLabelText(t("initiatives.detail.status")),
      { target: { value: "ACTIVE" } },
    );
    fireEvent.change(screen.getByLabelText(t("initiatives.detail.priority")), {
      target: { value: "HIGH" },
    });
    fireEvent.change(screen.getByLabelText(t("initiatives.detail.owner")), {
      target: { value: BOB },
    });
    await waitFor(() =>
      expect(h.document().state.global).toMatchObject({
        status: "ACTIVE",
        priority: "HIGH",
        ownerAddress: BOB,
      }),
    );
    // The select names the owner; the avatar beside it adds no second name.
    const owner = screen.getByLabelText(t("initiatives.detail.owner"));
    const outside = [...owner.closest("label")!.childNodes]
      .filter((node) => node !== owner)
      .map((node) => node.textContent)
      .join("");
    expect(outside).toBe("");
  });

  it("sets a date on blur or Enter, not on every keystroke", async () => {
    const h = setup();
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.detail.dates"),
      }),
    );
    const start = await screen.findByLabelText<HTMLInputElement>(
      t("initiatives.detail.start"),
    );
    const dates = () =>
      h.sent.filter((action) => action.type === "SET_INITIATIVE_DATES");
    fireEvent.change(start, { target: { value: "2026-12-02" } });
    fireEvent.change(start, { target: { value: "2026-12-03" } });
    expect(dates()).toHaveLength(0);
    fireEvent.blur(start);
    await waitFor(() => expect(dates()).toHaveLength(1));
    expect(h.document().state.global.startDate).toBe("2026-12-03");
    const target = screen.getByLabelText<HTMLInputElement>(
      t("initiatives.detail.target"),
    );
    fireEvent.change(target, { target: { value: "2026-12-20" } });
    expect(dates()).toHaveLength(1);
    fireEvent.keyDown(target, { key: "Enter" });
    await waitFor(() => expect(dates()).toHaveLength(2));
    fireEvent.blur(target);
    expect(dates()).toHaveLength(2);
  });

  it("opens on Overview and puts the tab in the URL", async () => {
    const h = setup();
    await screen.findByLabelText(t("issue.description.label"));
    expect(
      screen
        .getByRole("tab", { name: t("initiatives.detail.overview") })
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("tab", { name: t("initiatives.detail.progress") }),
    );
    await waitFor(() =>
      expect(h.router.state.location.search).toMatchObject({ tab: "progress" }),
    );
  });

  // AC 09-20
  it("shows the Progress tab after a reload on ?tab=progress", async () => {
    setup({ path: "/acme/initiatives/i1?tab=progress" });
    await screen.findByText(t("initiatives.progress.byProject"));
    expect(
      screen
        .getByRole("tab", { name: t("initiatives.detail.progress") })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByLabelText(t("issue.description.label"))).toBeNull();
  });

  describe("Progress", () => {
    it("shows the status bar, a row per linked project, the time frame meter and the burn-up", async () => {
      const feed = Array.from({ length: 25 }, (_, i) => ({
        id: `f${i}`,
        issueId: `t${i}`,
        issueKey: `IY-${i}`,
        issueTitle: `Issue ${i}`,
        type: "status_changed",
        family: "STATUS",
        actor: { kind: "HUMAN", address: ALICE, agentId: null, label: null },
        at: AT,
        summary: {},
      }));
      const view = setup({ path: "/acme/initiatives/i1?tab=progress", feed });
      await screen.findByText("IY-0 Issue 0");
      expect(
        screen.getByRole("img", {
          name: t("initiatives.progress.total", { total: 4 }),
        }),
      ).toBeTruthy();
      const rows = document.querySelectorAll("[data-project]");
      expect([...rows].map((row) => row.getAttribute("data-project"))).toEqual([
        "project-iy",
        "project-ops",
      ]);
      expect(rows[0].textContent).toContain("Issueyard");
      expect(rows[0].textContent).toContain("33%");
      expect(document.querySelector("[data-meter-fill]")?.className).toContain(
        "bg-health-at-risk",
      );
      expect(
        await screen.findByRole("img", { name: t("dashboards.burnup.label") }),
      ).toBeTruthy();
      expect(view.dashboards.callsOf("burnup")[0].input).toMatchObject({
        source: { kind: "INITIATIVE", initiativeId: "i1" },
      });
      expect(document.querySelectorAll("[data-activity] li")).toHaveLength(20);
    });
  });

  describe("updates", () => {
    it("posts an update, shows it newest first and lets its author edit and delete it", async () => {
      const h = setup();
      const composer = await screen.findByLabelText(
        t("initiatives.updates.composer"),
      );
      fireEvent.change(composer, { target: { value: "  Going well  " } });
      await userEvent.click(
        screen.getByRole("button", { name: t("initiatives.updates.post") }),
      );
      await screen.findByText("Going well");
      expect(h.document().state.global.updates[0]).toMatchObject({
        body: "Going well",
      });
      expect(
        document.querySelector("[data-updates=latest]")?.textContent,
      ).toContain("Going well");

      fireEvent.change(
        screen.getByLabelText(t("initiatives.updates.composer")),
        { target: { value: "Second" } },
      );
      await userEvent.click(
        screen.getByRole("button", { name: t("initiatives.updates.post") }),
      );
      await waitFor(() =>
        expect(
          document.querySelector("[data-updates=latest]")?.textContent,
        ).toContain("Second"),
      );
      expect(
        document.querySelector("[data-updates=earlier]")?.textContent,
      ).toContain("Going well");

      const [editLatest] = screen.getAllByRole("button", {
        name: t("initiatives.updates.edit"),
      });
      await userEvent.click(editLatest);
      const field = screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: t("initiatives.updates.edit"),
      });
      fireEvent.change(field, { target: { value: "Second, edited" } });
      await userEvent.click(
        screen.getByRole("button", { name: t("initiatives.updates.save") }),
      );
      await screen.findByText(t("initiatives.updates.edited"));

      await userEvent.click(
        screen.getAllByRole("button", {
          name: t("initiatives.updates.delete"),
        })[0],
      );
      await waitFor(() =>
        expect(h.document().state.global.updates).toHaveLength(1),
      );
    });

    it("offers edit and delete only on one's own updates", async () => {
      const document = reducer(
        initiative(),
        signed(
          actions.addInitiativeUpdate({
            id: "u1",
            body: "Bob's update",
            at: AT,
          }),
          BOB,
        ),
      );
      setup({ document });
      await screen.findByText("Bob's update");
      expect(
        screen.queryByRole("button", { name: t("initiatives.updates.edit") }),
      ).toBeNull();
    });

    it("hides the composer from a guest", async () => {
      setup({ role: "guest" });
      await screen.findByLabelText(t("initiatives.detail.titleLabel"));
      expect(
        screen.queryByLabelText(t("initiatives.updates.composer")),
      ).toBeNull();
    });
  });

  describe("removing a project", () => {
    const linked = (
      id: string,
      projectId: string,
      initiativeId: string | null,
    ) => {
      const doc = issue({ id, projectId });
      doc.state.global.initiativeId = initiativeId;
      return doc;
    };

    it("says how many issues stay linked and unlinks the project only", async () => {
      const h = setup({
        issues: [
          linked("t1", "project-ops", "i1"),
          linked("t2", "project-ops", "i1"),
          linked("t3", "project-ops", null),
          linked("t4", "project-iy", "i1"),
        ],
      });
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.detail.projects"),
        }),
      );
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.detail.removeProject", { name: "Operations" }),
        }),
      );
      expect(
        await screen.findByText(
          t("initiatives.removeProject.body", { count: 2 }),
        ),
      ).toBeTruthy();
      await userEvent.click(
        screen.getByRole("button", {
          name: t("initiatives.removeProject.confirm"),
        }),
      );
      await waitFor(() =>
        expect(h.document().state.global.projectIds).toEqual(["project-iy"]),
      );
      expect(reactor.writes).toHaveLength(0);
    });

    it("also unlinks the project's issues on request", async () => {
      const h = setup({
        issues: [
          linked("t1", "project-ops", "i1"),
          linked("t2", "project-ops", "i1"),
          linked("t4", "project-iy", "i1"),
        ],
      });
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.detail.projects"),
        }),
      );
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.detail.removeProject", { name: "Operations" }),
        }),
      );
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.removeProject.alsoIssues", { count: 2 }),
        }),
      );
      await waitFor(() => expect(reactor.writes).toHaveLength(2));
      expect(reactor.writes.map((w) => w.documentId).sort()).toEqual([
        "t1",
        "t2",
      ]);
      expect(reactor.writes[0].actions[0]).toMatchObject({
        type: "SET_INITIATIVE",
        input: { initiativeId: null },
      });
      expect(h.document().state.global.projectIds).toEqual(["project-iy"]);
    });

    it("links another project from the pill", async () => {
      const document = initiative({ projectIds: ["project-iy"] });
      const h = setup({ document });
      await userEvent.click(
        await screen.findByRole("button", {
          name: t("initiatives.detail.projects"),
        }),
      );
      fireEvent.change(
        await screen.findByLabelText(t("initiatives.detail.addProject")),
        { target: { value: "project-ops" } },
      );
      await waitFor(() =>
        expect(h.document().state.global.projectIds).toEqual([
          "project-iy",
          "project-ops",
        ]),
      );
    });
  });

  it("deletes the initiative after a confirmation and returns to the list", async () => {
    const h = setup();
    await userEvent.click(
      await screen.findByRole("button", { name: t("initiatives.detail.menu") }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: t("initiatives.detail.delete"),
      }),
    );
    expect(
      await screen.findByText(t("initiatives.detail.deleteBody", { count: 4 })),
    ).toBeTruthy();
    act(() => {
      fireEvent.click(
        screen.getByRole("button", {
          name: t("initiatives.detail.deleteConfirm"),
        }),
      );
    });
    await waitFor(() =>
      expect(h.index.calls.at(-1)).toMatchObject({
        method: "deleteWorkspaceDocument",
      }),
    );
    await waitFor(() =>
      expect(h.router.state.location.pathname).toBe("/acme/initiatives"),
    );
  });
});
