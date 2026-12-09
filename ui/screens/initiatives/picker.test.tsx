// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { project, ticket, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import type { PropertyProps } from "../ticket/properties.js";
import type { TicketScope } from "../ticket/scope.js";
import { Toaster } from "../../components/ui/sonner.js";
import { InitiativesApiProvider } from "./api.js";
import { InitiativePicker } from "./initiative-picker.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "./testing/fake-initiatives-api.js";
import { InitiativeProperty } from "./ticket-initiative.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

function world() {
  const api = new FakeInitiativesApi();
  api.rows = [
    initiativeRow({
      id: "linking",
      title: "Launch",
      status: "ACTIVE",
      projectIds: ["project-a"],
    }),
    initiativeRow({
      id: "other",
      title: "Platform",
      status: "PLANNED",
      projectIds: ["project-b"],
    }),
    initiativeRow({ id: "done", title: "Finished", status: "COMPLETED" }),
    initiativeRow({ id: "off", title: "Dropped", status: "CANCELED" }),
  ];
  return api;
}

describe("the initiative picker", () => {
  it("lists the initiatives that link the project first, then the others, and leaves out finished ones", async () => {
    const api = world();
    renderInRouter(
      <InitiativesApiProvider api={api}>
        <InitiativePicker
          workspaceId="w"
          projectId="project-a"
          value={null}
          onChange={() => undefined}
        />
      </InitiativesApiProvider>,
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Launch",
      "Platform",
    ]);
    const groups = screen
      .getAllByRole("group")
      .map((group) => group.getAttribute("aria-labelledby"));
    expect(groups).toHaveLength(2);
    expect(screen.getByText(t("initiatives.picker.linking"))).toBeTruthy();
    expect(screen.getByText(t("initiatives.picker.other"))).toBeTruthy();
  });

  // AC 09-13
  it("reports that an initiative that doesn't list the project needs it added", async () => {
    const onChange = vi.fn();
    renderInRouter(
      <InitiativesApiProvider api={world()}>
        <InitiativePicker
          workspaceId="w"
          projectId="project-a"
          value={null}
          onChange={onChange}
        />
      </InitiativesApiProvider>,
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Launch" }),
    );
    expect(onChange).toHaveBeenLastCalledWith("linking", false, "Launch");
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Platform" }),
    );
    expect(onChange).toHaveBeenLastCalledWith("other", true, "Platform");
  });

  it("keeps a finished initiative as the current value and offers to clear it", async () => {
    const onChange = vi.fn();
    renderInRouter(
      <InitiativesApiProvider api={world()}>
        <InitiativePicker
          workspaceId="w"
          projectId="project-a"
          value="done"
          onChange={onChange}
        />
      </InitiativesApiProvider>,
    );
    const trigger = await screen.findByRole("button", {
      name: t("initiatives.picker.label"),
    });
    await waitFor(() => expect(trigger.textContent).toContain("Finished"));
    await userEvent.click(trigger);
    await userEvent.click(
      await screen.findByRole("option", {
        name: t("initiatives.picker.remove"),
      }),
    );
    expect(onChange).toHaveBeenCalledWith(null, false);
  });
});

describe("the initiative picker's lookups", () => {
  const open = async () =>
    userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );

  it("shows No initiative for a deleted or unreadable initiative, and a neutral state while it looks", async () => {
    const api = world();
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = api.list.bind(api);
    api.list = (input) =>
      input.ids ? gate.then(() => list(input)) : list(input);
    renderInRouter(
      <InitiativesApiProvider api={api}>
        <InitiativePicker
          workspaceId="w"
          projectId="project-a"
          value="deleted"
          onChange={() => undefined}
        />
      </InitiativesApiProvider>,
    );
    const trigger = await screen.findByRole("button", {
      name: t("initiatives.picker.label"),
    });
    expect(trigger.textContent).toBe(t("initiatives.picker.loading"));
    release();
    await waitFor(() =>
      expect(trigger.textContent).toBe(t("initiatives.picker.none")),
    );
    expect(trigger.textContent).not.toBe(t("initiatives.picker.unknown"));
  });

  it("offers every initiative, past the first page of 100", async () => {
    const api = new FakeInitiativesApi();
    api.rows = Array.from({ length: 130 }, (_, i) =>
      initiativeRow({
        id: `i${i}`,
        title: `Initiative ${String(i).padStart(3, "0")}`,
        status: "ACTIVE",
      }),
    );
    renderInRouter(
      <InitiativesApiProvider api={api}>
        <InitiativePicker
          workspaceId="w"
          projectId="project-a"
          value={null}
          onChange={() => undefined}
        />
      </InitiativesApiProvider>,
    );
    await open();
    expect(
      await screen.findByRole("option", { name: "Initiative 129" }),
    ).toBeTruthy();
    expect(api.calls.filter((call) => call.after)).toHaveLength(1);
  });
});

describe("the ticket's Initiative property", () => {
  function setup(features = { initiatives: true }) {
    const iy = project({ key: "IY" });
    iy.state.global.features.initiatives = features.initiatives;
    const tk = ticket({ projectId: iy.header.id, number: 7 });
    const execute = vi.fn(() => Promise.resolve());
    const edit = vi.fn(() => Promise.resolve());
    const scope = {
      ticket: tk,
      project: iy,
      projects: [iy],
      tickets: [tk],
      workspace: workspace(),
      role: "member",
      me: "0xa11ce00000000000000000000000000000000001",
      writer: { execute },
    } as unknown as TicketScope;
    const api = world();
    api.rows[0].projectIds = [iy.header.id];
    renderInRouter(
      <InitiativesApiProvider api={api}>
        <InitiativeProperty
          scope={scope}
          edit={{ edit } as unknown as PropertyProps["edit"]}
          layout="rows"
        />
        <Toaster />
      </InitiativesApiProvider>,
    );
    return { execute, edit, iy };
  }

  // AC 09-13
  it("adds the ticket's project to an initiative that doesn't list it, then sets the initiative", async () => {
    const { execute, edit, iy } = setup();
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Platform" }),
    );
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledWith("other", [
      expect.objectContaining({
        type: "ADD_INITIATIVE_PROJECT",
        input: expect.objectContaining({ projectId: iy.header.id }) as unknown,
      }),
    ]);
    expect(edit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "SET_INITIATIVE",
        input: expect.objectContaining({ initiativeId: "other" }) as unknown,
      }),
    );
    expect(
      await screen.findByText(
        t("initiatives.picker.linked", {
          project: iy.state.global.name,
          initiative: "Platform",
        }),
      ),
    ).toBeTruthy();
  });

  it("only sets the initiative when it already lists the project", async () => {
    const { execute, edit } = setup();
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("initiatives.picker.label"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Launch" }),
    );
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(execute).not.toHaveBeenCalled();
  });

  it("is hidden while the project's initiatives are off", async () => {
    setup({ initiatives: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      screen.queryByRole("button", { name: t("initiatives.picker.label") }),
    ).toBeNull();
  });
});
