import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOT,
  LATER,
  expectNoOp,
  expectRejected,
  lastOperation,
  signedBy,
} from "../../../shared/testing.js";
import {
  TODO,
  actions,
  apply,
  created,
  reducer,
  type TicketDocument,
} from "./helpers.js";

const at = AT;
const GITHUB_ISSUE = "https://github.com/acme/api/issues/12";
const base = {
  title: "Fix login redirect",
  bodyHash: "hash-1",
  labels: [] as string[],
  assignees: [] as string[],
  state: "OPEN" as const,
};
const snapshot = {
  title: "From GitHub",
  description: "Remote body",
  labelIds: [] as string[],
  assignees: [] as { address?: string | null; githubLogin?: string | null }[],
  statusId: TODO,
};
const linkFields = {
  repositoryId: "repo-1",
  githubRepoId: 99,
  owner: "acme",
  name: "api",
  number: 12,
  nodeId: "I_1",
  url: GITHUB_ISSUE,
  state: "OPEN" as const,
  stateReason: "reopened",
  author: "octocat",
  remoteUpdatedAt: at,
  base,
  keep: "LOCAL" as const,
  remote: snapshot,
  at,
};
const link = (override: Record<string, unknown> = {}) =>
  actions.linkGithubIssue({ ...linkFields, ...override });
const linked = (override: Record<string, unknown> = {}) =>
  reducer(created(), link(override));
const commentLink = {
  commentId: 5,
  url: "https://github.com/acme/api/issues/12#issuecomment-5",
  authorLogin: "octocat",
  syncedBodyHash: "ch-1",
};

function conflicted(
  fields: string[] = ["title", "description"],
  remote: { title?: string; description?: string; bodyHash?: string } = {
    title: "From GitHub",
    description: "Remote body",
    bodyHash: "hash-remote",
  },
): TicketDocument {
  return reducer(
    linked(),
    actions.setConflict({ fields, remote, detectedAt: LATER, at: LATER }),
  );
}

describe("LINK_GITHUB_ISSUE", () => {
  it("keeps the local title and stores the link", () => {
    const pending = reducer(
      created(),
      actions.requestPublish({ repositoryId: "repo-1", at }),
    );
    const document = reducer(pending, link());
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global.title).toBe("Fix login redirect");
    expect(document.state.global.publishRequest).toBeNull();
    expect(document.state.global.github).toMatchObject({
      repositoryId: "repo-1",
      number: 12,
      tracking: "TRACKED",
      stoppedReason: null,
      conflict: null,
      syncedAt: at,
      stateReason: "reopened",
      author: "octocat",
      base,
    });
  });

  it("replaces title, description and status when keeping the remote", () => {
    const document = linked({
      keep: "REMOTE",
      revisionId: "rev-2",
      remote: {
        ...snapshot,
        labelIds: ["bug"],
        assignees: [{ githubLogin: "octocat" }],
      },
    });
    expect(document.state.global).toMatchObject({
      title: "From GitHub",
      description: "Remote body",
      descriptionRevision: 2,
      descriptionRevisionId: "rev-2",
      statusId: TODO,
      labelIds: ["bug"],
    });
    expect(document.state.global.assignees).toStrictEqual([
      { address: null, githubLogin: "octocat" },
    ]);
  });

  it("does not bump the description revision when the remote text matches", () => {
    const document = linked({
      keep: "REMOTE",
      remote: { ...snapshot, description: "" },
    });
    expect(document.state.global.descriptionRevision).toBe(1);
    expect(document.state.global.descriptionRevisionId).toBe("rev-1");
  });

  it("unions labels already on the ticket and drops remote assignees past ten", () => {
    let document = created();
    document = reducer(document, actions.addLabel({ labelId: "bug", at }));
    for (let index = 0; index < 10; index += 1) {
      document = reducer(
        document,
        actions.addAssignee({ githubLogin: `user-${index}`, at }),
      );
    }
    document = reducer(
      document,
      link({
        remote: {
          ...snapshot,
          labelIds: ["bug", "feature"],
          assignees: [{ githubLogin: "extra" }],
        },
      }),
    );
    expect(document.state.global.labelIds).toEqual(["bug", "feature"]);
    expect(document.state.global.assignees).toHaveLength(10);
    expect(
      document.state.global.assignees.some(
        (item) => item.githubLogin === "extra",
      ),
    ).toBe(false);
  });

  it("replaces a stopped link and refuses a tracked one", () => {
    const stopped = reducer(
      linked(),
      actions.stopTracking({ reason: "USER", at: LATER }),
    );
    const again = reducer(
      stopped,
      link({
        number: 40,
        url: "https://github.com/acme/web/issues/40",
        at: LATER,
      }),
    );
    expect(again.state.global.github).toMatchObject({
      number: 40,
      tracking: "TRACKED",
      stoppedReason: null,
    });
    expectRejected(reducer, linked(), link({ number: 13 }), "AlreadyLinked");
  });

  it("fails with InvalidInput when the remote description changes without a revision", () => {
    expectRejected(
      reducer,
      created(),
      link({ keep: "REMOTE" }),
      "InvalidInput",
    );
  });

  it("fails with InvalidInput for an assignee that names both an address and a login", () => {
    expectRejected(
      reducer,
      created(),
      link({
        remote: {
          ...snapshot,
          assignees: [{ address: ALICE, githubLogin: "alice" }],
        },
      }),
      "InvalidInput",
    );
  });
});

