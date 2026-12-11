// @vitest-environment happy-dom
// 07 "Editor autosave": the plan body saves 800 ms after typing stops, Done
// flushes the last edit, and a change from elsewhere replaces clean text or
// raises the banner over unsaved text. Typed in Write mode, the default.
import { act, cleanup, render, screen } from "@testing-library/react";
import { Plan } from "document-models/plan";
import { createRef } from "react";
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
  const sent: PlanAction[] = [];
  const handle = createRef<PlanEditorHandle>();
  const dispatch = (
    actions: PlanAction | PlanAction[],
    onErrors?: (e: Error[]) => void,
    onSuccess?: (d: unknown, o: { rejected: Error[] }) => void,
  ) => {
    for (const a of Array.isArray(actions) ? actions : [actions]) {
      sent.push(a);
      doc = Plan.reducer(doc, signed(a));
      const error = doc.operations.global.at(-1)?.error;
      if (error) onErrors?.([new Error(error)]);
      onSuccess?.(doc, { rejected: error ? [new Error(error)] : [] });
    }
  };
  const view = () => (
    <PlanBodyEditor
      plan={doc}
      dispatch={dispatch}
      context={context}
      handle={handle}
    />
  );
  const result = render(view());
  return {
    sent,
    handle,
    doc: () => doc,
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
