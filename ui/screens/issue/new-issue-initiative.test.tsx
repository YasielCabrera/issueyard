// @vitest-environment happy-dom
// The New issue dialog and its initiative (09 "Issues and projects"): creating
// links the final project to an initiative that doesn't list it, and the
// calendar's day prefill fills the dates.
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Toaster } from "../../components/ui/sonner.js";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import {
  OPS,
  IY,
  workspace,
  workspaceDataOf,
} from "../../../tests/views/fixture.js";
import { InitiativesApiProvider } from "../initiatives/api.js";
import {
  FakeInitiativesApi,
  initiativeRow,
} from "../initiatives/testing/fake-initiatives-api.js";
import type { AttachmentService } from "./attachments.js";
import { NewIssueDialog, type NewIssuePrefill } from "./new-issue-dialog.js";
import { IssueWriterProvider, type IssueWriter } from "./writer.js";

function setup(prefill: NewIssuePrefill) {
  const api = new FakeInitiativesApi();
  api.rows = [
    initiativeRow({ id: "other", title: "Platform", projectIds: [OPS.id] }),
    initiativeRow({ id: "linked", title: "Launch", projectIds: [IY.id] }),
  ];
  const executed: { documentId: string; actions: unknown[] }[] = [];
  const created: { input: unknown }[] = [];
  const writer: IssueWriter = {
    newIssueId: () => Promise.resolve("new-1"),
    createIssue: (input) => {
      created.push({ input: input.actions[0].input });
      return Promise.resolve();
    },
    execute: (documentId, actions) => {
      executed.push({ documentId, actions });
      return Promise.resolve();
    },
  };
  const data = workspaceDataOf(workspace);
  render(
    <WorkspaceProvider data={data}>
      <IssueWriterProvider writer={writer}>
        <InitiativesApiProvider api={api}>
          <TooltipProvider>
            <NewIssueDialog
              open
              onOpenChange={() => undefined}
              prefill={prefill}
              workspace={data.workspace}
              projects={data.projects}
              issues={[]}
              driveId="drive"
              me={data.me}
              role="owner"
              writer={writer}
              service={{ available: false } as unknown as AttachmentService}
              onCreated={vi.fn()}
            />
          </TooltipProvider>
        </InitiativesApiProvider>
      </IssueWriterProvider>
      <Toaster />
    </WorkspaceProvider>,
  );
  return { executed, created };
}

describe("the new-issue dialog", () => {
  // AC 09-13
  it("links the project to an initiative that doesn't list it once the issue exists", async () => {
    const h = setup({ projectId: IY.id });
    await userEvent.click(
      await screen.findByRole("button", { name: t("initiatives.pill.label") }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Platform" }),
    );
    expect(h.executed).toEqual([]);
    await userEvent.type(
      screen.getByLabelText(t("issue.title")),
      "From the dialog{Enter}",
    );
    await waitFor(() => expect(h.executed).toHaveLength(1));
    expect(h.created).toHaveLength(1);
    expect(h.executed[0]).toEqual({
      documentId: "other",
      actions: [
        expect.objectContaining({
          type: "ADD_INITIATIVE_PROJECT",
          input: expect.objectContaining({ projectId: IY.id }) as unknown,
        }),
      ],
    });
    expect(
      await screen.findByText(
        t("initiatives.picker.linked", {
          project: IY.name,
          initiative: "Platform",
        }),
      ),
    ).toBeTruthy();
  });

  // AC 09-13
  it("adds nothing when the initiative already lists the project", async () => {
    const h = setup({ projectId: IY.id, initiativeId: "linked" });
    await userEvent.type(
      screen.getByLabelText(t("issue.title")),
      "Already linked{Enter}",
    );
    await waitFor(() => expect(h.created).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.executed).toEqual([]);
  });

  // 06 "Calendar"
  it("starts with the day a calendar's + names in the date field", async () => {
    const h = setup({ projectId: IY.id, dueDate: "2026-12-24" });
    await userEvent.type(
      screen.getByLabelText(t("issue.title")),
      "On the 24th{Enter}",
    );
    await waitFor(() => expect(h.created).toHaveLength(1));
    expect(h.created[0].input).toMatchObject({
      startDate: null,
      dueDate: "2026-12-24",
    });
  });
});
