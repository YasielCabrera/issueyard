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
import { InitiativeV1 } from "../../index.js";

const { actions, reducer, utils } = InitiativeV1;

const init = { title: "Launch", revisionId: "rev-1", at: AT };

const created = (input: Record<string, unknown> = {}) =>
  reducer(
    utils.createDocument(),
    signedBy(
      actions.initInitiative({ ...init, ...input }),
      ALICE,
      "did:key:alice",
    ),
  );

const apply = (
  document: ReturnType<typeof created>,
  action: unknown,
  signer = ALICE,
) => reducer(document, signedBy(action as never, signer));

describe("INIT_INITIATIVE", () => {
  it("fills the state from the input and the signer", () => {
    const document = created({
      title: "  Launch  ",
      description: "Why",
      status: "ACTIVE",
      ownerAddress: BOB.toUpperCase().replace("0X", "0x"),
      priority: "HIGH",
      startDate: "2026-12-01",
      targetDate: "2026-12-31",
      projectIds: ["p1", "p2", "p1"],
    });
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      title: "Launch",
      description: "Why",
      descriptionRevision: 1,
      descriptionRevisionId: "rev-1",
      status: "ACTIVE",
      ownerAddress: BOB,
      priority: "HIGH",
      startDate: "2026-12-01",
      targetDate: "2026-12-31",
      projectIds: ["p1", "p2"],
      createdAt: AT,
      createdBy: { address: ALICE, appKey: "did:key:alice" },
    });
  });

  it("defaults to Planned with no priority", () => {
    expect(created().state.global).toMatchObject({
      status: "PLANNED",
      priority: "NONE",
      ownerAddress: null,
      projectIds: [],
    });
  });

  it("rejects a second init", () => {
    expectRejected(
      reducer,
      created(),
      actions.initInitiative(init),
      "AlreadyInitialized",
    );
  });

  it("rejects a bad title, a long description and reversed dates", () => {
    const fresh = utils.createDocument();
    for (const title of ["   ", "x".repeat(201), "two\nlines"]) {
      expectRejected(
        reducer,
        fresh,
        actions.initInitiative({ ...init, title }),
        "TitleInvalid",
      );
    }
    expectRejected(
      reducer,
      fresh,
      actions.initInitiative({ ...init, description: "x".repeat(100_001) }),
      "DescriptionTooLong",
    );
    expectRejected(
      reducer,
      fresh,
      actions.initInitiative({
        ...init,
        startDate: "2026-12-10",
        targetDate: "2026-12-09",
      }),
      "InvalidDateRange",
    );
  });
});

describe("SET_INITIATIVE_TITLE", () => {
  it("trims the title and rejects an invalid one", () => {
    const document = apply(
      created(),
      actions.setInitiativeTitle({ title: " New ", at: LATER }),
    );
    expect(document.state.global.title).toBe("New");
    for (const title of ["", "a\r\nb", "x".repeat(201)]) {
      expectRejected(
        reducer,
        document,
        actions.setInitiativeTitle({ title, at: LATER }),
        "TitleInvalid",
      );
    }
  });
});

describe("SET_INITIATIVE_DESCRIPTION", () => {
  const set = (document: ReturnType<typeof created>, input = {}) =>
    actions.setInitiativeDescription({
      description: "Body",
      expectedRevisionId: document.state.global.descriptionRevisionId,
      revisionId: "rev-2",
      at: LATER,
      ...input,
    });

  it("replaces the text and bumps the revision", () => {
    const base = created();
    const document = apply(base, set(base));
    expect(document.state.global).toMatchObject({
      description: "Body",
      descriptionRevision: 2,
      descriptionRevisionId: "rev-2",
    });
  });

  it("rejects a stale revision and an oversized text", () => {
    const base = created();
    expectRejected(
      reducer,
      base,
      set(base, { expectedRevisionId: "other" }),
      "StaleRevision",
    );
    expectRejected(
      reducer,
      base,
      set(base, { description: "x".repeat(100_001) }),
      "DescriptionTooLong",
    );
  });
});

describe("simple setters", () => {
  it("sets status, owner and priority; null clears the owner", () => {
    let document = created({ ownerAddress: BOB });
    document = apply(
      document,
      actions.setInitiativeStatus({ status: "COMPLETED", at: LATER }),
    );
    document = apply(
      document,
      actions.setInitiativePriority({ priority: "URGENT", at: LATER }),
    );
    expect(document.state.global).toMatchObject({
      status: "COMPLETED",
      priority: "URGENT",
      ownerAddress: BOB,
    });
    document = apply(
      document,
      actions.setInitiativeOwner({ ownerAddress: ALICE, at: LATER }),
    );
    expect(document.state.global.ownerAddress).toBe(ALICE);
    document = apply(
      document,
      actions.setInitiativeOwner({ ownerAddress: null, at: LATER }),
    );
    expect(document.state.global.ownerAddress).toBeNull();
  });
});

