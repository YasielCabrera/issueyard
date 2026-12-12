import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  expectNoOp,
  expectRejected,
  lastOperation,
} from "../../../shared/testing.js";
import {
  actions,
  defaults,
  initInput,
  initialized,
  reducer,
  utils,
} from "./helpers.js";

const at = AT;

describe("INIT_PROJECT", () => {
  it("creates the project with the defaults of 03", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initProject({ ...initInput, name: " Issueyard " }),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      workspaceId: "workspace-1",
      key: "IY",
      name: "Issueyard",
      restricted: false,
      rosterId: null,
      numberFloor: 0,
      features: {
        cycles: false,
        initiatives: true,
        estimates: false,
        subIssues: true,
      },
      automation: {
        agentStartedStatusId: "status-In Progress",
        prOpenedStatusId: "status-In Review",
        prMergedStatusId: "status-Done",
        autoArchive: { completedDays: 28, canceledDays: 7 },
      },
    });
    expect(document.state.global.statuses.map((s) => s.name)).toStrictEqual([
      "Backlog",
      "Todo",
      "In Progress",
      "In Review",
      "Done",
      "Canceled",
    ]);
  });

  it("keeps the restricted roster and leaves automation targets off when none are given", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initProject({
        ...initInput,
        restricted: true,
        rosterId: "roster-1",
        statuses: defaults.statuses.map((s) => ({ ...s, closeReason: null })),
        automation: {
          ...defaults.automation,
          agentStartedStatusId: null,
          prOpenedStatusId: undefined,
          prMergedStatusId: null,
        },
      }),
    );
    expect(document.state.global.rosterId).toBe("roster-1");
    expect(document.state.global.automation).toMatchObject({
      agentStartedStatusId: null,
      prOpenedStatusId: null,
      prMergedStatusId: null,
    });
  });

  // AC 03-6
  it("refuses a second INIT_PROJECT and changes nothing", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.initProject({ ...initInput, key: "OPS" }),
      "AlreadyInitialized",
    );
  });

  const withoutDefault = defaults.statuses.map((s) =>
    s.category === "STARTED" ? { ...s, isDefault: false } : s,
  );
  const twoDefaults = defaults.statuses.map((s) => ({
    ...s,
    isDefault: s.category === "STARTED" ? true : s.isDefault,
  }));
  const noCompleted = defaults.statuses.filter(
    (s) => s.category !== "COMPLETED",
  );
  const duplicateName = [
    ...defaults.statuses,
    { ...defaults.statuses[1], id: "other", name: "todo", isDefault: false },
  ];
  const duplicateId = [
    ...defaults.statuses,
    { ...defaults.statuses[1], name: "Planned", isDefault: false },
  ];
  const closeReasonOutsideCanceled = defaults.statuses.map((s) =>
    s.category === "COMPLETED"
      ? { ...s, closeReason: "NOT_PLANNED" as const }
      : s,
  );
  const emptyName = defaults.statuses.map((s, i) =>
    i === 0 ? { ...s, name: " " } : s,
  );

  // AC 03-2
  it.each([
    ["KeyInvalid", { key: "iy" }],
    ["KeyInvalid", { key: "T" + "L".repeat(10) }],
    ["KeyInvalid", { key: "SETTINGS" }],
    ["NameInvalid", { name: "  " }],
    ["NameInvalid", { name: "x".repeat(81) }],
    ["StatusSetInvalid", { statuses: withoutDefault }],
    ["StatusSetInvalid", { statuses: twoDefaults }],
    ["StatusSetInvalid", { statuses: noCompleted }],
    ["StatusSetInvalid", { statuses: duplicateName }],
    ["StatusSetInvalid", { statuses: duplicateId }],
    ["StatusSetInvalid", { statuses: closeReasonOutsideCanceled }],
    ["StatusSetInvalid", { statuses: emptyName }],
  ] as const)("fails with %s", (name, override) => {
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.initProject({ ...initInput, ...override }),
      name,
    );
  });
});

