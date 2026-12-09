// @vitest-environment happy-dom
// The issue's timeline words the bot's rules (05 "Sub-issues", "Activity
// timeline"): a parent cleared for a loop or for depth, and the automatic
// archive. A `reason` on anyone else's operation is ignored.
import { cleanup, screen, within } from "@testing-library/react";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { IssueAction, IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  BOT,
  project,
  signed,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/** `action` signed by the workspace's bot, whose app key workspace() names. */
function byBot<A>(action: A): A {
  const withSigner = signed(action, BOT) as A & {
    context: { signer: { app: { key: string } } };
  };
  withSigner.context.signer.app.key = "did:key:bot";
  return withSigner;
}

function run(document: IssueDocument, steps: [IssueAction, string][]) {
  return steps.reduce(
    (d, [action, who]) =>
      Issue.reducer(d, who === "bot" ? byBot(action) : signed(action, who)),
    document,
  );
}

const parent = (parentId: string | null, reason?: string) =>
  Issue.actions.setParent({
    parentId,
    at: AT,
    ...(reason ? { reason } : {}),
  } as never);

async function timeline() {
  return within(
    await screen.findByRole("region", { name: t("issue.activity.title") }),
  )
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

describe("the bot's reasons in the issue's timeline", () => {
  // The screen half of 05 criterion 8, whose sync half
  // tests/sync/parent-loop.test.ts claims.
  it("says a parent was removed for a loop or for depth, and that an archive was automatic", async () => {
    const iy = project({ key: "IY" });
    const base = issue({ projectId: iy.header.id, number: 7 });
    const document = run(base, [
      [parent("tk-a"), ALICE],
      [parent(null, "LOOP"), "bot"],
      [parent("tk-b"), ALICE],
      [parent(null, "DEPTH"), "bot"],
      [
        Issue.actions.setStatus({
          statusId: "iy-done",
          sortKey: "a1",
          at: AT,
        }),
        ALICE,
      ],
      [
        Issue.actions.archive({ reason: "AUTO_ARCHIVE", at: AT } as never),
        "bot",
      ],
    ]);
    renderIssue({
      issue: document,
      projects: [iy],
      workspace: workspace(),
    });
    const rows = await timeline();
    const system = t("issue.actor.system");
    expect(rows).toContainEqual(
      expect.stringContaining(
        `${system} · Parent removed: it would have made a loop`,
      ),
    );
    expect(rows).toContainEqual(
      expect.stringContaining(`${system} · Parent removed: more than 8 levels`),
    );
    expect(rows).toContainEqual(
      expect.stringContaining(
        `${system} · Archived automatically after 28 days in Done`,
      ),
    );
  });

  it("ignores a reason on a member's operation", async () => {
    const iy = project({ key: "IY" });
    const document = run(issue({ projectId: iy.header.id, number: 8 }), [
      [parent("tk-a"), ALICE],
      [parent(null, "LOOP"), BOB],
    ]);
    renderIssue({ issue: document, projects: [iy], workspace: workspace() });
    const rows = (await timeline()).join("\n");
    expect(rows).not.toContain("Parent removed");
    expect(rows).toContain(t("issue.activity.cleared", { field: "parent" }));
  });
});
