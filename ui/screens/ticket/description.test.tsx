// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Ticket } from "document-models/ticket";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TicketAction, TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { BOB, signed, ticket } from "../testing/documents.js";
import { AUTOSAVE_MS, DescriptionEditor } from "./description-editor.js";
import type { MarkdownContext } from "./markdown.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const context: MarkdownContext = {
  slug: "acme",
  ticketId: "t",
  projects: [],
  tickets: [],
  attachments: [],
  keyOf: () => "IY-1",
};

function editor(initial: TicketDocument) {
  let doc = initial;
  const sent: TicketAction[] = [];
  const dispatch = (
    actions: TicketAction | TicketAction[],
    onErrors?: (e: Error[]) => void,
    onSuccess?: (d: unknown, o: { rejected: Error[] }) => void,
  ) => {
    for (const a of Array.isArray(actions) ? actions : [actions]) {
      sent.push(a);
      doc = Ticket.reducer(doc, signed(a));
      const error = doc.operations.global.at(-1)?.error;
      if (error) onErrors?.([new Error(error)]);
      onSuccess?.(doc, { rejected: error ? [new Error(error)] : [] });
    }
  };
  const view = () => (
    <DescriptionEditor
      ticket={doc}
      dispatch={dispatch}
      editable
      context={context}
    />
  );
  const result = render(view());
  return {
    sent,
    doc: () => doc,
    rerender: () => result.rerender(view()),
    unmount: result.unmount,
    /** Another person's save that reached this device. */
    remote(text: string) {
      doc = Ticket.reducer(
        doc,
        signed(
          Ticket.actions.setDescription({
            description: text,
            expectedRevisionId: doc.state.global.descriptionRevisionId,
            revisionId: "rev-bob",
            at: "2026-12-01T11:00:00.000Z",
          }),
          BOB,
        ),
      );
      result.rerender(view());
    },
  };
}

const box = () => screen.getByLabelText(t("ticket.description.label"));

describe("description autosave", () => {
  // AC 05-10
  it("sends one SET_DESCRIPTION on the base revision after an 800 ms pause, and flushes a pending save on leaving", async () => {
    vi.useFakeTimers();
    const e = editor(ticket());
    fireEvent.change(box(), { target: { value: "S" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 100));
    fireEvent.change(box(), { target: { value: "Steps" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1));
    expect(e.sent).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(e.sent).toMatchObject([
      {
        type: "SET_DESCRIPTION",
        input: { description: "Steps", expectedRevisionId: "rev-1" },
      },
    ]);

    e.rerender();
    fireEvent.change(box(), { target: { value: "Steps to reproduce" } });
    e.unmount();
    await act(() => Promise.resolve());
    expect(e.sent).toHaveLength(2);
    expect(e.sent[1]).toMatchObject({
      input: { description: "Steps to reproduce" },
    });
    expect(
      (e.sent[1].input as { expectedRevisionId: string }).expectedRevisionId,
    ).toBe((e.sent[0].input as { revisionId: string }).revisionId);
  });

  it("replaces clean text in place when someone else saves", () => {
    const e = editor(ticket({ description: "Old" }));
    e.remote("Bob's text");
    expect((box() as HTMLTextAreaElement).value).toBe("Bob's text");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // AC 05-11
  it("shows the banner over unsaved text; Keep mine saves the user's text, Reload shows theirs and offers the discarded text", async () => {
    const e = editor(ticket({ description: "Old" }));
    fireEvent.change(box(), { target: { value: "Mine" } });
    e.remote("Theirs");
    expect(screen.getByRole("alert").textContent).toContain(
      t("ticket.description.conflict"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: t("ticket.description.keepMine") }),
    );
    await act(() => Promise.resolve());
    expect(e.doc().state.global.description).toBe("Mine");
    expect(e.sent.at(-1)).toMatchObject({
      input: { description: "Mine", expectedRevisionId: "rev-bob" },
    });

    e.rerender();
    fireEvent.change(box(), { target: { value: "Mine again" } });
    e.remote("Theirs again");
    fireEvent.click(
      screen.getByRole("button", { name: t("ticket.description.reload") }),
    );
    expect((box() as HTMLTextAreaElement).value).toBe("Theirs again");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
