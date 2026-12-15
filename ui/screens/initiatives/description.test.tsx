// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InitiativeV1 } from "../../../document-models/index.js";
import type { Dispatch } from "../../lib/dispatch.js";
import { t } from "../../strings/index.js";
import { pinClock } from "../testing/clock.js";
import { ALICE, BOB, signed } from "../testing/documents.js";
import { journal } from "../issue/journal.js";
import { InitiativeDescription } from "./description.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";

const AT = "2026-12-01T10:00:00.000Z";
const { actions, reducer, utils } = InitiativeV1;

pinClock();
beforeEach(() => journal.reset());
afterEach(cleanup);

const context = {
  slug: "acme",
  issueId: "",
  projects: [],
  issues: [],
  attachments: [],
  keyOf: () => "",
};

function created(): InitiativeDocument {
  return reducer(
    utils.createDocument(),
    signed(
      actions.initInitiative({
        title: "Launch",
        description: "Base text.",
        revisionId: "rev-1",
        at: AT,
      }),
      ALICE,
    ),
  );
}

const edit = (description: string, revisionId: string) =>
  actions.setInitiativeDescription({
    description,
    expectedRevisionId: "rev-1",
    revisionId,
    at: AT,
  });

/** Shows the description over a document the test can change from outside. */
function mount(
  initial: InitiativeDocument,
  options: { server?: InitiativeDocument; me?: string } = {},
) {
  const me = options.me ?? ALICE;
  let server = options.server;
  const sent: InitiativeAction[] = [];
  let setDocument: (document: InitiativeDocument) => void = () => undefined;
  function Host() {
    const [document, set] = useState(initial);
    useEffect(() => {
      setDocument = set;
    }, []);
    const dispatch: Dispatch<InitiativeAction> = (
      list,
      onErrors,
      onSuccess,
    ) => {
      let next = server ?? document;
      const rejected: Error[] = [];
      for (const action of Array.isArray(list) ? list : [list]) {
        sent.push(action);
        next = reducer(next, signed(action, me));
        const last = next.operations.global.at(-1);
        if (last?.error) rejected.push(new Error(last.error));
      }
      if (server) server = next;
      else set(next);
      if (rejected.length) onErrors?.(rejected);
      onSuccess?.(next, { rejected });
    };
    return (
      <InitiativeDescription
        document={document}
        dispatch={dispatch}
        editable
        context={context}
      />
    );
  }
  render(<Host />);
  return {
    sent,
    change: (document: InitiativeDocument) => act(() => setDocument(document)),
  };
}

const textarea = () =>
  screen.getByLabelText<HTMLTextAreaElement>(t("issue.description.label"));

describe("the initiative description", () => {
  it("saves on blur against the revision the text started from", async () => {
    const h = mount(created());
    fireEvent.change(textarea(), { target: { value: "New text." } });
    fireEvent.blur(textarea());
    await screen.findByText(t("initiatives.description.saved"));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].input).toMatchObject({
      description: "New text.",
      expectedRevisionId: "rev-1",
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // AC 09-14
  it("raises the Reload / Keep mine banner when the save is refused as stale", async () => {
    const base = created();
    // Bob's edit reached the reactor before this screen showed it.
    const theirs = reducer(base, signed(edit("Bob's text.", "rev-bob"), BOB));
    const h = mount(base, { server: theirs });
    fireEvent.change(textarea(), { target: { value: "Alice's text." } });
    fireEvent.blur(textarea());
    const banner = await screen.findByRole("alert");
    expect(h.sent).toHaveLength(1);
    expect(banner.textContent).toContain(t("issue.description.conflict"));
    expect(textarea().value).toBe("Alice's text.");
    expect(
      screen.getByRole("button", { name: t("issue.description.reload") }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: t("issue.description.keepMine") }),
    ).toBeTruthy();
  });

  it("raises the banner when someone else's change syncs in over unsaved text", async () => {
    const base = created();
    const h = mount(base);
    fireEvent.change(textarea(), { target: { value: "Alice's text." } });
    h.change(reducer(base, signed(edit("Bob's text.", "rev-bob"), BOB)));
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("issue.description.conflict"),
    );
    expect(textarea().value).toBe("Alice's text.");
  });

  // AC 09-14
  it("offers an edit that lost the merge back to its author, and Keep mine applies it", async () => {
    const base = created();
    const mine = edit("Alice's notes.", "rev-alice");
    const theirs = edit("Bob's notes.", "rev-bob");
    const applied = reducer(base, signed(mine, ALICE));
    const rerun = reducer(
      reducer(base, signed(theirs, BOB)),
      signed(mine, ALICE),
    );
    const [init, first] = applied.operations.global;
    const [, other, refused] = rerun.operations.global;
    expect(refused.error).toBeTruthy();
    const merged: InitiativeDocument = {
      ...rerun,
      operations: {
        ...rerun.operations,
        global: [init, first, other, refused],
      },
    };
    journal.record(merged.header.id, [mine]);
    const h = mount(merged);
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain(t("issue.description.conflict"));
    expect(textarea().value).toBe("Bob's notes.");
    await userEvent.click(
      screen.getByRole("button", { name: t("issue.description.keepMine") }),
    );
    expect(textarea().value).toBe("Alice's notes.");
    await screen.findByText(t("initiatives.description.saved"));
    expect(h.sent.at(-1)?.input).toMatchObject({
      description: "Alice's notes.",
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("replaces clean text when someone else's change syncs in", () => {
    const base = created();
    const h = mount(base);
    const theirs = reducer(base, signed(edit("Bob's text.", "rev-bob"), BOB));
    h.change(theirs);
    expect(textarea().value).toBe("Bob's text.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the lost edit on Reload and keeps the merged text", async () => {
    const base = created();
    const mine = edit("Alice's notes.", "rev-alice");
    const theirs = edit("Bob's notes.", "rev-bob");
    const rerun = reducer(
      reducer(base, signed(theirs, BOB)),
      signed(mine, ALICE),
    );
    const applied = reducer(base, signed(mine, ALICE));
    const [init, first] = applied.operations.global;
    const [, other, refused] = rerun.operations.global;
    journal.record(rerun.header.id, [mine]);
    mount({
      ...rerun,
      operations: {
        ...rerun.operations,
        global: [init, first, other, refused],
      },
    });
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("issue.description.reload"),
      }),
    );
    expect(textarea().value).toBe("Bob's notes.");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
