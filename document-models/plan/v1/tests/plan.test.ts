import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  LATER,
  expectNoOp,
  expectRejected,
  lastOperation,
  signedBy,
} from "../../../shared/testing.js";
import { PlanV1 } from "../../index.js";

const { actions, reducer, utils } = PlanV1;

const init = {
  ticketId: "ticket-1",
  title: "Ship it",
  body: "alpha beta alpha",
  revisionId: "rev-1",
  at: AT,
};

const created = (body = init.body) =>
  reducer(
    utils.createDocument(),
    signedBy(actions.initPlan({ ...init, body }), ALICE, "did:key:alice"),
  );

const update = (
  document: ReturnType<typeof created>,
  input: Record<string, unknown>,
  signer = ALICE,
) =>
  reducer(
    document,
    signedBy(
      actions.updatePlan({
        expectedRevision: document.state.global.revision,
        expectedRevisionId: document.state.global.revisionId,
        at: LATER,
        ...input,
      }),
      signer,
    ),
  );

describe("INIT_PLAN", () => {
  // AC 07-17
  it("starts at revision 1, Draft and Active, attributed to the signer", () => {
    const document = reducer(
      utils.createDocument(),
      signedBy(
        actions.initPlan({ ...init, title: "  Ship it  ", actorLabel: "lane" }),
        ALICE,
        "did:key:alice",
      ),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      ticketId: "ticket-1",
      number: null,
      title: "Ship it",
      body: init.body,
      revision: 1,
      revisionId: "rev-1",
      reviewStatus: "DRAFT",
      status: "ACTIVE",
      updatedAt: AT,
      createdBy: {
        address: ALICE.toLowerCase(),
        appKey: "did:key:alice",
        label: "lane",
      },
    });
    expect(document.state.global.updatedBy).toEqual(
      document.state.global.createdBy,
    );
  });

  it("refuses a second init, a bad title and a body over 100,000 characters", () => {
    expectRejected(
      reducer,
      created(),
      signedBy(actions.initPlan(init), ALICE),
      "AlreadyInitialized",
    );
    expectRejected(
      reducer,
      utils.createDocument(),
      signedBy(actions.initPlan({ ...init, title: "   " }), ALICE),
      "TitleInvalid",
    );
    expectRejected(
      reducer,
      utils.createDocument(),
      signedBy(actions.initPlan({ ...init, title: "x".repeat(501) }), ALICE),
      "TitleInvalid",
    );
    expectRejected(
      reducer,
      utils.createDocument(),
      signedBy(actions.initPlan({ ...init, body: "x".repeat(100_001) }), ALICE),
      "BodyTooLong",
    );
  });

  // AC 07-17
  it("has no input for the fields a new plan derives", () => {
    const schema = PlanV1.documentModel.global.specifications
      .at(-1)!
      .modules.flatMap((module) => module.operations)
      .find((operation) => operation.name === "InitPlan")!.schema;
    for (const field of [
      "revision",
      "reviewStatus",
      "status",
      "updatedBy",
      "updatedAt",
    ]) {
      expect(schema).not.toContain(`${field}:`);
    }
  });

  it("rejects an actor label longer than 80 characters", () => {
    expect(() =>
      actions.initPlan({ ...init, actorLabel: "x".repeat(81) }),
    ).toThrow();
  });
});

