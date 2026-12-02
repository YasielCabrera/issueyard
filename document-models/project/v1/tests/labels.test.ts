import { describe, expect, it } from "vitest";
import { AT, expectRejected } from "../../../shared/testing.js";
import { actions, initialized, reducer } from "./helpers.js";

const at = AT;
const group = (id: string, name: string, color = "#ff0000") =>
  actions.createLabelGroup({ id, name, color, at });
const label = (
  id: string,
  name: string,
  extra: { groupId?: string | null; description?: string | null } = {},
) => actions.createLabel({ id, name, color: "#00ff00", ...extra, at });
const labelled = () =>
  [
    group("g1", "Area"),
    label("bug", "Bug"),
    label("ui", "UI", { groupId: "g1" }),
  ].reduce((d, a) => reducer(d, a), initialized());

describe("labels", () => {
  it("creates labels, grouped or not", () => {
    expect(labelled().state.global.labels).toStrictEqual([
      {
        id: "bug",
        name: "Bug",
        color: "#00ff00",
        groupId: null,
        description: null,
      },
      {
        id: "ui",
        name: "UI",
        color: "#00ff00",
        groupId: "g1",
        description: null,
      },
    ]);
  });

  it("updates a label, including keeping its own name", () => {
    const document = reducer(
      labelled(),
      actions.updateLabel({
        id: "bug",
        name: " BUG ",
        color: "#000",
        groupId: "g1",
        description: "Something broke",
        at,
      }),
    );
    expect(document.state.global.labels[0]).toStrictEqual({
      id: "bug",
      name: "BUG",
      color: "#000",
      groupId: "g1",
      description: "Something broke",
    });
  });

  it("deletes a label", () => {
    const document = reducer(
      labelled(),
      actions.deleteLabel({ id: "bug", at }),
    );
    expect(document.state.global.labels.map((l) => l.id)).toStrictEqual(["ui"]);
  });

  // AC 03-2
  it.each([
    ["LabelInvalid", label("x", "")],
    ["LabelInvalid", label("x", "y".repeat(51))],
    ["LabelInvalid", label("x", "Docs", { description: "z".repeat(101) })],
    [
      "LabelInvalid",
      actions.createLabel({ id: "x", name: "Docs", color: "green", at }),
    ],
    ["LabelNameTaken", label("x", "bug")],
    ["GroupNotFound", label("x", "Docs", { groupId: "missing" })],
  ] as const)("fails CREATE_LABEL with %s", (name, action) => {
    expectRejected(reducer, labelled(), action, name);
  });

  // AC 03-2
  it.each([
    ["LabelNotFound", { id: "missing", name: "Docs" }],
    ["LabelInvalid", { id: "bug", name: "" }],
    ["LabelNameTaken", { id: "bug", name: "ui" }],
    ["GroupNotFound", { id: "bug", name: "Bug", groupId: "missing" }],
  ] as const)("fails UPDATE_LABEL with %s", (name, input) => {
    expectRejected(
      reducer,
      labelled(),
      actions.updateLabel({ color: "#00ff00", ...input, at }),
      name,
    );
  });

  // AC 03-2
  it("fails DELETE_LABEL with LabelNotFound", () => {
    expectRejected(
      reducer,
      labelled(),
      actions.deleteLabel({ id: "missing", at }),
      "LabelNotFound",
    );
  });
});

describe("label groups", () => {
  it("updates a group", () => {
    const document = reducer(
      labelled(),
      actions.updateLabelGroup({ id: "g1", name: " area ", color: "#fff", at }),
    );
    expect(document.state.global.labelGroups).toStrictEqual([
      { id: "g1", name: "area", color: "#fff" },
    ]);
  });

  it("deletes a group and ungroups its labels", () => {
    const document = reducer(
      labelled(),
      actions.deleteLabelGroup({ id: "g1", at }),
    );
    expect(document.state.global.labelGroups).toStrictEqual([]);
    expect(document.state.global.labels.map((l) => l.groupId)).toStrictEqual([
      null,
      null,
    ]);
  });

  // AC 03-2
  it("fails CREATE_LABEL_GROUP with LabelInvalid and GroupNameTaken", () => {
    expectRejected(reducer, labelled(), group("g2", " "), "LabelInvalid");
    expectRejected(
      reducer,
      labelled(),
      group("g2", "Team", "#gg0000"),
      "LabelInvalid",
    );
    expectRejected(reducer, labelled(), group("g2", "AREA"), "GroupNameTaken");
  });

  // AC 03-2
  it("fails UPDATE_LABEL_GROUP and DELETE_LABEL_GROUP with their errors", () => {
    const document = reducer(labelled(), group("g2", "Team"));
    const update = (id: string, name: string, color = "#fff") =>
      actions.updateLabelGroup({ id, name, color, at });
    expectRejected(reducer, document, update("missing", "X"), "GroupNotFound");
    expectRejected(
      reducer,
      document,
      update("g2", "x".repeat(51)),
      "LabelInvalid",
    );
    expectRejected(reducer, document, update("g2", "area"), "GroupNameTaken");
    expectRejected(
      reducer,
      document,
      actions.deleteLabelGroup({ id: "missing", at }),
      "GroupNotFound",
    );
  });
});
