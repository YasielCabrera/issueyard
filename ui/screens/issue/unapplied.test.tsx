// @vitest-environment happy-dom
import { act, cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Issue } from "document-models/issue";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import { pinClock } from "../testing/clock.js";
import { ALICE, BOB, project, issue, workspace } from "../testing/documents.js";
import { renderIssue } from "../testing/issue-harness.js";
import { journal } from "./journal.js";

function paragraphText(
  el: Element | null,
  test: (text: string | null) => boolean,
) {
  return el?.tagName === "P" && test(el.textContent);
}

pinClock();
beforeEach(() => journal.reset());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/**
 * Q17's merge model: the user's offline SET_DESCRIPTION re-runs after Bob's
 * save and is stored with StaleRevision; nothing is dead-lettered.
 */
async function failedAfterSync() {
  const iy = project({ key: "IY" });
  const h = renderIssue({
    issue: issue({ projectId: iy.header.id, number: 3 }),
    projects: [iy],
    workspace: workspace(),
  });
  await screen.findByRole("region", { name: t("issue.activity.title") });
  const id = h.issue().header.id;
  act(() =>
    h.remote(
      id,
      Issue.actions.setDescription({
        description: "Bob's",
        expectedRevisionId: "rev-1",
        revisionId: "rev-bob",
        at: AT,
      }),
      BOB,
    ),
  );
  const mine = Issue.actions.setDescription({
    description: "Mine offline",
    expectedRevisionId: "rev-1",
    revisionId: "rev-mine",
    at: AT,
  });
  journal.record(id, [mine]);
  act(() => h.remote(id, mine, ALICE));
  return h;
}

describe("changes that didn't apply", () => {
  // AC 05-32
  it("lists an operation that failed after sync with its sentence, and Apply again and Dismiss both clear it", async () => {
    const h = await failedAfterSync();
    const pill = await screen.findByRole("button", {
      name: t("issue.unapplied.count", { count: 1 }),
    });
    await userEvent.click(pill);
    expect(
      await screen.findByText((_, el) =>
        paragraphText(el, (text) =>
          (text ?? "").includes(errorSentence("STALE_REVISION")),
        ),
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.unapplied.again") }),
    );
    expect(h.issue().state.global.description).toBe("Mine offline");
    expect(
      screen.queryByRole("button", {
        name: t("issue.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
    cleanup();

    journal.reset();
    await failedAfterSync();
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.unapplied.count", { count: 1 }),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.unapplied.dismiss"),
      }),
    );
    expect(
      screen.queryByRole("button", {
        name: t("issue.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
  });
});
