import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Account } from "../../document-models/account/index.ts";
import { accountOperations } from "../../document-models/account/policy.ts";
import { Dashboard } from "../../document-models/dashboard/index.ts";
import { dashboardOperations } from "../../document-models/dashboard/policy.ts";
import { Initiative } from "../../document-models/initiative/index.ts";
import { initiativeOperations } from "../../document-models/initiative/policy.ts";
import { Plan } from "../../document-models/plan/index.ts";
import { planOperations } from "../../document-models/plan/policy.ts";
import { Project } from "../../document-models/project/index.ts";
import { projectOperations } from "../../document-models/project/policy.ts";
import type { OperationClasses } from "../../document-models/shared/policy.ts";
import { Ticket } from "../../document-models/ticket/index.ts";
import { ticketOperations } from "../../document-models/ticket/policy.ts";
import { View } from "../../document-models/view/index.ts";
import { viewOperations } from "../../document-models/view/policy.ts";
import { Workspace } from "../../document-models/workspace/index.ts";
import { workspaceOperations } from "../../document-models/workspace/policy.ts";
import { readMilestone } from "./milestone.ts";
import {
  actionType,
  catalogRows,
  compareModels,
  specOperations,
  type ModelContract,
} from "./model-contract.ts";

const root = join(import.meta.dirname, "../..");
const spec = (file: string) =>
  readFileSync(join(root, "docs/specs", file), "utf8");

type Stored = {
  global: {
    specifications: {
      state: { global: { schema: string } };
      modules: {
        operations: {
          name: string;
          schema: string;
          errors: { name: string }[];
        }[];
      }[];
    }[];
  };
};

function contract(
  name: string,
  model: { documentModel: unknown },
): ModelContract {
  const latest = (model.documentModel as Stored).global.specifications.at(-1)!;
  return {
    name,
    stateSdl: latest.state.global.schema,
    operations: latest.modules.flatMap((module) =>
      module.operations.map((op) => ({
        type: actionType(op.name),
        inputSdl: op.schema,
        errors: op.errors.map((error) => error.name),
      })),
    ),
  };
}

const models = [
  contract("Workspace", Workspace),
  contract("Project", Project),
  contract("Ticket", Ticket),
  contract("Plan", Plan),
  contract("Account", Account),
  contract("View", View),
  contract("Initiative", Initiative),
  contract("Dashboard", Dashboard),
];

describe("the models match 03", () => {
  it("has no difference in state, operations, inputs or errors", () => {
    expect(
      compareModels(
        spec("03-domain-model.md"),
        spec("05-tickets.md"),
        models,
        readMilestone(root, process.env.MILESTONE),
        spec("07-plans.md"),
        spec("09-planning.md"),
      ),
    ).toEqual([]);
  });

  it("reads every model's operations and the catalog rows from the spec", () => {
    expect(specOperations(spec("03-domain-model.md"), "Ticket")).toContain(
      "MOVE_TO_PROJECT",
    );
    const rows = catalogRows("05-tickets.md", spec("05-tickets.md"));
    expect(
      rows.find((r) => r.operations.includes("ADD_ASSIGNEE")),
    ).toMatchObject({
      fields: ["address", "githubLogin"],
      errors: ["AssigneeInvalid", "AssigneeLimit"],
    });
  });

  it("finds a dropped field, a missing error and an extra input", () => {
    const broken = models.map((m) =>
      m.name !== "View"
        ? m
        : {
            ...m,
            stateSdl: m.stateSdl.replace(
              "  ownerAddress: EthereumAddress\n",
              "",
            ),
            operations: m.operations.map((op) =>
              op.type !== "SET_VIEW_NAME"
                ? op
                : {
                    ...op,
                    errors: [],
                    inputSdl: op.inputSdl.replace("at:", "extra: Int\n  at:"),
                  },
            ),
          },
    );
    const failures = compareModels(
      spec("03-domain-model.md"),
      spec("05-tickets.md"),
      broken,
      0,
    );
    expect(failures).toContainEqual(expect.stringContaining("type ViewState"));
    expect(failures).toContainEqual(
      expect.stringContaining("SET_VIEW_NAME errors"),
    );
    expect(failures).toContainEqual(
      expect.stringContaining("SET_VIEW_NAME input"),
    );
  });
});

describe("the policy templates of 04 name every operation once", () => {
  const cases: [string, OperationClasses][] = [
    ["Workspace", workspaceOperations],
    ["Project", projectOperations],
    ["Ticket", ticketOperations],
    ["View", viewOperations],
    ["Plan", planOperations],
    ["Initiative", initiativeOperations],
    ["Dashboard", dashboardOperations],
  ];
  it.each(cases)("%s", (name, classes) => {
    const listed = Object.values(classes).flat();
    const declared = models
      .find((m) => m.name === name)!
      .operations.map((op) => op.type);
    expect([...listed].sort()).toEqual([...declared].sort());
  });

  it("Account", () => {
    const listed = Object.values(accountOperations).flat();
    const declared = models
      .find((m) => m.name === "Account")!
      .operations.map((op) => op.type);
    expect([...listed].sort()).toEqual([...declared].sort());
  });
});
