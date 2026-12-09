// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import type { IssueAction } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, AT, apply, project, workspace } from "../testing/documents.js";
import { noAttachments } from "../testing/issue-harness.js";
import { NewIssueDialog, type NewIssuePrefill } from "./new-issue-dialog.js";
import type { IssueWriter } from "./writer.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

function setup(prefill: Partial<NewIssuePrefill>) {
  const iy = apply(Project, project({ key: "IY" }), [
    Project.actions.addRepository({
      repository: {
        id: "repo-1",
        host: "github.com",
        owner: "acme",
        name: "api",
        githubRepoId: 7,
        connectionId: "c1",
        syncMode: "TWO_WAY",
        intakeStatusId: "iy-backlog",
        importClosedSince: null,
        isDefault: true,
        publishNewIssues: true,
      },
      at: AT,
    }),
  ]);
  const created: IssueAction[][] = [];
  const writer: IssueWriter = {
    newIssueId: () => Promise.resolve("new-1"),
    createIssue: (input) => {
      created.push(input.actions);
      return Promise.resolve();
    },
    execute: () => Promise.resolve(),
    moveNode: () => Promise.resolve(),
  };
  render(
    <TooltipProvider>
      <NewIssueDialog
        open
        onOpenChange={() => undefined}
        prefill={{ projectId: iy.header.id, ...prefill }}
        workspace={workspace({
          members: [{ address: ALICE, handle: "alice" }],
        })}
        projects={[iy]}
        issues={[]}
        driveId="drive"
        folders={new Map()}
        me={ALICE}
        role="owner"
        writer={writer}
        service={noAttachments}
        onCreated={() => undefined}
      />
    </TooltipProvider>,
  );
  return { created };
}

const toggle = () =>
  screen.getByRole("switch", {
    name: t("issue.new.publish", { repo: "acme/api" }),
  });

describe("Publish in the new-issue dialog", () => {
  it("publishes to the default repository by default, with REQUEST_PUBLISH after INIT_ISSUE", async () => {
    const { created } = setup({});
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(t("issue.title")), "Ship it{Enter}");
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].map((action) => action.type)).toEqual([
      "INIT_ISSUE",
      "REQUEST_PUBLISH",
    ]);
  });

  // AC 14-16
  it("opens a prefilled link with Publish unchecked and the prefill notice, and publishes nothing", async () => {
    const { created } = setup({
      fromLink: true,
      title: "From a link",
      description: "Text someone else wrote",
    });
    expect(screen.getByText(t("issue.new.fromLink"))).toBeTruthy();
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    const user = userEvent.setup();
    await user.click(screen.getByText(t("issue.new.create")));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0].map((action) => action.type)).toEqual(["INIT_ISSUE"]);
  });
});
