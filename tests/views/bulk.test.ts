import { planBulk } from "../../ui/screens/views/model/edits.js";
import { BOB, OPS, row, workspace } from "./fixture.js";

describe("bulk edit", () => {
  // AC 06-16
  it("skips tickets whose project lacks the label when adding it in workspace scope, and lists them", () => {
    const tl = row();
    const ops = row({ projectId: OPS.id, statusId: "ops-todo" });
    const plan = planBulk(
      [tl, ops],
      { kind: "addLabel", value: "name:bug" },
      true,
      workspace,
    );
    expect(
      plan.edits.map((e) => [e.ticketId, e.actions.map((a) => a.input)]),
    ).toEqual([[tl.id, [expect.objectContaining({ labelId: "tl-bug" })]]]);
    expect(plan.skipped).toEqual([
      {
        row: ops,
        reason: { kind: "missingLabel", project: "OPS", label: "bug" },
      },
    ]);
  });

  it("sends one operation per ticket and nothing for tickets already in that state", () => {
    const a = row({ priority: "HIGH" });
    const b = row();
    const plan = planBulk(
      [a, b],
      { kind: "priority", value: "HIGH" },
      false,
      workspace,
    );
    expect(plan.edits.map((e) => e.ticketId)).toEqual([b.id]);
    const assign = planBulk(
      [a, b],
      { kind: "addAssignee", value: BOB },
      false,
      workspace,
    );
    expect(assign.edits.map((e) => e.actions.map((x) => x.type))).toEqual([
      ["ADD_ASSIGNEE"],
      ["ADD_ASSIGNEE"],
    ]);
    expect(assign.edits[0]!.undo.map((x) => x.type)).toEqual([
      "REMOVE_ASSIGNEE",
    ]);
  });
});