describe("REQUEST_PUBLISH and CANCEL_PUBLISH", () => {
  it("records a request and cancels it", () => {
    const requested = reducer(
      created(),
      actions.requestPublish({ repositoryId: "repo-1", at }),
    );
    expect(requested.state.global.publishRequest).toEqual({
      repositoryId: "repo-1",
      requestedAt: at,
    });
    const cancelled = reducer(requested, actions.cancelPublish({ at: LATER }));
    expect(cancelled.state.global.publishRequest).toBeNull();
  });

  it("fails with AlreadyLinked, PublishPending and NoPublishPending", () => {
    expectRejected(
      reducer,
      linked(),
      actions.requestPublish({ repositoryId: "repo-1", at }),
      "AlreadyLinked",
    );
    const stopped = reducer(
      linked(),
      actions.stopTracking({ reason: "USER", at }),
    );
    expectRejected(
      reducer,
      stopped,
      actions.requestPublish({ repositoryId: "repo-1", at }),
      "AlreadyLinked",
    );
    const requested = reducer(
      created(),
      actions.requestPublish({ repositoryId: "repo-1", at }),
    );
    expectRejected(
      reducer,
      requested,
      actions.requestPublish({ repositoryId: "repo-2", at: LATER }),
      "PublishPending",
    );
    expectRejected(
      reducer,
      created(),
      actions.cancelPublish({ at }),
      "NoPublishPending",
    );
  });
});

