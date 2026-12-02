import { AT, ALICE, signedBy } from "../../../shared/testing.js";
import { TicketV1 } from "../../index.js";

export const { actions, reducer, utils } = TicketV1;
export type TicketDocument = ReturnType<typeof utils.createDocument>;

export const PROJECT = "project-tl";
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

/** A ticket created by Alice with the minimum input. */
export const created = (): TicketDocument =>
  reducer(
    utils.createDocument(),
    signedBy(actions.initTicket(initInput), ALICE),
  );

/** Applies the actions in order. */
export const apply = (
  document: TicketDocument,
  ...list: Parameters<typeof reducer>[1][]
) => list.reduce((d, action) => reducer(d, action), document);
