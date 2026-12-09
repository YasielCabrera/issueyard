import { AT, ALICE, signedBy } from "../../../shared/testing.js";
import { IssueV1 } from "../../index.js";

export const { actions, reducer, utils } = IssueV1;
export type IssueDocument = ReturnType<typeof utils.createDocument>;

export const PROJECT = "project-iy";
export const OTHER_PROJECT = "project-ops";
export const TODO = "status-todo";

export const initInput = {
  projectId: PROJECT,
  title: "Fix login redirect",
  description: "",
  revisionId: "rev-1",
  statusId: TODO,
  sortKey: "a0",
  priority: "NONE",
  source: "NATIVE",
  at: AT,
} as const;

/** An issue created by Alice with the minimum input. */
export const created = (): IssueDocument =>
  reducer(
    utils.createDocument(),
    signedBy(actions.initIssue(initInput), ALICE),
  );

/** Applies the actions in order. */
export const apply = (
  document: IssueDocument,
  ...list: Parameters<typeof reducer>[1][]
) => list.reduce((d, action) => reducer(d, action), document);
