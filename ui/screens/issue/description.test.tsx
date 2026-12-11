// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Issue } from "document-models/issue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IssueAction, IssueDocument } from "../../lib/workspace.js";
import { typeAtEnd } from "../../components/markdown-editor/testing.js";
import { t } from "../../strings/index.js";
import { BOB, signed, issue } from "../testing/documents.js";
import { AUTOSAVE_MS, DescriptionEditor } from "./description-editor.js";
import type { MarkdownContext } from "./markdown.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const context: MarkdownContext = {
  slug: "acme",
  issueId: "t",
  projects: [],
  issues: [],
  attachments: [],
  keyOf: () => "IY-1",
};

function editor(initial: IssueDocument) {
  let doc = initial;
  const sent: IssueAction[] = [];
  const dispatch = (
    actions: IssueAction | IssueAction[],
    onErrors?: (e: Error[]) => void,
    onSuccess?: (d: unknown, o: { rejected: Error[] }) => void,
  ) => {
    for (const a of Array.isArray(actions) ? actions : [actions]) {
      sent.push(a);
      doc = Issue.reducer(doc, signed(a));
      const error = doc.operations.global.at(-1)?.error;
      if (error) onErrors?.([new Error(error)]);
      onSuccess?.(doc, { rejected: error ? [new Error(error)] : [] });
    }
  };
  const view = () => (
    <DescriptionEditor
      issue={doc}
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
      doc = Issue.reducer(
        doc,
        signed(
          Issue.actions.setDescription({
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

const box = () => screen.getByLabelText(t("issue.description.label"));
const markdownMode = () =>
  fireEvent.click(
    screen.getByRole("button", { name: t("editor.markdownMode") }),
  );

describe("description autosave", () => {
  // AC 05-10
  it("sends one SET_DESCRIPTION on the base revision after an 800 ms pause, and flushes a pending save on leaving", async () => {
    vi.useFakeTimers();
    const e = editor(issue());
    typeAtEnd(box(), "S");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 100));
    typeAtEnd(box(), "teps");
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
    typeAtEnd(box(), " to reproduce");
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

  it("autosaves an edit made in Markdown mode the same way", async () => {
    vi.useFakeTimers();
    const e = editor(issue({ description: "Old" }));
    markdownMode();
    fireEvent.change(box(), { target: { value: "Steps **to** reproduce" } });
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS));
    expect(e.sent).toMatchObject([
      {
        type: "SET_DESCRIPTION",
        input: {
          description: "Steps **to** reproduce",
          expectedRevisionId: "rev-1",
        },
      },
    ]);
  });

  it("replaces clean text in place when someone else saves", () => {
    const e = editor(issue({ description: "Old" }));
    expect(box().textContent).toBe("Old");
    e.remote("Bob's **text**");
    expect(box().querySelector("strong")?.textContent).toBe("text");
    expect(box().textContent).toBe("Bob's text");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(e.sent).toEqual([]);
  });

  // AC 05-11
  it("shows the banner over unsaved text; Keep mine saves the user's text, Reload shows theirs and offers the discarded text", async () => {
    const e = editor(issue({ description: "Old" }));
    typeAtEnd(box(), ", mine");
    e.remote("Theirs");
    expect(screen.getByRole("alert").textContent).toContain(
      t("issue.description.conflict"),
    );
    expect(box().textContent).toBe("Old, mine");
    fireEvent.click(
      screen.getByRole("button", { name: t("issue.description.keepMine") }),
    );
    await act(() => Promise.resolve());
    expect(e.doc().state.global.description).toBe("Old, mine");
    expect(e.sent.at(-1)).toMatchObject({
      input: { description: "Old, mine", expectedRevisionId: "rev-bob" },
    });

    e.rerender();
    typeAtEnd(box(), " again");
    e.remote("Theirs **again**");
    fireEvent.click(
      screen.getByRole("button", { name: t("issue.description.reload") }),
    );
    expect(box().textContent).toBe("Theirs again");
    expect(box().querySelector("strong")?.textContent).toBe("again");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
