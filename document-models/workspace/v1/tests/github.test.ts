import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  BOT,
  expectRejected,
  lastOperation,
} from "../../../shared/testing.js";
import { WorkspaceV1 } from "../../index.js";

const { actions, reducer, utils } = WorkspaceV1;
const at = AT;
const rosters = {
  owners: "roster-owners",
  admins: "roster-admins",
  members: "roster-members",
  guests: "roster-guests",
  bots: "roster-bots",
};
const initialized = () =>
  reducer(
    utils.createDocument(),
    actions.initWorkspace({
      name: "Acme",
      slug: "acme",
      switchboard: { address: BOT, appKey: "did:key:bot", url: null },
      rosters,
      settings: { autoWatch: true },
      at,
    }),
  );
const profile = (address: string, handle: string) => ({
  id: `member-${handle}`,
  address,
  handle,
  joinedAt: at,
});
const withAlice = () =>
  reducer(
    initialized(),
    actions.upsertMemberProfile({ profile: profile(ALICE, "alice"), at }),
  );
const connection = {
  id: "conn-1",
  host: "github.com",
  kind: "APP_USER" as const,
  accountLogin: "alice",
  ownerAddress: ALICE,
  secretRef: "secret-1",
  createdAt: at,
};

describe("SET_MEMBER_GITHUB", () => {
  it("stores the login and user id, and clears them", () => {
    let document = reducer(
      withAlice(),
      actions.setMemberGithub({
        address: ALICE.toUpperCase().replace("0X", "0x"),
        githubLogin: "alice",
        githubUserId: 7,
        at,
      }),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global.members[0]).toMatchObject({
      githubLogin: "alice",
      githubUserId: 7,
    });
    document = reducer(
      document,
      actions.setMemberGithub({
        address: ALICE,
        githubLogin: null,
        githubUserId: null,
        at,
      }),
    );
    expect(document.state.global.members[0]).toMatchObject({
      githubLogin: null,
      githubUserId: null,
    });
  });

  it("leaves a field out when the input omits it", () => {
    const document = reducer(
      reducer(
        withAlice(),
        actions.setMemberGithub({
          address: ALICE,
          githubLogin: "alice",
          githubUserId: 7,
          at,
        }),
      ),
      actions.setMemberGithub({ address: ALICE, githubLogin: "alice2", at }),
    );
    expect(document.state.global.members[0]).toMatchObject({
      githubLogin: "alice2",
      githubUserId: 7,
    });
  });

  it("fails with MemberNotFound", () => {
    expectRejected(
      reducer,
      withAlice(),
      actions.setMemberGithub({
        address: BOB,
        githubLogin: "bob",
        githubUserId: 8,
        at,
      }),
      "MemberNotFound",
    );
  });
});

describe("ADD_GITHUB_CONNECTION and REMOVE_GITHUB_CONNECTION", () => {
  it("adds a connection and removes it", () => {
    let document = reducer(
      initialized(),
      actions.addGithubConnection({
        connection: {
          ...connection,
          ownerAddress: ALICE.toUpperCase().replace("0X", "0x"),
        },
        at,
      }),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global.githubConnections).toStrictEqual([
      { ...connection, ownerAddress: ALICE },
    ]);
    document = reducer(
      document,
      actions.removeGithubConnection({ id: "conn-1", at }),
    );
    expect(document.state.global.githubConnections).toStrictEqual([]);
  });

  it("fails with DuplicateConnection for the same id or the same secret", () => {
    const added = reducer(
      initialized(),
      actions.addGithubConnection({ connection, at }),
    );
    expectRejected(
      reducer,
      added,
      actions.addGithubConnection({ connection, at }),
      "DuplicateConnection",
    );
    expectRejected(
      reducer,
      added,
      actions.addGithubConnection({
        connection: { ...connection, id: "conn-2" },
        at,
      }),
      "DuplicateConnection",
    );
  });

  it("fails with ConnectionNotFound", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.removeGithubConnection({ id: "missing", at }),
      "ConnectionNotFound",
    );
  });
});