describe("APPLY_REMOTE", () => {
  const remoteBase = { ...base, title: "From GitHub", bodyHash: "hash-2" };

  it("applies a guarded title and advances the remote time", () => {
    const document = reducer(
      linked(),
      actions.applyRemote({
        remoteUpdatedAt: LATER,
        state: "CLOSED",
        stateReason: "completed",
        owner: "acme-org",
        name: "api2",
        url: "https://github.com/acme-org/api2/issues/12",
        title: { value: "From GitHub", ifLocal: "Fix login redirect" },
        base: remoteBase,
        at: LATER,
      }),
    );
    expect(document.state.global.title).toBe("From GitHub");
    expect(document.state.global.github).toMatchObject({
      state: "CLOSED",
      stateReason: "completed",
      owner: "acme-org",
      name: "api2",
      url: "https://github.com/acme-org/api2/issues/12",
      remoteUpdatedAt: LATER,
      syncedAt: LATER,
      base: remoteBase,
    });
  });

  it("leaves a missed guard in place and still applies the other fields", () => {
    const document = apply(
      linked(),
      actions.addLabel({ labelId: "bug", at }),
      actions.addAssignee({ githubLogin: "octocat", at }),
    );
    const applied = reducer(
      document,
      actions.applyRemote({
        remoteUpdatedAt: LATER,
        state: "OPEN",
        title: { value: "Other", ifLocal: "not the title" },
        description: {
          value: "Remote body",
          ifRevisionId: "rev-1",
          revisionId: "rev-9",
        },
        status: {
          statusId: "status-review",
          sortKey: "b0",
          ifStatusId: "other",
        },
        addLabelIds: ["bug", "feature"],
        removeLabelIds: ["gone"],
        addAssignees: [
          { githubLogin: "octocat" },
          { address: ALICE, githubLogin: "nope" },
        ],
        removeAssignees: [
          { githubLogin: "nobody" },
          { address: ALICE, githubLogin: "both" },
        ],
        base: {
          ...base,
          bodyHash: "hash-9",
          labels: ["feature"],
          assignees: ["octocat"],
        },
        at: LATER,
      }),
    );
    expect(applied.state.global.title).toBe("Fix login redirect");
    expect(applied.state.global.description).toBe("Remote body");
    expect(applied.state.global.descriptionRevisionId).toBe("rev-9");
    expect(applied.state.global.statusId).toBe(TODO);
    expect(applied.state.global.labelIds).toEqual(["bug", "feature"]);
    expect(applied.state.global.github).toMatchObject({
      remoteUpdatedAt: at,
      base: { title: "Fix login redirect", bodyHash: "hash-9", state: "OPEN" },
    });
  });

  it("applies a status guard and ignores assignees past the cap", () => {
    let document = linked();
    for (let index = 0; index < 10; index += 1) {
      document = reducer(
        document,
        actions.addAssignee({ githubLogin: `user-${index}`, at }),
      );
    }
    document = reducer(
      document,
      actions.applyRemote({
        remoteUpdatedAt: LATER,
        state: "OPEN",
        status: { statusId: "status-review", sortKey: "b0", ifStatusId: TODO },
        addAssignees: [{ githubLogin: "extra" }],
        base,
        at: LATER,
      }),
    );
    expect(document.state.global.statusId).toBe("status-review");
    expect(document.state.global.sortKey).toBe("b0");
    expect(document.state.global.assignees).toHaveLength(10);
    expect(
      document.state.global.assignees.map((item) => item.githubLogin),
    ).not.toContain("extra");
    document = reducer(
      document,
      actions.applyRemote({
        remoteUpdatedAt: LATER,
        state: "OPEN",
        removeAssignees: [{ githubLogin: "user-0" }],
        base,
        at: LATER,
      }),
    );
    expect(
      document.state.global.assignees.map((item) => item.githubLogin),
    ).not.toContain("user-0");
    expect(document.state.global.github?.remoteUpdatedAt).toBe(LATER);
  });

  it("is a no-op for an older remoteUpdatedAt and fails when the ticket is not linked", () => {
    const document = linked();
    expectNoOp(
      reducer,
      document,
      actions.applyRemote({
        remoteUpdatedAt: "2020-01-01T00:00:00.000Z",
        state: "CLOSED",
        title: { value: "Stale", ifLocal: "Fix login redirect" },
        base: { ...base, title: "Stale" },
        at,
      }),
    );
    expectRejected(
      reducer,
      created(),
      actions.applyRemote({ remoteUpdatedAt: at, state: "OPEN", base, at }),
      "NotLinked",
    );
  });
});

describe("MARK_PUSHED and SET_CONFLICT", () => {
  it("writes the pushed base and never moves remoteUpdatedAt backward", () => {
    const pushed = reducer(
      linked(),
      actions.markPushed({
        remoteUpdatedAt: LATER,
        base: { title: "Sent", labels: ["bug"] },
        at: LATER,
      }),
    );
    expect(pushed.state.global.github).toMatchObject({
      remoteUpdatedAt: LATER,
      base: { title: "Sent", bodyHash: "hash-1", labels: ["bug"] },
    });
    const older = reducer(
      pushed,
      actions.markPushed({
        remoteUpdatedAt: at,
        base: { state: "CLOSED", assignees: ["octocat"], bodyHash: "hash-3" },
        at,
      }),
    );
    expect(older.state.global.github).toMatchObject({
      remoteUpdatedAt: LATER,
      base: { state: "CLOSED", assignees: ["octocat"], bodyHash: "hash-3" },
    });
  });

  it("links a pushed comment and fails when the comment or the link is missing", () => {
    const withComment = reducer(
      linked(),
      signedBy(
        actions.addComment({ id: "c1", body: "Hello", internal: false, at }),
        ALICE,
      ),
    );
    const pushed = reducer(
      withComment,
      actions.markPushed({
        remoteUpdatedAt: LATER,
        comment: { id: "c1", github: commentLink },
        at: LATER,
      }),
    );
    expect(pushed.state.global.comments[0].github).toEqual(commentLink);
    expectRejected(
      reducer,
      linked(),
      actions.markPushed({
        remoteUpdatedAt: LATER,
        comment: { id: "missing", github: commentLink },
        at: LATER,
      }),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      created(),
      actions.markPushed({ remoteUpdatedAt: at, at }),
      "NotLinked",
    );
  });

  it("stores the conflict and leaves remoteUpdatedAt alone", () => {
    const document = conflicted();
    expect(document.state.global.github?.remoteUpdatedAt).toBe(at);
    expect(
      JSON.parse(document.state.global.github?.conflict?.remote ?? ""),
    ).toEqual({
      title: "From GitHub",
      description: "Remote body",
      bodyHash: "hash-remote",
    });
    const replaced = reducer(
      document,
      actions.setConflict({
        fields: ["title"],
        remote: { title: "Newer" },
        detectedAt: LATER,
        at: LATER,
      }),
    );
    expect(replaced.state.global.github?.conflict?.fields).toEqual(["title"]);
    expectRejected(
      reducer,
      created(),
      actions.setConflict({
        fields: ["title"],
        remote: { title: "x" },
        detectedAt: at,
        at,
      }),
      "NotLinked",
    );
  });
});

