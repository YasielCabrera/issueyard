// @vitest-environment happy-dom
// The New ticket dialog and its initiative (09 "Tickets and projects"): creating
// links the final project to an initiative that doesn't list it, and the
// calendar's day prefill fills the dates.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  OPS,
  TL,
  workspace,
  workspaceDataOf,
} from "../../../tests/views/fixture.js";
import { InitiativesApiProvider } from "../initiatives/api.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "../initiatives/testing/fake-initiatives-api.js";
import type { AttachmentService } from "./attachments.js";
import { NewTicketDialog, type NewTicketPrefill } from "./new-ticket-dialog.js";
import { TicketWriterProvider, type TicketWriter } from "./writer.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

function setup(prefill: NewTicketPrefill) {
  const api = new FakeInitiativesApi();
  api.rows = [
    initiativeRow({ id: "other", title: "Platform", projectIds: [OPS.id] }),
    initiativeRow({ id: "linked", title: "Launch", projectIds: [TL.id] }),
  ];
  const executed: { documentId: string; types: string[] }[] = [];
  const created: { input: unknown }[] = [];
  const writer: TicketWriter = {
    newTicketId: () => Promise.resolve("new-1"),
    createTicket: (input) => {
      created.push({ input: input.actions[0].input });
      return Promise.resolve();
    },
    execute: (documentId, actions) => {
      executed.push({ documentId, types: actions.map((a) => a.type) });
      return Promise.resolve();
    },
    moveNode: () => Promise.resolve(),
  };
  const data = workspaceDataOf(workspace);
  render(
    <WorkspaceProvider data={data}>
      <TicketWriterProvider writer={writer}>
        <InitiativesApiProvider api={api}>
          <TooltipProvider>
            <NewTicketDialog
              open
              onOpenChange={() => undefined}
              prefill={prefill}
              workspace={data.workspace}
              projects={data.projects}
              tickets={[]}
              driveId="drive"
              folders={new Map()}
              me={data.me}
              role="owner"
              writer={writer}
              service={{ available: false } as unknown as AttachmentService}
              onCreated={vi.fn()}
            />
          </TooltipProvider>
        </InitiativesApiProvider>
      </TicketWriterProvider>
    </WorkspaceProvider>,
  );
  return { executed, created };
}

describe("the new-ticket dialog", () => {
  // AC 09-13
  it("links the project to an initiative that doesn't list it once the ticket exists", async () => {
    const h = setup({ projectId: TL.id, initiativeId: "other" });
    await userEvent.type(
      screen.getByLabelText(t("ticket.title")),
      "From the dialog{Enter}",
    );
    await waitFor(() => expect(h.executed).toHaveLength(1));
    expect(h.created).toHaveLength(1);
    expect(h.executed[0]).toEqual({
      documentId: "other",
      types: ["ADD_INITIATIVE_PROJECT"],
    });
  });

  // AC 09-13
  it("adds nothing when the initiative already lists the project", async () => {
    const h = setup({ projectId: TL.id, initiativeId: "linked" });
    await userEvent.type(
      screen.getByLabelText(t("ticket.title")),
      "Already linked{Enter}",
    );
    await waitFor(() => expect(h.created).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.executed).toEqual([]);
  });

  // 06 "Calendar"
  it("starts with the day a calendar's + names in the date field", async () => {
    const h = setup({ projectId: TL.id, dueDate: "2026-12-24" });
    await userEvent.type(
      screen.getByLabelText(t("ticket.title")),
      "On the 24th{Enter}",
    );
    await waitFor(() => expect(h.created).toHaveLength(1));
    expect(h.created[0].input).toMatchObject({
      startDate: null,
      dueDate: "2026-12-24",
    });
  });
});
