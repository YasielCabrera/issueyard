// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Toaster } from "../../components/ui/sonner.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  OPS,
  IY as TL_PROJECT,
  workspace as views,
  workspaceDataOf,
} from "../../../tests/views/fixture.js";
import { renderInRouter } from "../testing/render.js";
import { TicketWriterProvider, type TicketWriter } from "../ticket/writer.js";
import { InitiativesApiProvider } from "./api.js";
import { InitiativePill, useLinkInitiativeProject } from "./new-ticket-pill.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "./testing/fake-initiatives-api.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const IY = TL_PROJECT.id;

function setup() {
  const api = new FakeInitiativesApi();
  api.rows = [
    initiativeRow({
      id: "linked",
      title: "Launch",
      status: "ACTIVE",
      projectIds: [IY],
    }),
    initiativeRow({
      id: "other",
      title: "Platform",
      status: "PLANNED",
      projectIds: [OPS.id],
    }),
  ];
  const execute = vi.fn(() => Promise.resolve());
  const writer = { execute } as unknown as TicketWriter;
  // Stands in for the New ticket dialog: it keeps the draft, and on create
  // links the final project.
  function Dialog(props: { projectId: string }) {
    const [value, setValue] = useState<string | null>(null);
    const link = useLinkInitiativeProject();
    return (
      <>
        <output aria-label="picked">{value}</output>
        <InitiativePill
          projectId={props.projectId}
          value={value}
          onChange={setValue}
        />
        <button
          type="button"
          onClick={() => value && void link(value, props.projectId)}
        >
          create
        </button>
      </>
    );
  }
  const render = (projectId: string) =>
    renderInRouter(
      <WorkspaceProvider data={workspaceDataOf(views)}>
        <TicketWriterProvider writer={writer}>
          <InitiativesApiProvider api={api}>
            <Dialog projectId={projectId} />
          </InitiativesApiProvider>
        </TicketWriterProvider>
        <Toaster />
      </WorkspaceProvider>,
    );
  return { execute, render };
}

const pick = async (name: string) => {
  await userEvent.click(
    await screen.findByRole("button", { name: t("initiatives.pill.label") }),
  );
  await userEvent.click(await screen.findByRole("option", { name }));
};

describe("the New ticket dialog's Initiative pill", () => {
  // AC 09-13
  it("links nothing when an initiative is picked, so cancelling leaves no stray link", async () => {
    const h = setup();
    h.render(IY);
    await pick("Platform");
    await waitFor(() =>
      expect(screen.getByLabelText("picked").textContent).toBe("other"),
    );
    expect(h.execute).not.toHaveBeenCalled();
  });

  // AC 09-13
  it("adds the final project to an initiative that doesn't list it when the ticket is created", async () => {
    const h = setup();
    h.render(IY);
    await pick("Platform");
    await waitFor(() =>
      expect(screen.getByLabelText("picked").textContent).toBe("other"),
    );
    await userEvent.click(screen.getByRole("button", { name: "create" }));
    await waitFor(() => expect(h.execute).toHaveBeenCalledTimes(1));
    expect(h.execute).toHaveBeenCalledWith("other", [
      expect.objectContaining({
        type: "ADD_INITIATIVE_PROJECT",
        input: expect.objectContaining({ projectId: IY }) as unknown,
      }),
    ]);
    expect(
      await screen.findByText(
        t("initiatives.picker.linked", {
          project: TL_PROJECT.name,
          initiative: "Platform",
        }),
      ),
    ).toBeTruthy();
  });

  // AC 09-13
  it("adds nothing when the initiative already lists the project", async () => {
    const h = setup();
    h.render(IY);
    await pick("Launch");
    await waitFor(() =>
      expect(screen.getByLabelText("picked").textContent).toBe("linked"),
    );
    await userEvent.click(screen.getByRole("button", { name: "create" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.execute).not.toHaveBeenCalled();
  });
});