describe("UPDATE_PLAN", () => {
  // AC 07-2
  it("bumps the revision only when the title or body changes", () => {
    const plan = created();
    const edited = update(plan, {
      title: "Renamed",
      revisionId: "rev-2",
    });
    expect(edited.state.global).toMatchObject({
      title: "Renamed",
      revision: 2,
      revisionId: "rev-2",
      reviewStatus: "DRAFT",
      updatedAt: LATER,
    });
    const marked = update(edited, { reviewStatus: "READY" });
    expect(marked.state.global.revision).toBe(2);
    expect(marked.state.global.reviewStatus).toBe("READY");
    const archived = update(marked, { status: "ARCHIVED" });
    expect(archived.state.global.revision).toBe(2);
    expect(archived.state.global.status).toBe("ARCHIVED");
    const same = update(archived, {
      status: "ACTIVE",
      title: "Renamed",
      body: init.body,
      revisionId: "rev-unused",
    });
    expect(same.state.global.revision).toBe(2);
    expect(same.state.global.status).toBe("ACTIVE");
  });

  it("refuses a body over 100,000 characters", () => {
    const plan = created();
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          revisionId: "rev-2",
          body: "x".repeat(100_001),
          at: LATER,
        }),
        ALICE,
      ),
      "BodyTooLong",
    );
  });

  it("leaves the revision alone when the sent body equals the stored one", () => {
    const plan = created();
    const same = update(plan, { body: init.body, revisionId: "rev-2" });
    expect(same.state.global.revision).toBe(1);
    expect(same.state.global.updatedAt).toBe(AT);
  });

  // AC 07-3
  it("refuses a content change against an old revision and changes nothing else", () => {
    const plan = created();
    const commented = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "look", at: AT }),
        ALICE,
      ),
    );
    const stale = update(commented, {
      expectedRevision: 0,
      body: "replacement",
      revisionId: "rev-2",
      reviewStatus: "READY",
      resolveCommentIds: ["c1"],
    });
    expect(lastOperation(stale).errorName).toBe("StaleRevision");
    expect(stale.state.global.body).toBe(init.body);
    expect(stale.state.global.reviewStatus).toBe("DRAFT");
    expect(stale.state.global.comments[0].resolvedAt).toBeNull();
  });

  // AC 07-4
  it("with a stale revision, blocks Draft to Ready and allows the other markers", () => {
    const plan = created();
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 0,
          expectedRevisionId: "old",
          reviewStatus: "READY",
          at: LATER,
        }),
        ALICE,
      ),
      "StaleRevision",
    );
    const ready = update(plan, { reviewStatus: "READY" });
    const draft = update(ready, {
      expectedRevision: 0,
      expectedRevisionId: "old",
      reviewStatus: "DRAFT",
    });
    expect(draft.state.global.reviewStatus).toBe("DRAFT");
    const archived = update(plan, {
      expectedRevision: 0,
      expectedRevisionId: "old",
      status: "ARCHIVED",
    });
    expect(archived.state.global.status).toBe("ARCHIVED");
    const restored = update(archived, {
      expectedRevision: 0,
      expectedRevisionId: "old",
      status: "ACTIVE",
    });
    expect(restored.state.global.status).toBe("ACTIVE");
  });

  // AC 07-5
  it("applies edits in order and refuses a miss, an overlap or a body beside edits", () => {
    const plan = created("one two two");
    const edited = update(plan, {
      revisionId: "rev-2",
      edits: [
        { find: "one", replace: "1" },
        { find: "two", replace: "2" },
      ],
    });
    expect(lastOperation(edited).errorName).toBe("EditAmbiguous");
    expect(edited.state.global.body).toBe("one two two");

    const once = update(plan, {
      revisionId: "rev-2",
      edits: [
        { find: "one ", replace: "" },
        { find: "two two", replace: "both" },
      ],
    });
    expect(once.state.global.body).toBe("both");
    expect(once.state.global.revision).toBe(2);

    const missed = update(plan, {
      revisionId: "rev-2",
      edits: [
        { find: "one", replace: "1" },
        { find: "missing", replace: "x" },
      ],
    });
    expect(lastOperation(missed).error).toBe(
      "Edit 2 matched nothing: its find text is not in the plan.",
    );
    expect(missed.state.global.body).toBe("one two two");

    const overlap = update(created("aaa"), {
      revisionId: "rev-2",
      edits: [{ find: "aa", replace: "b" }],
    });
    expect(lastOperation(overlap).error).toBe(
      "Edit 1 matched more than once: add surrounding text to its find text so it matches once.",
    );

    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          revisionId: "rev-2",
          body: "whole",
          edits: [{ find: "one", replace: "1" }],
          at: LATER,
        }),
        ALICE,
      ),
      "InvalidInput",
    );
  });

  it("refuses a stale non-empty edit list before matching it", () => {
    const plan = created();
    const stale = update(plan, {
      expectedRevisionId: "other",
      edits: [{ find: "missing", replace: "x" }],
    });
    expect(lastOperation(stale).errorName).toBe("StaleRevision");
  });

  it("refuses an edit that would make the body too long, and a bad edit shape", () => {
    const plan = created(`hi${"z".repeat(2)}`);
    const huge = update(plan, {
      revisionId: "rev-2",
      edits: [{ find: "hi", replace: "x".repeat(100_000) }],
    });
    expect(lastOperation(huge).errorName).toBe("BodyTooLong");
    expect(huge.state.global.body).toBe(`hi${"z".repeat(2)}`);
    for (const edits of [
      [],
      Array.from({ length: 51 }, () => ({ find: "hi", replace: "hi" })),
      [{ find: "", replace: "x" }],
      [{ find: "x".repeat(100_001), replace: "y" }],
      [{ find: "hi", replace: "y".repeat(100_001) }],
    ]) {
      expectRejected(
        reducer,
        plan,
        signedBy(
          actions.updatePlan({
            expectedRevision: 1,
            expectedRevisionId: "rev-1",
            revisionId: "rev-2",
            edits,
            at: LATER,
          }),
          ALICE,
        ),
        "InvalidInput",
      );
    }
  });

  it("requires a new revision id only when the content changes", () => {
    const plan = created();
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          title: "Other",
          at: LATER,
        }),
        ALICE,
      ),
      "InvalidInput",
    );
    const marked = update(plan, { reviewStatus: "READY" });
    expect(marked.state.global.revisionId).toBe("rev-1");
  });

  it("checks a title before treating the operation as stale", () => {
    const plan = created();
    const stale = update(plan, {
      expectedRevision: 0,
      title: " ",
      revisionId: "rev-2",
    });
    expect(lastOperation(stale).errorName).toBe("TitleInvalid");
  });

  it("keeps an unchanged title and body from touching the byline", () => {
    const plan = created();
    const same = update(plan, { title: "Ship it", status: "ACTIVE" });
    expect(same.state.global.updatedAt).toBe(AT);
    expect(same.state.global.revision).toBe(1);
  });

  // AC 07-14
  it("locks an archived plan until the same operation restores it", () => {
    const plan = update(created(), { status: "ARCHIVED" });
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          title: "Nope",
          revisionId: "rev-2",
          at: LATER,
        }),
        ALICE,
      ),
      "PlanArchived",
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          body: "nope",
          revisionId: "rev-2",
          at: LATER,
        }),
        ALICE,
      ),
      "PlanArchived",
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          edits: [{ find: "alpha", replace: "a" }],
          at: LATER,
        }),
        ALICE,
      ),
      "PlanArchived",
    );
    const restored = update(plan, {
      status: "ACTIVE",
      title: "Open again",
      revisionId: "rev-2",
    });
    expect(restored.state.global).toMatchObject({
      status: "ACTIVE",
      title: "Open again",
      revision: 2,
    });
    const review = update(plan, { reviewStatus: "READY" });
    expect(review.state.global.reviewStatus).toBe("READY");
    expect(review.state.global.status).toBe("ARCHIVED");
  });

  // AC 07-12
  it("resolves a top-level comment and keeps the first resolver", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "here", at: AT }),
        ALICE,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r1",
          parentId: "c1",
          body: "reply",
          at: AT,
        }),
        BOB,
      ),
    );
    const resolved = update(plan, { resolveCommentIds: ["c1"] }, ALICE);
    expect(resolved.state.global.comments[0]).toMatchObject({
      resolvedAt: LATER,
      resolvedBy: { address: ALICE.toLowerCase() },
    });
    expect(resolved.state.global.revision).toBe(1);
    expect(resolved.state.global.updatedAt).toBe(AT);
    const again = update(resolved, { resolveCommentIds: ["c1"] }, BOB);
    expect(again.state.global.comments[0].resolvedBy).toMatchObject({
      address: ALICE.toLowerCase(),
    });
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          resolveCommentIds: ["r1"],
          at: LATER,
        }),
        ALICE,
      ),
      "CommentIsReply",
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          resolveCommentIds: ["missing"],
          at: LATER,
        }),
        ALICE,
      ),
      "CommentNotFound",
    );
  });

  it("refuses more than 100 resolves and a resolve of a deleted comment", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "here", at: AT }),
        ALICE,
      ),
    );
    plan = reducer(
      plan,
      signedBy(actions.deletePlanComment({ id: "c1", at: AT }), ALICE),
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          resolveCommentIds: ["c1"],
          at: LATER,
        }),
        ALICE,
      ),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      created(),
      signedBy(
        actions.updatePlan({
          expectedRevision: 1,
          expectedRevisionId: "rev-1",
          resolveCommentIds: Array.from({ length: 101 }, (_, i) => `c${i}`),
          at: LATER,
        }),
        ALICE,
      ),
      "InvalidInput",
    );
  });

  // AC 07-4
  it("resolves comments even when the expected revision is stale", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "here", at: AT }),
        ALICE,
      ),
    );
    const resolved = update(plan, {
      expectedRevision: 0,
      expectedRevisionId: "old",
      resolveCommentIds: ["c1"],
    });
    expect(lastOperation(resolved).error).toBeUndefined();
    expect(resolved.state.global.comments[0].resolvedAt).toBe(LATER);
  });

  // AC 07-7
  it("drops a chain of saves when the first revision id lost", () => {
    const plan = update(created(), { title: "Other", revisionId: "rev-2" });
    const first = update(plan, {
      expectedRevisionId: "rev-1",
      title: "Mine",
      revisionId: "rev-a",
    });
    expect(lastOperation(first).errorName).toBe("StaleRevision");
    const second = update(first, {
      expectedRevision: 2,
      expectedRevisionId: "rev-a",
      title: "Mine again",
      revisionId: "rev-b",
    });
    expect(lastOperation(second).errorName).toBe("StaleRevision");
    expect(second.state.global).toMatchObject({ title: "Other", revision: 2 });
  });

  it("records a restore as a new revision and leaves the review status", () => {
    const plan = update(created(), { reviewStatus: "READY" });
    const restored = update(plan, {
      title: "Ship it",
      body: "older",
      revisionId: "rev-2",
      restoredFromRevision: 1,
    });
    expect(restored.state.global).toMatchObject({
      body: "older",
      revision: 2,
      reviewStatus: "READY",
    });
  });
});

