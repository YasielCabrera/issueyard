import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  LATER,
  expectNoOp,
  expectRejected,
  signedBy,
} from "../../../shared/testing.js";
import { actions, apply, created, reducer } from "./helpers.js";

const at = AT;
const pr = (source: "USER" | "AGENT" | "AUTOMATION" = "USER", id = "link-1") =>
  actions.addLink({
    id,
    kind: "PULL_REQUEST",
    key: "github.com/acme/api#30",
    url: "https://github.com/acme/api/pull/30",
    title: "Fix login",
    state: "open",
    source,
    closing: true,
    at,
  });

describe("ADD_LINK", () => {
  it("adds a link with the signer as the one who added it", () => {
    const document = reducer(created(), signedBy(pr(), ALICE, "did:key:alice"));
    expect(document.state.global.links).toStrictEqual([
      {
        id: "link-1",
        kind: "PULL_REQUEST",
        key: "github.com/acme/api#30",
        url: "https://github.com/acme/api/pull/30",
        title: "Fix login",
        state: "open",
        closing: true,
        source: "USER",
        addedBy: {
          address: ALICE,
          appKey: "did:key:alice",
          label: null,
          githubLogin: null,
        },
        createdAt: AT,
        updatedAt: AT,
      },
    ]);
  });

  it.each([
    ["GITHUB_ISSUE", "github.com/acme/api#12"],
    ["BRANCH", "github.com/acme/api@feature/Login"],
    ["URL", "https://example.com/docs?page=2"],
    ["URL", "http://localhost:3000"],
  ] as const)("accepts a %s key in normal form: %s", (kind, key) => {
    const document = reducer(
      created(),
      actions.addLink({
        id: "l",
        kind,
        key,
        source: "AGENT",
        closing: true,
        at,
      }),
    );
    expect(document.state.global.links[0]).toMatchObject({
      key,
      closing: null,
      url: null,
    });
  });

  // AC 05-31
  it("treats a link of the same kind and key as a no-op", () => {
    expectNoOp(reducer, reducer(created(), pr()), pr("AGENT", "link-2"));
  });

  // AC 05-31
  it.each([
    ["PULL_REQUEST", "github.com/Acme/api#30"],
    ["PULL_REQUEST", "acme/api#30"],
    ["GITHUB_ISSUE", "github.com/acme/api#0"],
    ["BRANCH", "github.com/acme/api"],
    ["URL", "HTTPS://example.com/a"],
    ["URL", "https://example.com/a#top"],
    ["URL", "https://example.com/"],
    ["URL", "javascript:alert(1)"],
  ] as const)(
    "fails a %s key out of normal form with InvalidInput: %s",
    (kind, key) => {
      expectRejected(
        reducer,
        created(),
        actions.addLink({ id: "l", kind, key, source: "USER", at }),
        "InvalidInput",
      );
    },
  );

  // AC 05-31
  it("fails an automation link that was removed with LinkTombstoned, and a person's add clears the tombstone", () => {
    const removed = apply(
      created(),
      pr("AUTOMATION"),
      actions.removeLink({ id: "link-1", at: LATER }),
    );
    expect(removed.state.global.linkTombstones).toStrictEqual([
      { kind: "PULL_REQUEST", key: "github.com/acme/api#30", removedAt: LATER },
    ]);
    expectRejected(
      reducer,
      removed,
      pr("AUTOMATION", "link-2"),
      "LinkTombstoned",
    );
    const readded = reducer(removed, pr("USER", "link-2"));
    expect(readded.state.global.linkTombstones).toStrictEqual([]);
    expect(readded.state.global.links.map((l) => l.id)).toStrictEqual([
      "link-2",
    ]);
  });
});

describe("UPDATE_LINK_SNAPSHOT", () => {
  it("updates the given snapshot fields and keeps the others", () => {
    const document = reducer(
      reducer(created(), pr()),
      actions.updateLinkSnapshot({
        id: "link-1",
        title: "Fix login redirect",
        closing: false,
        mergedIntoDefaultBranch: false,
        at: LATER,
      }),
    );
    expect(document.state.global.links[0]).toMatchObject({
      url: "https://github.com/acme/api/pull/30",
      title: "Fix login redirect",
      state: "open",
      closing: false,
      updatedAt: LATER,
    });
  });

  it("never changes a merged pull request's state back", () => {
    const merged = apply(
      created(),
      pr(),
      actions.updateLinkSnapshot({
        id: "link-1",
        state: "merged",
        url: "https://github.com/acme/api/pull/31",
        mergedIntoDefaultBranch: true,
        at,
      }),
    );
    const document = reducer(
      merged,
      actions.updateLinkSnapshot({ id: "link-1", state: "closed", at }),
    );
    expect(document.state.global.links[0].state).toBe("merged");
  });

  it("stores closing only on pull request links", () => {
    const document = apply(
      created(),
      actions.addLink({
        id: "issue",
        kind: "GITHUB_ISSUE",
        key: "github.com/acme/api#12",
        source: "USER",
        at,
      }),
      actions.updateLinkSnapshot({
        id: "issue",
        state: "closed",
        closing: true,
        at,
      }),
    );
    expect(document.state.global.links[0]).toMatchObject({
      state: "closed",
      closing: null,
    });
  });

  // AC 05-31
  it("treats an unknown id as a no-op", () => {
    expectNoOp(
      reducer,
      reducer(created(), pr()),
      actions.updateLinkSnapshot({ id: "missing", title: "x", at }),
    );
  });
});

describe("REMOVE_LINK", () => {
  it("replaces an earlier tombstone of the same link", () => {
    const document = apply(
      created(),
      pr(),
      actions.removeLink({ id: "link-1", at }),
      pr("USER", "link-2"),
      actions.removeLink({ id: "link-2", at: LATER }),
    );
    expect(document.state.global.linkTombstones).toStrictEqual([
      { kind: "PULL_REQUEST", key: "github.com/acme/api#30", removedAt: LATER },
    ]);
  });

  it("leaves no tombstone when automation removes its own link", () => {
    const document = apply(
      created(),
      pr("AUTOMATION"),
      actions.removeLink({ id: "link-1", source: "AUTOMATION", at }),
      pr("AUTOMATION", "link-2"),
    );
    expect(document.state.global.linkTombstones).toStrictEqual([]);
    expect(document.state.global.links.map((link) => link.id)).toStrictEqual([
      "link-2",
    ]);
  });

  // AC 05-31
  it("treats an unknown id as a no-op", () => {
    expectNoOp(
      reducer,
      reducer(created(), pr()),
      actions.removeLink({ id: "missing", at }),
    );
  });
});