describe("RESOLVE_CONFLICT", () => {
  it("keeps GitHub's values and bumps the description revision", () => {
    const document = reducer(
      conflicted(),
      actions.resolveConflict({
        keep: "REMOTE",
        revisionId: "rev-3",
        at: LATER,
      }),
    );
    expect(document.state.global).toMatchObject({
      title: "From GitHub",
      description: "Remote body",
      descriptionRevision: 2,
      descriptionRevisionId: "rev-3",
    });
    expect(document.state.global.github).toMatchObject({
      conflict: null,
      base: { title: "From GitHub", bodyHash: "hash-remote" },
    });
  });

  it("keeps the local text and sets base to the remote values", () => {
    const document = reducer(
      conflicted(),
      actions.resolveConflict({
        keep: "LOCAL",
        revisionId: "rev-3",
        at: LATER,
      }),
    );
    expect(document.state.global.title).toBe("Fix login redirect");
    expect(document.state.global.descriptionRevision).toBe(1);
    expect(document.state.global.github?.base).toMatchObject({
      title: "From GitHub",
      bodyHash: "hash-remote",
    });
    expect(document.state.global.github?.conflict).toBeNull();
  });

  it("stores a merged text and the remote base", () => {
    const document = reducer(
      conflicted(),
      actions.resolveConflict({
        keep: "MERGED",
        merged: { title: "Both", description: "Both bodies" },
        revisionId: "rev-4",
        at: LATER,
      }),
    );
    expect(document.state.global).toMatchObject({
      title: "Both",
      description: "Both bodies",
      descriptionRevisionId: "rev-4",
    });
    expect(document.state.global.github?.base.title).toBe("From GitHub");
  });

  it("leaves the description when a merge omits it", () => {
    const document = reducer(
      conflicted(["title"]),
      actions.resolveConflict({
        keep: "MERGED",
        merged: { title: "Both" },
        revisionId: "rev-4",
        at: LATER,
      }),
    );
    expect(document.state.global.description).toBe("");
    expect(document.state.global.title).toBe("Both");
  });

  it("fails with NoConflict and InvalidInput", () => {
    expectRejected(
      reducer,
      linked(),
      actions.resolveConflict({ keep: "LOCAL", revisionId: "rev-3", at }),
      "NoConflict",
    );
    expectRejected(
      reducer,
      created(),
      actions.resolveConflict({ keep: "REMOTE", revisionId: "rev-3", at }),
      "NoConflict",
    );
    expectRejected(
      reducer,
      conflicted(),
      actions.resolveConflict({ keep: "MERGED", revisionId: "rev-3", at }),
      "InvalidInput",
    );
    expectRejected(
      reducer,
      conflicted(["title"], { description: "only" }),
      actions.resolveConflict({ keep: "REMOTE", revisionId: "rev-3", at }),
      "InvalidInput",
    );
    expectRejected(
      reducer,
      conflicted(["description"], { title: "only" }),
      actions.resolveConflict({ keep: "LOCAL", revisionId: "rev-3", at }),
      "InvalidInput",
    );
    const broken = conflicted();
    broken.state.global.github!.conflict!.remote = "not-json";
    expectRejected(
      reducer,
      broken,
      actions.resolveConflict({ keep: "LOCAL", revisionId: "rev-3", at }),
      "InvalidInput",
    );
  });
});