describe("plan comments", () => {
  // AC 07-18
  it("stores actorLabel on the author and anchors a passage", () => {
    const plan = reducer(
      created(),
      signedBy(
        actions.addPlanComment({
          id: "c1",
          body: "  note  ",
          actorLabel: "lane",
          anchor: {
            quote: { text: "alpha", prefix: "", suffix: "" },
            source: "alpha",
            revision: 1,
          },
          at: AT,
        }),
        ALICE,
        "did:key:alice",
      ),
    );
    expect(plan.state.global.comments[0]).toMatchObject({
      body: "  note  ",
      author: { address: ALICE.toLowerCase(), label: "lane" },
      anchor: {
        quote: { text: "alpha", prefix: "", suffix: "" },
        source: "alpha",
        sourceContext: null,
        revision: 1,
      },
    });
    expect(plan.state.global.updatedAt).toBe(AT);
  });

  it("refuses an empty or oversized comment and an oversized anchor", () => {
    const plan = created();
    expectRejected(
      reducer,
      plan,
      signedBy(actions.addPlanComment({ id: "c", body: "  ", at: AT }), ALICE),
      "CommentEmpty",
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.addPlanComment({ id: "c", body: "x".repeat(20_001), at: AT }),
        ALICE,
      ),
      "CommentTooLong",
    );
    const anchor = {
      source: "alpha",
      revision: 1,
      quote: { text: "a", prefix: "", suffix: "" },
    };
    for (const broken of [
      { ...anchor, quote: { text: "a".repeat(8_001), prefix: "", suffix: "" } },
      { ...anchor, quote: { text: "a", prefix: "p".repeat(33), suffix: "" } },
      { ...anchor, quote: { text: "a", prefix: "", suffix: "s".repeat(33) } },
      { ...anchor, quote: null, source: "s".repeat(4_001) },
      {
        ...anchor,
        sourceContext: { prefix: "p".repeat(33), suffix: "" },
      },
      {
        ...anchor,
        sourceContext: { prefix: "", suffix: "s".repeat(33) },
      },
    ]) {
      expectRejected(
        reducer,
        plan,
        signedBy(
          actions.addPlanComment({
            id: "c",
            body: "note",
            anchor: broken,
            at: AT,
          }),
          ALICE,
        ),
        "AnchorTooLong",
      );
    }
  });

  it("accepts a quote-less anchor and one with source context", () => {
    const plan = reducer(
      created(),
      signedBy(
        actions.addPlanComment({
          id: "c1",
          body: "block",
          anchor: {
            source: "alpha",
            sourceContext: { prefix: "before", suffix: "after" },
            revision: 1,
          },
          at: AT,
        }),
        ALICE,
      ),
    );
    expect(plan.state.global.comments[0].anchor).toMatchObject({
      quote: null,
      sourceContext: { prefix: "before", suffix: "after" },
    });
  });

  // AC 07-11
  it("joins a reply to a reply onto the top-level thread and refuses its anchor", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "top", at: AT }),
        ALICE,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r1",
          parentId: "c1",
          body: "reply",
          at: AT,
        }),
        BOB,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r2",
          parentId: "r1",
          body: "deeper",
          at: AT,
        }),
        ALICE,
      ),
    );
    expect(plan.state.global.comments[2].parentId).toBe("c1");
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r3",
          parentId: "c1",
          body: "no",
          anchor: { source: "alpha", revision: 1 },
          at: AT,
        }),
        ALICE,
      ),
      "ReplyCannotAnchor",
    );
    expectRejected(
      reducer,
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r4",
          parentId: "missing",
          body: "no",
          at: AT,
        }),
        ALICE,
      ),
      "CommentNotFound",
    );
  });

  it("ignores a repeated comment id", () => {
    const plan = reducer(
      created(),
      signedBy(
        actions.addPlanComment({ id: "c1", body: "top", at: AT }),
        ALICE,
      ),
    );
    expectNoOp(
      reducer,
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "again", at: LATER }),
        BOB,
      ),
    );
  });

  it("rejects a comment label longer than 80 characters", () => {
    expect(() =>
      actions.addPlanComment({
        id: "c",
        body: "note",
        actorLabel: "x".repeat(81),
        at: AT,
      }),
    ).toThrow();
  });

  // AC 07-12
  it("reopens a thread, including one that is already open", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "top", at: AT }),
        ALICE,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r1",
          parentId: "c1",
          body: "reply",
          at: AT,
        }),
        BOB,
      ),
    );
    expectNoOp(
      reducer,
      plan,
      actions.reopenPlanComment({ id: "c1", at: LATER }),
    );
    const resolved = update(plan, { resolveCommentIds: ["c1"] });
    const reopened = reducer(
      resolved,
      actions.reopenPlanComment({ id: "c1", at: LATER }),
    );
    expect(reopened.state.global.comments[0]).toMatchObject({
      resolvedAt: null,
      resolvedBy: null,
    });
    expectRejected(
      reducer,
      plan,
      actions.reopenPlanComment({ id: "r1", at: LATER }),
      "CommentIsReply",
    );
    expectRejected(
      reducer,
      plan,
      actions.reopenPlanComment({ id: "missing", at: LATER }),
      "CommentNotFound",
    );
  });

  // AC 07-12
  it("deletes a comment for its author only, and hides the replies", () => {
    let plan = created();
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "top", at: AT }),
        ALICE,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r1",
          parentId: "c1",
          body: "reply",
          at: AT,
        }),
        BOB,
      ),
    );
    plan = reducer(
      plan,
      signedBy(
        actions.addPlanComment({
          id: "r2",
          parentId: "c1",
          body: "two",
          at: AT,
        }),
        ALICE,
      ),
    );
    const replyGone = reducer(
      plan,
      signedBy(actions.deletePlanComment({ id: "r2", at: AT }), ALICE),
    );
    expect(replyGone.state.global.comments[2].deletedAt).toBe(AT);
    expect(replyGone.state.global.comments[0].deletedAt).toBeNull();
    expectRejected(
      reducer,
      plan,
      signedBy(actions.deletePlanComment({ id: "c1", at: LATER }), BOB),
      "NotCommentAuthor",
    );
    expectRejected(
      reducer,
      plan,
      actions.deletePlanComment({ id: "c1", at: LATER }),
      "NotCommentAuthor",
    );
    const gone = reducer(
      replyGone,
      signedBy(actions.deletePlanComment({ id: "c1", at: LATER }), ALICE),
    );
    expect(
      gone.state.global.comments.map((comment) => comment.deletedAt),
    ).toEqual([LATER, LATER, AT]);
    expectRejected(
      reducer,
      gone,
      signedBy(actions.deletePlanComment({ id: "c1", at: LATER }), ALICE),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      gone,
      actions.reopenPlanComment({ id: "c1", at: LATER }),
      "CommentNotFound",
    );
  });

  it("allows a comment on an archived plan", () => {
    const plan = update(created(), { status: "ARCHIVED" });
    const commented = reducer(
      plan,
      signedBy(
        actions.addPlanComment({ id: "c1", body: "still", at: LATER }),
        BOB,
      ),
    );
    expect(lastOperation(commented).error).toBeUndefined();
    expect(commented.state.global.comments).toHaveLength(1);
  });
});

describe("ASSIGN_PLAN_NUMBER", () => {
  it("sets the number once", () => {
    const plan = reducer(
      created(),
      actions.assignPlanNumber({ number: 1, at: LATER }),
    );
    expect(plan.state.global.number).toBe(1);
    expect(plan.state.global.revision).toBe(1);
    expectRejected(
      reducer,
      plan,
      actions.assignPlanNumber({ number: 2, at: LATER }),
      "NumberAlreadyAssigned",
    );
  });
});
