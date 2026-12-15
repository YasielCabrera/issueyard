// @vitest-environment happy-dom
// 05 "Autosave and conflicts": description edits made offline on two
// machines merge to one text, and the losing edit is offered back to its
// author through the banner and "changes that didn't apply". The history is
// the one tests/sync/description-conflict.test.ts proves: the author's edit
// is stored twice, applied first and then re-run with StaleRevision.
import { cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { IssueDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { pinClock } from "../testing/clock.js";
import {
  ALICE,
  BOB,
  project,
  signed,
  issue,
  workspace,
} from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { journal, matchFailures } from "./journal.js";

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    value: () => undefined,
    configurable: true,
  });
});
pinClock();
beforeEach(() => journal.reset());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";
const edit = (description: string, revisionId: string) =>
  Issue.actions.setDescription({
    description,
    expectedRevisionId: "rev-1",
    revisionId,
    at: AT,
  });

/** The author's copy after the merge: their edit applied, then re-run and refused. */
function merged(base: IssueDocument) {
  const mine = edit("Alice's notes: ship on Friday.", "rev-alice");
  const theirs = edit("Bob's notes: ship on Monday.", "rev-bob");
  const applied = Issue.reducer(base, signed(mine, ALICE));
  const rerun = Issue.reducer(
    Issue.reducer(base, signed(theirs, BOB)),
    signed(mine, ALICE),
  );
  const [init, first] = applied.operations.global;
  const [, other, refused] = rerun.operations.global;
  expect(first.error).toBeFalsy();
  expect(refused.error).toBeTruthy();
  const document: IssueDocument = {
    ...rerun,
    operations: {
      ...rerun.operations,
      global: [init, first, other, refused],
    },
  };
  return { document, mine };
}

describe("a description edit that lost the merge", () => {
  it("is matched by its last record only", () => {
    const iy = project({ key: "IY" });
    const { document, mine } = merged(
      issue({ projectId: iy.header.id, number: 4 }),
    );
    journal.record(document.header.id, [mine]);
    const [init, first, other, refused] = document.operations.global;
    expect(matchFailures([init, first, other, refused])).toEqual([
      { actionId: mine.id, code: "STALE_REVISION" },
    ]);
    // Refused first and applied on the re-run is no failure.
    expect(matchFailures([init, refused, other, first])).toEqual([]);
  });

  it("is offered back to its author through the banner and the pill, and Keep mine applies their text", async () => {
    const iy = project({ key: "IY" });
    const { document, mine } = merged(
      issue({ projectId: iy.header.id, number: 4 }),
    );
    // The author's screen journaled the edit when they made it offline.
    journal.record(document.header.id, [mine]);
    const h = renderIssue({
      issue: document,
      projects: [iy],
      workspace: workspace(),
      me: ALICE,
    });
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain(t("issue.description.conflict"));
    expect(
      screen.getByRole("textbox", { name: t("issue.description.label") })
        .textContent,
    ).toBe("Bob's notes: ship on Monday.");
    expect(
      screen.getByRole("button", {
        name: t("issue.unapplied.count", { count: 1 }),
      }),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: t("issue.description.keepMine") }),
    );
    expect(h.issue().state.global.description).toBe(
      "Alice's notes: ship on Friday.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: t("issue.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
  });

  it("is dropped by Reload, which keeps the merged text", async () => {
    const iy = project({ key: "IY" });
    const { document, mine } = merged(
      issue({ projectId: iy.header.id, number: 5 }),
    );
    journal.record(document.header.id, [mine]);
    const h = renderIssue({
      issue: document,
      projects: [iy],
      workspace: workspace(),
      me: ALICE,
    });
    await screen.findByRole("alert");
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.description.reload") }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(h.issue().state.global.description).toBe(
      "Bob's notes: ship on Monday.",
    );
    expect(journal.unapplied(document.header.id)).toEqual([]);
  });
});
