import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  LATER,
  expectNoOp,
  expectRejected,
  signedBy,
} from "../../../shared/testing.js";
import { actions, apply, created, reducer } from "./helpers.js";

const at = AT;
const comment = (id: string, body = "Looks good", parentId?: string) =>
  signedBy(
    actions.addComment({ id, body, parentId, internal: false, at }),
    ALICE,
    "did:key:alice",
  );
const withComment = () => reducer(created(), comment("c1"));
const byAlice = <A>(action: A) => signedBy(action, ALICE);
const byBob = <A>(action: A) => signedBy(action, BOB);

describe("ADD_COMMENT", () => {
  it("adds a comment with the signer as author", () => {
    const document = reducer(
      created(),
      signedBy(
        actions.addComment({
          id: "c1",
          body: "Agent note",
          internal: true,
          actorLabel: "api worktree",
          at,
        }),
        ALICE,
        "did:key:agent",
      ),
    );
    expect(document.state.global.comments).toStrictEqual([
      {
        id: "c1",
        parentId: null,
        body: "Agent note",
        author: {
          address: ALICE,
          appKey: "did:key:agent",
          label: "api worktree",
          githubLogin: null,
        },
        internal: true,
        createdAt: AT,
        editedAt: null,
        deletedAt: null,
        redactedAt: null,
        reactions: [],
        github: null,
      },
    ]);
  });

  it("adds a reply to a top-level comment, deleted or not", () => {
    const document = apply(
      withComment(),
      byAlice(actions.deleteComment({ id: "c1", at })),
      comment("r1", "Reply", "c1"),
    );
    expect(document.state.global.comments[1]).toMatchObject({
      id: "r1",
      parentId: "c1",
    });
  });

  it("treats a known id as a no-op", () => {
    expectNoOp(reducer, withComment(), comment("c1", "Again"));
  });

  // AC 05-31
  it.each([
    ["CommentEmpty", comment("c2", "   \n ")],
    ["CommentTooLong", comment("c2", "x".repeat(20_001))],
    ["CommentNotFound", comment("c2", "Reply", "missing")],
    [
      "InvalidInput",
      actions.addComment({
        id: "c2",
        body: "Hi",
        internal: false,
        actorLabel: "x".repeat(81),
        at,
      }),
    ],
  ] as const)("fails with %s", (name, action) => {
    expectRejected(reducer, withComment(), action, name);
  });

  // AC 05-31
  it("refuses a reply to a reply with ReplyDepth", () => {
    const document = reducer(withComment(), comment("r1", "Reply", "c1"));
    expectRejected(
      reducer,
      document,
      comment("r2", "Reply to reply", "r1"),
      "ReplyDepth",
    );
  });
});

describe("EDIT_COMMENT and DELETE_COMMENT", () => {
  it("lets the author edit a comment from any of their keys", () => {
    const document = reducer(
      withComment(),
      signedBy(
        actions.editComment({ id: "c1", body: "Edited", at: LATER }),
        ALICE.toUpperCase().replace("0X", "0x"),
        "did:key:other-device",
      ),
    );
    expect(document.state.global.comments[0]).toMatchObject({
      body: "Edited",
      editedAt: LATER,
    });
  });

  it("lets the author delete a comment, and keeps its body for the history", () => {
    const document = reducer(
      withComment(),
      byAlice(actions.deleteComment({ id: "c1", at: LATER })),
    );
    expect(document.state.global.comments[0]).toMatchObject({
      body: "Looks good",
      deletedAt: LATER,
    });
  });

  // AC 05-31
  it("fails EDIT_COMMENT with each of its errors", () => {
    const edit = (id: string, body: string) =>
      actions.editComment({ id, body, at });
    expectRejected(
      reducer,
      withComment(),
      byAlice(edit("missing", "x")),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      withComment(),
      byBob(edit("c1", "Mine now")),
      "NotCommentAuthor",
    );
    expectRejected(
      reducer,
      withComment(),
      edit("c1", "Unsigned"),
      "NotCommentAuthor",
    );
    expectRejected(
      reducer,
      withComment(),
      byAlice(edit("c1", "  ")),
      "CommentEmpty",
    );
    expectRejected(
      reducer,
      withComment(),
      byAlice(edit("c1", "x".repeat(20_001))),
      "CommentTooLong",
    );
  });

  // AC 05-31
  it("fails DELETE_COMMENT with CommentNotFound and NotCommentAuthor", () => {
    expectRejected(
      reducer,
      withComment(),
      byAlice(actions.deleteComment({ id: "missing", at })),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      withComment(),
      byBob(actions.deleteComment({ id: "c1", at })),
      "NotCommentAuthor",
    );
  });

  it("refuses any change to a deleted or redacted comment, and makes a second delete a no-op", () => {
    const deleted = reducer(
      withComment(),
      byAlice(actions.deleteComment({ id: "c1", at })),
    );
    const redacted = reducer(
      withComment(),
      actions.redactComment({ id: "c1", at }),
    );
    for (const document of [deleted, redacted]) {
      expectRejected(
        reducer,
        document,
        byAlice(actions.editComment({ id: "c1", body: "Again", at })),
        "CommentNotFound",
      );
      expectRejected(
        reducer,
        document,
        byAlice(actions.addReaction({ id: "c1", emoji: "👍", at })),
        "CommentNotFound",
      );
      expectRejected(
        reducer,
        document,
        byAlice(actions.removeReaction({ id: "c1", emoji: "👍", at })),
        "CommentNotFound",
      );
      expectNoOp(
        reducer,
        document,
        byAlice(actions.deleteComment({ id: "c1", at: LATER })),
      );
    }
  });
});