describe("STOP_TRACKING, RESUME_TRACKING and REPOINT_GITHUB_ISSUE", () => {
  it("stops, resumes under a new binding, and repoints the GitHub issue", () => {
    const stopped = reducer(
      linked(),
      actions.stopTracking({ reason: "REPOSITORY_REMOVED", at: LATER }),
    );
    expect(stopped.state.global.github).toMatchObject({
      tracking: "STOPPED",
      stoppedReason: "REPOSITORY_REMOVED",
      base,
    });
    const resumed = reducer(
      stopped,
      actions.resumeTracking({ repositoryId: "repo-2", at: LATER }),
    );
    expect(resumed.state.global.github).toMatchObject({
      repositoryId: "repo-2",
      tracking: "TRACKED",
      stoppedReason: null,
    });
    const repointed = reducer(
      resumed,
      actions.repointGithubIssue({
        repositoryId: "repo-2",
        githubRepoId: 100,
        owner: "acme",
        name: "web",
        number: 40,
        nodeId: "I_2",
        url: "https://github.com/acme/web/issues/40",
        at: LATER,
      }),
    );
    expect(repointed.state.global.github).toMatchObject({
      name: "web",
      number: 40,
      githubRepoId: 100,
      remoteUpdatedAt: at,
      base,
    });
  });

  it("fails with NotLinked, AlreadyStopped and NotStopped", () => {
    expectRejected(
      reducer,
      created(),
      actions.stopTracking({ reason: "USER", at }),
      "NotLinked",
    );
    const stopped = reducer(
      linked(),
      actions.stopTracking({ reason: "USER", at }),
    );
    expectRejected(
      reducer,
      stopped,
      actions.stopTracking({ reason: "DELETED", at: LATER }),
      "AlreadyStopped",
    );
    expectRejected(
      reducer,
      linked(),
      actions.resumeTracking({ repositoryId: "repo-1", at }),
      "NotStopped",
    );
    expectRejected(
      reducer,
      created(),
      actions.resumeTracking({ repositoryId: "repo-1", at }),
      "NotStopped",
    );
    expectRejected(
      reducer,
      created(),
      actions.repointGithubIssue({
        repositoryId: "repo-1",
        githubRepoId: 1,
        owner: "acme",
        name: "api",
        number: 1,
        nodeId: "I",
        url: GITHUB_ISSUE,
        at,
      }),
      "NotLinked",
    );
  });
});

describe("remote comments", () => {
  const imported = () =>
    reducer(
      created(),
      signedBy(
        actions.importRemoteComment({
          id: "c-remote",
          body: "On GitHub",
          internal: false,
          github: commentLink,
          at,
        }),
        BOT,
        "did:key:bot",
      ),
    );

  it("imports a comment as the bot with the GitHub login, and ignores a repeat", () => {
    const document = imported();
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global.comments).toMatchObject([
      {
        id: "c-remote",
        parentId: null,
        body: "On GitHub",
        internal: false,
        author: { address: BOT, appKey: "did:key:bot", githubLogin: "octocat" },
        github: commentLink,
      },
    ]);
    expectNoOp(
      reducer,
      document,
      actions.importRemoteComment({
        id: "c-remote",
        body: "Again",
        internal: false,
        github: commentLink,
        at: LATER,
      }),
    );
  });

  it("applies a remote edit and delete, and a second delete changes nothing", () => {
    const edited = reducer(
      imported(),
      actions.applyRemoteCommentEdit({
        id: "c-remote",
        body: "Edited",
        syncedBodyHash: "ch-2",
        at: LATER,
      }),
    );
    expect(edited.state.global.comments[0]).toMatchObject({
      body: "Edited",
      editedAt: LATER,
      github: { syncedBodyHash: "ch-2" },
    });
    const deleted = reducer(
      edited,
      actions.applyRemoteCommentDelete({ id: "c-remote", at: LATER }),
    );
    expect(deleted.state.global.comments[0].deletedAt).toBe(LATER);
    expectNoOp(
      reducer,
      deleted,
      actions.applyRemoteCommentDelete({ id: "c-remote", at: LATER }),
    );
  });

  it("fails with CommentNotFound", () => {
    expectRejected(
      reducer,
      created(),
      actions.applyRemoteCommentEdit({
        id: "c1",
        body: "x",
        syncedBodyHash: "h",
        at,
      }),
      "CommentNotFound",
    );
    const local = reducer(
      created(),
      signedBy(
        actions.addComment({ id: "c1", body: "Local", internal: false, at }),
        ALICE,
      ),
    );
    expectRejected(
      reducer,
      local,
      actions.applyRemoteCommentEdit({
        id: "c1",
        body: "x",
        syncedBodyHash: "h",
        at,
      }),
      "CommentNotFound",
    );
    expectRejected(
      reducer,
      created(),
      actions.applyRemoteCommentDelete({ id: "missing", at }),
      "CommentNotFound",
    );
  });
});