describe("SET_PROJECT_DETAILS", () => {
  it("changes the given fields, clears the null ones and keeps the absent ones", () => {
    let document = reducer(
      initialized(),
      actions.setProjectDetails({
        name: " Renamed ",
        description: "About",
        icon: "rocket",
        color: "#abc",
        leadAddress: ALICE.toUpperCase().replace("0X", "0x"),
        at,
      }),
    );
    expect(document.state.global).toMatchObject({
      name: "Renamed",
      description: "About",
      icon: "rocket",
      color: "#abc",
      leadAddress: ALICE,
    });
    document = reducer(
      document,
      actions.setProjectDetails({
        name: null,
        description: null,
        color: null,
        leadAddress: null,
        at,
      }),
    );
    expectNoOp(reducer, document, actions.setProjectDetails({ at }));
    expect(document.state.global).toMatchObject({
      name: "Renamed",
      description: null,
      icon: "rocket",
      color: null,
      leadAddress: null,
    });
  });

  it("keeps an uploaded logo as the icon and clears it with null", () => {
    const logo = "data:image/webp;base64,UklGRhIAAABXRUJQVlA4";
    let document = reducer(
      initialized(),
      actions.setProjectDetails({ icon: logo, at }),
    );
    expect(document.state.global.icon).toBe(logo);
    document = reducer(document, actions.setProjectDetails({ icon: null, at }));
    expect(document.state.global.icon).toBeNull();
  });

  // AC 03-2
  it.each([
    ["NameInvalid", { name: "" }],
    ["DescriptionTooLong", { description: "x".repeat(2_001) }],
    ["ColorInvalid", { color: "red" }],
    ["IconInvalid", { icon: "data:text/html;base64,PGI+" }],
    ["IconInvalid", { icon: `data:image/png;base64,${"A".repeat(32_768)}` }],
  ] as const)("fails with %s", (name, override) => {
    expectRejected(
      reducer,
      initialized(),
      actions.setProjectDetails({ ...override, at }),
      name,
    );
  });
});

describe("SET_PROJECT_KEY and RAISE_NUMBER_FLOOR", () => {
  // AC 03-2
  it("changes the key until the first number, then refuses with KeyFixed", () => {
    let document = reducer(
      initialized(),
      actions.setProjectKey({ key: "OPS", at }),
    );
    expect(document.state.global.key).toBe("OPS");
    document = reducer(document, actions.raiseNumberFloor({ number: 1, at }));
    expect(document.state.global.numberFloor).toBe(1);
    expectRejected(
      reducer,
      document,
      actions.setProjectKey({ key: "IY", at }),
      "KeyFixed",
    );
  });

  // AC 03-2
  it("fails SET_PROJECT_KEY with KeyInvalid", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.setProjectKey({ key: "ALL", at }),
      "KeyInvalid",
    );
  });

  it("raises the floor and never lowers it", () => {
    const document = reducer(
      initialized(),
      actions.raiseNumberFloor({ number: 42, at }),
    );
    expect(document.state.global.numberFloor).toBe(42);
    expectNoOp(reducer, document, actions.raiseNumberFloor({ number: 7, at }));
    expectNoOp(reducer, document, actions.raiseNumberFloor({ number: 42, at }));
  });
});

describe("features, archive and automation", () => {
  it("replaces the features", () => {
    const features = {
      cycles: true,
      initiatives: false,
      estimates: true,
      subIssues: false,
    };
    const document = reducer(
      initialized(),
      actions.setFeatures({ features, at }),
    );
    expect(document.state.global.features).toStrictEqual(features);
  });

  it("archives and restores", () => {
    let document = reducer(initialized(), actions.archiveProject({ at }));
    expect(document.state.global.archivedAt).toBe(AT);
    document = reducer(document, actions.restoreProject({ at }));
    expect(document.state.global.archivedAt).toBeNull();
  });

  // AC 03-2
  it("fails with AlreadyArchived and NotArchived", () => {
    expectRejected(
      reducer,
      reducer(initialized(), actions.archiveProject({ at })),
      actions.archiveProject({ at }),
      "AlreadyArchived",
    );
    expectRejected(
      reducer,
      initialized(),
      actions.restoreProject({ at }),
      "NotArchived",
    );
  });

  it("replaces the automation", () => {
    const automation = {
      agentStartedStatusId: null,
      prOpenedStatusId: "status-In Progress",
      autoArchive: { completedDays: 0, canceledDays: 365 },
      completeParentWhenChildrenDone: true,
      closeChildrenWhenParentCloses: true,
    };
    const document = reducer(
      initialized(),
      actions.setAutomation({ automation, at }),
    );
    expect(document.state.global.automation).toStrictEqual({
      ...automation,
      prMergedStatusId: null,
    });
  });

  // AC 03-2
  it("fails SET_AUTOMATION with StatusNotFound and DaysInvalid", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.setAutomation({
        automation: { ...defaults.automation, prMergedStatusId: "missing" },
        at,
      }),
      "StatusNotFound",
    );
    for (const days of [-1, 366]) {
      expectRejected(
        reducer,
        initialized(),
        actions.setAutomation({
          automation: {
            ...defaults.automation,
            autoArchive: { completedDays: 28, canceledDays: days },
          },
          at,
        }),
        "DaysInvalid",
      );
    }
  });
});
