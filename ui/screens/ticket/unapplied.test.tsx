// @vitest-environment happy-dom
import { act, cleanup, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Ticket } from "document-models/ticket";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  BOB,
  project,
  ticket,
  workspace,
} from "../testing/documents.js";
import { renderTicket } from "../testing/ticket-harness.js";
import { journal } from "./journal.js";

function paragraphText(
  el: Element | null,
  test: (text: string | null) => boolean,
) {
  return el?.tagName === "P" && test(el.textContent);
}

beforeEach(() => journal.reset());
afterEach(cleanup);

const AT = "2026-12-01T10:00:00.000Z";

/**
 * Q17's merge model: the user's offline SET_DESCRIPTION re-runs after Bob's
 * save and is stored with StaleRevision; nothing is dead-lettered.
 */
async function failedAfterSync() {
  const tl = project({ key: "TL" });
  const h = renderTicket({
    ticket: ticket({ projectId: tl.header.id, number: 3 }),
    projects: [tl],
    workspace: workspace(),
  });
  await screen.findByRole("region", { name: t("ticket.activity.title") });
  const id = h.ticket().header.id;
  act(() =>
    h.remote(
      id,
      Ticket.actions.setDescription({
        description: "Bob's",
        expectedRevisionId: "rev-1",
        revisionId: "rev-bob",
        at: AT,
      }),
      BOB,
    ),
  );
  const mine = Ticket.actions.setDescription({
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
      name: t("ticket.unapplied.count", { count: 1 }),
    });
    await userEvent.click(pill);
    expect(
      await screen.findByText(
        (_, el) =>
          paragraphText(el, (text) =>
            (text ?? "").includes(errorSentence("STALE_REVISION")),
          ),
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("ticket.unapplied.again") }),
    );
    expect(h.ticket().state.global.description).toBe("Mine offline");
    expect(
      screen.queryByRole("button", {
        name: t("ticket.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
    cleanup();

    journal.reset();
    await failedAfterSync();
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("ticket.unapplied.count", { count: 1 }),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("ticket.unapplied.dismiss"),
      }),
    );
    expect(
      screen.queryByRole("button", {
        name: t("ticket.unapplied.count", { count: 1 }),
      }),
    ).toBeNull();
  });
});
