// @vitest-environment happy-dom
// 07 "Editor autosave": the plan body saves 800 ms after typing stops, Done
// flushes the last edit, and a change from elsewhere replaces clean text or
// raises the banner over unsaved text. Typed in Write mode, the default.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Plan } from "document-models/plan";
import { Activity, createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanDocument } from "../../lib/workspace.js";
import { typeAtEnd } from "../../components/markdown-editor/testing.js";
import { t } from "../../strings/index.js";
import type { MarkdownContext } from "../issue/markdown.js";
import { BOB, signed } from "../testing/documents.js";
import { plan } from "../testing/plan-harness.js";
import {
  AUTOSAVE_MS,
  PlanBodyEditor,
  type PlanAction,
  type PlanEditorHandle,
} from "./editor.js";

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

function bodyEditor(initial: PlanDocument) {
  let doc = initial;
  let refusing = false;
  const sent: PlanAction[] = [];
  const handle = createRef<PlanEditorHandle>();
  const dispatch = (
    actions: PlanAction | PlanAction[],
    onErrors?: (e: Error[]) => void,
    onSuccess?: (d: unknown, o: { rejected: Error[] }) => void,
  ) => {
    for (const a of Array.isArray(actions) ? actions : [actions]) {
      sent.push(a);
      if (refusing) {
        onErrors?.([new Error("UNAUTHENTICATED")]);
        continue;
      }
      doc = Plan.reducer(doc, signed(a));
      const error = doc.operations.global.at(-1)?.error;
      if (error) onErrors?.([new Error(error)]);
      onSuccess?.(doc, { rejected: error ? [new Error(error)] : [] });
    }
  };
  const view = (shown = doc, mode: "visible" | "hidden" = "visible") => (
    <Activity mode={mode}>
      <PlanBodyEditor
        plan={shown}
        dispatch={dispatch}
        context={context}
        handle={handle}
      />
    </Activity>
  );
  const result = render(view());
  return {
    sent,
    handle,
    doc: () => doc,
    refuse: (value: boolean) => {
      refusing = value;
    },
    /** Covers the editor with the login page, or shows it again with the plan it had then. */
    cover(mode: "visible" | "hidden", shown: PlanDocument) {
      result.rerender(view(shown, mode));
    },
    /** Another person's save that reached this device. */
    remote(body: string) {
      const { revision, revisionId } = doc.state.global;
      doc = Plan.reducer(
        doc,
        signed(
          Plan.actions.updatePlan({
            expectedRevision: revision,
            expectedRevisionId: revisionId,
            revisionId: "rev-bob",
            body,
            at: "2026-12-01T11:00:00.000Z",
          }),
          BOB,
        ),
      );
      result.rerender(view());
    },
  };
}

const box = () => screen.getByRole("textbox", { name: t("plan.body.label") });

describe("the plan body in Write mode", () => {
  it("sends one UPDATE_PLAN on the base revision 800 ms after typing stops", async () => {
    vi.useFakeTimers();
    const e = bodyEditor(
      plan("t", { body: "# Plan\n\n* Step one\n\nShip it.\n" }),
    );
    typeAtEnd(box(), " Today.");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1));
    expect(e.sent).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(e.sent).toMatchObject([
      {
        type: "UPDATE_PLAN",
        input: {
          body: "# Plan\n\n* Step one\n\nShip it. Today.\n",
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
        },
      },
    ]);
  });

  it("flushes the last edit on Done before the autosave runs", async () => {
    const e = bodyEditor(plan("t", { body: "Ship it." }));
    typeAtEnd(box(), " Today.");
    let base: Awaited<ReturnType<PlanEditorHandle["flush"]>> = null;
    await act(async () => {
      base = (await e.handle.current?.flush()) ?? null;
    });
    expect(e.sent).toMatchObject([
      { type: "UPDATE_PLAN", input: { body: "Ship it. Today." } },
    ]);
    expect(base).toEqual({
      revision: 2,
      revisionId: (e.sent[0].input as { revisionId: string }).revisionId,
    });
  });

  it("replaces clean text in place when someone else saves", () => {
    const e = bodyEditor(plan("t", { body: "Old." }));
    e.remote("Bob's **plan**.");
    expect(box().textContent).toBe("Bob's plan.");
    expect(box().querySelector("strong")?.textContent).toBe("plan");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(e.sent).toEqual([]);
  });

  it("raises the banner over unsaved text and keeps it", () => {
    const e = bodyEditor(plan("t", { body: "Old." }));
    typeAtEnd(box(), " Mine.");
    e.remote("Theirs.");
    expect(screen.getByRole("alert").textContent).toContain(t("plan.conflict"));
    expect(box().textContent).toBe("Old. Mine.");
  });
});

describe("a plan the login page covered", () => {
  it("keeps the words typed just before, also while the plan it gets is the one from before its save", async () => {
    const before = plan("t", { body: "First line.\n" });
    const e = bodyEditor(before);
    typeAtEnd(box(), " Last words");
    e.cover("hidden", before);
    // The save on the way out, and Tiptap destroying its hidden editor.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(e.doc().state.global.body).toBe("First line. Last words\n");

    e.cover("visible", before);
    await waitFor(() =>
      expect(box().textContent).toBe("First line. Last words"),
    );
    e.cover("visible", e.doc());
    expect(box().textContent).toBe("First line. Last words");
    expect(e.sent).toHaveLength(1);
  });

  it("sends a save again that was refused for want of a session", async () => {
    const before = plan("t", { body: "First line.\n" });
    const e = bodyEditor(before);
    e.refuse(true);
    typeAtEnd(box(), " Last words");
    e.cover("hidden", before);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(e.doc().state.global.body).toBe("First line.\n");

    e.refuse(false);
    e.cover("visible", before);
    await waitFor(() =>
      expect(e.doc().state.global.body).toBe("First line. Last words\n"),
    );
  });
});
