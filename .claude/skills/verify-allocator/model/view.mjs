// Plain-words labels for /statechart: what each step of Allocator.tla is in
// the code, and what a reader sees of the two documents and the tables.

export const title = "Issueyard allocator: who shows which issue number";

const key = (project, number) =>
  number === 0 ? "no number" : `${project}-${number}`;

const issues = (v) =>
  Object.keys(v.issue)
    .sort()
    .map((id) => {
      const doc = v.issue[id];
      if (doc.st === "none") return null;
      const shown = key(doc.proj, doc.num);
      // A TLA+ pair <<p, n>> arrives as an object keyed from 1.
      const former = Object.values(doc.former)
        .map((pair) => key(pair[1], pair[2]))
        .sort();
      const was = former.length > 0 ? `, was ${former.join(" and ")}` : "";
      const where = doc.num === 0 ? ` in ${doc.proj}` : "";
      return `${id}${doc.st === "deleted" ? " (deleted)" : ""}: ${shown}${where}${was}`;
    })
    .filter(Boolean);

export const state = (v) => {
  const list = issues(v);
  const lost = v.phase === "running" ? "" : " [tables lost, rebuilding]";
  return (list.length > 0 ? list.join("; ") : "no issue yet") + lost;
};

export const group = (v) =>
  v.phase === "running" ? "Running" : "Rebuilding the tables";
export const colors = { Running: "blue", "Rebuilding the tables": "orange" };

const labels = {
  Create: "someone creates an issue (INIT_ISSUE)",
  Move: "someone moves an issue to the other project (MOVE_TO_PROJECT)",
  Delete: "someone deletes an issue (DELETE_DOCUMENT)",
  Deliver:
    "after a restart or a replay, the host hands the allocator an old operation with the issue's latest state",
  Ignore:
    "the allocator sees a number or no state on the delivery and does nothing",
  MoveOut:
    "the allocator marks the issue's numbers in other projects MOVED_OUT (markMovedOut)",
  TakeOnCreate:
    "the allocator takes a number for the created issue and commits (takeNumber)",
  TakeOnMove:
    "the allocator takes a number for the moved issue and commits (takeNumber)",
  SendNum: "the allocator dispatches ASSIGN_NUMBER to the issue",
  SendFloors: "the allocator dispatches RAISE_NUMBER_FLOOR to the project",
  Record1:
    "the allocator sees its number stored on the issue and marks the row dispatched (recordStoredNumber)",
  Record2:
    "the allocator records a stored number it had no waiting row for (recordStoredNumber)",
  Supersede:
    "the allocator retires the number of a refused ASSIGN_NUMBER (markSuperseded)",
  RaiseFloor:
    "the allocator raises the old project's floor after a ProjectMismatch (raiseFloorFor)",
  MarkDeleted:
    "the allocator marks the deleted issue's rows DELETED and raises the floor (markDeleted)",
  ObserveFloor: "the allocator sees the project's numberFloor (observeFloor)",
  SweepRead:
    "the sweep reads the numbers whose dispatch is not confirmed (pendingNumbers)",
  SweepSendNumber: "the sweep dispatches ASSIGN_NUMBER again",
  SweepFloor: "the sweep dispatches RAISE_NUMBER_FLOOR again",
  Crash: "the Switchboard process stops and starts again",
  LoseTables: "the allocator's tables are lost",
  RecoverRead: "at start, recovery reads the documents (readSnapshot)",
  RecoverRebuild: "recovery rebuilds the tables from what it read (rebuild)",
  Replay: "the host drops the cursors and delivers every operation again",
};

export const step = (action) => labels[action] ?? action;
