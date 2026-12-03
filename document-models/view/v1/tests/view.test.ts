import { describe, expect, it } from "vitest";
import {
  ALICE,
  BOB,
  AT,
  expectRejected,
  lastOperation,
  signedBy,
} from "../../../shared/testing.js";
import { ViewV1 } from "../../index.js";

const { actions, reducer, utils } = ViewV1;
const at = AT;
const initInput = {
  name: "My bugs",
  icon: "bug",
  scope: { kind: "PROJECT", projectId: "project-1" },
  layout: "TABLE",
  filters: '{"match":"all","conditions":[]}',
  display: "{}",
  private: true,
  position: 1.5,
  at,
} as const;
const initialized = () =>
  reducer(utils.createDocument(), signedBy(actions.initView(initInput), ALICE));

describe("INIT_VIEW", () => {
  it("creates a private view owned by its signer", () => {
    const document = initialized();
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toStrictEqual({
      name: "My bugs",
      icon: "bug",
      scope: { kind: "PROJECT", projectId: "project-1" },
      layout: "TABLE",
      filters: '{"match":"all","conditions":[]}',
      display: "{}",
      private: true,
      ownerAddress: ALICE,
      position: 1.5,
    });
  });

  it("creates a workspace view with no icon", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initView({
        ...initInput,
        name: " All open ",
        icon: null,
        scope: { kind: "WORKSPACE" },
        private: false,
      }),
    );
    expect(document.state.global).toMatchObject({
      name: "All open",
      icon: null,
      scope: { kind: "WORKSPACE", projectId: null },
      private: false,
      ownerAddress: null,
    });
  });

  // AC 03-6
  it("refuses a second INIT_VIEW and changes nothing", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.initView({ ...initInput, name: "Other" }),
      "AlreadyInitialized",
    );
  });

  // AC 03-2
  it.each([
    ["NameInvalid", { name: " " }],
    ["NameInvalid", { name: "x".repeat(61) }],
    ["IconInvalid", { icon: "Bug" }],
    ["IconInvalid", { icon: "x".repeat(41) }],
    ["FiltersInvalid", { filters: "{" }],
    ["FiltersInvalid", { filters: "[]" }],
    ["DisplayInvalid", { display: "null" }],
  ] as const)("fails with %s", (name, override) => {
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.initView({ ...initInput, ...override }),
      name,
    );
  });
});

describe("view settings", () => {
  it("changes the name, icon, layout, filters, display and position", () => {
    const document = [
      actions.setViewName({ name: " Renamed ", at }),
      actions.setViewIcon({ icon: "circle-dot", at }),
      actions.setViewLayout({ layout: "BOARD", at }),
      actions.setViewFilters({ filters: '{"unknown":1}', at }),
      actions.setViewDisplay({ display: '{"groupBy":"status"}', at }),
      actions.setViewPosition({ position: -2, at }),
    ].reduce((d, a) => reducer(d, signedBy(a, ALICE)), initialized());
    expect(document.state.global).toMatchObject({
      name: "Renamed",
      icon: "circle-dot",
      layout: "BOARD",
      filters: '{"unknown":1}',
      display: '{"groupBy":"status"}',
      position: -2,
    });
    const cleared = reducer(
      document,
      signedBy(actions.setViewIcon({ at }), ALICE),
    );
    expect(cleared.state.global.icon).toBeNull();
  });

  // AC 03-2
  it("fails each setter with its error", () => {
    expectRejected(
      reducer,
      initialized(),
      signedBy(actions.setViewName({ name: "", at }), ALICE),
      "NameInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      signedBy(actions.setViewIcon({ icon: "a b", at }), ALICE),
      "IconInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      signedBy(actions.setViewFilters({ filters: "not json", at }), ALICE),
      "FiltersInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      signedBy(actions.setViewDisplay({ display: '"text"', at }), ALICE),
      "DisplayInvalid",
    );
  });

  // AC 03-2
  it("shares a private view once, and refuses a second share with AlreadyShared", () => {
    const shared = reducer(
      initialized(),
      signedBy(actions.shareView({ at }), ALICE),
    );
    expect(shared.state.global).toMatchObject({
      private: false,
      ownerAddress: ALICE,
    });
    expectRejected(
      reducer,
      shared,
      signedBy(actions.shareView({ at }), ALICE),
      "AlreadyShared",
    );
  });
});

describe("private views", () => {
  const writes = [
    actions.setViewName({ name: "Renamed", at }),
    actions.setViewIcon({ icon: "star", at }),
    actions.setViewLayout({ layout: "BOARD", at }),
    actions.setViewFilters({ filters: "{}", at }),
    actions.setViewDisplay({ display: "{}", at }),
    actions.setViewPosition({ position: 3, at }),
    actions.shareView({ at }),
  ];

  // AC 06-6
  it.each(writes.map((action) => [action.type, action] as const))(
    "refuses %s on a private view from anyone but its owner",
    (_type, action) => {
      expectRejected(
        reducer,
        initialized(),
        signedBy(action, BOB),
        "NotViewOwner",
      );
      const owned = reducer(initialized(), signedBy(action, ALICE));
      expect(lastOperation(owned).error).toBeUndefined();
    },
  );

  it("lets any writer change a shared view", () => {
    const shared = reducer(
      initialized(),
      signedBy(actions.shareView({ at }), ALICE),
    );
    const renamed = reducer(
      shared,
      signedBy(actions.setViewName({ name: "Team bugs", at }), BOB),
    );
    expect(renamed.state.global.name).toBe("Team bugs");
  });
});