describe("SET_INITIATIVE_DATES", () => {
  const dated = () =>
    created({ startDate: "2026-12-01", targetDate: "2026-12-31" });

  it("keeps a date that is left out and clears one set to null", () => {
    let document = apply(
      dated(),
      actions.setInitiativeDates({ targetDate: "2027-01-15", at: LATER }),
    );
    expect(document.state.global).toMatchObject({
      startDate: "2026-12-01",
      targetDate: "2027-01-15",
    });
    document = apply(
      document,
      actions.setInitiativeDates({ startDate: null, at: LATER }),
    );
    expect(document.state.global).toMatchObject({
      startDate: null,
      targetDate: "2027-01-15",
    });
  });

  it("rejects a target before the start after the change", () => {
    expectRejected(
      reducer,
      dated(),
      actions.setInitiativeDates({ targetDate: "2026-11-30", at: LATER }),
      "InvalidDateRange",
    );
    expectRejected(
      reducer,
      dated(),
      actions.setInitiativeDates({ startDate: "2027-01-01", at: LATER }),
      "InvalidDateRange",
    );
  });
});

describe("initiative projects", () => {
  it("adds and removes a project, and is a no-op when already so", () => {
    const base = created({ projectIds: ["p1"] });
    expectNoOp(
      reducer,
      base,
      signedBy(
        actions.addInitiativeProject({ projectId: "p1", at: LATER }),
        ALICE,
      ),
    );
    expectNoOp(
      reducer,
      base,
      signedBy(
        actions.removeInitiativeProject({ projectId: "p9", at: LATER }),
        ALICE,
      ),
    );
    let document = apply(
      base,
      actions.addInitiativeProject({ projectId: "p2", at: LATER }),
    );
    expect(document.state.global.projectIds).toEqual(["p1", "p2"]);
    document = apply(
      document,
      actions.removeInitiativeProject({ projectId: "p1", at: LATER }),
    );
    expect(document.state.global.projectIds).toEqual(["p2"]);
  });
});

describe("initiative updates", () => {
  const post = (document: ReturnType<typeof created>, body = "On track") =>
    apply(
      document,
      actions.addInitiativeUpdate({ id: "u1", body, at: LATER }),
      ALICE,
    );

  it("adds a trimmed update authored by the signer, once per id", () => {
    const document = post(created(), "  On track  ");
    expect(document.state.global.updates).toEqual([
      {
        id: "u1",
        body: "On track",
        author: expect.objectContaining({ address: ALICE }) as unknown,
        createdAt: LATER,
        editedAt: null,
      },
    ]);
    expect(post(document, "again").state.global.updates).toHaveLength(1);
  });

  // AC 09-17
  it("rejects an empty update with UpdateEmpty", () => {
    expectRejected(
      reducer,
      created(),
      actions.addInitiativeUpdate({ id: "u1", body: "  ", at: LATER }),
      "UpdateEmpty",
    );
  });

  // AC 09-17
  it("rejects a 10,001-character update with UpdateTooLong", () => {
    expectRejected(
      reducer,
      created(),
      actions.addInitiativeUpdate({
        id: "u1",
        body: "x".repeat(10_001),
        at: LATER,
      }),
      "UpdateTooLong",
    );
    const ok = post(created(), "x".repeat(10_000));
    expect(ok.state.global.updates).toHaveLength(1);
  });

  it("lets the author edit and delete their update", () => {
    let document = apply(
      post(created()),
      actions.editInitiativeUpdate({ id: "u1", body: " Better ", at: AT }),
    );
    expect(document.state.global.updates[0]).toMatchObject({
      body: "Better",
      editedAt: AT,
      createdAt: LATER,
    });
    document = apply(
      document,
      actions.deleteInitiativeUpdate({ id: "u1", at: LATER }),
    );
    expect(document.state.global.updates).toEqual([]);
  });

  // AC 09-17
  it("rejects another member's edit or delete with NotAuthor", () => {
    const document = post(created());
    expectRejected(
      reducer,
      document,
      signedBy(
        actions.editInitiativeUpdate({ id: "u1", body: "Mine", at: AT }),
        BOB,
      ),
      "NotAuthor",
    );
    expectRejected(
      reducer,
      document,
      signedBy(actions.deleteInitiativeUpdate({ id: "u1", at: AT }), BOB),
      "NotAuthor",
    );
  });

  it("rejects an unknown update and invalid edit bodies", () => {
    const document = post(created());
    expectRejected(
      reducer,
      document,
      signedBy(
        actions.editInitiativeUpdate({ id: "nope", body: "x", at: AT }),
        ALICE,
      ),
      "UpdateNotFound",
    );
    expectRejected(
      reducer,
      document,
      signedBy(actions.deleteInitiativeUpdate({ id: "nope", at: AT }), ALICE),
      "UpdateNotFound",
    );
    expectRejected(
      reducer,
      document,
      signedBy(
        actions.editInitiativeUpdate({ id: "u1", body: " ", at: AT }),
        ALICE,
      ),
      "UpdateEmpty",
    );
    expectRejected(
      reducer,
      document,
      signedBy(
        actions.editInitiativeUpdate({
          id: "u1",
          body: "x".repeat(10_001),
          at: AT,
        }),
        ALICE,
      ),
      "UpdateTooLong",
    );
  });
});