describe("REDACT_COMMENT", () => {
  it("replaces the body and records the time, also on a deleted comment", () => {
    const document = apply(
      withComment(),
      byAlice(actions.deleteComment({ id: "c1", at })),
      actions.redactComment({ id: "c1", at: LATER }),
    );
    expect(document.state.global.comments[0]).toMatchObject({
      body: "[redacted]",
      redactedAt: LATER,
    });
    expectNoOp(reducer, document, actions.redactComment({ id: "c1", at }));
  });

  // AC 05-31
  it("fails with CommentNotFound", () => {
    expectRejected(
      reducer,
      withComment(),
      actions.redactComment({ id: "missing", at }),
      "CommentNotFound",
    );
  });
});

describe("reactions", () => {
  it("adds one reaction per person and emoji, and removes the signer's own", () => {
    let document = apply(
      withComment(),
      byAlice(actions.addReaction({ id: "c1", emoji: "👍", at })),
      byBob(actions.addReaction({ id: "c1", emoji: "👍", at })),
      byBob(actions.addReaction({ id: "c1", emoji: "🇺🇸", at })),
      byBob(actions.addReaction({ id: "c1", emoji: "1️⃣", at })),
    );
    expect(document.state.global.comments[0].reactions).toStrictEqual([
      { emoji: "👍", address: ALICE },
      { emoji: "👍", address: BOB },
      { emoji: "🇺🇸", address: BOB },
      { emoji: "1️⃣", address: BOB },
    ]);
    document = reducer(
      document,
      byBob(actions.removeReaction({ id: "c1", emoji: "👍", at })),
    );
    expect(document.state.global.comments[0].reactions).toHaveLength(3);
    expect(document.state.global.comments[0].reactions[0].address).toBe(ALICE);
  });

  // AC 05-31
  it("treats a reaction already present, or absent on removal, as a no-op", () => {
    const document = reducer(
      withComment(),
      byAlice(actions.addReaction({ id: "c1", emoji: "👍", at })),
    );
    expectNoOp(
      reducer,
      document,
      byAlice(actions.addReaction({ id: "c1", emoji: "👍", at })),
    );
    expectNoOp(
      reducer,
      document,
      byBob(actions.removeReaction({ id: "c1", emoji: "👍", at })),
    );
  });

  // AC 05-31
  it("fails ADD_REACTION with CommentNotFound and InvalidInput", () => {
    expectRejected(
      reducer,
      withComment(),
      byAlice(actions.addReaction({ id: "missing", emoji: "👍", at })),
      "CommentNotFound",
    );
    for (const emoji of ["", "a", "👍👍", ":+1:"]) {
      expectRejected(
        reducer,
        withComment(),
        byAlice(actions.addReaction({ id: "c1", emoji, at })),
        "InvalidInput",
      );
    }
    expectRejected(
      reducer,
      withComment(),
      actions.addReaction({ id: "c1", emoji: "👍", at }),
      "InvalidInput",
    );
  });

  // AC 05-31
  it("fails REMOVE_REACTION with CommentNotFound", () => {
    expectRejected(
      reducer,
      withComment(),
      byAlice(actions.removeReaction({ id: "missing", emoji: "👍", at })),
      "CommentNotFound",
    );
  });
});
