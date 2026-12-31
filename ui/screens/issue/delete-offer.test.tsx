// @vitest-environment happy-dom
// 05 "Delete": only an issue whose `github` is null can be deleted; a linked
// one is offered no Delete.
import { cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  githubLinked,
  project,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";

const iy = project({ key: "IY" });

async function menuItems(document: IssueDocument) {
  renderIssue({
    issue: document,
    projects: [iy],
    workspace: workspace(),
    role: "owner",
    me: ALICE,
  });
  await userEvent.click(
    await screen.findByRole("button", { name: t("issue.menu") }),
  );
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

describe("Delete in the issue menu", () => {
  // AC 05-19
  it("is offered for a native issue and not for one linked to GitHub, even to its creator and an owner", async () => {
    const native = issue({ projectId: iy.header.id, number: 41, by: ALICE });
    expect(await menuItems(native)).toContain(t("issue.delete.open"));
    cleanup();

    const githubIssue = githubLinked(
      issue({ projectId: iy.header.id, number: 42, by: ALICE }),
    );
    const items = await menuItems(githubIssue);
    expect(items).not.toContain(t("issue.delete.open"));
    // The rest of the menu is still there, so the absence is Delete's alone.
    expect(items).toContain(t("issue.copyTitle"));
  });
});
